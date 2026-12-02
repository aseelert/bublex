/**
 * Note Templates API Client
 * ==========================
 * 
 * API functions for managing note templates.
 * 
 * Related Files:
 *   - backend/app/api/note_templates.py: Backend API
 *   - backend/app/models/note_template.py: Template model
 */

import { apiClient } from './client';

export interface NoteTemplate {
  id: number;
  name: string;
  description: string | null;
  content_template: string;
  meeting_type: string;
  default_tags: string[];
  is_system: boolean;
  created_at: string;
  updated_at: string;
}

export interface NoteTemplateCreate {
  name: string;
  description?: string;
  content_template: string;
  meeting_type?: string;
  default_tags?: string[];
}

export interface ApplyTemplateRequest {
  template_id: number;
  account_name?: string;
  attendees?: string;
  previous_notes?: string;
}

export interface ApplyTemplateResponse {
  content: string;
  title: string;
  meeting_type: string;
  tags: string[];
}

/**
 * Get all note templates
 */
export async function getNoteTemplates(): Promise<NoteTemplate[]> {
  const response = await apiClient.get('/note-templates');
  return response.data;
}

/**
 * Get a single note template
 */
export async function getNoteTemplate(id: number): Promise<NoteTemplate> {
  const response = await apiClient.get(`/note-templates/${id}`);
  return response.data;
}

/**
 * Create a custom note template
 */
export async function createNoteTemplate(template: NoteTemplateCreate): Promise<NoteTemplate> {
  const response = await apiClient.post('/note-templates', template);
  return response.data;
}

/**
 * Update a note template
 */
export async function updateNoteTemplate(
  id: number,
  updates: Partial<NoteTemplateCreate>
): Promise<NoteTemplate> {
  const response = await apiClient.put(`/note-templates/${id}`, updates);
  return response.data;
}

/**
 * Delete a note template
 */
export async function deleteNoteTemplate(id: number): Promise<void> {
  await apiClient.delete(`/note-templates/${id}`);
}

/**
 * Initialize system templates
 */
export async function initializeSystemTemplates(): Promise<{ message: string; created_count: number }> {
  const response = await apiClient.post('/note-templates/initialize');
  return response.data;
}

/**
 * Apply a template with placeholder substitution
 */
export async function applyNoteTemplate(request: ApplyTemplateRequest): Promise<ApplyTemplateResponse> {
  const response = await apiClient.post('/note-templates/apply', request);
  return response.data;
}