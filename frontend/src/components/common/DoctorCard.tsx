import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, RefreshCw } from 'lucide-react';
import { getDoctor, type DoctorReport, type DoctorStatus } from '../../services/api';
import AiBubbles from './AiBubbles';

const ICON: Record<DoctorStatus, typeof CheckCircle2> = { ok: CheckCircle2, warning: AlertTriangle, error: XCircle };
const SUMMARY: Record<DoctorStatus, string> = {
  ok: 'Everything checks out.',
  warning: 'Worth a look: see the amber lines.',
  error: 'Something needs fixing: see the red lines.',
};

/** Compact result of the doctor (same checks as `./scripts/bublex.sh doctor`), one line per check. */
export default function DoctorCard() {
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setReport(await getDoctor());
    } catch {
      setError('The check could not run. Is the backend running?');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!report) {
    return error ? <p className="bx-doctor-error">{error}</p> : <AiBubbles variant="field" label="Checking this installation…" />;
  }
  return (
    <div className="bx-doctor" data-testid="doctor-card">
      <div className={`bx-doctor-summary is-${report.overall}`}>
        <span>{SUMMARY[report.overall]}</span>
        <button type="button" onClick={load} disabled={busy} aria-label="Run the check again" title="Run the check again">
          {busy ? <AiBubbles variant="dots" label="Checking" /> : <RefreshCw />}
        </button>
      </div>
      <ul className="bx-doctor-list">
        {report.checks.map((check) => {
          const Icon = ICON[check.status];
          return (
            <li key={check.id} className={`is-${check.status}`} data-testid={`doctor-${check.id}`}>
              <Icon aria-hidden="true" />
              <b>{check.label}</b>
              <span title={check.detail}>{check.detail}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
