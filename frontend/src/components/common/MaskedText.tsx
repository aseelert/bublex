import React from 'react';
import type { Account } from '../../types';
import { splitAccountNameSegments } from '../../utils/account/maskAccountNames';

interface MaskedTextProps {
  text: string;
  accounts: Account[];
  maskEnabled: boolean;
}

/**
 * Renders plain text with account names and e-mail addresses blurred when masking is on.
 * Builds React nodes, never HTML, so a title such as `<img onerror=...>` stays literal text.
 */
export const MaskedText: React.FC<MaskedTextProps> = ({ text, accounts, maskEnabled }) => {
  const segments = splitAccountNameSegments(text, accounts, maskEnabled);
  return (
    <>
      {segments.map((seg, i) =>
        seg.masked ? (
          <span key={i} className="blur-sm select-none">{seg.text}</span>
        ) : (
          <React.Fragment key={i}>{seg.text}</React.Fragment>
        )
      )}
    </>
  );
};

export default MaskedText;
