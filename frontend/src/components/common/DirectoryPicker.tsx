import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Folder, ChevronRight, Home, Plus, FileText } from 'lucide-react';
import { getHomeDirectory, listDirectories, createDirectory } from '../../services/api';
import type { DirectoryListResponse } from '../../types';
import { useEscapeClose } from '../../hooks/useDialogClose';

const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
};

const formatDate = (isoString: string): string => {
  const date = new Date(isoString);
  return date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

interface DirectoryPickerProps {
  currentPath: string;
  onSelect: (path: string) => void;
  onClose: () => void;
  /** Dialog title; default "Select Backup Directory". */
  title?: string;
  /** Show the backup files of the folder (default true; off when the picker is not used for backups). */
  showFiles?: boolean;
}

export function DirectoryPicker({ currentPath, onSelect, onClose, title = 'Select Backup Directory', showFiles = true }: DirectoryPickerProps) {
  useEscapeClose(onClose);
  const [directoryData, setDirectoryData] = useState<DirectoryListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);

  useEffect(() => {
    // Always start at the current path (which should be absolute from backend)
    if (currentPath) {
      loadDirectory(currentPath, true); // a folder that does not exist yet: open the nearest one above it
    } else {
      loadHomeDirectory();
    }
  }, []);

  const loadDirectory = async (path?: string, nearest = false) => {
    setLoading(true);
    setError(null);
    try {
      const data = await listDirectories(path, nearest);
      setDirectoryData(data);
    } catch (err) {
      setError('Failed to load directory. Trying home directory...');
      console.error('Error loading directory:', err);
      // If failed, try home directory
      setTimeout(() => loadHomeDirectory(), 1000);
    } finally {
      setLoading(false);
    }
  };

  const loadHomeDirectory = async () => {
    try {
      const { path } = await getHomeDirectory();
      loadDirectory(path);
    } catch (err) {
      setError('Failed to load home directory');
      console.error('Error loading home directory:', err);
    }
  };

  const handleDirectoryClick = (path: string) => {
    loadDirectory(path);
  };

  const handleHomeClick = () => {
    loadHomeDirectory();
  };

  const handleCreateFolder = async () => {
    if (!newFolderName.trim() || !directoryData) return;
    
    try {
      const newPath = `${directoryData.current_path}/${newFolderName.trim()}`;
      await createDirectory(newPath);
      setNewFolderName('');
      setShowNewFolder(false);
      // Reload current directory
      loadDirectory(directoryData.current_path);
    } catch (err) {
      setError('Failed to create directory');
      console.error('Error creating directory:', err);
    }
  };

  const handleSelect = () => {
    if (directoryData) {
      onSelect(directoryData.current_path);
      onClose();
    }
  };

  // Split path into breadcrumb parts
  const pathParts = directoryData?.current_path.split('/').filter(Boolean) || [];

  // Rendered into <body>: inside a settings panel a transformed ancestor would clip it and the side rail would cover it.
  return createPortal(
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4" style={{ zIndex: 1000 }} role="dialog" aria-modal="true">
      <div className="bg-surface rounded-xl shadow-2xl w-full max-h-[90vh] flex flex-col" style={{ maxWidth: 880 }}>
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-apple-gray-200">
          <h2 className="text-lg font-semibold text-apple-gray-900">{title}</h2>
          <button
            onClick={onClose}
            className="p-1 hover:bg-apple-gray-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5 text-apple-gray-500" />
          </button>
        </div>

        {/* Breadcrumb Navigation */}
        {directoryData && (
          <div className="px-4 py-3 border-b border-apple-gray-200 bg-apple-gray-50">
            <div className="flex items-center gap-2 text-sm overflow-x-auto">
              <button
                onClick={handleHomeClick}
                className="flex items-center gap-1 px-2 py-1 hover:bg-apple-gray-200 rounded transition-colors flex-shrink-0"
              >
                <Home className="w-4 h-4" />
              </button>
              {pathParts.map((part, index) => {
                const pathUpToHere = '/' + pathParts.slice(0, index + 1).join('/');
                return (
                  <div key={index} className="flex items-center gap-2 flex-shrink-0">
                    <ChevronRight className="w-4 h-4 text-apple-gray-400" />
                    <button
                      onClick={() => loadDirectory(pathUpToHere)}
                      className="px-2 py-1 hover:bg-apple-gray-200 rounded transition-colors"
                    >
                      {part}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Directory and Files List */}
        <div className="flex-1 overflow-y-auto p-4 min-h-[400px]">
          {loading && (
            <div className="text-center py-8 text-apple-gray-500">Loading...</div>
          )}

          {error && (
            <div className="text-center py-8 text-error">{error}</div>
          )}

          {directoryData && !loading && (
            <div className="space-y-4">
              {/* Directories Section */}
              <div className="space-y-1">
                {directoryData.directories.length === 0 ? (
                  <div className="text-center py-4 text-apple-gray-500 text-sm">
                    No subdirectories found
                  </div>
                ) : (
                  directoryData.directories.map((dir) => (
                    <button
                      key={dir.path}
                      onClick={() => handleDirectoryClick(dir.path)}
                      className="w-full flex items-center gap-3 px-3 py-2 hover:bg-apple-gray-100 rounded-lg transition-colors text-left"
                    >
                      <Folder className={`w-5 h-5 flex-shrink-0 ${dir.is_parent ? 'text-apple-gray-400' : 'text-apple-blue-500'}`} />
                      <span className="text-sm text-apple-gray-900">{dir.name}</span>
                    </button>
                  ))
                )}
              </div>

              {/* Files Section */}
              {showFiles && directoryData.files && directoryData.files.length > 0 && (
                <div className="border-t border-apple-gray-200 pt-4">
                  <h3 className="text-xs font-semibold text-apple-gray-500 uppercase mb-2 px-3">
                    Backup Files in this Directory ({directoryData.files.length})
                  </h3>
                  <div className="space-y-1">
                    {directoryData.files.map((file) => (
                      <div
                        key={file.path}
                        className="w-full flex items-center gap-3 px-3 py-2 bg-apple-gray-50 rounded-lg"
                      >
                        <FileText className="w-5 h-5 flex-shrink-0 text-apple-gray-400" />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm text-apple-gray-900 truncate">{file.name}</div>
                          <div className="text-xs text-apple-gray-500">
                            {formatFileSize(file.size)} • {formatDate(file.modified)}
                          </div>
                        </div>
                        <span className={`px-2 py-1 text-xs font-medium rounded-full flex-shrink-0 ${
                          file.type === 'milvus'
                            ? 'bg-techsales-light text-techsales-dark'
                            : 'bg-info-light text-info-dark'
                        }`}>
                          {file.type === 'milvus' ? 'Milvus' : 'SQLite'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* New Folder Input */}
              {showNewFolder && (
                <div className="flex items-center gap-2 px-3 py-2 bg-apple-gray-50 rounded-lg">
                  <Folder className="w-5 h-5 text-apple-gray-400" />
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCreateFolder();
                      if (e.key === 'Escape') {
                        setShowNewFolder(false);
                        setNewFolderName('');
                      }
                    }}
                    placeholder="New folder name"
                    className="flex-1 px-2 py-1 text-sm border border-apple-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                    autoFocus
                  />
                  <button
                    onClick={handleCreateFolder}
                    className="px-3 py-1 text-sm bg-apple-blue-600 text-white rounded hover:bg-apple-blue-700 transition-colors"
                  >
                    Create
                  </button>
                  <button
                    onClick={() => {
                      setShowNewFolder(false);
                      setNewFolderName('');
                    }}
                    className="px-3 py-1 text-sm bg-apple-gray-200 text-apple-gray-700 rounded hover:bg-apple-gray-300 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between p-4 border-t border-apple-gray-200 bg-apple-gray-50">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowNewFolder(true)}
              disabled={showNewFolder}
              className="flex items-center gap-2 px-3 py-2 text-sm font-medium bg-apple-gray-200 text-apple-gray-700 rounded-lg hover:bg-apple-gray-300 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Plus className="w-4 h-4" />
              New Folder
            </button>
          </div>
          
          <div className="flex items-center gap-2">
            <div className="text-xs text-apple-gray-500 mr-2 max-w-md truncate">
              {directoryData?.current_path}
            </div>
            <button
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium bg-apple-gray-200 text-apple-gray-700 rounded-lg hover:bg-apple-gray-300 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSelect}
              className="px-4 py-2 text-sm font-medium bg-apple-blue-600 text-white rounded-lg hover:bg-apple-blue-700 transition-colors"
            >
              Select
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
