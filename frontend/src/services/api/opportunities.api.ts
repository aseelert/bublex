/**
 * Opportunities & Links API Client
 * =================================
 * 
 * API client for managing Salesforce Opportunities and external links.
 * 
 * Features:
 * - List all opportunities/links with filtering
 * - Create, update, delete opportunities
 * - Archive/unarchive functionality
 * - Search and filter by account
 */

import { apiClient } from './client';
import type { OpportunityOutcome, OpportunityStage } from '../../types';

export interface OpportunityPipeline {
  amount?: number | null;
  currency?: string | null;
  stage?: OpportunityStage | null;
  outcome?: OpportunityOutcome | null;
  last_checked?: string | null;
}

export interface Opportunity extends OpportunityPipeline {
  id: number; // Stable row id
  title: string;
  link: string;
  account_id: number;
  account_name: string;
  account_color?: string;
  account_icon?: string;
  note_ids: number[];
  action_item_ids?: number[];
  notes_count: number;
  is_salesforce: boolean;
  sf_id?: string | null;
  archived: boolean;
}

export interface OpportunityCreate extends OpportunityPipeline {
  title: string;
  link: string;
  account_id: number;
  note_ids?: number[];
  archived?: boolean;
}

export interface OpportunityUpdate extends OpportunityPipeline {
  title?: string;
  link?: string;
  account_id?: number;
  /** Replaces the list; to link or unlink one note use the two below, which leave the other notes alone. */
  note_ids?: number[];
  add_note_ids?: number[];
  remove_note_ids?: number[];
  /** Linked activities (replaces the list), e.g. the next step added in the pipeline review. */
  action_item_ids?: number[];
  archived?: boolean;
}

export interface OpportunityFilters {
  account_id?: number;
  search?: string;
  is_salesforce?: boolean;
  archived?: boolean;
  stage?: OpportunityStage;
  outcome?: OpportunityOutcome;
  stale_days?: number;
  sort_by?: 'title' | 'account' | 'type' | 'notes' | 'stage' | 'amount' | 'checked';
  sort_direction?: 'asc' | 'desc';
  /** Include opportunities of personal accounts (default: left out). */
  include_private?: boolean;
}

/**
 * List all opportunities/links with optional filtering
 */
export async function getOpportunities(filters?: OpportunityFilters): Promise<Opportunity[]> {
  const params = new URLSearchParams();
  
  if (filters?.account_id) {
    params.append('account_id', filters.account_id.toString());
  }
  if (filters?.search) {
    params.append('search', filters.search);
  }
  if (filters?.is_salesforce !== undefined) {
    params.append('is_salesforce', filters.is_salesforce.toString());
  }
  if (filters?.archived !== undefined) {
    params.append('archived', filters.archived.toString());
  }
  if (filters?.stage) {
    params.append('stage', filters.stage);
  }
  if (filters?.outcome) {
    params.append('outcome', filters.outcome);
  }
  if (filters?.stale_days) {
    params.append('stale_days', filters.stale_days.toString());
  }
  if (filters?.sort_by) {
    params.append('sort_by', filters.sort_by);
  }
  if (filters?.include_private) {
    params.append('include_private', 'true');
  }
  if (filters?.sort_direction) {
    params.append('sort_direction', filters.sort_direction);
  }
  
  const queryString = params.toString();
  const url = `/opportunities${queryString ? `?${queryString}` : ''}`;
  
  const response = await apiClient.get<Opportunity[]>(url);
  return response.data;
}

/**
 * Create a new opportunity/link
 */
export async function createOpportunity(opportunity: OpportunityCreate): Promise<Opportunity> {
  const response = await apiClient.post<Opportunity>('/opportunities', opportunity);
  return response.data;
}

/**
 * Update an existing opportunity/link
 */
export async function updateOpportunity(id: number, opportunity: OpportunityUpdate): Promise<Opportunity> {
  const response = await apiClient.put<Opportunity>(`/opportunities/${id}`, opportunity);
  return response.data;
}

/**
 * Delete an opportunity/link
 */
export async function deleteOpportunity(id: number): Promise<void> {
  await apiClient.delete(`/opportunities/${id}`);
}

/**
 * Archive an opportunity/link
 */
export async function archiveOpportunity(id: number): Promise<Opportunity> {
  const response = await apiClient.post<Opportunity>(`/opportunities/${id}/archive`);
  return response.data;
}

/**
 * Unarchive an opportunity/link
 */
export async function unarchiveOpportunity(id: number): Promise<Opportunity> {
  const response = await apiClient.post<Opportunity>(`/opportunities/${id}/unarchive`);
  return response.data;
}
/**
 * Get a single opportunity (in-app detail page)
 */
export async function getOpportunity(id: number): Promise<Opportunity> {
  const response = await apiClient.get<Opportunity>(`/opportunities/${id}`);
  return response.data;
}

/**
 * Set last_checked to today
 */
export async function markOpportunityChecked(id: number): Promise<Opportunity> {
  const response = await apiClient.post<Opportunity>(`/opportunities/${id}/checked`);
  return response.data;
}

/** One stage or outcome bucket of the pipeline summary (amounts per currency, no FX). */
export interface PipelineBucket {
  count: number;
  amount: Record<string, number>;
}

/** GET /opportunities/summary: totals over non-archived entries that have a stage. */
export interface OpportunitiesSummary {
  by_stage: Record<string, PipelineBucket>;
  outcomes: Record<string, PipelineBucket>;
  open: PipelineBucket;
  /** Open entries not checked within `stale_days` (or never). */
  stale: number;
  stale_days: number;
  /** Entries without any pipeline data. */
  untracked: number;
}

/**
 * Pipeline totals; `stale_days` sets the stale threshold (server default 14).
 */
export async function getOpportunitiesSummary(params?: { account_id?: number; stale_days?: number; include_private?: boolean }): Promise<OpportunitiesSummary> {
  const response = await apiClient.get<OpportunitiesSummary>('/opportunities/summary', { params });
  return response.data;
}
