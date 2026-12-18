import { AlertTriangle } from 'lucide-react';
import { sameModel } from '../../../utils/models';
import BxSelect from '../../common/BxSelect';

/**
 * Model dropdown that never silently shows a different model: a saved model that is not
 * installed stays selected, marked "not installed", with a hint below.
 * `unchecked` (AI switched off, Ollama was not asked): the saved model is shown as it is, without the
 * "not installed" mark, and cannot be changed (there is no list to choose from).
 */
export function ModelSelect({ value, onChange, installed, unchecked = false, title }: {
  value: string;
  onChange: (m: string) => void;
  installed: string[];
  unchecked?: boolean;
  title?: string;
}) {
  const match = installed.find((m) => sameModel(m, value));
  const missing = !unchecked && !!value && !match;
  if (unchecked) {
    return (
      <BxSelect value={value} onChange={() => {}} disabled title={title}
        className="w-full px-3 py-2 text-sm border rounded-lg border-apple-gray-300">
        <option value={value}>{value || '—'}</option>
      </BxSelect>
    );
  }
  return (
    <>
      <BxSelect
        value={match ?? value}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 ${missing ? 'border-amber-400' : 'border-apple-gray-300'}`}
      >
        {missing && <option value={value}>{value} (not installed)</option>}
        {installed.map((model) => (<option key={model} value={model}>{model}</option>))}
      </BxSelect>
      {missing && (
        <p className="mt-1 flex items-center gap-1 text-xs text-amber-700">
          <AlertTriangle className="w-3 h-3" /> {value} is not installed. Pull it below or pick an installed model.
        </p>
      )}
    </>
  );
}
