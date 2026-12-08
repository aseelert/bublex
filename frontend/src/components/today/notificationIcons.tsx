import { AlarmClock, AlertCircle, Archive, ArchiveRestore, ArrowUpCircle, Briefcase, Building2, CalendarClock, Database, FilePlus, Info } from 'lucide-react';
import type { NotificationKind } from '../../services/api/notifications.api';

const ICONS: Record<NotificationKind, typeof Info> = {
  activity_overdue: AlarmClock,
  activity_due_today: CalendarClock,
  activity_due_soon: CalendarClock,
  account_stale: Building2,
  opportunity_stale: Briefcase,
  index_failed: AlertCircle,
  index_pending: Database,
  backup_stale: ArchiveRestore,
  update_available: ArrowUpCircle,
  auto_archived: Archive,
  new_notes: FilePlus,
};

export function NotificationIcon({ kind, className = 'w-4 h-4' }: { kind: NotificationKind; className?: string }) {
  const Icon = ICONS[kind] ?? Info;
  return <Icon className={className} />;
}
