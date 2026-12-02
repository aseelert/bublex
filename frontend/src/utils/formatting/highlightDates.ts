/**
 * Date Highlighting Utility
 * =========================
 * 
 * Utility function to highlight dates in German format (DD.MM.YYYY) in content.
 * 
 * Purpose:
 *   Wraps dates with HTML span tags to apply bold and underline styling.
 * 
 * Usage:
 *   const highlighted = highlightDates(content);
 * 
 * Related Files:
 *   - components/NoteViewer.tsx: Uses this to highlight dates in note content
 *   - components/ActionItemCard.tsx: Uses this for action item descriptions
 */

/**
 * Highlights dates in German format (DD.MM.YYYY) with bold and underline styling.
 * Also supports variations like D.M.YYYY, DD.M.YYYY, etc.
 * 
 * @param content - The content to process
 * @returns Content with dates wrapped in styled spans
 */
export function highlightDates(content: string): string {
  if (!content) {
    return content;
  }

  // Regex pattern for German date format: DD.MM.YYYY or D.M.YYYY variations
  // Matches: 02.02.2026, 2.2.2026, 31.12.2025, etc.
  const datePattern = /\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g;
  
  // Replace dates with styled span
  return content.replace(datePattern, '<span class="date-highlight">$&</span>');
}