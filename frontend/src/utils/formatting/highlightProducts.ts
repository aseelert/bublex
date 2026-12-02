/**
 * Product Highlighting Utility
 * ============================
 *
 * Utility function to highlight product names in markdown content.
 *
 * Purpose:
 *   Wraps product names with HTML span tags to apply color and bold styling.
 *   - own products: blue color
 *   - Competitor products: red color
 *   Uses case-insensitive matching to find product names in text.
 *
 * Usage:
 *   const highlighted = highlightProductNames(content, productHighlights);
 *
 * Related Files:
 *   - components/NoteViewer.tsx: Uses this to highlight products in note content
 *   - services/api.ts: Fetches product names from backend
 */

export interface ProductHighlight {
  id: number;
  product_name: string;
  is_competitor: boolean;
}

/**
 * Highlights product names in markdown content with color-coded styling.
 * own products are highlighted in blue, competitor products in red.
 *
 * @param content - The markdown content to process
 * @param productHighlights - Array of product highlight objects
 * @returns Content with product names wrapped in styled spans
 */
export function highlightProductNames(content: string, productHighlights: ProductHighlight[]): string {
  if (!content || productHighlights.length === 0) {
    return content;
  }

  let result = content;

  // Sort product names by length (longest first) to avoid partial matches
  const sortedHighlights = [...productHighlights].sort((a, b) =>
    b.product_name.length - a.product_name.length
  );

  sortedHighlights.forEach(highlight => {
    // Escape special regex characters in product name
    const escapedName = highlight.product_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    
    // Create regex for case-insensitive whole word matching
    // Use word boundaries but also allow hyphens and dots within product names
    const regex = new RegExp(`\\b(${escapedName})\\b`, 'gi');
    
    // Replace with styled span - use different class for competitors
    const className = highlight.is_competitor ? 'product-highlight-competitor' : 'product-highlight';
    result = result.replace(regex, `<span class="${className}">$1</span>`);
  });

  return result;
}

/**
 * Extracts plain text product names from ProductHighlight objects
 */
export function extractProductNames(highlights: ProductHighlight[]): string[] {
  return highlights.map(h => h.product_name);
}