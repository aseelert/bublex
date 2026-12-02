interface ActivityMetricProps {
  icon: React.ElementType;
  label: string;
  value: number;
  total: number;
  color: 'blue' | 'green' | 'gray' | 'purple';
}

export const ActivityMetric: React.FC<ActivityMetricProps> = ({ icon: Icon, label, value, total, color }) => {
  const percentage = total > 0 ? ((value / total) * 100).toFixed(1) : '0.0';
  const colorClasses = {
    blue: 'bg-apple-blue-50 text-apple-blue-700 border-apple-blue-200',
    green: 'bg-success-light text-success-dark border-success',
    gray: 'bg-apple-gray-100 text-apple-gray-700 border-apple-gray-300',
    purple: 'bg-techsales-light text-techsales-dark border-techsales',
  };

  return (
    <div className={`rounded-lg border-2 p-4 ${colorClasses[color]}`}>
      <div className="flex items-center gap-3 mb-2">
        <Icon className="w-5 h-5" />
        <span className="text-sm font-semibold">{label}</span>
      </div>
      <div className="text-3xl font-bold mb-1">{value}</div>
      <div className="text-xs opacity-75">{percentage}% of total activities</div>
    </div>
  );
};