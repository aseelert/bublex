/**
 * AccountMaskGuard: the app-wide safety net for "Mask account names"
 * =================================================================
 *
 * Mounted once in App. While masking is on it
 *   - loads the account names (the accounts API also reports every name it returns),
 *   - finds those names in all visible text (pages, dialogs, the assistant chat, AI answers,
 *     notifications) and paints them unreadable with a CSS Custom Highlight
 *     (`::highlight(account-mask)` in globals.css). Highlights do not change the DOM, so the
 *     React tree is never touched and turning masking off restores everything at once,
 *   - replaces names in tooltips (`title`) by their initials while the pointer is on them.
 *
 * Pages still mark the names they render themselves (ACCOUNT_NAME_CLASS, initials in charts
 * and drop-downs); this guard catches every place that is missed, including free text.
 */
import { useEffect } from 'react';
import {
  accountNamesVersion,
  buildAccountNameRegex,
  knownAccountNames,
  maskAccountNamesInText,
  onAccountNamesChange,
  useAccountMask,
} from '../../utils/account/accountMask';
import { getAccounts } from '../../services/api/accounts.api';
import { getUserPreferences } from '../../services/api/user-preferences.api';

const HIGHLIGHT = 'account-mask';
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'TEMPLATE']);

type HighlightRegistry = { set: (name: string, h: unknown) => void; delete: (name: string) => void };
const registry = (): HighlightRegistry | null =>
  (typeof CSS !== 'undefined' && (CSS as unknown as { highlights?: HighlightRegistry }).highlights) || null;
const HighlightCtor = (): (new (...ranges: Range[]) => unknown) | null =>
  (typeof window !== 'undefined' && (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight) || null;

function collectRanges(root: Node, re: RegExp): Range[] {
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
      return node.nodeValue && node.nodeValue.trim().length >= 2 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.nodeValue ?? '';
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const r = document.createRange();
      r.setStart(n, m.index);
      r.setEnd(n, m.index + m[0].length);
      ranges.push(r);
      if (m[0].length === 0) re.lastIndex += 1;
    }
  }
  return ranges;
}

/** Data attribute on form fields and options the guard masked (React never manages it). */
const MARK = 'data-acct-masked';

/**
 * Native drop-downs and text fields cannot be highlighted: an <option> shows the initials through
 * its `label` attribute, a field whose value holds a name is blurred by CSS (`[data-acct-masked]`).
 */
function maskFormControls(re: RegExp | null) {
  document.querySelectorAll<HTMLOptionElement>('option').forEach((opt) => {
    const text = opt.text || opt.value;
    re && (re.lastIndex = 0);
    if (opt.parentElement?.tagName === 'DATALIST') {
      // Suggestion lists: a disabled option is not offered, so names do not pop up while typing
      if (re && re.test(text)) { opt.disabled = true; opt.setAttribute(MARK, 'datalist'); }
      else if (opt.hasAttribute(MARK)) { opt.disabled = false; opt.removeAttribute(MARK); }
      return;
    }
    if (re && re.test(text)) {
      const safe = maskAccountNamesInText(text);
      if (opt.getAttribute('label') !== safe) opt.setAttribute('label', safe);
      opt.setAttribute(MARK, '');
    } else if (opt.hasAttribute(MARK)) {
      opt.removeAttribute('label');
      opt.removeAttribute(MARK);
    }
  });
  document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea').forEach((el) => {
    const type = (el as HTMLInputElement).type;
    if (el.tagName === 'INPUT' && type && !['text', 'search', ''].includes(type)) return;
    re && (re.lastIndex = 0);
    const hit = !!re && !!el.value && re.test(el.value);
    if (hit) el.setAttribute(MARK, '');
    else if (el.hasAttribute(MARK)) el.removeAttribute(MARK);
  });
}

/** Original placeholder of a field whose placeholder names an account (shown as initials meanwhile). */
const PLACEHOLDER = 'data-acct-placeholder';

function maskPlaceholders(re: RegExp | null) {
  document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[placeholder]').forEach((el) => {
    const current = el.getAttribute('placeholder') ?? '';
    const stored = el.getAttribute(PLACEHOLDER);
    if (stored !== null && current === maskAccountNamesInText(stored)) return; // still ours
    if (stored !== null) el.removeAttribute(PLACEHOLDER); // the page set a new placeholder since
    re && (re.lastIndex = 0);
    if (re && re.test(current)) {
      el.setAttribute(PLACEHOLDER, current);
      el.setAttribute('placeholder', maskAccountNamesInText(current));
    }
  });
}

function unmaskFormControls() {
  document.querySelectorAll(`[${PLACEHOLDER}]`).forEach((el) => {
    const stored = el.getAttribute(PLACEHOLDER) ?? '';
    el.setAttribute('placeholder', stored);
    el.removeAttribute(PLACEHOLDER);
  });
  document.querySelectorAll(`[${MARK}]`).forEach((el) => {
    if (el.getAttribute(MARK) === 'datalist') (el as HTMLOptionElement).disabled = false;
    else if (el.tagName === 'OPTION') el.removeAttribute('label');
    el.removeAttribute(MARK);
  });
}

export default function AccountMaskGuard() {
  const masked = useAccountMask();

  // Learn the saved preference once at start (the API client then keeps the switch in step)
  useEffect(() => {
    getUserPreferences().catch(() => undefined);
  }, []);

  // Highlight every known account name in visible text
  useEffect(() => {
    const reg = registry();
    const Ctor = HighlightCtor();
    if (!masked) {
      reg?.delete(HIGHLIGHT);
      unmaskFormControls();
      return;
    }
    // Make sure every name is known (also refreshes after accounts were added or renamed)
    getAccounts().catch(() => undefined);

    let re = buildAccountNameRegex(knownAccountNames());
    let version = accountNamesVersion();
    let timer: number | undefined;
    const paint = () => {
      timer = undefined;
      if (version !== accountNamesVersion()) {
        version = accountNamesVersion();
        re = buildAccountNameRegex(knownAccountNames());
      }
      maskFormControls(re);
      maskPlaceholders(re);
      if (!reg || !Ctor) return; // browser without CSS highlights: marked elements still blur
      if (!re) {
        reg.delete(HIGHLIGHT);
        return;
      }
      reg.set(HIGHLIGHT, new Ctor(...collectRanges(document.body, re)));
    };
    const schedule = () => {
      if (timer === undefined) timer = window.setTimeout(paint, 120);
    };
    paint();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    const offNames = onAccountNamesChange(schedule);
    // Typing and picking change field values without a DOM mutation
    document.addEventListener('input', schedule, true);
    document.addEventListener('change', schedule, true);
    return () => {
      observer.disconnect();
      offNames();
      document.removeEventListener('input', schedule, true);
      document.removeEventListener('change', schedule, true);
      if (timer !== undefined) window.clearTimeout(timer);
      reg?.delete(HIGHLIGHT);
      unmaskFormControls();
    };
  }, [masked]);

  // Tooltips: show initials instead of names while the pointer is on the element
  useEffect(() => {
    if (!masked) return;
    const original = new Map<Element, string>();
    const over = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.('[title]');
      if (!el || original.has(el)) return;
      const title = el.getAttribute('title') ?? '';
      const safe = maskAccountNamesInText(title);
      if (safe !== title) {
        original.set(el, title);
        el.setAttribute('title', safe);
      }
    };
    const out = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.('[title]');
      if (!el || !original.has(el)) return;
      // Restore only if React did not set a new title in the meantime
      if (el.getAttribute('title') === maskAccountNamesInText(original.get(el) ?? '')) el.setAttribute('title', original.get(el) ?? '');
      original.delete(el);
    };
    document.addEventListener('mouseover', over, true);
    document.addEventListener('focusin', over, true);
    document.addEventListener('mouseout', out, true);
    document.addEventListener('focusout', out, true);
    return () => {
      document.removeEventListener('mouseover', over, true);
      document.removeEventListener('focusin', over, true);
      document.removeEventListener('mouseout', out, true);
      document.removeEventListener('focusout', out, true);
      original.forEach((title, el) => el.setAttribute('title', title));
    };
  }, [masked]);

  return null;
}
