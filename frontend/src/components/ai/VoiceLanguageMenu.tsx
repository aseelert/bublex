import { Globe } from 'lucide-react';
import BxSelect from '../common/BxSelect';

const LANGUAGES = [
  { value: '', label: 'Auto-detect' },
  { value: 'de', label: 'German' },
  { value: 'en', label: 'English' },
];

export default function VoiceLanguageMenu({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const selected = LANGUAGES.find((language) => language.value === value) ?? LANGUAGES[0];
  return (
    <BxSelect
      value={selected.value}
      onChange={(event) => onChange(event.target.value)}
      aria-label="Spoken language"
      title={`Spoken language (${selected.label})`}
      className="bx-voice-lang"
      triggerIcon={<Globe className="h-4 w-4" aria-hidden="true" />}
    >
      {LANGUAGES.map((language) => <option key={language.value} value={language.value}>{language.label}</option>)}
    </BxSelect>
  );
}
