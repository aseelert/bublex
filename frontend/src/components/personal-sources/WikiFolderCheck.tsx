import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, FolderSearch } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import { getWikiCheck, type WikiCheck } from '../../services/api';
import { errorText, plural, wikiHref } from './shared';

/** How many of the links lead to a page, as "1,197 of 1,502 (80 %)". */
export function linksFound(links: WikiCheck['links']): string {
  if (!links.total) return 'no links';
  return `${links.found.toLocaleString('en-US')} of ${links.total.toLocaleString('en-US')} (${Math.floor((links.found / links.total) * 100)} %)`;
}

const EXAMPLE_KNOWLEDGE = `Knowledge/
  index.md
  products/
    Stream Hub.md    type: product
  features/
    Lineage.md       type: feature
  answers/
    A 1 Cost.md      type: answer`;

const EXAMPLE_CUSTOMERS = `Notes/
  Customers/
    Acme Retail/
      Acme Retail.md  type: account
      2026-09-30 Workshop.md
  People/
    Priya Nair.md     type: person
                      account: Acme Retail
  Next actions.md     1. Call [[Priya Nair]].`;

const LINK_FORMS: [string, string][] = [
  ['[[Lineage]]', 'the page name'],
  ['[[features/Lineage]]', 'with its folder'],
  ['[[Lineage#Limits|the limits]]', 'a part of a page, with your own words'],
  ['[the limits](features/lineage.md)', 'an ordinary markdown link'],
];

const chip = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-apple-gray-100 text-apple-gray-700';
const fold = 'inline-flex items-center gap-1.5 text-sm font-medium text-apple-gray-700';
const pre = 'mt-1 p-3 rounded-lg bg-apple-gray-50 border border-apple-gray-200 text-xs leading-5 text-apple-gray-800 overflow-x-auto';

/** One number of the check with its label. */
function Tile({ value, label }: { value: string; label: string }) {
  return (
    <div className="px-3 py-2 rounded-lg bg-apple-gray-50 border border-apple-gray-200 min-w-0">
      <div className="text-base font-semibold text-apple-gray-900 truncate" title={value}>{value}</div>
      <div className="text-xs text-apple-gray-500">{label}</div>
    </div>
  );
}

/** What a wiki folder looks like: two example folders, the link forms and the properties Bublex reads. */
export function WikiFolderExample() {
  return (
    <div id="wiki-example" className="mt-3 space-y-3 text-sm text-apple-gray-700" data-testid="wiki-example">
      <p>
        A wiki is a folder of markdown files (<code>.md</code>). It does not matter what wrote them: Obsidian, MkDocs, a GitHub wiki,
        an AI assistant or a plain text editor. Bublex only reads the folder and never changes a file.
      </p>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="min-w-0">
          <div className="font-medium text-apple-gray-900">A knowledge wiki</div>
          <p className="text-xs text-apple-gray-500">Products, features, answers. No account pages: every page is used for every account.</p>
          <pre className={pre}>{EXAMPLE_KNOWLEDGE}</pre>
        </div>
        <div className="min-w-0">
          <div className="font-medium text-apple-gray-900">A customer wiki</div>
          <p className="text-xs text-apple-gray-500">Account and people pages are matched to your accounts by name.</p>
          <pre className={pre}>{EXAMPLE_CUSTOMERS}</pre>
        </div>
      </div>
      <div>
        <div className="font-medium text-apple-gray-900">Links that work</div>
        <ul className="mt-1 space-y-1">
          {LINK_FORMS.map(([form, what]) => (
            <li key={form} className="flex flex-wrap items-baseline gap-x-2"><code className="text-xs">{form}</code><span className="text-xs text-apple-gray-500">{what}</span></li>
          ))}
        </ul>
      </div>
      <ul className="list-disc pl-5 space-y-1 text-xs text-apple-gray-600">
        <li><span className="font-medium text-apple-gray-800">Title:</span> the first <code># heading</code>, else the file name.</li>
        <li><span className="font-medium text-apple-gray-800">Properties</span> between two <code>---</code> lines at the top: <code>type:</code> (account, person, product, feature, …) and <code>account:</code> (the account a page belongs to). Other properties are left alone.</li>
        <li><span className="font-medium text-apple-gray-800">Without properties:</span> a page in a folder called Accounts, Customers, Clients or Companies is an account page; in People or Contacts a person page.</li>
        <li><span className="font-medium text-apple-gray-800">Same file name twice</span> (an <code>index.md</code> in every folder) is fine: both pages are read.</li>
        <li><span className="font-medium text-apple-gray-800">Left out:</span> hidden folders such as <code>.obsidian</code> and <code>.git</code>, and files that are not <code>.md</code>.</li>
      </ul>
    </div>
  );
}

/** The result of the folder check: numbers, what they mean, and the details behind a fold. */
export function WikiCheckReport({ report }: { report: WikiCheck }) {
  const [details, setDetails] = useState(false);
  if (!report.found) return <p className="mt-3 text-sm text-apple-gray-600" data-testid="wiki-check-empty">{report.reason ?? 'Nothing was read.'}</p>;
  const { links } = report;
  return (
    <div className="mt-3" data-testid="wiki-check-report">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Tile value={report.pages.toLocaleString('en-US')} label={report.pages === 1 ? 'page read' : 'pages read'} />
        <Tile value={linksFound(links)} label="links lead to a page" />
        <Tile value={String(report.account_pages)} label={report.account_pages === 1 ? 'account page' : 'account pages'} />
        <Tile value={report.for_every_account.toLocaleString('en-US')} label="pages for every account" />
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {report.folders.map((f) => (
          <span key={`${f.name}-${f.extra}`} className={chip} title={f.kind === 'knowledge' ? 'No account or people pages: all its pages can be used for every account' : 'Has account or people pages'}>
            {f.name} · {f.kind === 'knowledge' ? 'knowledge folder' : 'customer folder'} · {plural(f.pages, 'page')}
          </span>
        ))}
      </div>
      <ul className="mt-3 list-disc pl-5 space-y-1 text-sm text-apple-gray-700">
        {report.notes.map((n) => <li key={n}>{n}</li>)}
      </ul>
      <button type="button" className={`mt-3 ${fold}`} onClick={() => setDetails(!details)} aria-expanded={details} aria-controls="wiki-check-details">
        {details ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />} Details: page types, links without a page, properties
      </button>
      {details && (
        <div id="wiki-check-details" className="mt-2 space-y-3 text-sm">
          <div>
            <div className="text-xs font-medium text-apple-gray-500 mb-1">Page types</div>
            <div className="flex flex-wrap gap-1.5">{report.types.map((t) => <span key={t.type} className={chip}>{t.type} · {t.pages}</span>)}</div>
          </div>
          {links.examples.length > 0 && (
            <div>
              <div className="text-xs font-medium text-apple-gray-500 mb-1">Links without a page ({links.missing})</div>
              <ul className="space-y-1">
                {links.examples.map((e) => (
                  <li key={`${e.page}-${e.link}`} className="text-xs text-apple-gray-700 break-words">
                    <code>{e.link}</code>{e.times > 1 ? ` (${e.times} times)` : ''}, first on <Link className="text-primary underline" to={wikiHref(e.page)}>{e.page_title}</Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {report.same_name.examples.length > 0 && (
            <div>
              <div className="text-xs font-medium text-apple-gray-500 mb-1">File names used more than once</div>
              <ul className="space-y-1">
                {report.same_name.examples.map((e) => <li key={e.name} className="text-xs text-apple-gray-700 break-words"><code>{e.name}.md</code>: {e.pages.join(' · ')}</li>)}
              </ul>
            </div>
          )}
          {report.unread.length > 0 && (
            <div className="text-xs text-apple-gray-700 break-words">Left out ({report.unread_count}): {report.unread.join(', ')}</div>
          )}
          {report.properties.length > 0 && (
            <div>
              <div className="text-xs font-medium text-apple-gray-500 mb-1">Properties on the pages (those Bublex reads are marked)</div>
              <div className="flex flex-wrap gap-1.5">
                {report.properties.map((p) => (
                  <span key={p.name} className={`${chip} ${p.used ? 'ring-1 ring-green-600 text-green-800' : ''}`}>{p.name} · {p.pages}{p.used ? ' · read' : ''}</span>
                ))}
              </div>
            </div>
          )}
          {links.files > 0 && <div className="text-xs text-apple-gray-500">{plural(links.files, 'link')} to pictures and other files are shown by name.</div>}
        </div>
      )}
    </div>
  );
}

/**
 * Under the wiki folders in Settings → My sources: what a wiki folder looks like (an example), and the folder check.
 * The check runs by itself when a folder is chosen or changed (`paths`), not while that change is still being saved.
 */
export default function WikiFolderCheck({ paths, saving, buttonClass }: { paths: string; saving: boolean; buttonClass: string }) {
  const [report, setReport] = useState<WikiCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [example, setExample] = useState<boolean | null>(null); // null: open only while no folder is chosen
  const run = useRef(0);

  const check = useCallback(async () => {
    const mine = ++run.current;
    setBusy(true);
    setError('');
    try {
      const r = await getWikiCheck();
      if (mine === run.current) setReport(r);
    } catch (e) {
      if (mine === run.current) { setReport(null); setError(errorText(e, 'Could not read the wiki folder.')); }
    } finally {
      if (mine === run.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (saving) return;
    if (!paths) { run.current += 1; setReport(null); setBusy(false); return; }
    const t = window.setTimeout(() => void check(), 300);
    return () => window.clearTimeout(t);
  }, [paths, saving, check]);

  // Without a folder the example explains what to choose, so it starts open.
  const showExample = example ?? (!paths && !report);
  return (
    <div className="mt-4 pt-4 border-t border-apple-gray-200">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" className={buttonClass} onClick={() => void check()} disabled={busy || !paths} title={paths ? 'Read the folder again and show what Bublex finds' : 'Choose a wiki folder first'}>
          <FolderSearch className="w-4 h-4" /> {busy ? 'Checking…' : 'Check folder'}
        </button>
        <button type="button" className={fold} onClick={() => setExample(!showExample)} aria-expanded={showExample} aria-controls="wiki-example">
          {showExample ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />} What a wiki folder looks like
        </button>
      </div>
      <p className="mt-2 text-xs text-apple-gray-500">The check reads the folder and shows what Bublex finds. It writes nothing, here or in the folder.</p>
      {showExample && <WikiFolderExample />}
      {busy && !report && <div className="mt-3"><AiBubbles variant="field" label="Reading the wiki folder…" /></div>}
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
      {report && <WikiCheckReport report={report} />}
    </div>
  );
}
