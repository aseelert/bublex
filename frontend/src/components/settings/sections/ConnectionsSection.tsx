import type { Account } from '../../../types';
import { SectionHeader } from './SectionHeader';
import { AppWindow } from 'lucide-react';
import ConnectionCard from './connections/ConnectionCard';
import ChatsCard from './connections/ChatsCard';
import CompanySearchCard from './connections/CompanySearchCard';
import ContactsCard from './connections/ContactsCard';
import NotebookCard from './connections/NotebookCard';
import TasksCard from './connections/TasksCard';

/** Settings → Connected tools: one card per connection with its switch and, while it is on, what it needs. */
export function ConnectionsSection({ accounts }: { accounts: Account[] }) {
  return (
    <div className="space-y-5">
      <SectionHeader title="Connected tools" description="Bring something in from other programs, or hand something to them. Everything is off until you switch it on." />
      <ContactsCard accounts={accounts} />
      <TasksCard />
      <ChatsCard />
      <CompanySearchCard />
      <NotebookCard />
      <ConnectionCard id="sc-shortcuts" flag="shortcuts" title="Shortcuts and Siri" icon={<AppWindow className="w-4 h-4" />}
        text="New Note, New Activity and What Is Due Today as actions of the Bublex Mac app. Everything stays between your device and your own Bublex.">
        <ul className="text-sm text-apple-gray-700 list-disc pl-5 space-y-1">
          <li>Open the <strong>Shortcuts</strong> app on this Mac and look for <strong>Bublex</strong>, or say “New note in Bublex” to Siri.</li>
          <li>A customer name that fits several accounts is asked back. A name nobody has creates nothing.</li>
          <li>An iPhone can call the same actions when it reaches your Bublex. The steps are in the documentation under Shortcuts and Siri.</li>
        </ul>
      </ConnectionCard>
    </div>
  );
}
