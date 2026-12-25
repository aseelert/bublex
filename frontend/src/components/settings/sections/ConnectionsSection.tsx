import type { Account } from '../../../types';
import { SectionHeader } from './SectionHeader';
import ContactsCard from './connections/ContactsCard';

/** Settings → Connected tools: one card per connection with its switch and, while it is on, what it needs. */
export function ConnectionsSection({ accounts }: { accounts: Account[] }) {
  return (
    <div className="space-y-5">
      <SectionHeader title="Connected tools" description="Bring something in from other programs, or hand something to them. Everything is off until you switch it on." />
      <ContactsCard accounts={accounts} />
    </div>
  );
}
