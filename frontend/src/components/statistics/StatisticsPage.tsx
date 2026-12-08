/**
 * Statistics page (/statistics): the dashboard with the main navigation around it.
 * The same dashboard also lives in Settings > Statistics & Analytics.
 */
import TopNav from '../common/TopNav';
import { StatisticsDashboard } from './StatisticsDashboard';

export default function StatisticsPage() {
  return (
    <div className="min-h-screen bg-apple-gray-50 st-route">
      <TopNav />
      <main className="st-route-main max-w-7xl mx-auto px-6 py-6">
        <StatisticsDashboard />
      </main>
    </div>
  );
}
