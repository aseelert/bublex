/**
 * Product heatmap API (GET /api/statistics/products). See backend/app/api/product_heatmap.py.
 */
import { apiClient } from './client';

export interface HeatmapProduct { name: string; is_competitor: boolean; total_notes: number; accounts: number }
export interface HeatmapAccount { id: number; name: string; clusters: string[]; total: number }
export interface HeatmapCell { account_id: number; product: string; notes: number; last_mention: string | null; recent: number }
export interface ProductHeatmap {
  products: HeatmapProduct[];
  accounts: HeatmapAccount[];
  cells: HeatmapCell[];
  period: { days: number | null; from: string | null; to: string };
}
export interface HeatmapNote {
  id: number; title: string; date: string | null; account_id: number; account_name: string; is_sensitive: boolean;
}
export interface HeatmapNotes { product: string; total: number; notes: HeatmapNote[] }

export const getProductHeatmap = async (days?: number | null, includePrivate?: boolean): Promise<ProductHeatmap> =>
  (await apiClient.get('/statistics/products', { params: { ...(days ? { days } : {}), ...(includePrivate ? { include_private: true } : {}) } })).data;

export const getProductHeatmapNotes = async (product: string, accountId: number, days?: number | null): Promise<HeatmapNotes> =>
  (await apiClient.get('/statistics/products/notes', { params: { product, account_id: accountId, ...(days ? { days } : {}) } })).data;
