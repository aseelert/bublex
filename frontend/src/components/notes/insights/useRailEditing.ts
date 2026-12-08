// Edit handlers and derived lists of the insights rail (moved verbatim from NoteInsightsRail.tsx).
import { useMemo } from 'react';
import { confirmDialog } from '../../common/confirmDialog';
import { type Note, type Person } from '../../../types';
import { updateNote } from '../../../services/api/notes.api';
import { createPerson, updatePersonAccounts } from '../../../services/api/persons.api';
import { createCustomer, updateCustomerAccounts } from '../../../services/api/customers.api';
import { getProductHighlights, createProductHighlight, deleteProductHighlight } from '../../../services/api/product-highlights.api';
import { createOpportunity, updateOpportunity, type Opportunity } from '../../../services/api/opportunities.api';
import type { useRailCore } from './useRailCore';

export function useRailEditing(note: Note, onNoteUpdate: ((note: Note) => void) | undefined, core: ReturnType<typeof useRailCore>) {
  const { actionItems, productHighlights, setProductHighlights, setAddingTeam, accountPersons, setAccountPersons, accountPersonIds, setAccountPersonIds, teamQuery, setTeamQuery, setTeamBusy, setShowNewPerson, np, setNp, npAccountIds, setNpAccountIds, npBusy, setNpBusy, setNewTag, setTagBusy, setAddingKeyword, newKeyword, setNewKeyword, newKeywordCompetitor, setNewKeywordCompetitor, keywordBusy, setKeywordBusy, setAddingCustomer, accountCustomers, setAccountCustomers, accountCustomerIds, customerQuery, setCustomerBusy, setShowNewCustomer, nc, setNc, setNcAccountIds, ncAccountIds, ncBusy, setNcBusy, extOpps, setAddingLink, newLinkTitle, setNewLinkTitle, newLinkUrl, setNewLinkUrl, accountOpps, linkExistingId, setLinkExistingId, loadExtOpps } = core;

  const team = note.assigned_persons ?? [];
  const customers = note.assigned_customers ?? [];
  const tags = note.tags ?? [];

  // ---- Assigned-team add/remove (persisted via updateNote.assigned_person_ids) ----
  const assignedIds = useMemo(() => new Set(team.map(p => p.id)), [team]);

  const persistTeam = async (ids: number[]) => {
    setTeamBusy(true);
    try {
      const updated = await updateNote(note.id, { assigned_person_ids: ids });
      onNoteUpdate?.(updated);
    } catch { /* ignore */ } finally { setTeamBusy(false); }
  };

  const handleAssignPerson = (personId: number) => {
    if (assignedIds.has(personId)) return;
    persistTeam([...team.map(p => p.id), personId]);
  };

  const handleUnassignPerson = (personId: number) => {
    persistTeam(team.map(p => p.id).filter(id => id !== personId));
  };

  const openNewPerson = () => {
    setNp({ name: teamQuery.trim(), roleId: '' });
    setNpAccountIds(note?.account_id ? [note.account_id] : []);
    setShowNewPerson(true);
  };

  const toggleNpAccount = (id: number) =>
    setNpAccountIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  const handleCreatePerson = async () => {
    const name = np.name.trim();
    if (!name || npBusy) return;
    setNpBusy(true);
    try {
      const roleId = np.roleId ? Number(np.roleId) : undefined;
      const created = await createPerson({ name, role_id: roleId });
      if (npAccountIds.length) await updatePersonAccounts(created.id, npAccountIds);
      const updated = await updateNote(note.id, {
        assigned_person_ids: Array.from(new Set([...team.map(p => p.id), created.id])),
      });
      onNoteUpdate?.(updated);
      setShowNewPerson(false);
      setAddingTeam(false);
      setTeamQuery('');
      setAccountPersons([]);
      setAccountPersonIds(new Set());
    } catch { /* ignore */ } finally { setNpBusy(false); }
  };

  // People not yet on the note, account-team entries first, filtered by the search box.
  const teamCandidates = useMemo(() => {
    const q = teamQuery.trim().toLowerCase();
    return accountPersons
      .filter(p =>
        !assignedIds.has(p.id) &&
        (!q || p.name.toLowerCase().includes(q) || (p.role?.name || p.role_type || '').toLowerCase().includes(q))
      )
      .sort((a, b) => {
        const aAccount = accountPersonIds.has(a.id);
        const bAccount = accountPersonIds.has(b.id);
        if (aAccount && !bAccount) return -1;
        if (!aAccount && bAccount) return 1;
        return a.name.localeCompare(b.name);
      });
  }, [accountPersons, accountPersonIds, assignedIds, teamQuery]);

  // Group the candidate persons by their role (e.g. internal sellers,
  // customers, business partners — whatever roles exist on the account).
  const teamCandidateGroups = useMemo(() => {
    const groups = new Map<string, Person[]>();
    for (const p of teamCandidates) {
      const key = p.role?.name || p.role_type || 'Other';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(p);
    }
    return Array.from(groups.entries());
  }, [teamCandidates]);

  // ---- Tags add/remove (persisted via updateNote.tags) ----
  const persistTags = async (next: string[]) => {
    setTagBusy(true);
    try {
      const updated = await updateNote(note.id, { tags: next });
      onNoteUpdate?.(updated);
    } catch { /* ignore */ } finally { setTagBusy(false); }
  };

  const handleAddTag = (raw: string) => {
    const t = raw.trim();
    if (!t) return;
    const existing = note.tags ?? [];
    if (existing.some(x => x.toLowerCase() === t.toLowerCase())) { setNewTag(''); return; }
    persistTags([...existing, t]);
    setNewTag('');
  };

  const handleRemoveTag = (tag: string) => {
    persistTags((note.tags ?? []).filter(t => t !== tag));
  };

  // ---- Keywords add/remove + promote-to-tag ----
  // Keywords come from the global product-highlight dictionary; a keyword is
  // shown when its name appears in the note. Adding creates a dictionary entry,
  // removing deletes it, and "+" copies it into the note's tags (it stays a
  // keyword as long as it still matches the note content).
  const refreshHighlights = () => {
    getProductHighlights().then(setProductHighlights).catch(() => {});
  };

  const handleAddKeyword = async () => {
    const name = newKeyword.trim();
    if (!name || keywordBusy) return;
    setKeywordBusy(true);
    try {
      await createProductHighlight(name, newKeywordCompetitor);
      setNewKeyword(''); setNewKeywordCompetitor(false); setAddingKeyword(false);
      refreshHighlights();
    } catch { /* ignore */ } finally { setKeywordBusy(false); }
  };

  // NOTE: this deletes the keyword from the GLOBAL product-highlight dictionary
  // (it disappears from every note), unlike the note-scoped removes elsewhere —
  // hence the confirm + distinct trash affordance in the UI.
  const handleRemoveKeyword = async (id: number, name: string) => {
    if (keywordBusy) return;
    if (!(await confirmDialog({ title: 'Delete keyword?', message: `Delete the keyword "${name}" from the product dictionary?\n\nThis removes it from every note, not just this one.`, confirmLabel: 'Delete' }))) return;
    setKeywordBusy(true);
    try {
      await deleteProductHighlight(id);
      refreshHighlights();
    } catch { /* ignore */ } finally { setKeywordBusy(false); }
  };

  const handlePromoteKeyword = (name: string) => {
    const existing = note.tags ?? [];
    if (existing.some(x => x.toLowerCase() === name.toLowerCase())) return;
    persistTags([...existing, name]);
  };

  // ---- Customer contacts: link existing / unlink / create-new ----
  const customerIds = useMemo(() => new Set(customers.map(c => c.id)), [customers]);

  const persistCustomers = async (ids: number[]) => {
    setCustomerBusy(true);
    try {
      const updated = await updateNote(note.id, { customer_ids: ids });
      onNoteUpdate?.(updated);
    } catch { /* ignore */ } finally { setCustomerBusy(false); }
  };

  const handleAssignCustomer = (id: number) => {
    if (customerIds.has(id)) return;
    persistCustomers([...customers.map(c => c.id), id]);
  };

  const handleUnassignCustomer = (id: number) => {
    persistCustomers(customers.map(c => c.id).filter(x => x !== id));
  };

  // Customer contacts not already on this note, account-linked entries first.
  const customerCandidates = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    return accountCustomers
      .filter(c =>
        !customerIds.has(c.id) &&
        (!q || c.name.toLowerCase().includes(q) || (c.title || '').toLowerCase().includes(q))
      )
      .sort((a, b) => {
        const aAccount = accountCustomerIds.has(a.id);
        const bAccount = accountCustomerIds.has(b.id);
        if (aAccount && !bAccount) return -1;
        if (!aAccount && bAccount) return 1;
        return a.name.localeCompare(b.name);
      });
  }, [accountCustomers, accountCustomerIds, customerIds, customerQuery]);

  const openNewCustomer = () => {
    setNc({ name: customerQuery.trim(), title: '', email: '', phone: '', address: '' });
    setNcAccountIds(note?.account_id ? [note.account_id] : []);
    setShowNewCustomer(true);
  };

  const toggleNcAccount = (id: number) =>
    setNcAccountIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  // Create a brand-new customer, assign it to the picked accounts (current
  // account always included) and to this note in one go.
  const handleCreateCustomer = async () => {
    const name = nc.name.trim();
    if (!name || ncBusy) return;
    setNcBusy(true);
    try {
      const created = await createCustomer({
        name,
        title: nc.title.trim() || undefined,
        email: nc.email.trim() || undefined,
        phone: nc.phone.trim() || undefined,
        address: nc.address.trim() || undefined,
      });
      const accIds = Array.from(new Set([
        ...ncAccountIds,
        ...(note?.account_id ? [note.account_id] : []),
      ]));
      if (accIds.length) await updateCustomerAccounts(created.id, accIds);
      const updated = await updateNote(note.id, { customer_ids: [...customers.map(c => c.id), created.id] });
      onNoteUpdate?.(updated);
      setShowNewCustomer(false);
      setAddingCustomer(false);
      setAccountCustomers([]); // force reload of the account list next open
    } catch { /* ignore */ } finally { setNcBusy(false); }
  };

  const doneCount = useMemo(
    () => actionItems.filter(a => a.status === 'completed').length,
    [actionItems]
  );

  // Keyword chips: case-insensitive substring match of product highlights
  // against the note title + content.
  const matchedProducts = useMemo(() => {
    const haystack = ((note.title || '') + ' ' + (note.content || '')).toLowerCase();
    return productHighlights.filter(p =>
      haystack.indexOf((p.product_name || '').toLowerCase()) !== -1
    );
  }, [productHighlights, note.title, note.content]);

  // External links for THIS note (fetched, carry composite id for remove),
  // split into Salesforce OI links + other links.
  const oiLinks = useMemo(() => extOpps.filter(o => o.is_salesforce), [extOpps]);
  const otherLinks = useMemo(() => extOpps.filter(o => !o.is_salesforce), [extOpps]);
  const extLinksTotal = extOpps.length;

  const handleAddExtLink = async () => {
    const title = newLinkTitle.trim();
    const link = newLinkUrl.trim();
    if (!title || !link) return;
    try {
      await createOpportunity({ title, link, account_id: note.account_id, note_ids: [note.id] });
      setNewLinkTitle(''); setNewLinkUrl(''); setAddingLink(false);
      loadExtOpps();
    } catch { /* ignore */ }
  };

  // Link an EXISTING account link/opportunity to this note.
  const linkableOpps = useMemo(
    () => accountOpps.filter(o => !(o.note_ids ?? []).includes(note.id)),
    [accountOpps, note.id]
  );

  const handleLinkExisting = async () => {
    if (!linkExistingId) return;
    const opp = accountOpps.find(o => String(o.id) === linkExistingId);
    if (!opp) return;
    const noteIds = Array.from(new Set([...(opp.note_ids ?? []), note.id]));
    try {
      await updateOpportunity(opp.id, { note_ids: noteIds });
      setLinkExistingId(''); setAddingLink(false);
      loadExtOpps();
    } catch { /* ignore */ }
  };

  // Remove a link FROM this note (unlink; the account-level link itself stays).
  const handleRemoveExtLink = async (o: Opportunity) => {
    const noteIds = (o.note_ids ?? []).filter(n => n !== note.id);
    try {
      await updateOpportunity(o.id, { note_ids: noteIds });
      loadExtOpps();
    } catch { /* ignore */ }
  };

  return {
    team,
    customers,
    tags,
    assignedIds,
    persistTeam,
    handleAssignPerson,
    handleUnassignPerson,
    openNewPerson,
    toggleNpAccount,
    handleCreatePerson,
    teamCandidates,
    teamCandidateGroups,
    persistTags,
    handleAddTag,
    handleRemoveTag,
    refreshHighlights,
    handleAddKeyword,
    handleRemoveKeyword,
    handlePromoteKeyword,
    customerIds,
    persistCustomers,
    handleAssignCustomer,
    handleUnassignCustomer,
    customerCandidates,
    openNewCustomer,
    toggleNcAccount,
    handleCreateCustomer,
    doneCount,
    matchedProducts,
    oiLinks,
    otherLinks,
    extLinksTotal,
    handleAddExtLink,
    linkableOpps,
    handleLinkExisting,
    handleRemoveExtLink,
  };
}
