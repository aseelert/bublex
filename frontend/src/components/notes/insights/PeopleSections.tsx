// Assigned Team + Customer Contacts boxes of the insights rail (moved verbatim from NoteInsightsRail.tsx).
import { Users, Plus, X, UserPlus, Contact, Mail, Phone } from 'lucide-react';
import { initials } from './railUtils';
import type { RailCtx } from './railContext';

export function TeamSection({ ctx }: { ctx: RailCtx }) {
  const { SectionHeader, accountPersonIds, accountPersons, addingTeam, card, handleAssignPerson, handleUnassignPerson, openNewPerson, setAddingTeam, setTeamQuery, state, team, teamBusy, teamCandidateGroups, teamQuery } = ctx;
  return (
    <section className={card(false)}>
      <SectionHeader k="team" icon={<Users className="w-3.5 h-3.5" />}
        title="Assigned Team" count={team.length} />
      {state.open.team && (
        <div className="px-3 pb-2.5 pt-0.5">
          {/* Add control */}
          <div className="flex items-center justify-end pb-1">
            <button
              onClick={() => setAddingTeam(a => !a)}
              title="Assign a person to this note"
              className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
            >
              <UserPlus className="w-3 h-3" /> Add
            </button>
          </div>

          {addingTeam && (
            <div className="flex flex-col gap-1.5 p-2 mb-2 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
              <div className="flex items-center gap-1.5">
                <input
                  value={teamQuery}
                  onChange={e => setTeamQuery(e.target.value)}
                  placeholder="Search people…"
                  className="flex-1 min-w-0 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                />
                <button
                  onClick={openNewPerson}
                  title={teamQuery.trim() ? `Create ${teamQuery.trim()}` : 'Create a new person'}
                  className="flex items-center gap-1 flex-shrink-0 text-[12px] font-medium rounded px-2 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 transition-colors"
                >
                  <Plus className="w-3 h-3" /> New
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto flex flex-col gap-1.5">
                {teamCandidateGroups.length === 0 ? (
                  <div className="px-1 py-0.5">
                    <p className="text-[11px] text-apple-gray-400 italic">
                      {accountPersons.length === 0 ? 'Loading…' : 'No matching people'}
                    </p>
                    {accountPersons.length > 0 && teamQuery.trim() && (
                      <button
                        onClick={openNewPerson}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-apple-blue-700 hover:text-apple-blue-800"
                      >
                        <Plus className="w-3 h-3" />
                        Create "{teamQuery.trim()}"
                      </button>
                    )}
                  </div>
                ) : teamCandidateGroups.map(([role, people]) => (
                  <div key={role}>
                    <div className="text-[10px] font-bold uppercase tracking-wide text-apple-gray-500 mb-0.5">{role}</div>
                    <div className="flex flex-col">
                      {people.map(p => (
                        <button
                          key={p.id}
                          onClick={() => handleAssignPerson(p.id)}
                          disabled={teamBusy}
                          title={`Assign ${p.name}`}
                          className="flex items-center gap-2 text-left rounded px-1.5 py-1 hover:bg-surface disabled:opacity-50 transition-colors"
                        >
                          <span className="w-2.5 h-2.5 rounded-full flex-shrink-0 border border-apple-gray-300"
                            style={{ backgroundColor: p.role?.color || '#8e8e93' }} />
                          <span className="min-w-0 flex-1 text-[11px] leading-snug text-apple-gray-900 [overflow-wrap:anywhere]">
                            {p.name}
                          </span>
                          {!accountPersonIds.has(p.id) && (
                            <span className="rounded-full bg-apple-gray-100 px-1.5 py-0.5 text-[9px] font-medium text-apple-gray-600">
                              Other
                            </span>
                          )}
                          <Plus className="w-3.5 h-3.5 text-apple-blue-600 flex-shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {team.length === 0 ? (
            <p className="text-xs text-apple-gray-400 italic">No one assigned to this note</p>
          ) : team.map(p => (
            <div key={p.id} className={`group flex items-center gap-2.5 py-1.5 min-w-0${p.archived_at ? ' is-archived-chip' : ''}`}>
              <span className="w-2.5 h-2.5 rounded-full flex-shrink-0 border border-apple-gray-300"
                style={{ backgroundColor: p.role?.color || '#8e8e93' }} />
              <span className="min-w-0 flex-1 text-[11px] leading-snug text-apple-gray-900 [overflow-wrap:anywhere]">{p.name}{p.archived_at && <span className="archived-pill">archived</span>}</span>
              <span className="min-w-0 text-right text-[10px] text-apple-gray-500 [overflow-wrap:anywhere]">{p.role?.name || p.role_type || ''}</span>
              <button
                onClick={() => handleUnassignPerson(p.id)}
                disabled={teamBusy}
                title="Remove from this note"
                className="flex-shrink-0 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50 transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function CustomersSection({ ctx }: { ctx: RailCtx }) {
  const { SectionHeader, accountCustomers, addingCustomer, card, customerBusy, customerCandidates, customerQuery, customers, handleAssignCustomer, handleUnassignCustomer, openNewCustomer, setAddingCustomer, setCustomerQuery, state } = ctx;
  return (
    <section className={card(false)}>
      <SectionHeader k="customers" icon={<Contact className="w-3.5 h-3.5" />}
        title="Customer Contacts" count={customers.length} />
      {state.open.customers && (
        <div className="px-3 pb-2.5 pt-0.5">
          {/* Add control */}
          <div className="flex items-center justify-end pb-1">
            <button
              onClick={() => setAddingCustomer(a => !a)}
              title="Add a customer / business partner"
              className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
            >
              <UserPlus className="w-3 h-3" /> Add
            </button>
          </div>

          {addingCustomer && (
            <div className="flex flex-col gap-1.5 p-2 mb-2 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
              <div className="flex items-center gap-1.5">
                <input
                  value={customerQuery}
                  onChange={e => setCustomerQuery(e.target.value)}
                  placeholder="Search contacts…"
                  className="flex-1 min-w-0 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                />
                <button
                  onClick={openNewCustomer}
                  title="Create a new customer / business partner"
                  className="flex items-center gap-1 flex-shrink-0 text-[12px] font-medium rounded px-2 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 transition-colors"
                >
                  <Plus className="w-3 h-3" /> New
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto flex flex-col">
                {customerCandidates.length === 0 ? (
                  <div className="px-1 py-0.5">
                    <p className="text-[11px] text-apple-gray-400 italic">
                      {accountCustomers.length === 0 ? 'No contacts available.' : 'No matching contacts'}
                    </p>
                    {customerQuery.trim() && (
                      <button
                        onClick={openNewCustomer}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-apple-blue-700 hover:text-apple-blue-800"
                      >
                        <Plus className="w-3 h-3" />
                        Create "{customerQuery.trim()}"
                      </button>
                    )}
                  </div>
                ) : customerCandidates.map(c => (
                  <button
                    key={c.id}
                    onClick={() => handleAssignCustomer(c.id)}
                    disabled={customerBusy}
                    title={`Add ${c.name}`}
                    className="flex items-center gap-2 text-left rounded px-1.5 py-1 hover:bg-surface disabled:opacity-50 transition-colors min-w-0"
                  >
                    <span className="w-6 h-6 rounded-full bg-apple-gray-100 text-apple-gray-600 text-[9px] font-bold flex items-center justify-center flex-shrink-0">
                      {initials(c.name)}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[11px] text-apple-gray-900 leading-snug [overflow-wrap:anywhere]">{c.name}</span>
                      {c.title && <span className="block text-[10.5px] text-apple-gray-500 leading-snug [overflow-wrap:anywhere]">{c.title}</span>}
                    </span>
                    <Plus className="w-3.5 h-3.5 text-apple-blue-600 flex-shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {customers.length === 0 ? (
            <p className="text-xs text-apple-gray-400 italic">No customer contacts</p>
          ) : customers.map(c => (
            <div key={c.id} className={`group flex items-start gap-2.5 py-1.5 min-w-0${c.archived_at ? ' is-archived-chip' : ''}`}>
              <span className="w-7 h-7 mt-0.5 rounded-full bg-apple-gray-100 text-apple-gray-600 text-[10px] font-bold flex items-center justify-center flex-shrink-0">
                {initials(c.name)}
              </span>
              <div className="flex-1 min-w-0">
                <div className="text-[11px] text-apple-gray-900 leading-snug [overflow-wrap:anywhere]">{c.name}{c.archived_at && <span className="archived-pill">archived</span>}</div>
                {c.title && (
                  <div className="text-[11px] text-apple-gray-500 leading-snug [overflow-wrap:anywhere]">{c.title}</div>
                )}
                {(c.email || c.phone) && (
                  <div className="flex flex-wrap items-center gap-2.5 mt-0.5">
                    {c.email && (
                      <a
                        href={`mailto:${c.email}`}
                        title={c.email}
                        className="inline-flex items-center gap-1 text-[11px] text-apple-blue-600 hover:text-apple-blue-800 min-w-0"
                      >
                        <Mail className="w-3 h-3 flex-shrink-0" />
                        <span className="underline [overflow-wrap:anywhere]">{c.email}</span>
                      </a>
                    )}
                    {c.phone && (
                      <a
                        href={`tel:${c.phone}`}
                        title={c.phone}
                        className="inline-flex items-center gap-1 text-[11px] text-apple-blue-600 hover:text-apple-blue-800 flex-shrink-0"
                      >
                        <Phone className="w-3 h-3 flex-shrink-0" />
                        <span className="underline">{c.phone}</span>
                      </a>
                    )}
                  </div>
                )}
              </div>
              <button
                onClick={() => handleUnassignCustomer(c.id)}
                disabled={customerBusy}
                title="Remove from this note"
                className="flex-shrink-0 mt-0.5 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50 transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
