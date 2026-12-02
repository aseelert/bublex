import { statusLabel, statusTone, type Pipeline } from '../../utils/opportunity/pipeline';

/** Stage (or "Closed · Won/Lost") pill; renders nothing when no stage is tracked. */
export function StatusPill({ pipeline, className = '' }: { pipeline: Pipeline; className?: string }) {
  const label = statusLabel(pipeline);
  if (!label) return null;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${statusTone(pipeline)} ${className}`}>
      {label}
    </span>
  );
}
