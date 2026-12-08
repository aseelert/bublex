/** Plain-language lines for the merge confirm dialog and the CSV preview (pure, tested). */
const LABELS: Record<string, string> = {
  accounts: 'account assignments',
  notes: 'notes',
  activities: 'activities',
  recurring_activities: 'recurring activities',
  opportunities: 'opportunities',
  team: 'team members',
  customers: 'customer contacts',
  clusters: 'clusters',
  linkedin_contacts: 'LinkedIn contacts',
  linkedin_outreaches: 'LinkedIn messages',
};

export function describeMoved(moved: Record<string, number>): string[] {
  return Object.entries(moved)
    .filter(([key, count]) => count > 0 && LABELS[key])
    .map(([key, count]) => `${count} ${LABELS[key]}`);
}

export function mergeConfirmText(targetName: string, sourceNames: string[], moved: Record<string, number>, originals: string): string {
  const lines = describeMoved(moved);
  const what = lines.length ? `These move to "${targetName}":\n- ${lines.join('\n- ')}` : `Nothing needs to move to "${targetName}".`;
  const after =
    originals === 'archive'
      ? 'The merged records are archived and can be restored in Settings, Archive.'
      : originals === 'delete'
        ? 'The merged records are deleted permanently.'
        : 'The merged records stay as they are.';
  return `Merge ${sourceNames.map((n) => `"${n}"`).join(', ')} into "${targetName}"?\n\n${what}\n\n${after}`;
}

/** Columns that are not yet used by the mapping (so the dropdowns can offer them for people). */
export function unmappedColumns(headers: string[], mapping: { account: string | null; region?: string | null; city?: string | null; address?: string | null; people: Record<string, string> }): string[] {
  const used = new Set([mapping.account, mapping.region, mapping.city, mapping.address, ...Object.keys(mapping.people)].filter(Boolean) as string[]);
  return headers.filter((h) => !used.has(h));
}
