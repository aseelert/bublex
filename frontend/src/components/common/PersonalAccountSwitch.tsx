import { Lock } from 'lucide-react';

interface Props {
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  id?: string;
}

/** "Personal account (private space)" switch with its one-line explanation. */
export default function PersonalAccountSwitch({ checked, onChange, disabled, id = 'personal-account-switch' }: Props) {
  return (
    <div className="personal-switch">
      <input id={id} type="checkbox" role="switch" className="mt-1" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <div>
        <label htmlFor={id}><Lock className="w-3.5 h-3.5" /> Personal account (private space)</label>
        <small>Left out of AI answers, search, reports and statistics across accounts, unless you switch "Include private" on.</small>
      </div>
    </div>
  );
}
