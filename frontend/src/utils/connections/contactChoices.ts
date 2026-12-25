/** Contacts import: what is ticked at first, and what the ticks mean for the request. */
import type { ContactChoice, ContactField, ContactRow } from '../../services/api/contacts-import.api';

export interface RowState {
  on: boolean;
  accountId: number | null;
  overwrite: ContactField[];
  /** Same name, other e-mail address: add another person instead of changing the known one. */
  asNew?: boolean;
}

const FIELDS: ContactField[] = ['title', 'email', 'phone', 'address'];

/** Will this row create a contact? */
export const createsNew = (row: ContactRow, state: RowState) => row.status === 'new' || (!row.sure && !!state.asNew);

export const canImport = (row: ContactRow) => row.status === 'new' || row.status === 'update';

/** Ticked at first: empty fields of a known contact, and new contacts whose company is one of the accounts. */
export function initialState(row: ContactRow): RowState {
  const fills = row.status === 'update' && row.sure && Object.keys(row.fill).length > 0;
  return { on: fills || (row.status === 'new' && row.account !== null), accountId: row.account?.id ?? null, overwrite: [] };
}

/** A known contact with nothing to fill and no ticked change would send an empty update. */
export function hasEffect(row: ContactRow, state: RowState): boolean {
  return state.on && (createsNew(row, state) || Object.keys(row.fill).length > 0 || state.overwrite.length > 0);
}

export function toChoice(row: ContactRow, state: RowState): ContactChoice {
  const choice: ContactChoice = { name: row.name, account_ids: createsNew(row, state) && state.accountId ? [state.accountId] : [], overwrite: [] };
  if (createsNew(row, state)) {
    for (const f of FIELDS) if (row[f]) choice[f] = row[f];
    return choice;
  }
  choice.customer_id = row.customer!.id;
  choice.overwrite = state.overwrite;
  Object.assign(choice, row.fill);
  for (const f of state.overwrite) choice[f] = row.differs[f]!.to;
  return choice;
}
