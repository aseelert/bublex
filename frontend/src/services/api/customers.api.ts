/**
 * Customers API
 * External customer-contact management and account assignment
 */
import { apiClient } from './client';
import { fetchAllRows } from '../../utils/notes/notePaging';
import type { Customer, CustomerWithAccounts } from '../../types';

export const getCustomers = async (params?: {
  skip?: number;
  limit?: number;
  account_id?: number;
}): Promise<CustomerWithAccounts[]> => {
  // Without an explicit limit the API would stop at 100 customer contacts: read every page instead.
  if (params?.limit === undefined && params?.skip === undefined) {
    return fetchAllRows<CustomerWithAccounts>(async (skip, limit) =>
      (await apiClient.get('/customers', { params: { ...params, skip, limit } })).data
    );
  }
  const response = await apiClient.get('/customers', { params });
  return response.data;
};

export const getCustomer = async (id: number): Promise<CustomerWithAccounts> => {
  const response = await apiClient.get(`/customers/${id}`);
  return response.data;
};

export const createCustomer = async (customer: Partial<Customer>): Promise<Customer> => {
  const response = await apiClient.post('/customers', customer);
  return response.data;
};

export const updateCustomer = async (id: number, customer: Partial<Customer>): Promise<Customer> => {
  const response = await apiClient.put(`/customers/${id}`, customer);
  return response.data;
};

export const deleteCustomer = async (id: number): Promise<void> => {
  await apiClient.delete(`/customers/${id}`);
};

export const updateCustomerAccounts = async (
  id: number,
  accountIds: number[]
): Promise<CustomerWithAccounts> => {
  const response = await apiClient.put(`/customers/${id}/accounts`, accountIds);
  return response.data;
};
