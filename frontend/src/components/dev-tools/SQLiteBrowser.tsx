import { useState, useEffect } from 'react';
import { Database, ChevronRight, Download, Search, ChevronLeft, Image as ImageIcon, FileText } from 'lucide-react';
import { SectionHeader } from '../settings/sections/SectionHeader';
import { fetchApi } from '../../utils/auth/loginRequired';
import { StorageCard } from './StorageCard';

interface Column {
  name: string;
  type: string;
}

interface TableInfo {
  name: string;
  row_count: number;
  columns: Column[];
}

interface TableData {
  table: string;
  schema: Column[];
  data: any[];
  total_rows: number;
  page: number;
  limit: number;
  total_pages: number;
}

interface ImagePreviewData {
  preview: string;
  info: {
    format: string;
    width: number;
    height: number;
    size_bytes: number;
  };
}

export function SQLiteBrowser() {
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [tableFilter, setTableFilter] = useState('');
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [tableData, setTableData] = useState<TableData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingData, setLoadingData] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [sortBy, setSortBy] = useState<string>('');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [imagePreview, setImagePreview] = useState<{ [key: string]: ImagePreviewData }>({});

  useEffect(() => {
    loadTables();
  }, []);

  useEffect(() => {
    if (selectedTable) {
      loadTableData();
    }
  }, [selectedTable, currentPage, sortBy, sortOrder, searchQuery]);

  const loadTables = async () => {
    try {
      setLoading(true);
      const response = await fetchApi('/api/database/sqlite/tables');
      const data = await response.json();
      setTables(data.tables);
      setError(null);
    } catch (err) {
      setError('Failed to load tables');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const loadTableData = async () => {
    if (!selectedTable) return;
    
    try {
      setLoadingData(true);
      const params = new URLSearchParams({
        page: currentPage.toString(),
        limit: '50',
        order: sortOrder,
      });
      
      if (sortBy) params.append('sort_by', sortBy);
      if (searchQuery) params.append('search', searchQuery);
      
      const response = await fetchApi(`/api/database/sqlite/table/${selectedTable}?${params}`);
      const data = await response.json();
      setTableData(data);
      setError(null);
    } catch (err) {
      setError('Failed to load table data');
      console.error(err);
    } finally {
      setLoadingData(false);
    }
  };

  const loadImagePreview = async (tableName: string, rowId: number, columnName: string) => {
    const key = `${tableName}-${rowId}-${columnName}`;
    if (imagePreview[key]) return; // Already loaded
    
    try {
      const response = await fetchApi(`/api/database/sqlite/blob-preview/${tableName}/${rowId}/${columnName}`);
      const data = await response.json();
      setImagePreview(prev => ({ ...prev, [key]: data }));
    } catch (err) {
      console.error('Failed to load image preview:', err);
    }
  };

  const handleExportCSV = async () => {
    if (!selectedTable) return;
    
    try {
      const response = await fetchApi(`/api/database/sqlite/table/${selectedTable}/export`);
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${selectedTable}.csv`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (err) {
      setError('Failed to export CSV');
      console.error(err);
    }
  };

  const handleSort = (columnName: string) => {
    if (sortBy === columnName) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(columnName);
      setSortOrder('asc');
    }
    setCurrentPage(1);
  };

  const renderCellValue = (value: any, columnName: string, row: any) => {
    if (value === null || value === undefined) {
      return <span className="text-apple-gray-400 italic">NULL</span>;
    }

    // Handle image/blob data
    if (typeof value === 'object' && value.type === 'image') {
      const rowId = row.id || row.ID || row.Id;
      const key = `${selectedTable}-${rowId}-${columnName}`;
      const preview = imagePreview[key];
      
      if (!preview && rowId) {
        loadImagePreview(selectedTable!, rowId, columnName);
        return (
          <div className="flex items-center gap-2 text-xs text-apple-gray-600">
            <ImageIcon className="w-4 h-4" />
            <span>Loading preview...</span>
          </div>
        );
      }
      
      if (preview) {
        return (
          <div className="space-y-2">
            <img
              src={preview.preview}
              alt="Preview"
              className="max-w-[200px] max-h-[150px] rounded border border-apple-gray-200"
            />
            <div className="text-xs text-apple-gray-600">
              {preview.info.width}×{preview.info.height} • {preview.info.format} • {formatBytes(preview.info.size_bytes)}
            </div>
          </div>
        );
      }
      
      return (
        <div className="flex items-center gap-2 text-xs text-apple-gray-600">
          <ImageIcon className="w-4 h-4" />
          <span>Image ({formatBytes(value.info?.size_bytes || 0)})</span>
        </div>
      );
    }

    if (typeof value === 'object' && value.type === 'blob') {
      return (
        <div className="flex items-center gap-2 text-xs text-apple-gray-600">
          <FileText className="w-4 h-4" />
          <span>BLOB ({formatBytes(value.size_bytes)})</span>
        </div>
      );
    }

    // Handle JSON
    if (typeof value === 'object') {
      return (
        <pre className="text-xs bg-apple-gray-50 p-2 rounded overflow-auto max-w-md">
          {JSON.stringify(value, null, 2)}
        </pre>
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

    // Regular text
    const strValue = String(value);
    if (strValue.length > 100) {
      return (
        <span className="text-xs" title={strValue}>
          {strValue.substring(0, 100)}...
        </span>
      );
    }
    
    return <span className="text-xs">{strValue}</span>;
  };

  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-apple-gray-500">Loading tables...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-error-light border border-error rounded-lg p-4 text-error-dark">
        {error}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="SQLite Browser"
        description="Browse the tables of the notes database. Read-only."
        badge={
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-apple-gray-100 text-apple-gray-600 text-xs font-medium">
            <Database className="w-3.5 h-3.5" />
            {tables.length} tables
          </span>
        }
      />

      <StorageCard />

      <div className="bz-browser grid grid-cols-12 gap-6">
        {/* Table List */}
        <div className="col-span-2">
          <div className="bz-tlist bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-4">
            <h3 className="text-sm font-semibold text-apple-gray-900 mb-3">Tables <span className="bz-cnt">{tables.length}</span></h3>
            <input
              type="text"
              value={tableFilter}
              onChange={(e) => setTableFilter(e.target.value)}
              placeholder="Filter tables…"
              aria-label="Filter tables"
              className="bz-tfilter w-full mb-2 px-3 py-1.5 text-sm border border-apple-gray-300 rounded-lg"
            />
            <div className="space-y-1">
              {tables.filter((t) => t.name.toLowerCase().includes(tableFilter.trim().toLowerCase())).map((table) => (
                <button
                  key={table.name}
                  title={table.name}
                  onClick={() => {
                    setSelectedTable(table.name);
                    setCurrentPage(1);
                    setSearchQuery('');
                    setSortBy('');
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${
                    selectedTable === table.name
                      ? 'bg-apple-blue-50 text-apple-blue-700 font-medium'
                      : 'text-apple-gray-700 hover:bg-apple-gray-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span>{table.name}</span>
                    <span className="text-xs text-apple-gray-500">{table.row_count}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Table Data */}
        <div className="col-span-10">
          {selectedTable && tableData ? (
            <div className="bz-tdata bg-surface rounded-xl shadow-sm border border-apple-gray-200">
              {/* Header */}
              <div className="p-4 border-b border-apple-gray-200">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-lg font-semibold text-apple-gray-900">{selectedTable}</h3>
                  <button
                    onClick={handleExportCSV}
                    className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200 transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    Export CSV
                  </button>
                </div>
                
                {/* Schema Info */}
                <div className="text-xs text-apple-gray-600 mb-3">
                  <span className="font-medium">Columns:</span>{' '}
                  {tableData.schema.map(col => `${col.name} (${col.type})`).join(', ')}
                </div>

                {/* Search */}
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="Search..."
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
                ) : (
                  <table className="w-full">
                    <thead className="bg-apple-gray-50 border-b border-apple-gray-200">
                      <tr>
                        {tableData.schema.map((col) => (
                          <th
                            key={col.name}
                            onClick={() => handleSort(col.name)}
                            className="px-4 py-3 text-left text-xs font-semibold text-apple-gray-700 cursor-pointer hover:bg-apple-gray-100 transition-colors"
                          >
                            <div className="flex items-center gap-1">
                              {col.name}
                              {sortBy === col.name && (
                                <ChevronRight className={`w-3 h-3 transition-transform ${sortOrder === 'desc' ? 'rotate-90' : '-rotate-90'}`} />
                              )}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-apple-gray-200">
                      {tableData.data.map((row, idx) => (
                        <tr key={idx} className="hover:bg-apple-gray-50">
                          {tableData.schema.map((col) => (
                            <td key={col.name} className="px-4 py-3 text-sm text-apple-gray-900">
                              {renderCellValue(row[col.name], col.name, row)}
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
                  Showing {((currentPage - 1) * tableData.limit) + 1} to {Math.min(currentPage * tableData.limit, tableData.total_rows)} of {tableData.total_rows} rows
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
                    Page {currentPage} of {tableData.total_pages}
                  </span>
                  <button
                    onClick={() => setCurrentPage(p => Math.min(tableData.total_pages, p + 1))}
                    disabled={currentPage === tableData.total_pages}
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
              <p className="text-apple-gray-600">Select a table to view its contents</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}