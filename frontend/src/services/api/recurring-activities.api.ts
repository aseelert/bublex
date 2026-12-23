/**
 * Recurring activities API: templates that create an activity on every date of their rhythm.
 */
import { apiClient } from './client';

export type Rhythm = 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly';

export interface RecurringActivity {
  id: number;
  account_id: number;
  title: string;
  description?: string | null;
  recurrence_pattern: Rhythm;
  /** Day of month for monthly and quarterly. Weekly rhythms use the weekday of `next_generation_date`. */
  recurrence_day?: number | null;
  /** false: paused, creates nothing. */
  is_active: boolean;
  is_archived: boolean;
  last_generated_date?: string | null;
  /** YYYY-MM-DD */
  next_generation_date: string;
}

export type RecurringActivityInput = Pick<RecurringActivity, 'account_id' | 'title' | 'recurrence_pattern' | 'next_generation_date'>
  & Partial<Pick<RecurringActivity, 'description' | 'recurrence_day'>>;
/** The account of a template cannot be changed. */
export type RecurringActivityChange = Partial<Omit<RecurringActivityInput, 'account_id'> & Pick<RecurringActivity, 'is_active' | 'is_archived'>>;

export const getRecurringActivities = async (includePrivate: boolean): Promise<RecurringActivity[]> =>
  (await apiClient.get('/recurring-action-items', { params: { include_archived: true, include_private: includePrivate } })).data;

export const createRecurringActivity = async (body: RecurringActivityInput): Promise<RecurringActivity> =>
  (await apiClient.post('/recurring-action-items', body)).data;

export const updateRecurringActivity = async (id: number, body: RecurringActivityChange): Promise<RecurringActivity> =>
  (await apiClient.patch(`/recurring-action-items/${id}`, body)).data;

export const deleteRecurringActivity = async (id: number): Promise<void> => {
  await apiClient.delete(`/recurring-action-items/${id}`);
};
