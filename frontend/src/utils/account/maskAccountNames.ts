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