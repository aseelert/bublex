import { TrendingUp } from 'lucide-react';

interface MetricCardProps {
  title: string;
  value: number;
  subtitle?: string;
  icon: React.ElementType;
  color: 'blue' | 'green' | 'purple' | 'orange';
  trend?: 'up' | 'down';
  isDecimal?: boolean;
}

export const MetricCard: React.FC<MetricCardProps> = ({ title, value, subtitle, icon: Icon, color, trend, isDecimal }) => {
  const colorClasses = {
    blue: 'bg-primary-light text-primary',
    green: 'bg-success-light text-success',
    purple: 'bg-techsales-light text-techsales',
    orange: 'bg-warning-light text-warning',
  };

  return (
    <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
      <div className="flex items-start justify-between mb-3">
        <div className={`p-2 rounded-lg ${colorClasses[color]}`}>
          <Icon className="w-5 h-5" />
        </div>
        {trend && <TrendingUp className={`w-4 h-4 ${trend === 'up' ? 'text-success' : 'text-error rotate-180'}`} />}
      </div>
      <div className="text-3xl font-bold text-apple-gray-900 mb-1">{isDecimal ? value.toFixed(1) : value}</div>
      <div className="text-sm font-medium text-apple-gray-700">{title}</div>
      {subtitle && <div className="text-xs text-apple-gray-500 mt-1">{subtitle}</div>}
    </div>
  );
};