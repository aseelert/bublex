/**
 * Quick Switcher Component
 * ========================
 * 
 * Command palette for fast navigation (Cmd+K / Ctrl+K).
 * Search and navigate to accounts, notes, and action items.
 * 
 * Features:
 *   - Fuzzy search across accounts, notes, and action items
 *   - Keyboard navigation (arrow keys, Enter, Escape)
 *   - Recent items prioritization
 *   - Type indicators (account, note, action item)
 *   - Quick actions (create new note, view statistics, etc.)
 * 
 * Usage:
 *   Add to MainPage or App component with global keyboard listener
 */

import { useEffect, useState, useRef, useCallback } from 'react';
import { Search, FileText, Building2, CheckSquare, Plus, BarChart3, Settings, X } from 'lucide-react';
import { getAccounts, getAllAccountNotes, getActionItems } from '../../services/api';
import type { Account, Note, ActionItem } from '../../types';

interface QuickSwitcherProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (type: 'account' | 'note' | 'action-item', id: number) => void;
  onAction?: (action: string) => void;
}

interface SearchResult {
  id: number;
  type: 'account' | 'note' | 'action-item' | 'action';
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  score: number;
}

function QuickSwitcher({ isOpen, onClose, onNavigate, onAction }: QuickSwitcherProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  // Quick actions
  const quickActions: SearchResult[] = [
    {
      id: 0,
      type: 'action',
      title: 'Create New Note',
      subtitle: 'Start a new note',
      icon: <Plus className="w-4 h-4" />,
      score: 100
    },
    {
      id: 1,
      type: 'action',
      title: 'View Statistics',
      subtitle: 'Open statistics dashboard',
      icon: <BarChart3 className="w-4 h-4" />,
      score: 90
    },
    {
      id: 2,
      type: 'action',
      title: 'Settings',
      subtitle: 'Open application settings',
      icon: <Settings className="w-4 h-4" />,
      score: 80
    }
  ];

  // Load and search data
  const performSearch = useCallback(async (searchQuery: string) => {
    if (!searchQuery.trim()) {
      setResults(quickActions);
      return;
    }

    setLoading(true);
    try {
      const [accounts, actionItems]: [Account[], ActionItem[]] = await Promise.all([
        getAccounts(),
        getActionItems()
      ]);

      const searchResults: SearchResult[] = [];
      const lowerQuery = searchQuery.toLowerCase();

      // Search accounts
      accounts.forEach(account => {
        const score = fuzzyMatch(account.name, lowerQuery);
        if (score > 0) {
          searchResults.push({
            id: account.id,
            type: 'account',
            title: account.name,
            subtitle: `${account.notes_count || 0} notes`,
            icon: <Building2 className="w-4 h-4" />,
            score
          });
        }
      });

      // Search action items
      actionItems.forEach(item => {
        const titleScore = fuzzyMatch(item.title, lowerQuery);
        const descScore = item.description ? fuzzyMatch(item.description, lowerQuery) : 0;
        const score = Math.max(titleScore, descScore);
        
        if (score > 0) {
          searchResults.push({
            id: item.id,
            type: 'action-item',
            title: item.title,
            subtitle: `${item.status}`,
            icon: <CheckSquare className="w-4 h-4" />,
            score
          });
        }
      });

      // Load notes for top 3 matching accounts
      const topAccounts = searchResults
        .filter(r => r.type === 'account')
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);

      for (const accountResult of topAccounts) {
        try {
          const notes: Note[] = await getAllAccountNotes(accountResult.id);
          notes.forEach((note: Note) => {
            const titleScore = fuzzyMatch(note.title, lowerQuery);
            const contentScore = note.content ? fuzzyMatch(note.content, lowerQuery) : 0;
            const score = Math.max(titleScore, contentScore);
            
            if (score > 0) {
              searchResults.push({
                id: note.id,
                type: 'note',
                title: note.title,
                subtitle: accountResult.title,
                icon: <FileText className="w-4 h-4" />,
                score
              });
            }
          });
        } catch (error) {
          console.error(`Failed to load notes for account ${accountResult.id}:`, error);
        }
      }

      // Sort by score and limit results
      searchResults.sort((a, b) => b.score - a.score);
      setResults(searchResults.slice(0, 20));
    } catch (error) {
      console.error('Search failed:', error);
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, [quickActions]);

  // Fuzzy match algorithm
  const fuzzyMatch = (text: string, query: string): number => {
    const textLower = text.toLowerCase();
    const queryLower = query.toLowerCase();
    
    // Exact match
    if (textLower === queryLower) return 100;
    
    // Starts with
    if (textLower.startsWith(queryLower)) return 90;
    
    // Contains
    if (textLower.includes(queryLower)) return 70;
    
    // Fuzzy match
    let score = 0;
    let textIndex = 0;
    
    for (let i = 0; i < queryLower.length; i++) {
      const char = queryLower[i];
      const foundIndex = textLower.indexOf(char, textIndex);
      
      if (foundIndex === -1) return 0;
      
      score += 50 / (foundIndex - textIndex + 1);
      textIndex = foundIndex + 1;
    }
    
    return Math.min(score, 60);
  };

  // Debounced search
  useEffect(() => {
    const timer = setTimeout(() => {
      performSearch(query);
    }, 200);

    return () => clearTimeout(timer);
  }, [query, performSearch]);

  // Focus input when opened
  useEffect(() => {
    if (isOpen && inputRef.current) {
      inputRef.current.focus();
      setQuery('');
      setSelectedIndex(0);
      setResults(quickActions);
    }
  }, [isOpen, quickActions]);

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;

      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          setSelectedIndex(i => Math.min(i + 1, results.length - 1));
          break;
        case 'ArrowUp':
          e.preventDefault();
          setSelectedIndex(i => Math.max(i - 1, 0));
          break;
        case 'Enter':
          e.preventDefault();
          if (results[selectedIndex]) {
            handleSelect(results[selectedIndex]);
          }
          break;
        case 'Escape':
          e.preventDefault();
          onClose();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, results, selectedIndex, onClose]);

  // Scroll selected item into view
  useEffect(() => {
    if (resultsRef.current) {
      const selectedElement = resultsRef.current.children[selectedIndex] as HTMLElement;
      if (selectedElement) {
        selectedElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }, [selectedIndex]);

  const handleSelect = (result: SearchResult) => {
    if (result.type === 'action') {
      onAction?.(result.title);
    } else {
      onNavigate(result.type, result.id);
    }
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-start justify-center pt-[20vh]">
      <div className="bg-surface rounded-lg shadow-2xl w-full max-w-2xl mx-4 overflow-hidden">
        {/* Search input */}
        <div className="flex items-center gap-3 p-4 border-b border-apple-gray-200">
          <Search className="w-5 h-5 text-apple-gray-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search accounts, notes, action items..."
            className="flex-1 outline-none text-lg"
          />
          {loading && (
            <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-primary"></div>
          )}
          <button
            onClick={onClose}
            className="p-1 hover:bg-apple-gray-100 rounded"
            title="Close (Esc)"
          >
            <X className="w-4 h-4 text-apple-gray-400" />
          </button>
        </div>

        {/* Results */}
        <div
          ref={resultsRef}
          className="max-h-[60vh] overflow-y-auto"
        >
          {results.length === 0 ? (
            <div className="p-8 text-center text-apple-gray-500">
              {query ? 'No results found' : 'Start typing to search...'}
            </div>
          ) : (
            results.map((result, index) => (
              <button
                key={`${result.type}-${result.id}`}
                onClick={() => handleSelect(result)}
                className={`w-full flex items-center gap-3 p-3 text-left transition-colors ${
                  index === selectedIndex
                    ? 'bg-primary-light border-l-2 border-primary'
                    : 'hover:bg-apple-gray-50 border-l-2 border-transparent'
                }`}
              >
                <div className={`p-2 rounded ${
                  result.type === 'account' ? 'bg-techsales-light text-techsales' :
                  result.type === 'note' ? 'bg-info-light text-info' :
                  result.type === 'action-item' ? 'bg-success-light text-success' :
                  'bg-apple-gray-100 text-apple-gray-600'
                }`}>
                  {result.icon}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-apple-gray-900 truncate">
                    {result.title}
                  </div>
                  {result.subtitle && (
                    <div className="text-sm text-apple-gray-500 truncate">
                      {result.subtitle}
                    </div>
                  )}
                </div>
                <div className="text-xs text-apple-gray-400 uppercase">
                  {result.type === 'action-item' ? 'Task' : result.type}
                </div>
              </button>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between p-3 border-t border-apple-gray-200 bg-apple-gray-50 text-xs text-apple-gray-500">
          <div className="flex items-center gap-4">
            <span><kbd className="px-2 py-1 bg-surface border border-apple-gray-300 rounded">↑↓</kbd> Navigate</span>
            <span><kbd className="px-2 py-1 bg-surface border border-apple-gray-300 rounded">↵</kbd> Select</span>
            <span><kbd className="px-2 py-1 bg-surface border border-apple-gray-300 rounded">Esc</kbd> Close</span>
          </div>
          <div>
            {results.length} result{results.length !== 1 ? 's' : ''}
          </div>
        </div>
      </div>
    </div>
  );
}

export default QuickSwitcher;