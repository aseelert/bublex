/**
 * Link Highlighting Utility
 * ==========================
 *
 * Utility function to highlight and make URLs clickable in content.
 *
 * Purpose:
 *   Wraps URLs (starting with http:// or https://) with HTML anchor tags to make them clickable.
 *   Links open in a new tab with security attributes.
 *
 * Usage:
 *   const highlighted = highlightLinks(content);
 *
 * Related Files:
 *   - components/NoteViewer.tsx: Uses this to highlight links in note content
 *   - utils/highlightEmails.ts: Similar utility for email highlighting
 */

/**
 * Highlights URLs and makes them clickable.
 * Matches URLs starting with http:// or https://
 * Links open in a new tab with rel="noopener noreferrer" for security
 *
 * @param content - The content to process
 * @returns Content with URLs wrapped in clickable anchor tags
 */
export function highlightLinks(content: string): string {
  if (!content) {
    return content;
  }

  // Regex pattern for URLs starting with http:// or https://
  // Matches full URLs including query parameters, fragments, etc.
  const urlPattern = /https?:\/\/[^\s<>"{}|\\^`\[\]]+/g;
  
  // Replace URLs with clickable links, but skip if inside markdown link syntax or already highlighted
  return content.replace(urlPattern, (match, offset) => {
    const lowerMatch = match.toLowerCase();
    
    // Skip media URLs that should be embedded instead of linked
    const isYouTube = lowerMatch.includes('youtube.com') || lowerMatch.includes('youtu.be');
    const isVimeo = lowerMatch.includes('vimeo.com/');
    const videoExtensions = ['.mp4', '.webm', '.ogg', '.mov'];
    const audioExtensions = ['.mp3', '.wav', '.ogg', '.m4a'];
    const isVideoFile = videoExtensions.some(ext => lowerMatch.endsWith(ext));
    const isAudioFile = audioExtensions.some(ext => lowerMatch.endsWith(ext));
    
    if (isYouTube || isVimeo || isVideoFile || isAudioFile) {
      // Don't highlight media URLs - let ReactMarkdown handle them for embedding
      return match;
    }
    
    // Check if this URL is inside a markdown link
    // Look backwards for ]( and forwards for )
    const before = content.substring(Math.max(0, offset - 100), offset);
    const after = content.substring(offset + match.length, Math.min(content.length, offset + match.length + 100));
    
    // Check if we're inside [text](url) markdown syntax
    const insideMarkdownLinkUrl = /\]\([^)]*$/.test(before) && /^[^)]*\)/.test(after);
    
    // Also check if we're inside an HTML tag (like <a href="..."> or <span class="email-highlight">)
    const insideHtmlTag = /<[^>]*$/.test(before) && /^[^>]*>/.test(after);
    
    // Check if we're inside an already highlighted email (has email-highlight class before this position)
    const insideEmailHighlight = /<span class="email-highlight">[^<]*$/.test(before) && /^[^<]*<\/span>/.test(after);
    
    if (insideMarkdownLinkUrl || insideHtmlTag || insideEmailHighlight) {
      // Don't highlight URLs inside markdown links, HTML tags, or email highlights
      return match;
    }
    
    // Replace URLs with clickable anchor tags that open in new tab
    // rel="noopener noreferrer" prevents security issues with target="_blank"
    return `<a href="${match}" target="_blank" rel="noopener noreferrer" class="link-highlight">${match}</a>`;
  });
}