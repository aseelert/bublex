/** Tooltip of the "Opportunities" dock button: how many open opportunities were not checked for a while. */
export function opportunitiesDockTooltip(stale: number, staleDays: number): string {
  if (!stale || stale < 0) return 'Opportunities';
  return `Opportunities · ${stale} not checked for ${staleDays}+ days`;
}

/** Page subtitle: "12 open · €1.2M · 3 not checked for 14+ days". */
export function opportunitiesSubtitle(openCount: number, openTotal: string, stale: number, staleDays: number): string {
  const parts = [`${openCount} open`];
  if (openTotal && !/^[–—-]$/.test(openTotal)) parts.push(openTotal);
  parts.push(stale > 0 ? `${stale} not checked for ${staleDays}+ days` : 'all checked recently');
  return parts.join(' · ');
}

/** Opportunity routes keep the dock button lit: the list and every detail page. */
export const isOpportunitiesPath = (pathname: string): boolean => pathname === '/opportunities' || pathname.startsWith('/opportunities/');

/** Tooltip of the amber circle on an account: "2 opportunities not checked for 14+ days". */
export function staleOpportunitiesTooltip(count: number, staleDays: number): string {
  return `${count} ${count === 1 ? 'opportunity' : 'opportunities'} not checked for ${staleDays}+ days`;
}

/** Red ring width (px) of an account bubble by its overdue activities: 0, then 2px for one up to 6px at five or more. */
export function overdueRingWidth(overdue: number): number {
  if (overdue <= 0) return 0;
  return Math.min(6, 1 + Math.min(overdue, 5));
}
