interface ActionItemStatusProps {
  icon: React.ElementType;
  label: string;
  value: number;
  total: number;
  color: 'red' | 'yellow' | 'green';
}

export const ActionItemStatus: React.FC<ActionItemStatusProps> = ({ icon: Icon, label, value, total, color }) => {
  const percentage = total > 0 ? ((value / total) * 100).toFixed(1) : '0.0';
  const colorClasses = {
    red: 'bg-error-light text-error-dark border-error',
    yellow: 'bg-warning-light text-yellow-700 border-yellow-200',
    green: 'bg-success-light text-success-dark border-success',
  };

  return (
    <div className={`rounded-lg border-2 p-4 ${colorClasses[color]}`}>
      <div className="flex items-center gap-3 mb-2">
        <Icon className="w-5 h-5" />
        <span className="text-sm font-semibold">{label}</span>
      </div>
      <div className="text-3xl font-bold mb-1">{value}</div>
      <div className="text-xs opacity-75">{percentage}% of total</div>
    </div>
  );
};