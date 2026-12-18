/**
 * AI switched off: AI controls stay visible, greyed out, and lead to the switch.
 * ================================================================================
 * While the feature flag `ai` is off, `<html data-ai="off">` is set (useAiSwitchAttribute). Then:
 *  - the AI Bubbler and its entries (marked `data-ai-hide`) are hidden by CSS (globals.css);
 *  - every other AI control (marked `data-ai-control`, plus the model pills `.ai-model-pill` and the Send buttons
 *    `.ai-send`) is greyed out by CSS, gets `aria-disabled="true"` and a tooltip here, and a click, Enter or Space
 *    on it does not run the action: it opens Settings → AI at the card "AI on or off" (aiSwitchesLink).
 * One capture-phase listener per event type on the document does it for every control, so the components need
 * no code of their own. Elements inside `data-ai-exempt` (the switch card itself, Hide and fold in the header of the
 * AI summary tile) are never touched; a control that holds such a part gets no aria-disabled of its own.
 */
export const AI_CONTROL_SELECTOR = '[data-ai-control], .ai-model-pill, .ai-send';
export const AI_OFF_TITLE = 'AI is switched off — click to turn it on';
const SAVED_TITLE = 'data-ai-title';
const MARK = 'data-ai-off-marked';

/** The AI control an event target belongs to, or null (also for anything inside `data-ai-exempt`). */
export function aiControlOf(target: EventTarget | null): HTMLElement | null {
  if (!target || typeof (target as Element).closest !== 'function') return null;
  const el = target as Element;
  if (el.closest('[data-ai-exempt]') || el.closest('[data-ai-hide]')) return null;
  return el.closest<HTMLElement>(AI_CONTROL_SELECTOR);
}

function isTextField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName !== 'INPUT') return false;
  const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
  return !['button', 'submit', 'reset', 'checkbox', 'radio', 'image', 'range', 'color', 'file'].includes(type);
}

/** Keys that activate a control: Enter always, Space unless the focus is in a text field (there it types a space). */
export function isActivationKey(key: string, target: EventTarget | null): boolean {
  if (key === 'Enter') return true;
  if (key === ' ' || key === 'Spacebar') return !isTextField(target);
  return false;
}

/**
 * A disabled AI control under the point. A disabled button gets no click at all, so while AI is off the CSS lets
 * clicks pass through it (pointer-events: none) and the click lands on its parent; this finds it by its rectangle.
 */
export function disabledControlAt(root: ParentNode, x: number, y: number): HTMLElement | null {
  const found = root.querySelectorAll<HTMLElement>(
    '[data-ai-control]:disabled, .ai-model-pill:disabled, .ai-send:disabled',
  );
  for (const el of Array.from(found)) {
    if (!aiControlOf(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return el;
  }
  return null;
}

/** Marks (off = true) or unmarks every AI control below `root`: aria-disabled and the tooltip, original title kept. */
export function markAiControls(root: ParentNode, off: boolean): void {
  if (off) {
    root.querySelectorAll<HTMLElement>(AI_CONTROL_SELECTOR).forEach((el) => {
      if (!aiControlOf(el)) return;
      if (!el.hasAttribute(MARK)) {
        el.setAttribute(MARK, '');
        if (el.hasAttribute('title')) el.setAttribute(SAVED_TITLE, el.getAttribute('title') ?? '');
        if (el.hasAttribute('aria-disabled')) el.setAttribute('data-ai-aria', el.getAttribute('aria-disabled') ?? '');
      }
      // aria-disabled would also disable the exempt parts inside (Hide and fold of the AI summary tile) for screen
      // readers and tests; such a container keeps only the tooltip, its own AI buttons are marked one by one
      if (el.querySelector('[data-ai-exempt]')) { if (el.getAttribute('aria-disabled') === 'true' && !el.hasAttribute('data-ai-aria')) el.removeAttribute('aria-disabled'); }
      else if (el.getAttribute('aria-disabled') !== 'true') el.setAttribute('aria-disabled', 'true');
      if (el.getAttribute('title') !== AI_OFF_TITLE) el.setAttribute('title', AI_OFF_TITLE);
    });
    return;
  }
  root.querySelectorAll<HTMLElement>(`[${MARK}]`).forEach((el) => {
    el.removeAttribute(MARK);
    if (el.hasAttribute(SAVED_TITLE)) { el.setAttribute('title', el.getAttribute(SAVED_TITLE) ?? ''); el.removeAttribute(SAVED_TITLE); }
    else el.removeAttribute('title');
    if (el.hasAttribute('data-ai-aria')) { el.setAttribute('aria-disabled', el.getAttribute('data-ai-aria') ?? ''); el.removeAttribute('data-ai-aria'); }
    else el.removeAttribute('aria-disabled');
  });
}

/**
 * Installs the guard on a document while AI is off. `go` opens the switch (Settings → AI, card "AI on or off").
 * Returns the function that removes it again and restores the controls.
 */
export function installAiOffGuard(go: () => void, doc: Document = document): () => void {
  const isOff = () => doc.documentElement.dataset.ai === 'off';
  let last = 0;
  const redirect = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    const now = Date.now();
    if (now - last < 400) return; // Space: keydown and the click after it are one press
    last = now;
    go();
  };

  const onClick = (event: MouseEvent) => {
    if (!isOff()) return;
    if (aiControlOf(event.target) || (event.detail > 0 && disabledControlAt(doc, event.clientX, event.clientY))) redirect(event);
  };
  const onKey = (event: KeyboardEvent) => {
    if (!isOff() || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (isActivationKey(event.key, event.target) && aiControlOf(event.target)) redirect(event);
  };
  // Enter in a chat field submits its form, whose Send button is an AI control: open the switch instead
  const onSubmit = (event: Event) => {
    if (!isOff()) return;
    const form = event.target as HTMLFormElement | null;
    const submitter = (event as SubmitEvent).submitter ?? null;
    if (aiControlOf(submitter) || aiControlOf(form) || (form?.querySelector && Array.from(form.querySelectorAll('.ai-send')).some((b) => aiControlOf(b)))) redirect(event);
  };

  doc.addEventListener('click', onClick, true);
  doc.addEventListener('keydown', onKey, true);
  doc.addEventListener('submit', onSubmit, true);

  markAiControls(doc, true);
  const view = doc.defaultView;
  const Observer = view?.MutationObserver ?? (typeof MutationObserver !== 'undefined' ? MutationObserver : undefined);
  let pending = false;
  const observer = Observer ? new Observer(() => {
    if (pending) return;
    pending = true;
    // batch the marks of one render; the marks themselves change attributes the observer does not watch
    (view?.requestAnimationFrame ?? ((f: FrameRequestCallback) => setTimeout(f, 16)))(() => { pending = false; if (isOff()) markAiControls(doc, true); });
  }) : null;
  // new controls, and a title React writes again on a re-render
  observer?.observe(doc.body ?? doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['title'] });

  return () => {
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('keydown', onKey, true);
    doc.removeEventListener('submit', onSubmit, true);
    observer?.disconnect();
    markAiControls(doc, false);
  };
}
