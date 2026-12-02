/**
 * Wording and decisions for the "this may already exist" warning (BL-019).
 * Pure functions so the dialog stays dumb and the rules are testable.
 */
import type { DuplicateCheckResponse, DuplicateKind, DuplicateMatch } from '../../services/api/duplicates.api';

/** Only warn when the feature is on and something was found. */
export function matchesToWarnAbout(response: DuplicateCheckResponse | null | undefined): DuplicateMatch[] {
  if (!response || !response.enabled) return [];
  return response.matches ?? [];
}

const KIND_LABELS: Record<DuplicateKind, string> = {
  note: 'note',
  person: 'team member',
  customer: 'customer contact',
  opportunity: 'opportunity link',
};

export function duplicateTitle(kind: DuplicateKind, count: number): string {
  const label = KIND_LABELS[kind];
  return count === 1 ? `This ${label} may already exist` : `${count} similar ${label}s already exist`;
}

export function matchLabel(match: DuplicateMatch): string {
  return match.title || match.name || `#${match.id}`;
}

/** Short second line: the reason, the account for links and the similarity for notes. */
export function matchDetail(match: DuplicateMatch): string {
  const parts: string[] = [match.reason];
  if (match.account_name) parts.push(match.account_name);
  if (match.email) parts.push(match.email);
  if (typeof match.score === 'number' && match.score < 1) parts.push(`${Math.round(match.score * 100)}% similar`);
  return parts.join(' · ');
}

/** Text of the "use existing" button for each kind. */
export function useExistingLabel(kind: DuplicateKind): string {
  switch (kind) {
    case 'note':
      return 'Open existing';
    case 'opportunity':
      return 'Open link';
    default:
      return 'Use existing';
  }
}

export function createAnywayLabel(kind: DuplicateKind): string {
  switch (kind) {
    case 'note':
      return 'Save anyway';
    case 'opportunity':
      return 'Add anyway';
    default:
      return 'Create anyway';
  }
}
