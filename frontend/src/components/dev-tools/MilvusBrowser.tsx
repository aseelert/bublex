import { useState, useEffect } from 'react';
import { Database, ChevronRight, ChevronLeft, Search } from 'lucide-react';
import { SectionHeader } from '../settings/sections/SectionHeader';
import { fetchApi } from '../../utils/auth/loginRequired';

interface Field {
  name: string;
  type: string;
  dimension?: number;
  is_primary?: boolean;
}

interface CollectionInfo {
  name: string;
  num_entities: number;
  dimension: number | null;
  fields: Field[];
}

interface CollectionData {
  collection: string;
  schema: Field[];
  data: any[];
  total_entities: number;
  page: number;
  limit: number;
  total_pages: number;
}

export function MilvusBrowser() {
  const [collections, setCollections] = useState<CollectionInfo[]>([]);
  const [selectedCollection, setSelectedCollection] = useState<string | null>(null);
  const [collectionData, setCollectionData] = useState<CollectionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingData, setLoadingData] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offMessage, setOffMessage] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [noteIdFilter, setNoteIdFilter] = useState('');

  useEffect(() => {
    loadCollections();
  }, []);

  useEffect(() => {
    if (selectedCollection) {
      loadCollectionData();
    }
  }, [selectedCollection, currentPage, noteIdFilter]);

  const loadCollections = async () => {
    try {
      setLoading(true);
      const response = await fetchApi('/api/database/milvus/collections');
      const data = await response.json();
      setCollections(data.collections);
      setError(null);
      // Search by meaning is off (#114): the store is not opened; say why instead of an empty list
      setOffMessage(data.off ? (data.message || 'Search by meaning is off: there is no vector store to show.') : null);
    } catch (err) {
      setError('Failed to load collections. Milvus may not be available.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const loadCollectionData = async () => {
    if (!selectedCollection) return;
    
    try {
      setLoadingData(true);
      const params = new URLSearchParams({
        page: currentPage.toString(),
        limit: '50',
      });
      
      if (noteIdFilter) {
        params.append('note_id', noteIdFilter);
      }
      
      const response = await fetchApi(`/api/database/milvus/collection/${selectedCollection}?${params}`);
      const data = await response.json();
      setCollectionData(data);
      setError(null);
    } catch (err) {
      setError('Failed to load collection data');
      console.error(err);
    } finally {
      setLoadingData(false);
    }
  };

  const renderFieldValue = (value: any, _fieldName: string) => {
    if (value === null || value === undefined) {
      return <span className="text-apple-gray-400 italic">NULL</span>;
    }

    // Handle embedding vectors
    if (typeof value === 'object' && value.truncated) {
      return (
        <div className="space-y-1">
          <div className="text-xs font-mono bg-apple-gray-50 p-2 rounded">
            [{value.preview.map((v: number) => v.toFixed(4)).join(', ')}, ...]
          </div>
          <div className="text-xs text-apple-gray-600">
            Vector dimension: {value.dimension}
          </div>
        </div>
      );
    }

    // Handle timestamps
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
      try {
        const date = new Date(value);
        return (
          <span className="text-xs">
            {date.toLocaleString()}
          </span>
        );
      } catch {
        return <span className="text-xs">{value}</span>;
      }
    }

    // Handle long text
    const strValue = String(value);
    if (strValue.length > 200) {
      return (
        <div className="space-y-1">
          <div className="text-xs bg-apple-gray-50 p-2 rounded max-h-32 overflow-auto">
            {strValue}
          </div>
          <div className="text-xs text-apple-gray-600">
            {strValue.length} characters
          </div>
        </div>
      );
    }
    
    return <span className="text-xs">{strValue}</span>;
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-apple-gray-500">Loading collections...</div>
      </div>
    );
  }

  if (offMessage) {
    return (
      <div className="bg-apple-gray-100 border border-apple-gray-200 rounded-lg p-4 text-sm text-apple-gray-700" data-testid="vector-store-off">
        {offMessage}
      </div>
    );
  }

  if (error && collections.length === 0) {
    return (
      <div className="bg-error-light border border-error rounded-lg p-4 text-error-dark">
        {error}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Milvus Browser"
        description="Inspect the vector collections behind semantic search."
        badge={
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-apple-gray-100 text-apple-gray-600 text-xs font-medium">
            <Database className="w-3.5 h-3.5" />
            {collections.length} collections
          </span>
        }
      />

      <div className="bz-browser grid grid-cols-12 gap-6">
        {/* Collection List */}
        <div className="col-span-2">
          <div className="bz-tlist bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-4">
            <h3 className="text-sm font-semibold text-apple-gray-900 mb-3">Collections</h3>
            <div className="space-y-2">
              {collections.map((collection) => (
                <button
                  key={collection.name}
                  onClick={() => {
                    setSelectedCollection(collection.name);
                    setCurrentPage(1);
                    setNoteIdFilter('');
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${
                    selectedCollection === collection.name
                      ? 'bg-apple-blue-50 text-apple-blue-700 font-medium'
                      : 'text-apple-gray-700 hover:bg-apple-gray-50'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="font-medium">{collection.name}</div>
                    <div className="text-xs text-apple-gray-500">
                      {collection.num_entities.toLocaleString()} vectors
                    </div>
                    {collection.dimension && (
                      <div className="text-xs text-apple-gray-500">
                        Dim: {collection.dimension}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Collection Data */}
        <div className="col-span-10">
          {selectedCollection && collectionData ? (
            <div className="bz-tdata bg-surface rounded-xl shadow-sm border border-apple-gray-200">
              {/* Header */}
              <div className="p-4 border-b border-apple-gray-200">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-lg font-semibold text-apple-gray-900">{selectedCollection}</h3>
                  <div className="text-sm text-apple-gray-600">
                    {collectionData.total_entities.toLocaleString()} total vectors
                  </div>
                </div>
                
                {/* Schema Info */}
                <div className="text-xs text-apple-gray-600 mb-3">
                  <span className="font-medium">Fields:</span>{' '}
                  {collectionData.schema.map(field => {
                    let fieldDesc = `${field.name} (${field.type})`;
                    if (field.dimension) fieldDesc += ` [dim: ${field.dimension}]`;
                    if (field.is_primary) fieldDesc += ' [PK]';
                    return fieldDesc;
                  }).join(', ')}
                </div>

                {/* Filter by note_id */}
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
                  <input
                    type="text"
                    value={noteIdFilter}
                    onChange={(e) => {
                      setNoteIdFilter(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="Filter by note_id..."
                    className="w-full pl-10 pr-4 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                  />
                </div>
              </div>

              {/* Table */}
              <div className="overflow-x-auto">
                {loadingData ? (
                  <div className="flex items-center justify-center h-64">
                    <div className="text-apple-gray-500">Loading data...</div>
                  </div>
                ) : collectionData.data.length === 0 ? (
                  <div className="flex items-center justify-center h-64">
                    <div className="text-apple-gray-500">No data found</div>
                  </div>
                ) : (
                  <table className="w-full">
                    <thead className="bg-apple-gray-50 border-b border-apple-gray-200">
                      <tr>
                        {collectionData.schema.map((field) => (
                          <th
                            key={field.name}
                            className="px-4 py-3 text-left text-xs font-semibold text-apple-gray-700"
                          >
                            <div className="flex items-center gap-1">
                              {field.name}
                              {field.is_primary && (
                                <span className="text-xs text-apple-blue-600">(PK)</span>
                              )}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-apple-gray-200">
                      {collectionData.data.map((row, idx) => (
                        <tr key={idx} className="hover:bg-apple-gray-50">
                          {collectionData.schema.map((field) => (
                            <td key={field.name} className="px-4 py-3 text-sm text-apple-gray-900 align-top">
                              {renderFieldValue(row[field.name], field.name)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Pagination */}
              <div className="p-4 border-t border-apple-gray-200 flex items-center justify-between">
                <div className="text-sm text-apple-gray-600">
                  Showing {((currentPage - 1) * collectionData.limit) + 1} to {Math.min(currentPage * collectionData.limit, collectionData.total_entities)} of {collectionData.total_entities} vectors
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="px-3 py-1.5 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Previous
                  </button>
                  <span className="text-sm text-apple-gray-600">
                    Page {currentPage} of {collectionData.total_pages}
                  </span>
                  <button
                    onClick={() => setCurrentPage(p => Math.min(collectionData.total_pages, p + 1))}
                    disabled={currentPage === collectionData.total_pages}
                    className="px-3 py-1.5 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
                  >
                    Next
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-8 text-center">
              <Database className="w-12 h-12 text-apple-gray-300 mx-auto mb-3" />
              <p className="text-apple-gray-600">Select a collection to view its contents</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}