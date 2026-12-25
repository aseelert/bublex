import type { Account } from '../../../types';
import { DOCS_URL } from '../../../utils/projectLinks';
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
        text="Save a note or an activity and hear what is due today with an Apple shortcut. Everything stays between your device and your own Bublex.">
        <ul className="text-sm text-apple-gray-700 list-disc pl-5 space-y-1">
          <li>In the <strong>Shortcuts</strong> app use <strong>Get Contents of URL</strong> with the address of your Bublex. Siri runs the shortcut by its name.{' '}
            <a className="text-primary underline" href={`${DOCS_URL}features/shortcuts/`} target="_blank" rel="noreferrer">Show the steps</a></li>
          <li>The three Bublex actions listed on a Mac need an app signed with an Apple developer team. The ready-made Mac app is not, so they do not run there yet.</li>
          <li>A customer name that fits several accounts is asked back. A name nobody has creates nothing.</li>
          <li>An iPhone can do the same when it reaches your Bublex.</li>
        </ul>
      </ConnectionCard>
    </div>
  );
}
