/**
 * Note Version History Component
 * ===============================
 * 
 * Displays version history for a note with restore and compare capabilities.
 * 
 * Features:
 *   - List all versions with timestamps
 *   - View version content
 *   - Restore to previous version
 *   - Compare versions (diff view)
 */
import { rowButtonProps } from '../../utils/a11y';
import { useState, useEffect } from 'react';
import { X, History, RotateCcw, Eye, GitCompare, Clock, User, Trash2, Trash } from 'lucide-react';
import {
  getNoteVersions,
  getNoteVersion,
  restoreNoteVersion,
  compareNoteVersions,
  deleteNoteVersion,
  deleteOldVersions,
  type NoteVersion,
  type VersionComparisonResponse
} from '../../services/api';
import { useEscapeClose } from '../../hooks/useDialogClose';
import BxSelect from '../common/BxSelect';
import { showToast } from '../common/Toast';
import { confirmDialog } from '../common/confirmDialog';

interface NoteVersionHistoryProps {
  noteId: number;
  onClose: () => void;
  onRestore: () => void; // Callback to refresh note after restore
}

export default function NoteVersionHistory({ noteId, onClose, onRestore }: NoteVersionHistoryProps) {
  useEscapeClose(onClose);
  const [versions, setVersions] = useState<NoteVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedVersion, setSelectedVersion] = useState<NoteVersion | null>(null);
  const [comparison, setComparison] = useState<VersionComparisonResponse | null>(null);
  const [compareVersion1, setCompareVersion1] = useState<number | null>(null);
  const [compareVersion2, setCompareVersion2] = useState<number | null>(null);

  useEffect(() => {
    loadVersions();
  }, [noteId]);

  const loadVersions = async () => {
    try {
      setLoading(true);
      const response = await getNoteVersions(noteId);
      setVersions(response.versions);
    } catch (error) {
      console.error('Failed to load versions:', error);
      showToast('Failed to load version history', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleViewVersion = async (versionNumber: number) => {
    try {
      console.log(`Loading version ${versionNumber} for note ${noteId}`);
      const version = await getNoteVersion(noteId, versionNumber);
      console.log('Version loaded:', version);
      setSelectedVersion(version);
      setComparison(null);
    } catch (error: any) {
      console.error('Failed to load version:', error);
      console.error('Error response:', error.response);
      
      let errorMessage = 'Unknown error';
      if (error.response?.data?.detail) {
        errorMessage = typeof error.response.data.detail === 'string'
          ? error.response.data.detail
          : JSON.stringify(error.response.data.detail);
      } else if (error.message) {
        errorMessage = error.message;
      }
      
      showToast(`Failed to load version details: ${errorMessage}`, 'error');
    }
  };

  const handleRestore = async (versionNumber: number) => {
    if (!(await confirmDialog({ title: 'Restore version?', message: `Restore note to version ${versionNumber}? This will create a new version with the restored content.`, confirmLabel: 'Restore' }))) {
      return;
    }

    try {
      await restoreNoteVersion(noteId, versionNumber);
      showToast('Note restored successfully', 'success');
      onRestore();
      onClose();
    } catch (error) {
      console.error('Failed to restore version:', error);
      showToast('Failed to restore version', 'error');
    }
  };

  const handleDeleteVersion = async (versionNumber: number) => {
    if (!(await confirmDialog({ title: 'Delete version?', message: `Delete version ${versionNumber}? This action cannot be undone.`, confirmLabel: 'Delete' }))) {
      return;
    }

    try {
      await deleteNoteVersion(noteId, versionNumber);
      showToast('Version deleted successfully', 'success');
      loadVersions();
    } catch (error: any) {
      console.error('Failed to delete version:', error);
      let errorMessage = 'Unknown error';
      if (error.response?.data?.detail) {
        errorMessage = typeof error.response.data.detail === 'string'
          ? error.response.data.detail
          : JSON.stringify(error.response.data.detail);
      } else if (error.message) {
        errorMessage = error.message;
      }
      showToast(`Failed to delete version: ${errorMessage}`, 'error');
    }
  };

  const handleDeleteOldVersions = async () => {
    const keepCount = prompt('How many recent versions do you want to keep?', '1');
    if (!keepCount) return;

    const keep = parseInt(keepCount);
    if (isNaN(keep) || keep < 1) {
      showToast('Please enter a valid number (minimum 1)', 'warning');
      return;
    }

    if (!(await confirmDialog({ title: 'Delete old versions?', message: `Delete all versions except the ${keep} most recent? This action cannot be undone.`, confirmLabel: 'Delete' }))) {
      return;
    }

    try {
      const result = await deleteOldVersions(noteId, keep);
      showToast(result.message, 'success');
      loadVersions();
    } catch (error: any) {
      console.error('Failed to delete old versions:', error);
      let errorMessage = 'Unknown error';
      if (error.response?.data?.detail) {
        errorMessage = typeof error.response.data.detail === 'string'
          ? error.response.data.detail
          : JSON.stringify(error.response.data.detail);
      } else if (error.message) {
        errorMessage = error.message;
      }
      showToast(`Failed to delete old versions: ${errorMessage}`, 'error');
    }
  };

  const handleCompare = async () => {
    if (!compareVersion1 || !compareVersion2) {
      showToast('Please select two versions to compare', 'warning');
      return;
    }

    if (compareVersion1 === compareVersion2) {
      showToast('Please select two different versions to compare', 'warning');
      return;
    }

    try {
      console.log(`Comparing versions: ${compareVersion1} vs ${compareVersion2}`); // Debug log
      const result = await compareNoteVersions(noteId, compareVersion1, compareVersion2);
      console.log('Comparison result:', result); // Debug log
      setComparison(result);
      setSelectedVersion(null);
    } catch (error: any) {
      console.error('Failed to compare versions - Full error:', error);
      console.error('Error response:', error.response);
      
      // Extract error message properly
      let errorMessage = 'Unknown error';
      
      if (error.response) {
        // Server responded with error
        if (typeof error.response.data === 'string') {
          errorMessage = error.response.data;
        } else if (error.response.data?.detail) {
          if (typeof error.response.data.detail === 'string') {
            errorMessage = error.response.data.detail;
          } else {
            errorMessage = JSON.stringify(error.response.data.detail);
          }
        } else {
          errorMessage = `Server error: ${error.response.status} ${error.response.statusText}`;
        }
      } else if (error.message) {
        errorMessage = error.message;
      } else if (typeof error === 'string') {
        errorMessage = error;
      } else {
        errorMessage = JSON.stringify(error);
      }
      
      showToast(`Failed to compare versions: ${errorMessage}`, 'error');
    }
  };

  const formatDate = (dateString: string) => {
    // The API returns naive UTC timestamps (no zone suffix); without 'Z' the browser reads them as local time
    const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(dateString);
    const date = new Date(hasZone ? dateString : `${dateString}Z`);
    return date.toLocaleString();
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-surface rounded-lg shadow-xl max-w-6xl w-full max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-info" />
            <h2 className="text-xl font-semibold">Version History</h2>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-hidden flex">
          {/* Version List */}
          <div className="w-1/3 border-r overflow-y-auto p-4">
            <div className="mb-4">
              <h3 className="font-medium mb-2">Compare Versions</h3>
              <div className="flex gap-2 mb-2">
                <BxSelect
                  value={compareVersion1 || ''}
                  onChange={(e) => setCompareVersion1(Number(e.target.value))}
                  className="flex-1 px-2 py-1 border rounded text-sm"
                >
                  <option value="">Select v1</option>
                  {versions.map(v => (
                    <option key={v.id} value={v.version_number}>
                      Version {v.version_number}
                    </option>
                  ))}
                </BxSelect>
                <BxSelect
                  value={compareVersion2 || ''}
                  onChange={(e) => setCompareVersion2(Number(e.target.value))}
                  className="flex-1 px-2 py-1 border rounded text-sm"
                >
                  <option value="">Select v2</option>
                  {versions.map(v => (
                    <option key={v.id} value={v.version_number}>
                      Version {v.version_number}
                    </option>
                  ))}
                </BxSelect>
              </div>
              <button
                onClick={handleCompare}
                disabled={!compareVersion1 || !compareVersion2}
                className="w-full px-3 py-2 bg-primary text-white rounded hover:bg-primary-hover disabled:bg-gray-300 disabled:cursor-not-allowed flex items-center justify-center gap-2 text-sm"
              >
                <GitCompare className="w-4 h-4" />
                Compare
              </button>
            </div>

            <div className="flex items-center justify-between mb-2">
              <h3 className="font-medium">All Versions ({versions.length})</h3>
              {versions.length > 1 && (
                <button
                  onClick={handleDeleteOldVersions}
                  className="text-xs px-2 py-1 bg-error-light hover:bg-error-light text-error-dark rounded flex items-center gap-1"
                  title="Delete old versions"
                >
                  <Trash className="w-3 h-3" />
                  Cleanup
                </button>
              )}
            </div>
            {loading ? (
              <div className="text-center py-8 text-gray-500">Loading...</div>
            ) : (
              <div className="space-y-2">
                {versions.map((version) => (
                  <div
                    key={version.id}
                    className={`p-3 border rounded-lg hover:bg-gray-50 cursor-pointer transition-colors ${
                      selectedVersion?.id === version.id ? 'bg-info-light border-info' : ''
                    }`}
                    {...rowButtonProps(() => handleViewVersion(version.version_number))}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-medium text-sm">Version {version.version_number}</span>
                      <span className="text-xs text-gray-500 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatDate(version.created_at)}
                      </span>
                    </div>
                    <div className="text-xs text-gray-600 truncate">{version.title}</div>
                    {version.change_summary && (
                      <div className="text-xs text-gray-500 mt-1">{version.change_summary}</div>
                    )}
                    <div className="flex gap-2 mt-2">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleViewVersion(version.version_number);
                        }}
                        className="flex-1 px-2 py-1 text-xs bg-gray-100 hover:bg-gray-200 rounded flex items-center justify-center gap-1"
                        title="View"
                      >
                        <Eye className="w-3 h-3" />
                        View
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRestore(version.version_number);
                        }}
                        className="flex-1 px-2 py-1 text-xs bg-info-light hover:bg-info-light/80 text-info-dark rounded flex items-center justify-center gap-1"
                        title="Restore"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore
                      </button>
                      {version.version_number !== versions[0].version_number && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteVersion(version.version_number);
                          }}
                          className="flex-1 px-2 py-1 text-xs bg-error-light hover:bg-error-light text-error-dark rounded flex items-center justify-center gap-1"
                          title="Delete"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Content View */}
          <div className="flex-1 overflow-y-auto p-4">
            {selectedVersion ? (
              <div>
                <div className="mb-4 pb-4 border-b">
                  <h3 className="text-lg font-semibold mb-2">Version {selectedVersion.version_number}</h3>
                  <div className="text-sm text-gray-600 space-y-1">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4" />
                      {formatDate(selectedVersion.created_at)}
                    </div>
                    {selectedVersion.created_by && (
                      <div className="flex items-center gap-2">
                        <User className="w-4 h-4" />
                        {selectedVersion.created_by}
                      </div>
                    )}
                    {selectedVersion.change_summary && (
                      <div className="text-gray-500 italic">{selectedVersion.change_summary}</div>
                    )}
                  </div>
                </div>
                <div>
                  <h4 className="font-medium mb-2">Title:</h4>
                  <div className="p-3 bg-gray-50 rounded mb-4">{selectedVersion.title}</div>
                  
                  <h4 className="font-medium mb-2">Content:</h4>
                  <div className="p-3 bg-gray-50 rounded whitespace-pre-wrap font-mono text-sm">
                    {selectedVersion.content || '(No content)'}
                  </div>
                </div>
              </div>
            ) : comparison ? (
              <div>
                <div className="mb-4 pb-4 border-b">
                  <h3 className="text-lg font-semibold mb-2">Version Comparison</h3>
                  <div className="flex gap-4 text-sm">
                    <div>
                      <span className="font-medium">Version {comparison.version1.number}:</span>
                      <div className="text-gray-600">{comparison.version1.title}</div>
                      <div className="text-gray-500 text-xs">{formatDate(comparison.version1.created_at)}</div>
                    </div>
                    <div className="text-gray-400">→</div>
                    <div>
                      <span className="font-medium">Version {comparison.version2.number}:</span>
                      <div className="text-gray-600">{comparison.version2.title}</div>
                      <div className="text-gray-500 text-xs">{formatDate(comparison.version2.created_at)}</div>
                    </div>
                  </div>
                  <div className="mt-2 flex gap-4 text-sm">
                    <span className="text-success">+{comparison.stats.additions} additions</span>
                    <span className="text-error">-{comparison.stats.deletions} deletions</span>
                    <span className="text-gray-600">{comparison.stats.total_changes} total changes</span>
                  </div>
                </div>
                <div className="font-mono text-sm bg-gray-50 p-4 rounded overflow-x-auto">
                  {comparison.diff && Array.isArray(comparison.diff) && comparison.diff.length > 0 ? (
                    comparison.diff.map((line, idx) => (
                      <div
                        key={idx}
                        className={`${
                          line.startsWith('+') && !line.startsWith('+++') ? 'bg-success-light text-success-dark' :
                          line.startsWith('-') && !line.startsWith('---') ? 'bg-error-light text-error-dark' :
                          line.startsWith('@@') ? 'bg-info-light text-blue-800 font-bold' :
                          'text-gray-600'
                        }`}
                      >
                        {line}
                      </div>
                    ))
                  ) : (
                    <div className="text-gray-500 text-center py-4">
                      No differences found between these versions
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-center h-full text-gray-400">
                <div className="text-center">
                  <History className="w-16 h-16 mx-auto mb-4 opacity-50" />
                  <p>Select a version to view its content</p>
                  <p className="text-sm mt-2">or compare two versions to see changes</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}