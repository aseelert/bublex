#!/usr/bin/env node
/**
 * Take the documentation screenshots from the DEMO instance (fictional example data).
 *
 *   scripts/demo/run_demo.sh fresh          # start + seed the demo instance (backend 8100, frontend 5273)
 *   scripts/demo/run_demo.sh screenshots    # same as: node scripts/demo/screenshots.mjs --base ... --api ...
 *
 * Options: --base <frontend url>  --api <backend url>  --out <folder>  --only <file-name-part>  --with-ai
 * Output: docs/assets/screenshots/<name>.png (1440x900, device scale factor 2) and manifest.json (title, docs page,
 * layout, mode per file). File names are stable: a docs page links to them, so never rename one casually.
 *
 * Refuses :5173 / :8000 (your real instance). Needs Playwright with Chromium (npm install in frontend/).
 * Light mode is the default look; a few screens are also taken in dark mode.
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const { chromium } = createRequire(resolve(root, 'frontend', 'package.json'))('playwright');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const BASE = arg('base', 'http://127.0.0.1:5273').replace(/\/$/, '');
const API = arg('api', 'http://127.0.0.1:8100').replace(/\/$/, '');
const OUT = resolve(root, arg('out', 'docs/assets/screenshots'));
const ONLY = arg('only', '');
const WITH_AI = process.argv.includes('--with-ai'); // also generate an AI summary with the local model (slow)
if (/:5173\b|:8000\b/.test(BASE + API)) throw new Error('Refusing to photograph the default instance (real data). Use the demo instance.');
mkdirSync(OUT, { recursive: true });

const api = async (path) => (await fetch(`${API}/api${path}`)).json();
const accounts = await api('/accounts');
const acct = (name) => accounts.find((a) => a.name === name);
const noteOf = async (accountName, pattern) => (await api(`/accounts/${acct(accountName).id}/notes`)).find((n) => pattern.test(n.title));
const acme = acct('Acme Retail');
const workshop = await noteOf('Acme Retail', /workshop/i);
const sizing = await noteOf('Acme Retail', /sizing/i);
const onsite = await noteOf('Acme Retail', /vor-ort|on-site/i);
const evergreen = acct('Evergreen Bank');
const version = await api('/admin/version').catch(() => ({}));

const manifest = [];
const failures = [];
const browser = await chromium.launch();

/** One browser context per appearance, so every screenshot has a defined look (Bubble is the only layout). */
const contexts = {};
async function contextFor(mode) {
  const key = mode;
  if (contexts[key]) return contexts[key];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'en-GB', timezoneId: 'Europe/Berlin' });
  await context.addInitScript((m) => {
    try {
      localStorage.setItem('app-mode-bubble', m);
    } catch { /* ignore */ }
  }, mode);
  contexts[key] = { context, page: await context.newPage() };
  return contexts[key];
}

const settle = (page, ms = 700) => page.waitForTimeout(ms);

/** Show the normal ports and branch name instead of the demo's (the demo backend port from --api, 8100 by default). */
async function mask(page) {
  await page.evaluate(([branch, port]) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      let v = n.nodeValue;
      v = v.replaceAll(`localhost:${port}`, 'localhost:8000').replaceAll(`127.0.0.1:${port}`, 'localhost:8000');
      if (branch) v = v.replaceAll(branch, 'main');
      if (v !== n.nodeValue) n.nodeValue = v;
    }
    document.querySelectorAll('input').forEach((el) => {
      if (el.value.includes(`:${port}`) || /bublex-demo/.test(el.value)) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, el.value.replace(`:${port}`, ':8000')); }
    });
  }, [version.git_branch || '', new URL(API).port || '8100']);
}

/**
 * Define one screenshot. `run(page)` navigates and prepares the screen; the picture is taken afterwards.
 * `mode` chooses the look (light or dark); `doc` is the docs page the picture belongs to. `clip` is a rectangle or a
 * function of the page that returns one (for a part whose position depends on the screen). `phone` takes it at phone width.
 */
async function shot(file, title, doc, run, { mode = 'light', fullPage = false, clip, element, phone = false } = {}) {
  if (ONLY && !file.includes(ONLY)) return;
  try {
    const { page } = await contextFor(mode);
    await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await run(page);
    await settle(page, 600);
    await mask(page);
    if (element) await page.locator(element).first().screenshot({ path: `${OUT}/${file}.png` });  // one part of the page
    else await page.screenshot({ path: `${OUT}/${file}.png`, fullPage, ...(clip ? { clip: typeof clip === 'function' ? await clip(page) : clip } : {}) });
    manifest.push({ file: `${file}.png`, title, doc, layout: 'bubble', mode });
    console.log('  ok  ', file);
  } catch (error) {
    failures.push(file);
    console.log('  FAIL', file, '-', String(error.message).split('\n')[0]);
  }
}

const go = async (page, path, wait = 1200) => {
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
  await settle(page, wait);
};
const clickAny = async (page, candidates) => {
  for (const make of candidates) {
    const loc = make(page).first();
    if (await loc.count()) { await loc.click(); return; }
  }
  throw new Error('no matching control');
};
const noteUrl = (account, note) => `/?account=${account.id}&note=${note.id}`;
/** Switch a feature flag of the DEMO instance for one screen (the page reload in `run` reads it again). */
const setFlag = (key, enabled) => fetch(`${API}/api/admin/features/${key}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
});
const withoutRelatedGroups = (run) => async (p) => {
  // the stack pictures show stacks made by hand; with "Related-note stacks" on they sit inside a related group.
  // The page keeps the flags it loaded, so switching back on right after `run` does not change the picture.
  await setFlag('related_note_stacks', false);
  try { await run(p); } finally { await setFlag('related_note_stacks', true); }
};
const settingsUrl = (section) => `/settings?section=${section}`;

console.log(`Photographing ${BASE} (API ${API}) -> ${OUT}`);

// ---------------------------------------------------------------- Home, notes, notes editor
await shot('home', 'Home: today at a glance, capture tiles and the account bubbles', 'docs/features/index.md', (p) => go(p, '/home', 1800));
await shot('home-notes', 'Notes workspace: accounts, notes, the open note and its context', 'docs/features/notes-editor.md', (p) => go(p, noteUrl(acme, workshop), 1800));
// Hide a context tile: the pointer on the AI summary tile shows the eye (hide on every note) next to the fold arrow.
// Phone width: one pane at a time, the dock at the bottom.
await shot('phone-note', 'An open note at phone width: Back to the notes, the note, the dock at the bottom', 'docs/features/workspace-layouts.md',
  (p) => go(p, noteUrl(acme, workshop), 1800), { phone: true });
await shot('phone-notes', 'The notes of an account at phone width', 'docs/features/workspace-layouts.md', async (p) => {
  await go(p, noteUrl(acme, workshop), 1200);
  await p.getByRole('button', { name: 'Notes', exact: true }).click();
}, { phone: true });
await shot('note-tile-hide', 'The AI summary tile with Hide this tile and the fold arrow (pointer on the tile)', 'docs/features/insights-rail.md', async (p) => {
  await go(p, noteUrl(acme, workshop), 1800);
  await p.locator('.bento-side .t-ai .bento-thide').hover();
}, { clip: async (p) => { const b = await p.locator('.bento-side').boundingBox(); return { x: b.x - 8, y: b.y - 8, width: b.width + 16, height: 300 }; } });
await shot('settings-note-tiles', 'Settings, Appearance: which tiles show next to a note', 'docs/features/insights-rail.md',
  (p) => go(p, settingsUrl('appearance'), 1500), { element: '[data-testid="note-tiles-card"]' });
await shot('notes-stack', 'Notes list with related notes stacked under their parent', 'docs/features/notes-editor.md',
  (p) => go(p, noteUrl(acme, workshop), 1500), { clip: { x: 344, y: 10, width: 340, height: 880 } });
await shot('note-stack-frame', 'A stack of notes: notes put under a note, in a frame, opened', 'docs/features/note-lineage.md', withoutRelatedGroups(async (p) => {
  await go(p, `/?account=${acme.id}`, 1500);
  const stack = p.locator('[data-testid="note-stack"]').first();
  if (!(await stack.locator('.nstack-list').count())) await stack.locator('.nstack-toggle').click();
}), { clip: { x: 344, y: 10, width: 340, height: 880 } });
await shot('notes-related-group', 'Linked notes grouped in the notes list: folded, with the kinds of links', 'docs/features/note-lineage.md', async (p) => {
  await go(p, `/?account=${acme.id}`, 1500);
  const group = p.locator('[data-related="true"]').first();
  await group.waitFor();
  if (await group.locator('.nstack-list').count()) await group.locator('.nstack-toggle').click();
}, { clip: { x: 344, y: 10, width: 340, height: 400 } });
await shot('note-related-suggestions', 'Related notes next to an open note: linked notes as chips, suggestions with what they share, Link and Hide', 'docs/features/note-lineage.md', async (p) => {
  await go(p, noteUrl(acme, workshop), 1500);
  await p.locator('[data-testid="related-suggestion"]').first().waitFor({ timeout: 20000 });
  await p.locator('.bento-tile.t-links').first().scrollIntoViewIfNeeded();
  await p.locator('[data-testid="related-suggestion"]').first().hover();
}, { element: '.bento-tile.t-links' });
await shot('note-stack-drop', 'A note card dropped onto another: stack it under that note or merge the two', 'docs/features/note-lineage.md', withoutRelatedGroups(async (p) => {
  await go(p, `/?account=${acme.id}`, 1500);
  await p.locator('.nstack.is-open .nstack-toggle').first().click().catch(() => {});
  await p.locator('.ndrop').filter({ hasText: /^Pricing Acme/ }).first().scrollIntoViewIfNeeded();
  await settle(p, 300);
  const cards = p.locator('.ndrop');
  const a = await cards.filter({ hasText: /^Pricing Acme/ }).first().boundingBox();
  const all = await cards.evaluateAll((els) => els.map((e) => /^Pricing Acme/.test(e.innerText)));
  const t = await cards.nth(Math.max(0, all.indexOf(true) - 1)).boundingBox();
  await p.mouse.move(a.x + a.width / 2, a.y + 20);
  await p.mouse.down();
  await p.mouse.move(a.x + a.width / 2, a.y + 40, { steps: 5 });
  await p.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 15 });
  await settle(p, 300);
  await p.mouse.up();
  await p.locator('.nsdlg').waitFor();
}));
await shot('note-lineage', 'Lineage of a note: what it follows and what follows it', 'docs/features/notes-editor.md', async (p) => {
  await go(p, noteUrl(acme, workshop), 1500);
  await p.getByText('Follows').first().click();
});
await shot('note-promises', 'Promises in a note: ours and the customer\'s, ready to become activities', 'docs/features/activities.md', async (p) => {
  await go(p, noteUrl(acme, workshop), 1500);
  await p.getByRole('button', { name: 'Promises' }).first().click();
  await settle(p, 1500);
});
await shot('note-attachment-image', 'An attached image opened in the viewer', 'docs/features/attachments.md', async (p) => {
  await go(p, noteUrl(acme, workshop), 1500);
  await p.getByText('architecture-overview.png').first().click();
});
await shot('note-sizing', 'A note with files: spreadsheet, CSV and a Teams transcript', 'docs/features/attachments.md', (p) => go(p, noteUrl(acme, sizing), 1800));
await shot('note-onsite', 'On-site note with location and photos', 'docs/features/notes-editor.md', (p) => go(p, noteUrl(acme, onsite), 1800));
await shot('note-versions', 'Version history of a note', 'docs/features/notes-editor.md', async (p) => {
  const edited = (await api(`/notes/${workshop.id}/versions`).catch(() => [])) || [];
  const target = (await api(`/accounts/${evergreen.id}/notes`)).find((n) => /zusammengef/i.test(n.title)) || workshop;
  await go(p, noteUrl(evergreen, target), 1500);
  await p.locator('button:has(svg.lucide-ellipsis), button:has(svg.lucide-more-horizontal)').first().click();
  await p.getByText('Version History').first().click();
  void edited;
});
await shot('note-merge', 'Merge several notes into one', 'docs/features/notes-editor.md', async (p) => {
  await go(p, noteUrl(acme, workshop), 1500);
  await p.locator('button:has(svg.lucide-ellipsis), button:has(svg.lucide-more-horizontal)').first().click();
  await p.getByText('Merge with…').first().click();
  await settle(p, 1200);
});
await shot('note-merged', 'A merged note: the originals are archived, the text stays as a version', 'docs/features/notes-editor.md', async (p) => {
  const target = (await api(`/accounts/${evergreen.id}/notes`)).find((n) => /zusammengef/i.test(n.title));
  await go(p, noteUrl(evergreen, target), 1800);
});
await shot('note-sensitive', 'A sensitive note: only the title shows in lists and search', 'docs/features/sensitive-notes.md', async (p) => {
  const target = (await api(`/accounts/${acme.id}/notes`)).find((n) => n.is_sensitive);
  await go(p, noteUrl(acme, target), 1800);
});
await shot('note-tag-picker', 'Tag picker: the most used tags first, the rest under More tags', 'docs/features/notes-editor.md', async (p) => {
  await go(p, `/?account=${acme.id}`, 1500);
  await p.getByRole('button', { name: /^New/ }).first().click();
  await settle(p, 1200);
  await p.getByLabel('Add tag').first().click();
  await p.locator('[data-testid="tag-menu"]').waitFor();
});
await shot('note-new-from-template', 'Starting a note from a template', 'docs/features/notes-editor.md', async (p) => {
  await go(p, `/?account=${acme.id}`, 1500);
  await p.getByRole('button', { name: /^New/ }).first().click();
  await settle(p, 900);
});

// ---------------------------------------------------------------- Account page
await shot('account-page', 'Account page: team, contacts, activities, opportunities, links', 'docs/features/account-page.md', (p) => go(p, `/accounts/${acme.id}`, 1800));
await shot('account-page-links', 'Account page: opportunities and links', 'docs/features/account-page.md', async (p) => {
  await go(p, `/accounts/${acme.id}`, 1500);
  await p.evaluate(() => document.querySelector('#links')?.scrollIntoView({ block: 'start' }));
});
await shot('account-health', 'Account health: score, reasons and the manual settings', 'docs/features/account-page.md', async (p) => {
  await go(p, `/accounts/${acme.id}`, 1500);
  await p.getByText(/Health:/).first().click();
});
await shot('account-linkedin', 'LinkedIn outreach for an account', 'docs/features/linkedin-outreach.md', (p) => go(p, `/accounts/${acme.id}/linkedin`, 1800));

// ---------------------------------------------------------------- Activities, Today, Clean-up
await shot('activities', 'Activities board: open, in progress, done', 'docs/features/activities.md', (p) => go(p, '/activity', 1800));
await shot('today', 'Today: overdue, due this week, stale accounts and opportunities', 'docs/features/today-and-notifications.md', (p) => go(p, '/today', 1800), { fullPage: true });
await shot('activity-quick', 'The activity window: status, owner and due date change right there', 'docs/features/activities.md', async (p) => {
  const items = await api('/action-items?limit=200');
  const it = items.find((a) => a.description && a.status === 'open' && a.account_id === acme.id) ?? items.find((a) => a.status === 'open');
  await go(p, `/activity?edit=${it.id}`, 1800);
  await p.locator('[data-testid="activity-quick"]').waitFor();
});
await shot('activities-calendar', 'Activities calendar: week view with whole-day and timed activities, filter chips', 'docs/features/activities.md', async (p) => {
  await go(p, '/activity', 300);
  await p.evaluate(() => { localStorage.setItem('activityCalendarView', 'week'); localStorage.setItem('activityFilters', JSON.stringify({ viewMode: 'calendar', groupBy: 'due', orderBy: 'position', filterStatuses: ['open', 'in_progress'] })); });
  await go(p, '/activity', 1800);
  await p.locator('[data-testid="activity-calendar"]').waitFor();
});
await shot('activities-recurring', 'Recurring activities: what repeats, how often and the next date', 'docs/features/activities.md', async (p) => {
  await go(p, '/activity', 1800);
  await p.getByRole('button', { name: 'Recurring', exact: true }).click();
  await p.locator('.rec-list li').first().waitFor();
});
await shot('activities-private', 'Activities with Include private: personal accounts in their own Private box', 'docs/features/activities.md', async (p) => {
  await p.evaluate(() => sessionStorage.setItem('includePrivate:activities', '1'));
  await go(p, '/activity', 1800);
  const box = p.locator('[data-testid="private-box"]').first();
  await box.scrollIntoViewIfNeeded();
  await settle(p, 300);
});
await shot('cleanup', 'Clean-up: one group at a time, with search, account filter and Show more', 'docs/features/cleanup.md', (p) => go(p, '/cleanup?group=overdue_activities', 1800));
await shot('cleanup-bulk', 'Clean-up: overdue activities grouped by account, three selected for a bulk change', 'docs/features/cleanup.md', async (p) => {
  await go(p, '/cleanup?group=overdue_activities', 1500);
  await p.click('[data-testid="cleanup-by-account"]');
  await settle(p, 900);
  const boxes = p.locator('.cu-row .cu-check');
  for (const i of [0, 1, 2]) await boxes.nth(i).click();
  await settle(p, 400);
});
await shot('notifications', 'Notifications: what needs attention, with snooze and dismiss', 'docs/features/today-and-notifications.md', async (p) => {
  await go(p, '/home', 1500);
  await p.getByRole('button', { name: /Notifications/ }).first().click();
});

// ---------------------------------------------------------------- Opportunities
await shot('opportunities', 'Opportunities: the pipeline as a board', 'docs/settings/opportunities-links.md', (p) => go(p, '/opportunities', 1800));
await shot('opportunities-list', 'Opportunities: list view', 'docs/settings/opportunities-links.md', async (p) => {
  await go(p, '/opportunities', 1500);
  await p.getByRole('button', { name: 'List' }).first().click();
});
await shot('pipeline-review', 'Pipeline review: go through stale opportunities one by one', 'docs/settings/opportunities-links.md', async (p) => {
  await go(p, '/opportunities', 1500);
  await p.getByRole('button', { name: /Review/ }).first().click();
});

// ---------------------------------------------------------------- Search, reports, statistics
await shot('search', 'Search across notes with hybrid ranking', 'docs/features/search.md', async (p) => {
  await go(p, '/search', 1200);
  const box = p.getByPlaceholder(/search/i).first();
  await box.fill('Harbor Insurance pricing');
  await box.press('Enter');
  await settle(p, 3000);
});
await shot('goals', 'Goals: this year\'s goals in groups, status counts and a note to review', 'docs/features/goals.md', async (p) => {
  await go(p, '/goals', 1800);
  await p.locator('.gl-gcard').first().waitFor();
});
await shot('goals-view', 'A goal opened: full description, status and achievements with copy buttons', 'docs/features/goals.md', async (p) => {
  const list = await api('/goals');
  const first = list.goals.find((g) => g.achievement_count > 1) ?? list.goals[0];
  await go(p, `/goals?goal=${first.id}`, 1800);
  await p.locator('[data-testid="goal-view"] .gl-ach').first().waitFor();
});
// the year review needs an analysis run with an AI model; without a finished run the shot shows the Analyse step
await shot('goals-year-review', 'Year review: a critical question with three answers, the first one recommended', 'docs/features/goals.md', async (p) => {
  await go(p, '/goals?review=1', 1800);
  await p.locator('[data-testid="goal-review"]').waitFor();
  const step = p.locator('[data-testid="goal-review-step-questions"]');
  if (await step.isEnabled()) {
    await step.click();
    await p.locator('.gl-yr-opt').first().waitFor({ timeout: 5000 }).catch(() => {});
  }
});
await shot('goals-note-chip', 'Under the note title: the note might count for a goal', 'docs/features/goals.md', async (p) => {
  const sugg = (await api('/goals/suggestions')).suggestions.find((s) => s.note_id);
  await go(p, `/?account=${sugg.account_id}&note=${sugg.note_id}`, 1800);
  await p.locator('[data-testid="note-goals"] .ng-chip').first().waitFor();
}, { clip: { x: 700, y: 60, width: 420, height: 420 } });
await shot('goals-review-list', 'To review: source, goal and the proposed text', 'docs/features/goals.md', async (p) => {
  await go(p, '/goals', 1800);
  await p.locator('[data-testid="suggestion"]').first().waitFor();
}, { element: '.gl-review' });
await shot('goals-review', 'The review window: source, goal, title and summary', 'docs/features/goals.md', async (p) => {
  await go(p, '/goals', 1800);
  await p.locator('[data-testid="suggestion-review"]').first().click();
  await p.locator('[data-testid="review-source"]').waitFor();
}, { element: '.gl-dlg-wide' });
await shot('manager-report', 'Manager report: accounts, activities and highlights for a period', 'docs/features/manager-report.md', (p) => go(p, '/manager-report', 2000));
await shot('statistics', 'Statistics: notes, activities and usage', 'docs/features/statistics.md', (p) => go(p, '/statistics', 2200));
for (const [name, tab, title] of [
  ['statistics-weekly', 'Weekly Analysis', 'Statistics: weekly curves, activity calendar and rhythm'],
  ['statistics-trending', 'Trending', 'Statistics: trending tags, products and accounts, sensitive notes as counts'],
  ['statistics-runtime', 'Runtime', 'Statistics: how long activities take from open to done, with a timeline'],
  ['statistics-advanced', 'Advanced Analytics', 'Statistics: account heat, months, engagement and growth'],
]) {
  await shot(name, title, 'docs/features/statistics.md', async (p) => {
    await go(p, '/statistics', 1500);
    await p.getByRole('tab', { name: tab }).or(p.getByRole('button', { name: tab })).first().click();
    await settle(p, 1800);
  }, { fullPage: true });
}
await shot('products-heatmap', 'Products: which account talks about which product', 'docs/features/products-heatmap.md', (p) => go(p, '/statistics?tab=products', 2200));
await shot('statistics-accounts', 'Account Performance: activity per account', 'docs/features/statistics.md', async (p) => {
  await go(p, '/statistics?tab=accounts', 2000);
  await p.locator('[data-testid="account-activity"]').waitFor();
});
await shot('home-edit', 'Home in Edit dashboard mode', 'docs/features/workspace-layouts.md', async (p) => {
  await go(p, '/home', 1800);
  await p.locator('[data-testid="home-edit"]').click();
  await p.locator('.dash-grid.is-editing').waitFor();
  await p.locator('[data-card="capture"] [data-testid="card-gear"]').click();
  await p.locator('[data-testid="card-settings"]').waitFor();
});
// a dashboard with the chart views (donut, bars, smooth lines, trend list, grouped list)
const CHART_DASH = { version: 2, cards: [
  { i: 'c1', type: 'notesChart', x: 0, y: 0, w: 6, h: 7, settings: { chart: 'area' } },
  { i: 'c2', type: 'opportunities', x: 6, y: 0, w: 6, h: 7, settings: { view: 'donut' } },
  { i: 'c3', type: 'trending', x: 0, y: 7, w: 4, h: 8, settings: { view: 'trend' } },
  { i: 'c4', type: 'overdue', x: 4, y: 7, w: 4, h: 8, settings: { view: 'list' } },
  { i: 'c5', type: 'products', x: 8, y: 7, w: 4, h: 8, settings: { view: 'bars' } },
  { i: 'c6', type: 'opportunities', x: 0, y: 15, w: 6, h: 8, settings: { view: 'grouped' } },
  { i: 'c7', type: 'opportunities', x: 6, y: 15, w: 6, h: 8, settings: { view: 'bars' } },
] };
await shot('home-charts', 'Home with chart cards: lines, donut, trend list, bars and grouped lists', 'docs/features/workspace-layouts.md', async (p) => {
  await go(p, '/home', 600);
  await p.evaluate((d) => localStorage.setItem('homeGrid', JSON.stringify(d)), CHART_DASH);
  await go(p, '/home', 2600);
  await p.evaluate((d) => localStorage.removeItem('homeGrid'), null);
});
// a board with the other views: gauge, funnel, donut and tiles
const VIEWS_DASH = { version: 2, cards: [
  { i: 'v1', type: 'pipeline', x: 0, y: 0, w: 4, h: 8, settings: { view: 'gauge' } },
  { i: 'v2', type: 'opportunities', x: 4, y: 0, w: 4, h: 8, settings: { view: 'funnel' } },
  { i: 'v3', type: 'activities', x: 8, y: 0, w: 4, h: 8, settings: { view: 'donut' } },
  { i: 'v4', type: 'accounts', x: 0, y: 8, w: 6, h: 8, settings: { view: 'tiles' } },
  { i: 'v5', type: 'keyNumbers', x: 6, y: 8, w: 6, h: 8, settings: { view: 'tiles' } },
] };
await shot('home-card-views', 'Home cards in different views: gauge, funnel, donut and tiles', 'docs/features/workspace-layouts.md', async (p) => {
  await go(p, '/home', 600);
  await p.evaluate((d) => localStorage.setItem('homeGrid', JSON.stringify(d)), VIEWS_DASH);
  await go(p, '/home', 2600);
  await p.evaluate(() => localStorage.removeItem('homeGrid'));
});
await shot('home-layouts', 'Edit dashboard: the Layouts menu', 'docs/features/workspace-layouts.md', async (p) => {
  await go(p, '/home', 1500);
  await p.locator('[data-testid="home-edit"]').click();
  await p.locator('[data-testid="home-templates"]').click();
  await p.locator('.bx-editbar-pop').waitFor();
});
await shot('home-edit-panel', 'The gear panel of a card: view tiles, data, size and style', 'docs/features/workspace-layouts.md', async (p) => {
  await go(p, '/home', 1500);
  await p.locator('[data-testid="home-edit"]').click();
  await p.locator('.dash-grid.is-editing').waitFor();
  await p.locator('[data-card="pipeline"] [data-testid="card-gear"]').click();
  await p.locator('[data-testid="card-settings"]').waitFor();
}, { element: '[data-testid="card-settings"]' });
await shot('home-bubble-summary', 'Home: the summary that opens when you point at an account bubble', 'docs/features/workspace-layouts.md', async (p) => {
  await go(p, '/home', 2200);
  const b = p.locator('.bx-bubbles button.bx-bub:not(.is-dim)').nth(2);   // bubbles float, so skip the stability wait
  await b.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
  await b.hover({ force: true });
  await p.locator('[data-testid="account-peek"]').waitFor();
});
await shot('today-snooze', 'Today: the snooze menu on a line', 'docs/features/today-and-notifications.md', async (p) => {
  await go(p, '/today', 1800);
  const row = p.locator('.today-icon[aria-label="Snooze"]').first();
  await row.scrollIntoViewIfNeeded();
  await row.click();
  await p.locator('.today-snoozepop').waitFor();
});
await shot('home-gallery', 'Add card: a picture of every card type', 'docs/features/workspace-layouts.md', async (p) => {
  await go(p, '/home', 1500);
  await p.locator('[data-testid="home-edit"]').click();
  await p.getByRole('button', { name: 'Add card' }).first().click();
  await p.locator('[data-testid="card-gallery"]').waitFor();
  await p.waitForTimeout(400);
});
await shot('linkedin', 'LinkedIn outreach: contacts and message drafts per account', 'docs/features/linkedin-outreach.md', (p) => go(p, '/linkedin', 1800));

// ---------------------------------------------------------------- Settings
const SETTINGS = [
  ['overview', 'settings-overview', 'Settings overview', 'docs/settings/index.md'],
  ['appearance', 'settings-appearance', 'Appearance: light, dark or system', 'docs/features/workspace-layouts.md'],
  ['clusters', 'settings-clusters', 'Clusters: groups of accounts', 'docs/settings/accounts-clusters.md'],
  ['accounts', 'settings-accounts', 'Accounts', 'docs/settings/accounts-clusters.md'],
  ['roles', 'settings-roles', 'Roles', 'docs/settings/people-roles.md'],
  ['persons', 'settings-people', 'People on your side', 'docs/settings/people-roles.md'],
  ['customers', 'settings-customers', 'Customer contacts', 'docs/settings/customers.md'],
  ['opportunities', 'settings-opportunities', 'Opportunities and links', 'docs/settings/opportunities-links.md'],
  ['product-highlights', 'settings-product-highlights', 'Product highlights', 'docs/settings/product-highlights.md'],
  ['activities', 'settings-activities', 'Activities: auto-archive and the Today thresholds', 'docs/features/activities.md'],
  ['calendar', 'settings-calendar', 'Calendar feeds and imports', 'docs/features/calendar.md'],
  ['email-capture', 'settings-email-capture', 'E-mail capture', 'docs/features/email-capture.md'],
  ['voice-notes', 'settings-voice-notes', 'Voice notes', 'docs/features/voice-notes.md'],
  ['sponsorship', 'settings-sponsorship', 'Sponsorship: plan, note limit and sponsor token', 'docs/settings/sponsorship.md'],
  ['images', 'settings-images', 'Images and attachments', 'docs/settings/images.md'],
  ['my-sources', 'settings-my-sources', 'My sources (off by default)', 'docs/features/personal-sources.md'],
  ['linkedin', 'settings-linkedin', 'LinkedIn prompts and contacts', 'docs/features/linkedin-outreach.md'],
  ['mcp', 'settings-mcp', 'MCP: connect other AI tools to your notes', 'docs/features/mcp-service.md'],
  ['backup', 'settings-backup', 'Backup and scheduler', 'docs/settings/backup.md'],
  ['import-export', 'settings-import-export', 'Import and export', 'docs/features/account-export-import.md'],
  ['archive', 'settings-archive', 'Archive: archived notes by month, with tabs, filters and Restore', 'docs/features/archive.md'],
  ['admin', 'settings-admin', 'Admin: the tabs Status, Features and Migrations, Status open', 'docs/settings/admin.md'],
  ['databases', 'settings-databases', 'Databases: browse the SQLite and Milvus data', 'docs/settings/debug-databases.md'],
];
for (const [section, file, title, doc] of SETTINGS) {
  await shot(file, title, doc, (p) => go(p, settingsUrl(section), 1800));
}
// Share with a colleague: the export with two accounts ticked, and the review of a file that has known, new and same-name people.
const shareCard = (p, id) => p.locator('.bz-card', { has: p.locator(`#${id}`) });
await shot('settings-share-export', 'Share groups, accounts, people and customer contacts as a file', 'docs/features/share.md', async (p) => {
  await go(p, settingsUrl('import-export'), 1500);
  const card = shareCard(p, 'sc-share-export');
  for (const name of ['Acme Retail', 'Bluefield Energy']) await card.locator('li', { hasText: name }).getByRole('checkbox').check();
  await card.getByText('In the file:').waitFor();
}, { element: '.bz-card:has(#sc-share-export)' });
await shot('settings-share-import', 'Import from a colleague: what happens with every record, and who belongs to which account', 'docs/features/share.md', async (p) => {
  const response = await fetch(`${API}/api/share/export`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accounts: [acme.id] }) });
  const share = await response.json();
  Object.assign(share.people[1], { email: 'someone.else@example.com' });
  Object.assign(share.people[2], { name: 'Jordan Blake', email: 'jordan.blake@example.com' });
  await go(p, settingsUrl('import-export'), 1500);
  const card = shareCard(p, 'sc-share-import');
  await card.locator('input[type=file]').setInputFiles({ name: 'from-priya.bublex-share', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(share)) });
  await card.getByRole('button', { name: /^People/ }).click();
}, { element: '.bz-card:has(#sc-share-import)' });
// Accounts, edit form: the people of an account as chips on top, below a search and everybody grouped by role.
await shot('settings-account-people', 'Accounts: people on an account, chosen ones on top, everybody grouped by role', 'docs/settings/accounts-clusters.md', async (p) => {
  await go(p, settingsUrl('accounts'), 1500);
  await p.getByRole('button', { name: 'Edit account Acme Retail', exact: true }).first().click({ force: true });
  await p.locator('.bx-ll-edit [data-testid="account-people-picker"]').waitFor();
  await p.mouse.move(0, 0); // no hover on a row
}, { element: '.bx-ll-edit [data-testid="account-people-picker"]' });
// The archive at scale: one tab, grouped by month, rows selected for Restore or Delete permanently in one go.
await shot('settings-archive-select', 'Archive: archived activities by month, three selected to restore or delete', 'docs/features/archive.md', async (p) => {
  await go(p, `${settingsUrl('archive')}&tab=activities`, 1800);
  const checks = p.locator('[data-testid="archive-row"] .arc-check');
  for (let i = 0; i < Math.min(3, await checks.count()); i++) await checks.nth(i).check();
  await settle(p, 400);
});
// Recently deleted (off by default): switched on, four example notes deleted for this picture only, then put back.
await shot('settings-recently-deleted', 'Archive: the Recently deleted tab with deleted notes', 'docs/features/archive.md', async (p) => {
  const ids = (await (await fetch(`${API}/api/accounts/1/notes?limit=4`)).json()).map((n) => n.id);
  await setFlag('recently_deleted', true);
  try {
    for (const id of ids) await fetch(`${API}/api/notes/${id}?permanent=false`, { method: 'DELETE' });
    await go(p, `${settingsUrl('archive')}&tab=deleted`, 1800);
    await p.locator('[data-testid="archive-row"]').first().hover();
  } finally {
    await fetch(`${API}/api/notes/restore`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
    await setFlag('recently_deleted', false);
  }
});
// The preview of a Markdown import: three made-up files, nothing is written.
await shot('settings-import-markdown', 'Import notes from Markdown files: preview of a folder with new notes', 'docs/features/merge-import-export.md', async (p) => {
  await go(p, settingsUrl('import-export'), 1500);
  const card = p.getByTestId('markdown-import');
  await card.getByLabel('Account for the notes').first().click();
  await p.getByRole('option', { name: 'Acme Retail', exact: true }).click();
  await card.getByLabel('Markdown files or zip').setInputFiles(['Kickoff', 'Workshop agenda', 'Pricing questions'].map((name) => (
    { name: `${name}.md`, mimeType: 'text/markdown', buffer: Buffer.from(`${name} with Alex Morgan`) })));
  await card.getByRole('button', { name: 'Import 3 notes' }).waitFor();
  await p.mouse.move(0, 0);
}, { element: '[data-testid="markdown-import"]' });
// What the MCP tool list costs: the tools and tokens on every feature switch, and the tool list of one connection.
await shot('settings-admin-mcp-cost', 'Admin, Features: the MCP tools and tokens every switch decides', 'docs/settings/admin.md', async (p) => {
  await go(p, '/settings?section=admin&tab=features&area=ai', 1500);
  await p.locator('[data-testid="admin-mcp-cost"]').waitFor();
  await p.locator('#admin-features').evaluate((el) => el.scrollIntoView({ block: 'start' }));
});
// Admin, tab Features: one tab per area with "on of total" (here Goals).
await shot('settings-admin-features', 'Admin, Features: one tab per area, each with how many switches are on', 'docs/settings/admin.md', async (p) => {
  await go(p, '/settings?section=admin&tab=features&area=goals', 1500);
  await p.locator('[data-testid="admin-features-tabs"]').waitFor();
  await p.locator('#admin-features-panel .bz-frow').first().waitFor();
});
// The three AI switches at the top of Settings → AI (the same flags as Admin → Features), opened by their link.
await shot('settings-ai-switches', 'AI: the card "AI on or off" with the AI, search by meaning and external models switches', 'docs/settings/ai-ollama.md', async (p) => {
  await go(p, '/settings?section=ai&anchor=ai-switches', 1500);
  await p.locator('#ai-switches .bz-frow').nth(2).waitFor();
  await settle(p, 2300); // the highlight of the link fades out first
}, { element: '#ai-switches' });
await shot('settings-mcp-tool-list', 'MCP: the tool list of one connection (your choice by default, or only Daily work or Read only)', 'docs/features/mcp-service.md', async (p) => {
  await go(p, settingsUrl('mcp'), 1500);
  await p.locator('[data-testid="mcp-tool-list-choice"]').getByRole('button', { name: /Daily work/ }).click();
}, { element: '.bz-card:has([data-testid="mcp-tool-list-choice"])' });
// The folder check of the markdown wiki, on the made-up example wiki in scripts/demo/example_wiki (personal sources
// are off in the example data: switched on and pointed at the folder for this picture only, then put back).
const putSources = (body) => fetch(`${API}/api/personal-sources`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
await shot('settings-wiki-folder-check', 'My sources: the folder check of a markdown wiki', 'docs/features/wiki-folder.md', async (p) => {
  await setFlag('personal_sources', true);
  await putSources({ wiki: { enabled: true, path: resolve(here, 'example_wiki', 'Knowledge') } });
  try {
    await go(p, settingsUrl('my-sources&tab=wiki'), 1800);
    await p.getByTestId('wiki-check-report').waitFor({ timeout: 15000 });
    await p.getByRole('button', { name: /^Details/ }).click();
    await settle(p, 400);
  } finally {
    await putSources({ wiki: { enabled: false, path: '' } });
    await setFlag('personal_sources', false);
  }
}, { element: '[data-testid="wiki-card"]' });
// Settings → My sources in tabs: the Overview with one tile per source and a count on the tabs. Personal sources are
// off in the example data: switched on with the example wiki and one made-up feed for this picture only, then put back.
await shot('settings-my-sources-overview', 'My sources: the tabs and the Overview with one tile per source', 'docs/features/personal-sources.md', async (p) => {
  await setFlag('personal_sources', true);
  await putSources({ wiki: { enabled: true, path: resolve(here, 'example_wiki', 'Knowledge') }, news: { feeds: [{ name: 'Retail weekly', url: 'https://example.org/retail.rss', accounts: ['*'] }] } });
  try {
    await go(p, settingsUrl('my-sources'), 1800);
    await p.getByTestId('sources-overview').waitFor({ timeout: 15000 });
    await p.locator('[data-testid="source-tile-playbooks"]').waitFor();
    await settle(p, 600);
  } finally {
    await putSources({ wiki: { enabled: false, path: '' }, news: { feeds: [] } });
    await setFlag('personal_sources', false);
  }
});
// The News page: the answer of the API is made up here, because the example feeds do not exist and nothing is downloaded.
await shot('news', 'News: the headlines of all feeds by day, with the accounts each one is about', 'docs/features/personal-sources.md', async (p) => {
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const about = (...names) => names.map((name) => ({ id: acct(name).id, name }));
  const item = (source, title, days, summary, accounts) => ({ source, title, summary, accounts, date: day(days), link: 'https://example.org/news' });
  const items = [
    item('Retail weekly', 'Acme Retail opens a new logistics centre and plans live stock data in every store', 0, 'The retailer wants to show the stock of all 240 stores in the app by summer.', about('Acme Retail')),
    item('Harbor Insurance newsroom', 'Harbor Insurance settles motor claims in one day', 0, 'A new claims team combines photos, workshop data and history.', about('Harbor Insurance')),
    item('Data platform blog', 'Stream Hub 5.2: shorter failover and a new lineage view', 1, 'Release notes of the made-up product.', []),
    item('Skyline Airways press', 'Skyline Airways brings forward its paperless cockpit', 1, 'All crews get the new tablet application from March.', about('Skyline Airways')),
    item('Retail weekly', 'Northwind Logistics and Acme Retail share one delivery network', 3, 'Both companies expect 15 percent fewer trips.', about('Acme Retail', 'Northwind Logistics')),
    item('Harbor Insurance newsroom', 'Harbor Insurance names a new chief data officer', 5, '', about('Harbor Insurance')),
  ];
  const body = { enabled: true, fetched_at: new Date().toISOString(), outdated: false, errors: [], sources: [...new Set(items.map((i) => i.source))], items, total: items.length };
  const route = /\/api\/personal-sources\/news(\?|$)/;
  await setFlag('personal_sources', true);
  await setFlag('personal_sources_news', true);
  await p.route(route, (r) => r.fulfill({ json: body }));
  try {
    await go(p, '/news', 1500);
    await p.getByTestId('news-row').first().waitFor({ timeout: 15000 });
  } finally {
    await p.unroute(route);
    await setFlag('personal_sources_news', false);
    await setFlag('personal_sources', false);
  }
});
// Settings → Debug: the backend log, searched for the API requests (no paths of the machine in the picture).
await shot('settings-debug', 'Debug: the backend log with search, level chips, Copy and Download', 'docs/settings/debug-databases.md', async (p) => {
  await go(p, settingsUrl('debug'), 1500);
  await p.getByTestId('backend-logline').first().waitFor({ timeout: 15000 });
  await p.getByLabel('Search the backend log').fill('GET /api');
  await settle(p, 500);
});
// Search with the wiki pages above the notes, on the same example wiki (switched on for this picture only).
await shot('search-wiki-pages', 'Search: wiki pages above the notes', 'docs/features/wiki-folder.md', async (p) => {
  await setFlag('personal_sources', true);
  await putSources({ wiki: { enabled: true, path: resolve(here, 'example_wiki', 'Knowledge') } });
  try {
    await go(p, '/search?q=pricing', 1500);
    await p.getByTestId('search-wiki').waitFor({ timeout: 15000 });
    await settle(p, 600);
  } finally {
    await putSources({ wiki: { enabled: false, path: '' } });
    await setFlag('personal_sources', false);
  }
});
// A wiki page with a picture from the wiki folder (issue #101), on the same example wiki.
await shot('wiki-page-picture', 'Wiki: a page with a picture from the wiki folder', 'docs/features/wiki-folder.md', async (p) => {
  await setFlag('personal_sources', true);
  await putSources({ wiki: { enabled: true, path: resolve(here, 'example_wiki', 'Knowledge') } });
  try {
    await go(p, `/wiki/${encodeURIComponent('Stream Hub')}`, 1500);
    await p.locator('.bx-wiki-prose img').first().waitFor({ timeout: 15000 });
    await settle(p, 600);
  } finally {
    await putSources({ wiki: { enabled: false, path: '' } });
    await setFlag('personal_sources', false);
  }
});
// The page of a product lists the notes that name it (issue #100): Nimbus Data Platform is a product of the example
// data and has a page in the example wiki.
await shot('wiki-notes-that-name-it', 'Wiki: the notes that name the product of a page', 'docs/features/wiki-folder.md', async (p) => {
  await setFlag('personal_sources', true);
  await putSources({ wiki: { enabled: true, path: resolve(here, 'example_wiki', 'Knowledge') } });
  try {
    await go(p, `/wiki/${encodeURIComponent('Nimbus Data Platform')}`, 1500);
    const named = p.getByTestId('wiki-named-in');
    await named.waitFor({ timeout: 15000 });
    await named.scrollIntoViewIfNeeded();
    await settle(p, 600);
  } finally {
    await putSources({ wiki: { enabled: false, path: '' } });
    await setFlag('personal_sources', false);
  }
});
await shot('settings-ai-connection', 'AI connection and models (local Ollama)', 'docs/settings/ai-ollama.md', async (p) => {
  await go(p, settingsUrl('ai'), 1800);
}, { clip: { x: 0, y: 0, width: 1440, height: 900 } });
await shot('settings-ai-prompts', 'AI prompts: one fold per feature, Summary open', 'docs/settings/prompts.md', async (p) => {
  await go(p, settingsUrl('ai'), 1500);
  await clickAny(p, [(q) => q.getByRole('tab', { name: /Prompts/ }), (q) => q.getByText(/^Prompts/)]);
  await p.locator('[data-testid="prompt-groups"]').waitFor();
  await p.getByRole('button', { name: /^Summary\b/ }).click();
  await settle(p, 1200);
});
// Settings → MCP, tab Tools: the summary line and the tools folded by topic, Notes open.
await shot('settings-mcp-tools', 'MCP, tab Tools: the tools folded by topic, with search, ranking and call counts', 'docs/features/mcp-service.md', async (p) => {
  await go(p, '/settings?section=mcp&tab=tools', 1500);
  await p.locator('[data-testid="mcp-tool-groups"]').waitFor();
  await p.getByRole('button', { name: /^Notes\s*\d+ tools/ }).click();
  await settle(p, 600);
});
// Settings → MCP, tab Tools: the preset bar with Daily work chosen (the choice of the DEMO instance is put back afterwards).
await shot('settings-mcp-presets', 'MCP, tab Tools: the presets Everything, Daily work, Read only and Custom', 'docs/features/mcp-service.md', async (p) => {
  await fetch(`${API}/api/mcp-settings/tools`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ preset: 'core' }) });
  try {
    await go(p, '/settings?section=mcp&tab=tools', 1500);
    await p.getByTestId('mcp-presets').waitFor();
    await p.locator('[data-testid="mcp-preset-core"][aria-checked="true"]').waitFor();
  } finally {
    await fetch(`${API}/api/mcp-settings/tools`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ off: [] }) });
  }
}, { clip: async (p) => {
  const card = await p.locator('.bz-mcp-tools').boundingBox();
  const note = await p.getByTestId('mcp-tools-summary').boundingBox();
  return { x: card.x, y: card.y, width: card.width, height: note.y + note.height + 70 - card.y };
} });
// Settings → MCP, tab Tools: two Notes tools turned off by hand, the summary counts what is left (the choice of the DEMO
// instance is put back afterwards).
const setToolChoice = (off) => fetch(`${API}/api/mcp-settings/tools`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ off }),
});
await shot('settings-mcp-tool-choice', 'MCP, tab Tools: tools turned off by hand, with the live summary of what is offered', 'docs/features/mcp-service.md', async (p) => {
  await setToolChoice(['bublex_get_note_lineage', 'bublex_get_related_notes']);  // the first two rows of Notes
  try {
    await go(p, '/settings?section=mcp&tab=tools', 1500);
    await p.locator('[data-testid="mcp-tool-groups"]').waitFor();
    const notes = p.getByRole('button', { name: /^Notes\s*\d+ of \d+ on/ });
    if ((await notes.getAttribute('aria-expanded')) !== 'true') await notes.click(); // the shot before may have opened it
    // the preset bar (Custom active) and the summary line at the top of the picture, the open Notes topic below it
    await p.getByTestId('mcp-presets').evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await p.mouse.wheel(0, -60);
    await settle(p, 600);
  } finally {
    await setToolChoice([]);
  }
});

// ---------------------------------------------------------------- Data storage (drive icon next to the credit)
await shot('data-storage', 'Data storage: database, search index and backups this Bublex uses', 'docs/settings/admin.md', async (p) => {
  await go(p, '/today', 1500);
  await p.locator('.bx-store-btn').first().click();
  await p.locator('.bx-store-pop .bx-store-row').first().waitFor();
  await settle(p, 600);
});

// ---------------------------------------------------------------- First start
// Only an empty installation shows this window, so the picture uses a fixed example answer of /api/setup.
const SETUP_ROUTE = '**/api/setup{,/check}';
await shot('first-start-setup', 'First start: where the data and the daily backup go', 'docs/getting-started/starter-databases.md', async (p) => {
  const folder = '/Users/alex/Bublex', database = `${folder}/structured/notes.db`;
  await p.route(SETUP_ROUTE, (r) => r.fulfill({ json: r.request().url().endsWith('/check')
    ? { data: { folder, database, error: null, warning: null, existing: null, free_bytes: 350e9, browse_from: folder }, backup: null }
    : { needed: true, missing_folder: null, data: { folder, database, default_folder: folder, source: 'default', fixed_by: null },
      backups: { enabled: true, folder: `${folder}/backups`, time: '02:00', retention_days: 7, follows_data_folder: true } } }));
  await go(p, '/home', 1500);
  await p.locator('[data-testid="setup-database"]').waitFor();
  await settle(p, 600);
});
if (contexts.light) await contexts.light.page.unroute(SETUP_ROUTE);

// Moving the data: fixed example paths, nothing moves
const MOVE_ROUTE = '**/api/setup/move**';
await shot('move-data', 'Settings, Admin: move everything, the data or the backups to another folder', 'docs/settings/move.md', async (p) => {
  const from = '/Users/alex/Bublex', folder = '/Volumes/Work/Bublex';
  await p.route(MOVE_ROUTE, (r) => r.fulfill({ json: r.request().url().endsWith('/check')
    ? { what: 'everything', from_folder: from, folder, backup_folder: `${folder}/backups`, files: 214, bytes: 186e6, free_bytes: 350e9, existing: null, stays: [], error: null, warning: null, browse_from: '/Volumes/Work' }
    : { state: 'idle' } }));
  await go(p, '/settings?section=admin&tab=status', 1500);
  await p.getByTestId('move-folder').fill(folder);
  await p.getByTestId('move-plan').waitFor();
  await p.getByTestId('move-data').scrollIntoViewIfNeeded();
  await settle(p, 600);
}, { element: '[data-testid="move-data"]' });
if (contexts.light) await contexts.light.page.unroute(MOVE_ROUTE);

// ---------------------------------------------------------------- AI indicator in the dock
// The indicator only shows while the AI works, so the picture uses a fixed example answer of /api/index/activity
// (a note summary on the local model while the search index catches up) instead of waiting for a real run.
const AI_ACTIVITY_ROUTE = '**/api/index/activity';
await shot('ai-activity-dock', 'The AI indicator in the dock: what runs, on which provider and model', 'docs/features/workspace-layouts.md', async (p) => {
  const now = Date.now() / 1000;
  const task = (id, kind, feature, feature_label, model, seconds) => ({ id, kind, label: kind === 'embed' ? 'indexing' : 'writing', seconds, feature, feature_label,
    provider: 'Ollama', model, started_at: now - seconds, title: `${feature_label} · Ollama`,
    stoppable: kind !== 'embed', stopping: false, job: null, stop_id: kind === 'embed' ? null : `call:${id}` });
  await p.route(AI_ACTIVITY_ROUTE, (r) => r.fulfill({ json: {
    busy: true, ai: { reachable: true, reason: null, message: null, checked_at: now },
    // what can be stopped: every task has its own X in the card
    stoppable: ['Note summary · Ollama', 'Search index'],
    tasks: [{ id: 'call:7', title: 'Note summary · Ollama', kind: 'call' }, { id: 'job:index_queue', title: 'Search index', kind: 'job' }],
    ollama: { busy: true, active: [task(7, 'generate', 'summary', 'Note summary', 'gemma4:latest', 21), task(8, 'embed', 'search_index', 'Search index', 'mxbai-embed-large', 0.4)], last_finished_at: null },
    index: { worker_running: true, queued: 11, retrying: 0, active_note_id: 7, backlog: 12, embedding_model: 'mxbai-embed-large' },
    reembed_job: { status: 'idle', processed: 0, total: null },
  } }));
  await go(p, '/home', 1500);
  const indicator = p.locator('[data-testid="ai-activity"]');
  await indicator.waitFor();
  await indicator.hover();
  await settle(p, 500);
}, { clip: async (p) => {
  const box = await p.locator('[data-testid="ai-activity"]').boundingBox();
  return { x: 0, y: Math.max(0, box.y - 70), width: 460, height: 230 };
} });
if (contexts.light) await contexts.light.page.unroute(AI_ACTIVITY_ROUTE);

// ---------------------------------------------------------------- Connected tools (off by default; the answers of outside services are made up)
const TOOLS = ['contacts_import', 'shortcuts', 'task_sync', 'chat_capture', 'company_search', 'notebook_export'];
const withTools = (run) => async (p) => {
  for (const key of TOOLS) await setFlag(key, true);
  try { await run(p); } finally { for (const key of TOOLS) await setFlag(key, false); }
};
const card = (id) => `.bz-card:has(#sc-${id})`;
const answer = (json) => (r) => r.fulfill({ json });
await shot('connected-tools', 'Settings, Connected tools: one card with a switch per connection', 'docs/features/connected-tools.md',
  withTools((p) => go(p, settingsUrl('connections'), 1500)));
await shot('review-deck', 'Review deck: choose the period and the lines for the customer', 'docs/features/review-deck.md', async (p) => {
  await go(p, `/accounts/${acme.id}`, 1200);
  await p.getByRole('button', { name: 'Review deck' }).click();
  await p.getByText('What we talked about').waitFor();
}, { element: '[role="dialog"]' });
await shot('contacts-import', 'Contacts from a vCard file: check every contact before it is saved', 'docs/features/contacts-import.md', withTools(async (p) => {
  await go(p, settingsUrl('connections'), 1200);
  const person = (name, mail, title) => `BEGIN:VCARD\nVERSION:3.0\nFN:${name}\nEMAIL:${mail}\nTITLE:${title}\nORG:Acme Retail\nEND:VCARD\n`;
  await p.locator(`${card('contacts-import')} input[type=file]`).setInputFiles({ name: 'contacts.vcf', mimeType: 'text/vcard',
    buffer: Buffer.from(person('Priya Nair', 'priya.nair@acme.example', 'Head of Logistics') + person('Alex Morgan', 'alex.morgan@acme.example', 'Store Operations')) });
  await p.getByText('Priya Nair').first().waitFor();
}), { element: card('contacts-import') });
await shot('task-sync', 'Tasks: the preview of the next sync', 'docs/features/task-sync.md', withTools(async (p) => {
  const target = { id: 'p1', name: 'Bublex' };
  await p.route('**/api/task-sync', answer({ provider: 'todoist', target, include_personal: false, only_due: false, started: true, signed_in: true, last: null }));
  await p.route('**/api/task-sync/lists', answer([target]));
  await p.route('**/api/task-sync/preview', answer({
    counts: { new: 2, changed: 1, ticked_off_there: 0, opened_there: 0, done_here: 1, opened_here: 0 }, more: 0, missing: 0,
    changes: [
      { kind: 'create', title: 'Send the offer for the second warehouse', due: '2027-01-08', account: 'Acme Retail' },
      { kind: 'create', title: 'Plan the pilot workshop', due: null, account: 'Bluefield Energy' },
      { kind: 'update', title: 'Call Priya about the renewal', due: '2027-01-12', account: 'Harbor Insurance' },
      { kind: 'done_here', title: 'Book the room', due: null, account: 'Acme Retail' },
    ] }));
  await go(p, settingsUrl('connections'), 1200);
  await p.locator(card('task-sync')).getByRole('button', { name: 'Preview' }).click();
  await p.getByText('Plan the pilot workshop').waitFor();
  await p.unroute('**/api/task-sync'); await p.unroute('**/api/task-sync/lists'); await p.unroute('**/api/task-sync/preview');
}), { element: card('task-sync') });
await shot('chat-capture', 'A pasted chat, checked before it is saved as a note', 'docs/features/chat-capture.md', withTools(async (p) => {
  await go(p, '/home', 1200);
  await p.getByRole('button', { name: 'Chat', exact: true }).click();
  await p.getByLabel('Chat text or link').fill('Alex Morgan  10:31\nThe pilot works, the team is happy.\n\nPriya Nair  10:33\nGreat. Next step is the order for the second warehouse.');
  await p.getByRole('button', { name: 'Preview' }).click();
  await p.getByRole('button', { name: 'Save note' }).waitFor();
}), { element: '[role="dialog"]' });
await shot('company-search', 'Company pages on the Search page', 'docs/features/company-search.md', withTools(async (p) => {
  await p.route('**/api/company-search/search', answer({
    query: 'pilot',
    pages: [
      { source: 'Confluence', title: 'Pilot checklist', url: 'https://acme.example/wiki/1', excerpt: 'Goals, people and dates of a pilot, and who signs it off.', changed: '2026-11-02', place: 'Sales' },
      { source: 'SharePoint', title: 'Pilot offer template.docx', url: 'https://acme.example/sites/2', excerpt: 'Offer for a pilot of eight weeks with a fixed price.', changed: '2026-12-01', place: 'Sales' },
    ],
    sources: [{ name: 'Confluence', connected: true, count: 1, error: null }, { name: 'SharePoint', connected: true, count: 1, error: null }] }));
  await go(p, '/search?q=pilot', 1500);
  const button = p.getByRole('button', { name: 'Search Confluence and SharePoint' });
  if (!await button.count()) { await p.getByRole('textbox').first().fill('pilot'); await p.keyboard.press('Enter'); }
  await button.click();
  await p.getByText('Pilot checklist').waitFor();
  await p.locator('[aria-busy="true"]').first().waitFor({ state: 'detached', timeout: 30000 }).catch(() => {});
  await p.unroute('**/api/company-search/search');
}));
await shot('notebooklm-setup', 'The NotebookLM card: choose the client file from Google', 'docs/features/notebooklm.md', withTools(async (p) => {
  await p.route('**/api/notebook', answer({ client_id: '', signed_in: false, waiting: false, problem: '', last_notebook: null }));
  await go(p, settingsUrl('connections'), 1200);
  await p.getByText('Choose the file from Google').waitFor();
  await p.unroute('**/api/notebook');
}), { element: card('notebook-export') });
await shot('notebooklm', 'Send to NotebookLM: the exact text is shown first', 'docs/features/notebooklm.md', withTools(async (p) => {
  await p.route('**/api/notebook', answer({ client_id: 'demo', signed_in: true, waiting: false, problem: '', last_notebook: 'notebooks/1' }));
  await p.route('**/api/notebook/notebooks', answer([{ id: 'notebooks/1', name: 'Acme Retail' }]));
  await go(p, `/accounts/${acme.id}`, 1200);
  await p.getByRole('button', { name: 'NotebookLM' }).click();
  await p.locator('[role="dialog"] pre').first().waitFor();
  await settle(p, 800);
  await p.unroute('**/api/notebook'); await p.unroute('**/api/notebook/notebooks');
}), { element: '[role="dialog"]' });

// ---------------------------------------------------------------- Dark mode
await shot('home-dark', 'Home in dark mode', 'docs/features/workspace-layouts.md', (p) => go(p, '/home', 1800), { mode: 'dark' });
await shot('home-notes-dark', 'Notes workspace in dark mode', 'docs/features/workspace-layouts.md', (p) => go(p, noteUrl(acme, workshop), 1800), { mode: 'dark' });
await shot('account-page-dark', 'Account page in dark mode', 'docs/features/account-page.md', (p) => go(p, `/accounts/${acme.id}`, 1800), { mode: 'dark' });
await shot('today-dark', 'Today in dark mode', 'docs/features/today-and-notifications.md', (p) => go(p, '/today', 1800), { mode: 'dark' });
await shot('opportunities-dark', 'Opportunities in dark mode', 'docs/settings/opportunities-links.md', (p) => go(p, '/opportunities', 1800), { mode: 'dark' });

if (WITH_AI) {
  await shot('ai-summary', 'AI summary of a note (local model)', 'docs/features/ai-services.md', async (p) => {
    await go(p, noteUrl(acme, workshop), 1500);
    await p.getByRole('button', { name: /Generate summary/ }).first().click();
    await settle(p, 60000);
  });
}

await browser.close();
manifest.sort((a, b) => a.file.localeCompare(b.file));
if (!ONLY) writeFileSync(`${OUT}/manifest.json`, JSON.stringify({ generated: new Date().toISOString().slice(0, 10), viewport: '1440x900', deviceScaleFactor: 2, screenshots: manifest }, null, 1) + '\n');
console.log(`\n${manifest.length} screenshots${ONLY ? '' : ', manifest.json written'}.`);
if (failures.length) {
  console.log(`${failures.length} failed: ${failures.join(', ')}`);
  process.exit(1);
}
