import type { LinkedInContactStatus } from '../../services/api/linkedin.api';

/** Labels and pastel tone (see linkedin.css `is-*`) of the contact statuses in the Bubble pages. */
export const STATUS_TONE: Record<LinkedInContactStatus | 'todo', { label: string; tone: string }> = {
  todo: { label: 'To contact', tone: 'butter' },
  sent: { label: 'Sent', tone: 'sky' },
  accepted: { label: 'Accepted', tone: 'mint' },
  responded: { label: 'Replied', tone: 'lilac' },
  ghosted: { label: 'Ghosted', tone: 'mute' },
};

export const STATUS_ORDER: LinkedInContactStatus[] = ['sent', 'accepted', 'responded', 'ghosted'];
