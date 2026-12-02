/**
 * Persons API
 * Person management and CSV import
 */
import { apiClient } from './client';
import { fetchAllRows } from '../../utils/notes/notePaging';
import type { Person, AccountSummary } from '../../types';

export const getPersons = async (params?: {
  skip?: number;
  limit?: number;
  role_type?: string;
}): Promise<Person[]> => {
  // Without an explicit limit the API would stop at 100 people: read every page instead.
  if (params?.limit === undefined && params?.skip === undefined) {
    return fetchAllRows<Person>(async (skip, limit) =>
      (await apiClient.get('/persons', { params: { ...params, skip, limit } })).data
    );
  }
  const response = await apiClient.get('/persons', { params });
  return response.data;
};

export const getAccountPersons = async (accountId: number): Promise<Person[]> => {
  const response = await apiClient.get(`/accounts/${accountId}/persons`);
  return response.data;
};

export const getPerson = async (id: number): Promise<Person> => {
  const response = await apiClient.get(`/persons/${id}`);
  return response.data;
};

export const createPerson = async (person: Partial<Person>): Promise<Person> => {
  const response = await apiClient.post('/persons', person);
  return response.data;
};

export const updatePerson = async (id: number, person: Partial<Person>): Promise<Person> => {
  const response = await apiClient.put(`/persons/${id}`, person);
  return response.data;
};

export const deletePerson = async (id: number): Promise<void> => {
  await apiClient.delete(`/persons/${id}`);
};

export const getPersonAccounts = async (personId: number): Promise<AccountSummary[]> => {
  const response = await apiClient.get(`/persons/${personId}/accounts`);
  return response.data;
};

export const updatePersonAccounts = async (personId: number, accountIds: number[]): Promise<Person> => {
  const response = await apiClient.put(`/persons/${personId}/accounts`, accountIds);
  return response.data;
};

// Import
// Upload a legacy wide-format CSV (see docs/import-templates). No screen uses it right now.
export const importCSV = async (file: File): Promise<any> => {
  const form = new FormData();
  form.append('file', file);
  const response = await apiClient.post('/import/csv', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return response.data;
};


export const getMainFilterPersons = async (): Promise<Person[]> => {
  const response = await apiClient.get('/persons/main-filter');
  return response.data;
};

export const updatePersonMainFilter = async (personId: number, showInFilter: boolean): Promise<Person> => {
  const response = await apiClient.put(`/persons/${personId}/main-filter?show_in_filter=${showInFilter}`);
  return response.data;
};
