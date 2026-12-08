/**
 * Account Name Masking Utility
 * ============================
 *
 * Utility functions to apply blur effect to account names and email addresses for privacy mode.
 *
 * Purpose:
 *   When privacy mode is enabled, wrap account names and email addresses with blur CSS class
 *   in titles, content, and search results.
 *
 * Usage:
 *   const className = getAccountNameClass(maskEnabled);
 */

import type { Account } from '../../types';

/**
 * Gets the CSS class for account names based on mask setting
 *
 * @param maskEnabled - Whether masking is enabled
 * @returns CSS class string
 */
export function getAccountNameClass(maskEnabled: boolean): string {
  return maskEnabled ? 'blur-sm select-none' : '';
}

/**
 * Wraps account names and email addresses in HTML with blur class when masking is enabled
 *
 * @param text - The text content to process
 * @param accounts - Array of accounts to mask
 * @param maskEnabled - Whether masking is enabled
 * @returns HTML string with account names and emails wrapped in spans
 */
export function wrapAccountNamesWithBlur(
  text: string,
  accounts: Account[],
  maskEnabled: boolean
): string {
  if (!maskEnabled || !text) {
    return text;
  }

  let result = text;

  // First, blur all email addresses (pattern: word@word.word)
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g;
  result = result.replace(emailRegex, '<span class="blur-sm select-none">$&</span>');

  // Then blur account names if accounts are provided
  if (accounts.length > 0) {
    // Sort accounts by name length (longest first) to avoid partial matches
    const sortedAccounts = [...accounts].sort((a, b) => b.name.length - a.name.length);

    sortedAccounts.forEach(account => {
      // Escape special regex characters in account name
      const escapedName = account.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      
      // Create regex for case-insensitive matching
      const regex = new RegExp(`(${escapedName})`, 'gi');
      
      // Wrap with blur span
      result = result.replace(regex, '<span class="blur-sm select-none">$1</span>');
    });
  }

  return result;
}

export interface MaskSegment {
  text: string;
  masked: boolean;
}

/**
 * Splits plain text into segments, marking account names and e-mail addresses as masked.
 * Returns plain strings only (no HTML), so the result can be rendered as React text nodes.
 */
export function splitAccountNameSegments(
  text: string,
  accounts: Account[],
  maskEnabled: boolean
): MaskSegment[] {
  if (!text) return [];
  if (!maskEnabled) return [{ text, masked: false }];

  const ranges: Array<[number, number]> = [];
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g;
  for (const m of text.matchAll(emailRegex)) {
    ranges.push([m.index!, m.index! + m[0].length]);
  }
  for (const account of accounts) {
    if (!account.name) continue;
    const escapedName = account.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const m of text.matchAll(new RegExp(escapedName, 'gi'))) {
      if (m[0].length > 0) ranges.push([m.index!, m.index! + m[0].length]);
    }
  }
  if (ranges.length === 0) return [{ text, masked: false }];

  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }

  const segments: MaskSegment[] = [];
  let pos = 0;
  for (const [start, end] of merged) {
    if (start > pos) segments.push({ text: text.slice(pos, start), masked: false });
    segments.push({ text: text.slice(start, end), masked: true });
    pos = end;
  }
  if (pos < text.length) segments.push({ text: text.slice(pos), masked: false });
  return segments;
}

/**
 * Gets the display name for an account (with blur class if masked)
 *
 * @param account - The account object
 * @param maskEnabled - Whether masking is enabled
 * @returns Display name
 */
export function getAccountDisplayName(account: Account, _maskEnabled: boolean): string {
  return account.name;
}