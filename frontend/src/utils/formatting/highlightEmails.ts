/**
 * Email Highlighting Utility
 * ==========================
 * 
 * Utility function to highlight email addresses in content.
 * 
 * Purpose:
 *   Wraps email addresses with HTML span tags to apply green underline styling.
 * 
 * Usage:
 *   const highlighted = highlightEmails(content);
 * 
 * Related Files:
 *   - components/NoteViewer.tsx: Uses this to highlight emails in note content
 *   - utils/highlightDates.ts: Similar utility for date highlighting
 */

/**
 * Highlights email addresses with green underline styling.
 * Matches standard email format: username@domain.tld
 * 
 * @param content - The content to process
 * @returns Content with emails wrapped in styled spans
 */
export function highlightEmails(content: string): string {
  if (!content) {
    return content;
  }

  // Regex pattern for email addresses
  // Matches: user@example.com, first.last@company.co.uk, etc.
  // But NOT inside markdown links [text](mailto:email) or [email](mailto:email)
  const emailPattern = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g;
  
  // Replace emails with styled span, but skip if inside markdown link syntax
  return content.replace(emailPattern, (match, offset) => {
    // Check if this email is inside a markdown link
    // Look backwards for [ and forwards for ](
    const before = content.substring(Math.max(0, offset - 100), offset);
    const after = content.substring(offset + match.length, Math.min(content.length, offset + match.length + 100));
    
    // Check if we're inside [text](url) or [text](mailto:url)
    const insideMarkdownLink = /\[[^\]]*$/.test(before) && /^\)/.test(after);
    const insideMarkdownLinkUrl = /\]\([^)]*$/.test(before) && /^[^)]*\)/.test(after);
    
    if (insideMarkdownLink || insideMarkdownLinkUrl) {
      // Don't highlight emails inside markdown links
      return match;
    }
    
    // Replace emails with styled span
    return `<span class="email-highlight">${match}</span>`;
  });
}