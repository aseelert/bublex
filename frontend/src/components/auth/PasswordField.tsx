import { useId, useState, type Ref } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface PasswordFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** "current-password" for the password you have, "new-password" for one you choose. */
  autoComplete: 'current-password' | 'new-password';
  autoFocus?: boolean;
  hint?: string;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  testId?: string;
}

/**
 * A password input with a show/hide button next to it. The value lives only in the caller's state:
 * it is never written to storage, the address or the console.
 */
export default function PasswordField({ label, value, onChange, autoComplete, autoFocus, hint, disabled, inputRef, testId }: PasswordFieldProps) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="bx-auth-field">
      <label htmlFor={id}>{label}</label>
      <div className="bx-pw">
        <input
          id={id}
          ref={inputRef}
          type={shown ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          data-autofocus={autoFocus ? '' : undefined}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          disabled={disabled}
          aria-describedby={hint ? `${id}-hint` : undefined}
          data-testid={testId}
        />
        <button type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} aria-pressed={shown} title={shown ? 'Hide' : 'Show'}>
          {shown ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}
