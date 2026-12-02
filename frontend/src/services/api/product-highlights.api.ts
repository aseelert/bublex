/**
 * Product Highlights API
 * Product highlights management
 */
import { apiClient } from './client';

export interface ProductHighlight {
  id: number;
  product_name: string;
  is_competitor: boolean;
}

export const getProductHighlights = async (): Promise<ProductHighlight[]> => {
  const response = await apiClient.get('/product-highlights');
  return response.data;
};

export const createProductHighlight = async (
  productName: string,
  isCompetitor: boolean = false
): Promise<ProductHighlight> => {
  const response = await apiClient.post('/product-highlights', {
    product_name: productName,
    is_competitor: isCompetitor
  });
  return response.data;
};

export const updateProductHighlight = async (
  id: number,
  productName: string,
  isCompetitor: boolean = false
): Promise<ProductHighlight> => {
  const response = await apiClient.put(`/product-highlights/${id}`, {
    product_name: productName,
    is_competitor: isCompetitor
  });
  return response.data;
};

export const deleteProductHighlight = async (id: number): Promise<void> => {
  await apiClient.delete(`/product-highlights/${id}`);
};
