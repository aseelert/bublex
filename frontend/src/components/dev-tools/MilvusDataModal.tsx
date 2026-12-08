/**
 * MilvusDataModal Component
 * =========================
 * 
 * Displays Milvus data for a note in a nicely formatted table.
 * Shows all chunks related to the selected note with all stored fields.
 * 
 * This is a debug/inspection tool to see how data is stored in Milvus.
 */

import { useEffect, useState } from 'react';
import { X, Database, Loader2, AlertCircle } from 'lucide-react';
import { getMilvusChunksForNote } from '../../services/api';
import type { MilvusChunk } from '../../services/api';
import { useEscapeClose } from '../../hooks/useDialogClose';

interface MilvusDataModalProps {
  noteId: number;
  noteTitle: string;
  onClose: () => void;
}

function MilvusDataModal({ noteId, noteTitle, onClose }: MilvusDataModalProps) {
  const [chunks, setChunks] = useState<MilvusChunk[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const loadMilvusData = async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await getMilvusChunksForNote(noteId);
        setChunks(response.chunks || []);
      } catch (err: any) {
        console.error('Failed to load Milvus data:', err);
        setError(err.response?.data?.detail || err.message || 'Failed to load Milvus data');
      } finally {
        setLoading(false);
      }
    };

    loadMilvusData();
  }, [noteId]);

  useEscapeClose(onClose);

  return (
    <div role="presentation"
      className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div role="presentation"
        className="bg-surface rounded-lg shadow-2xl max-w-6xl w-full max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-apple-gray-200">
          <div className="flex items-center gap-3">
            <Database className="w-5 h-5 text-techsales" />
            <div>
              <h2 className="text-xl font-semibold text-apple-gray-900">Milvus Data</h2>
              <p className="text-sm text-apple-gray-500">
                Note: {noteTitle} (ID: {noteId})
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors"
            title="Close (ESC)"
          >
            <X className="w-5 h-5 text-apple-gray-600" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-auto p-6">
          {loading && (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 text-apple-blue-600 animate-spin" />
              <span className="ml-3 text-apple-gray-600">Loading Milvus data...</span>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-3 p-4 bg-error-light border border-error rounded-lg text-error-dark">
              <AlertCircle className="w-5 h-5 flex-shrink-0" />
              <div>
                <p className="font-semibold">Error loading Milvus data</p>
                <p className="text-sm">{error}</p>
              </div>
            </div>
          )}

          {!loading && !error && chunks.length === 0 && (
            <div className="text-center py-12">
              <Database className="w-12 h-12 text-apple-gray-300 mx-auto mb-4" />
              <p className="text-apple-gray-600 font-medium">No Milvus data found</p>
              <p className="text-sm text-apple-gray-500 mt-2">
                This note has no embeddings stored in Milvus. Try regenerating the embedding.
              </p>
            </div>
          )}

          {!loading && !error && chunks.length > 0 && (
            <div className="space-y-6">
              <div className="bg-apple-blue-50 border border-apple-blue-200 rounded-lg p-4">
                <p className="text-sm text-apple-blue-800">
                  <strong>{chunks.length}</strong> chunk{chunks.length !== 1 ? 's' : ''} found in Milvus
                </p>
              </div>

              {chunks.map((chunk) => (
                <div
                  key={chunk.id}
                  className="border border-apple-gray-200 rounded-lg overflow-hidden"
                >
                  <div className="bg-apple-gray-50 px-4 py-2 border-b border-apple-gray-200">
                    <h3 className="font-semibold text-apple-gray-900">
                      Chunk {chunk.chunk_index + 1} of {chunks.length} (ID: {chunk.id})
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <tbody className="divide-y divide-apple-gray-200">
                        <tr className="bg-apple-gray-50">
                          <td className="px-4 py-2 font-semibold text-apple-gray-700 w-1/4">Account ID</td>
                          <td className="px-4 py-2 text-apple-gray-900">{chunk.account_id}</td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2 font-semibold text-apple-gray-700">Account Name</td>
                          <td className="px-4 py-2 text-apple-gray-900">{chunk.account_name || 'N/A'}</td>
                        </tr>
                        <tr className="bg-apple-gray-50">
                          <td className="px-4 py-2 font-semibold text-apple-gray-700">Note ID</td>
                          <td className="px-4 py-2 text-apple-gray-900 font-mono">{chunk.note_id}</td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2 font-semibold text-apple-gray-700">Chunk Index</td>
                          <td className="px-4 py-2 text-apple-gray-900">{chunk.chunk_index}</td>
                        </tr>
                        <tr className="bg-apple-gray-50">
                          <td className="px-4 py-2 font-semibold text-apple-gray-700">Title</td>
                          <td className="px-4 py-2 text-apple-gray-900">{chunk.title || 'N/A'}</td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2 font-semibold text-apple-gray-700 align-top">Chunk Text</td>
                          <td className="px-4 py-2 text-apple-gray-900">
                            <div className="max-h-40 overflow-y-auto bg-apple-gray-50 p-3 rounded border border-apple-gray-200 font-mono text-xs whitespace-pre-wrap break-words">
                              {chunk.chunk_text || '(empty)'}
                            </div>
                            {chunk.chunk_text && (
                              <p className="text-xs text-apple-gray-500 mt-1">
                                {chunk.chunk_text.length} characters
                              </p>
                            )}
                          </td>
                        </tr>
                        <tr className="bg-apple-gray-50">
                          <td className="px-4 py-2 font-semibold text-apple-gray-700">Account Persons</td>
                          <td className="px-4 py-2 text-apple-gray-900">{chunk.account_persons || 'N/A'}</td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2 font-semibold text-apple-gray-700">Assigned Persons</td>
                          <td className="px-4 py-2 text-apple-gray-900">{chunk.assigned_persons || 'N/A'}</td>
                        </tr>
                        <tr className="bg-apple-gray-50">
                          <td className="px-4 py-2 font-semibold text-apple-gray-700">Tags</td>
                          <td className="px-4 py-2 text-apple-gray-900">{chunk.tags || 'N/A'}</td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2 font-semibold text-apple-gray-700">Opportunities</td>
                          <td className="px-4 py-2 text-apple-gray-900">{chunk.opportunities || 'N/A'}</td>
                        </tr>
                        <tr className="bg-apple-gray-50">
                          <td className="px-4 py-2 font-semibold text-apple-gray-700">Embedding Dimension</td>
                          <td className="px-4 py-2 text-apple-gray-900">
                            {chunk.embedding_dimension || 0} dimensions
                            {chunk.embedding_dimension === 1024 && (
                              <span className="ml-2 text-success">✓</span>
                            )}
                            {(!chunk.embedding_dimension || chunk.embedding_dimension === 0) && (
                              <span className="ml-2 text-error">⚠ No embedding</span>
                            )}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2 font-semibold text-apple-gray-700">Created At</td>
                          <td className="px-4 py-2 text-apple-gray-900">{chunk.created_at || 'N/A'}</td>
                        </tr>
                        <tr className="bg-apple-gray-50">
                          <td className="px-4 py-2 font-semibold text-apple-gray-700">Updated At</td>
                          <td className="px-4 py-2 text-apple-gray-900">{chunk.updated_at || 'N/A'}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-apple-gray-200 px-6 py-4 bg-apple-gray-50">
          <p className="text-xs text-apple-gray-500">
            This is a debug view showing how data is stored in Milvus. Use this to verify embeddings and troubleshoot issues.
          </p>
        </div>
      </div>
    </div>
  );
}

export default MilvusDataModal;
