import { useEffect, useState, type ReactNode } from 'react';
import { inputClass } from './shared';

/**
 * A list edited as text, one item per line. The raw text stays local while typing and is parsed into the
 * config only on blur, so a half-typed line is not dropped or rewritten under the cursor.
 */
export default function LinesField({ label, hint, rows, value, onCommit, warnings = [], placeholder }: {
  label: string; hint?: ReactNode; rows: number; value: string; onCommit: (text: string) => void; warnings?: string[]; placeholder?: string;
}) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  return (
    <label className="block">
      <span className="block text-sm font-medium text-apple-gray-700 mb-1">{label}</span>
      <textarea className={`${inputClass} font-mono`} rows={rows} spellCheck={false} value={text} placeholder={placeholder}
        onChange={(e) => setText(e.target.value)} onBlur={() => { if (text !== value) onCommit(text); }} />
      {warnings.map((w) => <span key={w} className="block mt-1 text-xs text-amber-700">{w}</span>)}
      {hint && <span className="block mt-1 text-xs text-apple-gray-500">{hint}</span>}
    </label>
  );
}
