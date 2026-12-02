/**
 * Base Axios Client
 * Shared HTTP client instance for all API calls
 */
import axios from 'axios';

export const apiClient = axios.create({
  baseURL: '/api',
  headers: {
    'Content-Type': 'application/json',
  },
});
