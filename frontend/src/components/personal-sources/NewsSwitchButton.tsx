import { useState } from 'react';
import { setFeatureFlag } from '../../services/api/admin.api';
import AiBubbles from '../common/AiBubbles';
import { errorText } from './shared';
import { NEWS_FLAG } from './usePersonalSourcesEnabled';

/** Switches "News feeds for accounts" on where the news is missing; every open page hears about it. */
export default function NewsSwitchButton({ className }: { className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const switchOn = async () => {
    setBusy(true);
    setError('');
    try {
      await setFeatureFlag(NEWS_FLAG, true);
      window.dispatchEvent(new CustomEvent('feature-flags-changed'));
    } catch (e) {
      setError(errorText(e, 'Could not switch on the news feeds.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className={className} onClick={() => void switchOn()} disabled={busy}
        title="Downloads the public feeds set in My sources; nothing about your accounts is sent">
        {busy && <AiBubbles variant="dots" label="Switching on" />} Switch on news feeds
      </button>
      {error && <span className="text-sm text-error" role="alert">{error}</span>}
    </>
  );
}
