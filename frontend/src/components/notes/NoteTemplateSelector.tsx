/**
 * Note Template Selector Component
 * =================================
 * 
 * Modal for selecting and applying note templates.
 * 
 * Features:
 *   - List system and custom templates
 *   - Preview template content
 *   - Apply template with placeholder substitution
 *   - Create custom templates
 * 
 * Related Files:
 *   - services/api/note-templates.api.ts: API client
 *   - backend/app/api/note_templates.py: Backend API
 */

import { useState, useEffect } from 'react';
import { X, FileText, Trash2, Eye } from 'lucide-react';
import { 
  getNoteTemplates, 
  applyNoteTemplate, 
  deleteNoteTemplate,
  type NoteTemplate,
  type ApplyTemplateResponse 
} from '../../services/api/note-templates.api';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { showToast } from '../common/Toast';
import { confirmDialog } from '../common/confirmDialog';

interface NoteTemplateSelectorProps {
  accountName?: string;
  onApply: (result: ApplyTemplateResponse) => void;
  onClose: () => void;
}

function NoteTemplateSelector({ accountName, onApply, onClose }: NoteTemplateSelectorProps) {
  useEscapeClose(onClose);
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTemplate, setSelectedTemplate] = useState<NoteTemplate | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [attendees, setAttendees] = useState('');
  const [previousNotes, setPreviousNotes] = useState('');

  useEffect(() => {
    loadTemplates();
  }, []);

  const loadTemplates = async () => {
    try {
      setLoading(true);
      const data = await getNoteTemplates();
      setTemplates(data);
    } catch (error) {
      console.error('Failed to load templates:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleApply = async () => {
    if (!selectedTemplate) return;

    try {
      const result = await applyNoteTemplate({
        template_id: selectedTemplate.id,
        account_name: accountName,
        attendees: attendees || undefined,
        previous_notes: previousNotes || undefined,
      });
      onApply(result);
      onClose();
    } catch (error) {
      console.error('Failed to apply template:', error);
      showToast('Failed to apply template', 'error');
    }
  };

  const handleDelete = async (template: NoteTemplate) => {
    if (template.is_system) {
      showToast('System templates cannot be deleted', 'warning');
      return;
    }

    if (!(await confirmDialog({ title: 'Delete template?', message: `Delete template "${template.name}"?`, confirmLabel: 'Delete' }))) return;

    try {
      await deleteNoteTemplate(template.id);
      await loadTemplates();
      if (selectedTemplate?.id === template.id) {
        setSelectedTemplate(null);
      }
    } catch (error) {
      console.error('Failed to delete template:', error);
      showToast('Failed to delete template', 'error');
    }
  };

  const getMeetingTypeColor = (type: string) => {
    switch (type) {
      case 'internal':
        return 'bg-info-light text-info-dark border-info';
      case 'online':
        return 'bg-success-light text-success-dark border-success';
      case 'onsite':
        return 'bg-gray-800 text-white border-gray-700';
      case 'partner':
        return 'bg-techsales-light text-techsales-dark border-techsales';
      default:
        return 'bg-gray-100 text-gray-700 border-gray-300';
    }
  };

  if (loading) {
    return (
      <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center">
        <div className="bg-surface rounded-lg p-8">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">Loading templates...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-surface rounded-lg shadow-2xl w-full max-w-5xl h-[85vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b">
          <div>
            <h2 className="text-xl font-semibold">Select Note Template</h2>
            {accountName && (
              <p className="text-sm text-gray-600">For: {accountName}</p>
            )}
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Main content */}
        <div className="flex-1 flex overflow-hidden">
          {/* Template list */}
          <div className="w-1/3 border-r overflow-y-auto p-4">
            <div className="space-y-2">
              {templates.map((template) => (
                <button
                  key={template.id}
                  onClick={() => setSelectedTemplate(template)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors ${
                    selectedTemplate?.id === template.id
                      ? 'border-primary bg-info-light'
                      : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <FileText className="w-4 h-4 flex-shrink-0 text-gray-500" />
                        <span className="font-medium text-sm truncate">
                          {template.name}
                        </span>
                        {template.is_system && (
                          <span className="text-xs bg-gray-200 text-gray-600 px-1.5 py-0.5 rounded">
                            System
                          </span>
                        )}
                      </div>
                      {template.description && (
                        <p className="text-xs text-gray-600 line-clamp-2">
                          {template.description}
                        </p>
                      )}
                      <div className="flex items-center gap-2 mt-2">
                        <span className={`text-xs px-2 py-0.5 rounded border ${getMeetingTypeColor(template.meeting_type)}`}>
                          {template.meeting_type}
                        </span>
                        {template.default_tags.length > 0 && (
                          <span className="text-xs text-gray-500">
                            +{template.default_tags.length} tags
                          </span>
                        )}
                      </div>
                    </div>
                    {!template.is_system && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(template);
                        }}
                        className="p-1 hover:bg-error-light rounded text-error"
                        title="Delete template"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </button>
              ))}
              
              {templates.length === 0 && (
                <div className="text-center py-8 text-gray-500">
                  <FileText className="w-12 h-12 mx-auto mb-2 opacity-50" />
                  <p className="text-sm">No templates available</p>
                </div>
              )}
            </div>
          </div>

          {/* Template details and options */}
          <div className="flex-1 overflow-y-auto p-4">
            {selectedTemplate ? (
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-semibold mb-2">{selectedTemplate.name}</h3>
                  {selectedTemplate.description && (
                    <p className="text-sm text-gray-600 mb-3">{selectedTemplate.description}</p>
                  )}
                  <div className="flex items-center gap-2 mb-4">
                    <span className={`text-xs px-2 py-1 rounded border ${getMeetingTypeColor(selectedTemplate.meeting_type)}`}>
                      {selectedTemplate.meeting_type}
                    </span>
                    {selectedTemplate.default_tags.map((tag) => (
                      <span key={tag} className="text-xs px-2 py-1 rounded bg-info-light text-info-dark">
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Template options */}
                <div className="space-y-3">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Attendees (optional)
                    </label>
                    <input
                      type="text"
                      value={attendees}
                      onChange={(e) => setAttendees(e.target.value)}
                      placeholder="John Doe, Jane Smith"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Previous Notes Link (optional)
                    </label>
                    <input
                      type="text"
                      value={previousNotes}
                      onChange={(e) => setPreviousNotes(e.target.value)}
                      placeholder="Link to previous meeting notes"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                {/* Preview */}
                <div>
                  <button
                    onClick={() => setShowPreview(!showPreview)}
                    className="flex items-center gap-2 text-sm text-info hover:text-info-dark mb-2"
                  >
                    <Eye className="w-4 h-4" />
                    {showPreview ? 'Hide' : 'Show'} Template Preview
                  </button>
                  
                  {showPreview && (
                    <div className="bg-gray-50 border border-gray-200 rounded-lg p-4 max-h-96 overflow-y-auto">
                      <pre className="text-xs font-mono whitespace-pre-wrap text-gray-700">
                        {selectedTemplate.content_template}
                      </pre>
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="flex gap-3 pt-4 border-t">
                  <button
                    onClick={handleApply}
                    className="flex-1 px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors font-medium"
                  >
                    Apply Template
                  </button>
                  <button
                    onClick={onClose}
                    className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-center h-full text-gray-500">
                <div className="text-center">
                  <FileText className="w-16 h-16 mx-auto mb-4 opacity-50" />
                  <p>Select a template to view details</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default NoteTemplateSelector;