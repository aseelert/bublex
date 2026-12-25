import { useEffect, useMemo, useState } from 'react';
import { rowButtonProps } from '../../utils/a11y';
import { useNavigate } from 'react-router-dom';
import {
  Plus,
  Eye,
  EyeOff,
} from 'lucide-react';
import { getAccounts, getPersons, getUserPreferences, updateUserPreferences } from '../../services/api';
import type { Account, Person } from '../../types';
import { getAccountBrand } from '../../utils/account';
import ModalDialog from '../common/ModalDialog';
import NoAccountYet from '../common/NoAccountYet';
import { useHidePersonalAccounts } from '../../utils/account/personalAccounts';
import TopNav from '../common/TopNav';
import BxSelect from '../common/BxSelect';

function AccountList() {
  const hidePersonal = useHidePersonalAccounts();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState<{ title: string; message: string } | null>(null);
  const [persons, setPersons] = useState<Person[]>([]);
  const [selectedTechsales, setSelectedTechsales] = useState<number | ''>('');
  const [techsalesAutoSelected, setTechsalesAutoSelected] = useState(false);
  const [selectedPerson, setSelectedPerson] = useState<number | ''>('');
  const [personSearch, setPersonSearch] = useState('');
  const [accountSearch, setAccountSearch] = useState('');
  const [onlyWithNotes, setOnlyWithNotes] = useState(false);
  const [maskAccountNames, setMaskAccountNames] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    loadUserPreferences();
  }, []);

  const loadUserPreferences = async () => {
    try {
      const prefs = await getUserPreferences();
      setMaskAccountNames(prefs.mask_account_names);
      setOnlyWithNotes(prefs.only_accounts_with_notes);
    } catch (error) {
      console.error('Failed to load user preferences:', error);
    }
  };

  const handleMaskToggle = async () => {
    const newValue = !maskAccountNames;
    setMaskAccountNames(newValue);
    try {
      await updateUserPreferences({ mask_account_names: newValue });
    } catch (error) {
      console.error('Failed to update user preferences:', error);
      // Revert on error
      setMaskAccountNames(!newValue);
    }
  };

  const handleOnlyWithNotesToggle = async () => {
    const newValue = !onlyWithNotes;
    setOnlyWithNotes(newValue);
    try {
      await updateUserPreferences({ only_accounts_with_notes: newValue });
    } catch (error) {
      console.error('Failed to update user preferences:', error);
      // Revert on error
      setOnlyWithNotes(!newValue);
    }
  };

  useEffect(() => {
    loadAccounts();
    loadPersons();
  }, []);

  const loadAccounts = async () => {
    try {
      const data = await getAccounts({
        person_id: typeof selectedPerson === 'number' ? selectedPerson : undefined,
      });
      setAccounts(data);
    } catch (error) {
      console.error('Failed to load accounts:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadPersons = async () => {
    try {
      const data = await getPersons();
      setPersons(data);
    } catch (error) {
      console.error('Failed to load persons:', error);
    }
  };

  useEffect(() => {
    loadAccounts();
  }, [selectedPerson, selectedTechsales, hidePersonal]);

  useEffect(() => {
    if (techsalesAutoSelected || selectedTechsales !== '' || persons.length === 0) return;
    const defaultTechsales = persons.find(
      (person) =>
        (person.role?.name === 'DataTechsales' || person.role_type === 'DataTechsales') &&
        person.name.toLowerCase().includes('seelert')
    );
    if (defaultTechsales) {
      setSelectedTechsales(defaultTechsales.id);
      setTechsalesAutoSelected(true);
    }
  }, [persons, selectedTechsales, techsalesAutoSelected]);

  const dataTechsales = useMemo(
    () =>
      persons.filter(
        (person) =>
          person.role?.name === 'DataTechsales' || person.role_type === 'DataTechsales'
      ),
    [persons]
  );

  const filteredPersons = useMemo(() => {
    if (!personSearch.trim()) return persons;
    const query = personSearch.toLowerCase();
    return persons.filter((person) => person.name.toLowerCase().includes(query));
  }, [persons, personSearch]);

  const filteredAccounts = useMemo(() => {
    let filtered = accounts;
    if (typeof selectedTechsales === 'number') {
      filtered = filtered.filter((account) =>
        (account.assigned_persons ?? []).some((p) => p.id === selectedTechsales)
      );
    }
    // Search by account name OR by user (the search field searches both)
    const searchQuery = accountSearch.trim() || personSearch.trim();
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      // Search by account name
      const accountMatches = filtered.filter((account) =>
        account.name.toLowerCase().includes(query)
      );
      // Also search by user (if no specific person selected)
      let userMatches: Account[] = [];
      if (selectedPerson === '') {
        const matchingPersonIds = new Set(
          filteredPersons
            .filter((person) => person.name.toLowerCase().includes(query))
            .map((person) => person.id)
        );
        userMatches = filtered.filter((account) =>
          (account.assigned_persons ?? []).some((p) => matchingPersonIds.has(p.id))
        );
      }
      // Combine both results (union - remove duplicates by id)
      const combinedIds = new Set([
        ...accountMatches.map(a => a.id),
        ...userMatches.map(a => a.id)
      ]);
      filtered = filtered.filter((account) => combinedIds.has(account.id));
    } else if (selectedPerson === '' && personSearch.trim()) {
      // If only personSearch is set (old behavior for backward compatibility)
      const matchingIds = new Set(filteredPersons.map((person) => person.id));
      filtered = filtered.filter((account) =>
        (account.assigned_persons ?? []).some((p) => matchingIds.has(p.id))
      );
    }
    if (onlyWithNotes) {
      filtered = filtered.filter((account) => (account.notes_count ?? 0) >= 1);
    }
    return filtered;
  }, [accounts, selectedTechsales, selectedPerson, personSearch, accountSearch, filteredPersons, onlyWithNotes]);

  const groupedAccounts = useMemo(() => {
    return filteredAccounts.reduce((groups: Record<string, Account[]>, account) => {
      const key = account.regional_zuordnung
        ? account.regional_zuordnung
        : 'Unassigned';
      groups[key] = groups[key] || [];
      groups[key].push(account);
      return groups;
    }, {});
  }, [filteredAccounts]);

  const formatBerlinDateTime = (value?: string) => {
    if (!value) return '—';
    const hasTimezone = /[zZ]|[+\-]\d{2}:?\d{2}$/.test(value);
    const normalized = hasTimezone ? value : `${value.replace(' ', 'T')}Z`;
    return new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(normalized));
  };


  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-apple-gray-600">Loading...</div>
      </div>
    );
  }


  return (
    <div className="min-h-screen">
      <TopNav />
      <div className="p-8">
        <div className="w-[80%] mx-auto overflow-x-auto">
          <div className="mb-6">
            <div className="flex items-center justify-between mb-4">
              <h1 className="text-4xl font-semibold text-apple-gray-900">Accounts</h1>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="px-3 py-1.5 rounded bg-black text-white text-sm font-medium">
                Showing customers: {filteredAccounts.length} / {accounts.length}
              </span>
              <span className="px-3 py-1.5 rounded bg-black text-white text-sm font-medium">
                Total notes: {filteredAccounts.reduce((sum, account) => sum + (account.notes_count ?? 0), 0)}
              </span>
              <span className="px-3 py-1.5 rounded bg-black text-white text-sm font-medium">
                Total OIs: {filteredAccounts.reduce((sum, account) => sum + (account.opportunities_count ?? 0), 0)}
              </span>
            </div>
            <div className="flex items-center gap-3 flex-nowrap">
              <button className="px-3 py-1.5 rounded bg-black text-white hover:bg-apple-gray-900 text-sm font-medium whitespace-nowrap transition-colors flex items-center gap-2 flex-shrink-0">
                <Plus className="w-4 h-4" />
                New Account
              </button>
            </div>
          </div>
        </div>

        <div className="card mb-6">
          <div className="flex items-end gap-4">
            <div>
              <label className="block text-xs font-semibold text-apple-gray-500 uppercase mb-1">
                Data Techsales
              </label>
              <BxSelect
                className="input text-sm py-1.5"
                style={{ width: '200px' }}
                value={selectedTechsales}
                onChange={(event) =>
                  {
                    setSelectedTechsales(event.target.value ? Number(event.target.value) : '');
                    setTechsalesAutoSelected(true);
                  }
                }
              >
                <option value="">All</option>
                {dataTechsales.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </BxSelect>
            </div>
            <div>
              <label className="block text-xs font-semibold text-apple-gray-500 uppercase mb-1">
                Search users and accounts
              </label>
              <div className="flex items-center gap-2">
                <BxSelect
                  className="input text-sm py-1.5"
                  style={{ width: '180px' }}
                  value={selectedPerson}
                  onChange={(event) =>
                    setSelectedPerson(event.target.value ? Number(event.target.value) : '')
                  }
                >
                  <option value="">All users</option>
                  {filteredPersons.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name} ({person.role?.name ?? person.role_type ?? 'No Role'})
                    </option>
                  ))}
                </BxSelect>
                <input
                  className="input text-sm py-1.5"
                  style={{ width: '250px' }}
                  placeholder="Search users and accounts..."
                  value={personSearch}
                  onChange={(event) => {
                    setPersonSearch(event.target.value);
                    setAccountSearch(event.target.value);
                  }}
                />
              </div>
            </div>
            <div className="flex-1"></div>
            <div className="flex items-center gap-2 flex-nowrap">
              <button
                className={`text-sm py-1.5 px-3 rounded whitespace-nowrap transition-colors flex items-center gap-1.5 flex-shrink-0 ${
                  onlyWithNotes
                    ? 'bg-black text-white hover:bg-apple-gray-900'
                    : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                }`}
                onClick={handleOnlyWithNotesToggle}
              >
                Only accounts with notes
              </button>
              <button
                className={`text-sm py-1.5 px-3 rounded whitespace-nowrap transition-colors flex items-center gap-1.5 flex-shrink-0 ${
                  maskAccountNames
                    ? 'bg-apple-gray-700 text-white hover:bg-apple-gray-800'
                    : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                }`}
                onClick={handleMaskToggle}
                title={maskAccountNames ? 'Show account names' : 'Hide account names (privacy mode)'}
              >
                {maskAccountNames ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                {maskAccountNames ? 'Show names' : 'Mask names'}
              </button>
              <button
                className="bg-black text-white hover:bg-apple-gray-900 text-sm py-1.5 px-3 rounded whitespace-nowrap flex-shrink-0"
                onClick={async () => {
                  setSelectedTechsales('');
                  setSelectedPerson('');
                  setPersonSearch('');
                  setAccountSearch('');
                  setOnlyWithNotes(false);
                  try {
                    await updateUserPreferences({ only_accounts_with_notes: false });
                  } catch (error) {
                    console.error('Failed to update user preferences:', error);
                  }
                }}
              >
                Clear filter
              </button>
            </div>
          </div>
        </div>

        <div className="flex gap-4 pb-4 overflow-x-auto">
          {Object.entries(groupedAccounts).map(([group, groupAccounts]) => {
            // Find the most recent note activity date in this cluster
            const lastNoteActivity = groupAccounts
              .map(account => account.last_note_activity)
              .filter(Boolean)
              .sort((a, b) => {
                if (!a) return 1;
                if (!b) return -1;
                return new Date(b).getTime() - new Date(a).getTime();
              })[0];
            
            return (
            <div key={group} style={{ width: '368px', flexShrink: 0 }}>
              <div className="sticky top-0 bg-black text-white z-10 pb-3 mb-3 rounded-t-lg px-4 pt-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-semibold text-white">{group}</h2>
                    <span className="px-2 py-0.5 text-xs rounded-full bg-white/20 text-white font-medium">
                      {groupAccounts.length}
                    </span>
                  </div>
                </div>
                <div className="mt-2 text-xs text-white/80">
                  {lastNoteActivity ? (
                    <>Last: {formatBerlinDateTime(lastNoteActivity)}</>
                  ) : (
                    <>No last update available</>
                  )}
                </div>
              </div>
              <div className="flex flex-col gap-3">
                {groupAccounts.map((account) => {
                  const brand = getAccountBrand(account);
                  const Icon = brand.Icon;
                  return (
                    <div
                      key={account.id}
                      {...rowButtonProps(() => navigate(`/accounts/${account.id}`))}
                      className="cursor-pointer rounded-lg border border-apple-gray-200 bg-surface p-4 shadow-sm transition-all hover:shadow-md hover:border-apple-gray-300"
                    >
                      <div className="flex items-start gap-3">
                        <div
                          className="p-2 rounded-lg flex-shrink-0"
                          style={{ 
                            backgroundColor: brand.bgColor ? `${brand.bgColor}20` : undefined 
                          }}
                        >
                          <Icon 
                            className="w-5 h-5" 
                            style={{ 
                              color: brand.iconColor || brand.bgColor || undefined 
                            }}
                          />
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3 className={`text-base font-semibold text-apple-gray-900 mb-1.5 truncate ${
                            maskAccountNames ? 'blur-sm select-none' : ''
                          }`}>
                            {maskAccountNames ? '••••••••' : account.name}
                          </h3>
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {(account.notes_count ?? 0) > 0 && (
                              <span className="px-2 py-0.5 rounded text-xs bg-apple-blue-50 text-apple-blue-700 font-medium">
                                Notes: {account.notes_count}
                              </span>
                            )}
                            {(account.opportunities_count ?? 0) > 0 && (
                              <span className="px-2 py-0.5 rounded text-xs bg-apple-blue-50 text-apple-blue-700 font-medium">
                                OIs: {account.opportunities_count}
                              </span>
                            )}
                            {account.last_note_activity && (
                              <span className="px-2 py-0.5 rounded text-xs bg-apple-gray-100 text-apple-gray-600">
                                {formatBerlinDateTime(account.last_note_activity)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            );
          })}
        </div>

        {filteredAccounts.length === 0 && (
          <div className="text-center py-16">
            {accounts.length === 0 && typeof selectedPerson !== 'number' ? <NoAccountYet /> : <p className="text-apple-gray-600">No accounts found</p>}
            </div>
          )}
        </div>
      </div>

      {dialog && (
        <ModalDialog
          title={dialog.title}
          message={dialog.message}
          onConfirm={() => setDialog(null)}
        />
      )}
    </div>
  );
}

export default AccountList;
