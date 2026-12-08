import { describe, expect, it } from 'vitest';
import {
  activitiesBadgeTitle,
  activitiesSubtitle,
  activitySummary,
  countLabel,
  opportunityBreakdown,
  shownLabel,
  todayBadgeTitle,
} from './countLabels';

describe('countLabels', () => {
  it('puts the word next to every number', () => {
    expect(countLabel(50, 'open')).toBe('50 open');
    expect(activitySummary({ open: 50, overdue: 15, archived: 30 })).toBe('50 open · 15 overdue · 30 archived');
  });

  it('leaves out zero overdue and archived but always shows open', () => {
    expect(activitySummary({ open: 0, overdue: 0, archived: 0 })).toBe('0 open');
    expect(activitySummary({ open: 3, overdue: 0, archived: 2 })).toBe('3 open · 2 archived');
  });

  it('builds the Activities subtitle', () => {
    expect(activitiesSubtitle({ open: 50, overdue: 15, archived: 30 }, 20)).toBe('50 open across 20 accounts · 15 overdue · 30 archived');
    expect(activitiesSubtitle({ open: 1, overdue: 0, archived: 0 }, 1)).toBe('1 open across 1 account');
  });

  it('labels the list chip as shown rows', () => {
    expect(shownLabel(80, 80)).toBe('80 shown');
    expect(shownLabel(12, 80)).toBe('12 of 80 shown');
  });

  it('titles the badges', () => {
    expect(activitiesBadgeTitle({ open: 50, overdue: 15 })).toBe('50 open activities, 15 overdue');
    expect(activitiesBadgeTitle({ open: 4, overdue: 0 })).toBe('4 open activities');
    expect(todayBadgeTitle(1)).toContain('1 thing needs attention');
    expect(todayBadgeTitle(35)).toContain('35 things need attention');
  });

  it('splits the opportunity total into its parts', () => {
    expect(opportunityBreakdown({ open: 34, untracked: 20, closed: 5 })).toBe('34 open + 20 untracked + 5 closed');
  });
});
