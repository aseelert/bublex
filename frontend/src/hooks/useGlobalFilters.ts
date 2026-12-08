import { useState, useEffect } from 'react';
import { getPersons } from '../services/api';
import { getString, setString } from '../utils/storage';

interface GlobalFilters {
  techsalesId: number | null;
  techsalesName: string | null;
  search: string;
  onlyWithNotes: boolean;
  accountCount: number;
  filteredAccountCount: number;
}

/**
 * Custom hook to manage global filter state across all pages
 * Persists filters in localStorage and provides real-time updates
 */
export function useGlobalFilters() {
  const [filters, setFilters] = useState<GlobalFilters>(() => {
    // Load from localStorage on mount
    const saved = getString('globalFilters');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (error) {
        console.error('Failed to parse saved filters:', error);
      }
    }
    return {
      techsalesId: null,
      techsalesName: null,
      search: '',
      onlyWithNotes: false,
      accountCount: 0,
      filteredAccountCount: 0,
    };
  });

  // Save to localStorage whenever filters change
  useEffect(() => {
    setString('globalFilters', JSON.stringify(filters));
  }, [filters]);

  // Load techsales name when techsalesId changes
  useEffect(() => {
    if (filters.techsalesId && !filters.techsalesName) {
      const loadTechsalesName = async () => {
        try {
          const persons = await getPersons();
          const person = persons.find(p => p.id === filters.techsalesId);
          if (person) {
            setFilters(prev => ({ ...prev, techsalesName: person.name }));
          }
        } catch (error) {
          console.error('Failed to load techsales name:', error);
        }
      };
      loadTechsalesName();
    } else if (!filters.techsalesId && filters.techsalesName) {
      // Clear name if ID is cleared
      setFilters(prev => ({ ...prev, techsalesName: null }));
    }
  }, [filters.techsalesId, filters.techsalesName]);

  return { filters, setFilters };
}