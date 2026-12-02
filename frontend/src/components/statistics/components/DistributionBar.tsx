interface DistributionBarProps {
  label: string;
  percentage: number;
  color: 'blue' | 'green' | 'gray' | 'purple';
  icon: React.ElementType;
}

export const DistributionBar: React.FC<DistributionBarProps> = ({ label, percentage, color, icon: Icon }) => {
  const colorClasses = {
    blue: 'bg-apple-blue-600',
    green: 'bg-success',
    gray: 'bg-apple-gray-600',
    purple: 'bg-techsales',
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-sm">
        <div className="flex items-center gap-2 text-apple-gray-700">
          <Icon className="w-4 h-4" />
          <span>{label}</span>
        </div>
        <span className="font-semibold text-apple-gray-900">{percentage.toFixed(1)}%</span>
      </div>
      <div className="w-full bg-apple-gray-100 rounded-full h-2.5">
        <div className={`${colorClasses[color]} h-2.5 rounded-full transition-all duration-300`} style={{ width: `${percentage}%` }} />
      </div>
    </div>
  );
};