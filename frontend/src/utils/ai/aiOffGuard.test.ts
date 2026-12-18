import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_OFF_TITLE, aiControlOf, disabledControlAt, installAiOffGuard, isActivationKey, markAiControls } from './aiOffGuard';

const html = `
  <div id="note">
    <button id="summary" data-ai-control title="Generate summary">Summary</button>
    <button id="pill" class="ai-model-pill" aria-expanded="false"><span id="pill-text">Ollama · llama</span></button>
    <form id="chat"><input id="q" type="text" /><button id="send" type="submit" class="ai-send" disabled>Send</button></form>
    <section id="tile" data-ai-control><p id="tile-text">AI summary</p><input id="tile-input" /></section>
    <button id="plain">Save</button>
    <aside id="bubbler" data-ai-hide><button id="bubbler-pill" class="ai-model-pill">model</button></aside>
    <div data-ai-exempt><button id="switch" data-ai-control>AI</button></div>
  </div>`;

const $ = (id: string) => document.getElementById(id)!;

describe('which elements are AI controls', () => {
  beforeEach(() => { document.body.innerHTML = html; });
  it('finds the control of a click target, also from an inner element', () => {
    expect(aiControlOf($('summary'))?.id).toBe('summary');
    expect(aiControlOf($('pill-text'))?.id).toBe('pill');
    expect(aiControlOf($('tile-text'))?.id).toBe('tile');
    expect(aiControlOf($('send'))?.id).toBe('send');
  });
  it('leaves other controls, the hidden Bubbler and the switch card alone', () => {
    expect(aiControlOf($('plain'))).toBeNull();
    expect(aiControlOf($('bubbler-pill'))).toBeNull();
    expect(aiControlOf($('switch'))).toBeNull();
    expect(aiControlOf(null)).toBeNull();
  });
});

describe('activation keys', () => {
  beforeEach(() => { document.body.innerHTML = html; });
  it('Enter always, Space only outside text fields', () => {
    expect(isActivationKey('Enter', $('summary'))).toBe(true);
    expect(isActivationKey(' ', $('summary'))).toBe(true);
    expect(isActivationKey('Enter', $('tile-input'))).toBe(true);
    expect(isActivationKey(' ', $('tile-input'))).toBe(false);
    expect(isActivationKey('a', $('summary'))).toBe(false);
    expect(isActivationKey('Tab', $('summary'))).toBe(false);
  });
});

describe('marking the controls', () => {
  beforeEach(() => { document.body.innerHTML = html; });
  it('sets aria-disabled and the tooltip, and restores both', () => {
    markAiControls(document, true);
    expect($('summary').getAttribute('aria-disabled')).toBe('true');
    expect($('summary').getAttribute('title')).toBe(AI_OFF_TITLE);
    expect($('pill').getAttribute('title')).toBe(AI_OFF_TITLE);
    expect($('plain').hasAttribute('aria-disabled')).toBe(false);
    expect($('switch').hasAttribute('aria-disabled')).toBe(false);
    markAiControls(document, true); // twice: the original title is kept
    markAiControls(document, false);
    expect($('summary').getAttribute('title')).toBe('Generate summary');
    expect($('summary').hasAttribute('aria-disabled')).toBe(false);
    expect($('pill').hasAttribute('title')).toBe(false);
  });
});

describe('the guard while AI is off', () => {
  let go: ReturnType<typeof vi.fn>;
  let remove: () => void;
  let ran: string[];
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = html;
    document.documentElement.dataset.ai = 'off';
    ran = [];
    for (const id of ['summary', 'pill', 'plain', 'switch', 'tile']) $(id).addEventListener('click', () => ran.push(id));
    $('chat').addEventListener('submit', (e) => { e.preventDefault(); ran.push('chat'); });
    go = vi.fn();
    remove = installAiOffGuard(go);
  });
  afterEach(() => { remove(); delete document.documentElement.dataset.ai; vi.useRealTimers(); });

  const click = (id: string) => $(id).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  const key = (id: string, k: string) => $(id).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

  it('a click on an AI control opens the switch and does not run the action', () => {
    click('summary');
    expect(go).toHaveBeenCalledTimes(1);
    expect(ran).toEqual([]);
    vi.advanceTimersByTime(500);
    click('tile-text');
    expect(go).toHaveBeenCalledTimes(2);
    expect(ran).toEqual([]);
  });
  it('a model pill too', () => {
    click('pill-text');
    expect(go).toHaveBeenCalledTimes(1);
    expect(ran).toEqual([]);
  });
  it('Enter and Space on a control do the same, once per press', () => {
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    $('summary').dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(go).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(500);
    key('summary', ' ');
    click('summary'); // the click a Space press makes on keyup
    expect(go).toHaveBeenCalledTimes(2);
    expect(ran).toEqual([]);
  });
  it('Enter in a chat field whose Send is an AI control does not send', () => {
    const submit = new Event('submit', { bubbles: true, cancelable: true });
    $('chat').dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(true);
    expect(go).toHaveBeenCalledTimes(1);
    expect(ran).toEqual([]);
  });
  it('other buttons and the switch card work as before', () => {
    click('plain');
    click('switch');
    key('plain', 'Enter');
    expect(go).not.toHaveBeenCalled();
    expect(ran).toEqual(['plain', 'switch']);
  });
  it('does nothing once AI is on again (attribute) and after removal', () => {
    document.documentElement.dataset.ai = 'on';
    click('summary');
    expect(go).not.toHaveBeenCalled();
    document.documentElement.dataset.ai = 'off';
    remove();
    remove = () => undefined;
    click('summary');
    expect(go).not.toHaveBeenCalled();
    expect(ran).toEqual(['summary', 'summary']);
    expect($('summary').getAttribute('title')).toBe('Generate summary');
  });
  it('marks the controls while installed', () => {
    expect($('summary').getAttribute('aria-disabled')).toBe('true');
  });
});

describe('a disabled control under the pointer', () => {
  beforeEach(() => { document.body.innerHTML = html; });
  it('is found by its rectangle', () => {
    const send = $('send');
    send.getBoundingClientRect = () => ({ left: 10, right: 42, top: 10, bottom: 42, width: 32, height: 32, x: 10, y: 10, toJSON: () => ({}) });
    expect(disabledControlAt(document, 20, 20)?.id).toBe('send');
    expect(disabledControlAt(document, 100, 100)).toBeNull();
  });
});

describe('a greyed tile with parts that keep working (Hide and fold of the AI summary tile)', () => {
  let go: ReturnType<typeof vi.fn>;
  let remove: () => void;
  beforeEach(() => {
    document.body.innerHTML = `<section id="ai-tile" data-ai-control><span data-ai-exempt><button id="hide">Hide</button></span>
      <button id="gen" data-ai-control>Generate</button><p id="body">No summary yet</p></section>`;
    document.documentElement.dataset.ai = 'off';
    go = vi.fn();
    remove = installAiOffGuard(go);
  });
  afterEach(() => { remove(); delete document.documentElement.dataset.ai; });

  it('the exempt part runs and is not disabled; the rest still opens the switch', () => {
    const ran: string[] = [];
    $('hide').addEventListener('click', () => ran.push('hide'));
    $('hide').click();
    expect(ran).toEqual(['hide']);
    expect(go).not.toHaveBeenCalled();
    expect($('ai-tile').hasAttribute('aria-disabled')).toBe(false);
    expect($('ai-tile').getAttribute('title')).toBe(AI_OFF_TITLE);
    expect($('gen').getAttribute('aria-disabled')).toBe('true');
    $('body').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(go).toHaveBeenCalledTimes(1);
  });
});
