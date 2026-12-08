/**
 * Trending: which tags, products and accounts moved most (recent window against the window before), and a
 * sensitive-notes area (counts only). Data: GET /statistics/insights (section trending, sensitive).
 */
import React from 'react';
import { useNavigate } from 'react-router-dom';
import AiBubbles from '../../common/AiBubbles';
import type { InsightTrendRow, StatisticsInsights } from '../../../services/api/statistics.api';
import { TrendList } from '../insights/TrendList';
import { SensitivePanel } from '../insights/SensitivePanel';

interface Props {
  insights: StatisticsInsights | null;
  loading: boolean;
  error: string | null;
  windowDays: number;
  onWindow: (d: number) => void;
}

const WINDOWS = [7, 30, 90];

export const TrendingTab: React.FC<Props> = ({ insights, loading, error, windowDays, onWindow }) => {
  const navigate = useNavigate();
  if (loading && !insights) return <div className="flex items-center justify-center h-64"><AiBubbles variant="field" label="Finding what is trending" /></div>;
  if (error && !insights) return <p className="si-empty" role="alert">{error}</p>;
  const t = insights?.trending;
  if (!insights || !t) return null;
  const openAccount = (r: InsightTrendRow) => { if (r.account_id) navigate(`/?account=${r.account_id}`); };
  return (
    <div className="si-stack">
      <div className="si-bar">
        <p className="si-lede">What moved in the last <b>{windowDays} days</b> compared with the {windowDays} days before.</p>
        <div className="si-seg" role="group" aria-label="Window">
          {WINDOWS.map((d) => <button key={d} type="button" className={windowDays === d ? 'is-on' : ''} aria-pressed={windowDays === d} onClick={() => onWindow(d)}>{d} days</button>)}
        </div>
      </div>
      <div className="si-two">
        <TrendList title="Trending accounts" hint="Notes plus activities created." rows={t.accounts} windowDays={windowDays} accounts onOpen={openAccount} empty="No account activity in this window." />
        <TrendList title="Trending products" hint="Product names from Settings, Product highlights." rows={t.products} windowDays={windowDays} empty="No product was mentioned in this window." locked />
      </div>
      <div className="si-two">
        <TrendList title="Trending tags" hint="Tags put on notes." rows={t.tags} windowDays={windowDays} empty="No tags were used in this window." locked />
        {insights.sensitive && <SensitivePanel s={insights.sensitive} windowDays={windowDays} />}
      </div>
    </div>
  );
};
