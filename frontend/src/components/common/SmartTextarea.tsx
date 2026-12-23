/**
 * SmartTextarea
 * =============
 * Drop-in <textarea> for markdown writing fields: Tab indent/outdent, list
 * continuation, Cmd/Ctrl+B/I/K, URL-paste-as-link, Cmd/Ctrl+Enter to save and
 * auto-grow height. See hooks/useEditorKeybindings for the full key map.
 *
 * It stays a controlled <textarea>: pass value/onChange as usual. Own
 * onKeyDown/onPaste/onBlur handlers run first and can preventDefault to opt
 * out of a key. Image paste is untouched (clipboards with images are skipped).
 */
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { TextareaHTMLAttributes } from 'react';
import { useEditorKeybindings } from '../../hooks/useEditorKeybindings';

export interface SmartTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Cmd/Ctrl+Enter handler; omit if the field has no save action. */
  onSave?: () => void;
  /** Grow with the content (the CSS max-height still caps it). Default true. */
  autoGrow?: boolean;
  /** Show the one-line key hint while the field is focused. Default true. */
  showHint?: boolean;
}

/** One-line key hint; also used under the rich-text editor. */
export function EditorHint({ released, text, className = '' }: { released?: boolean; text?: string; className?: string }) {
  return (
    <p className={`mt-1 text-[11px] text-apple-gray-500 ${className}`} role="note">
      {released
        ? 'Tab now moves focus. Press any key to indent again.'
        : text ?? 'Tab indents · Esc then Tab leaves the field · Cmd/Ctrl+B bold, I italic, K link'}
    </p>
  );
}

let pressed = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { pressed = true; }, true);
  for (const end of ['pointerup', 'pointercancel']) window.addEventListener(end, () => { pressed = false; }, true);
}

/** Runs `then` now, or after the click that is under way: the page must not move while a button is pressed (#189). */
function whenReleased(then: () => void) {
  if (!pressed) { then(); return; }
  const done = () => {
    window.removeEventListener('pointerup', done);
    window.removeEventListener('pointercancel', done);
    setTimeout(then, 0);
  };
  window.addEventListener('pointerup', done);
  window.addEventListener('pointercancel', done);
}

const SmartTextarea = forwardRef<HTMLTextAreaElement, SmartTextareaProps>(function SmartTextarea(
  { onSave, autoGrow = true, showHint = true, onKeyDown, onPaste, onBlur, onFocus, value, ...rest },
  ref,
) {
  const innerRef = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => innerRef.current as HTMLTextAreaElement);
  const [focused, setFocused] = useState(false);
  const { handlers, released } = useEditorKeybindings({ onSave });

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!autoGrow || !el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
  }, [value, autoGrow]);

  return (
    <>
      <textarea
        {...rest}
        ref={innerRef}
        value={value}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          handlers.onKeyDown(e);
        }}
        onPaste={(e) => {
          onPaste?.(e);
          handlers.onPaste(e);
        }}
        onBlur={(e) => {
          whenReleased(() => { if (document.activeElement !== innerRef.current) setFocused(false); });
          handlers.onBlur();
          onBlur?.(e);
        }}
      />
      {showHint && focused && <EditorHint released={released} />}
    </>
  );
});

export default SmartTextarea;
