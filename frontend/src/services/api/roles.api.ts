/**
 * Roles API
 * CRUD operations for person roles
 */
import { apiClient } from './client';
import type { Role, Person } from '../../types';

export const getRoles = async (): Promise<Role[]> => {
  const response = await apiClient.get('/roles');
  return response.data;
};

export const getRole = async (id: number): Promise<Role> => {
  const response = await apiClient.get(`/roles/${id}`);
  return response.data;
};

export const createRole = async (role: {
  name: string;
  description?: string;
  color?: string;
  icon_name?: string;
}): Promise<Role> => {
  const response = await apiClient.post('/roles', role);
  return response.data;
};

export const updateRole = async (
  id: number,
  role: { name?: string; description?: string; color?: string; icon_name?: string }
): Promise<Role> => {
  const response = await apiClient.put(`/roles/${id}`, role);
  return response.data;
};

export const deleteRole = async (id: number): Promise<void> => {
  await apiClient.delete(`/roles/${id}`);
};

export const getRolePersons = async (roleId: number): Promise<Person[]> => {
  const response = await apiClient.get(`/roles/${roleId}/persons`);
  return response.data;
};
