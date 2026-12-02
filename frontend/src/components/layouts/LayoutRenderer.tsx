import type { LayoutName } from '../../utils/layout/layoutManager';
import type { LayoutProps } from './types';
import StandardLayout from './StandardLayout';
import BubbleLayout from './BubbleLayout';

/**
 * Both layouts render the real workspace (accounts sidebar + notes list + note
 * content + insights rail) so every function is preserved. `insights` is the
 * StandardLayout; `bubble` (which replaced Bento) frames the panels as rounded
 * cards next to the dock and shows the note's context as coloured tiles.
 */
export default function LayoutRenderer({ layout, ...props }: LayoutProps & { layout: LayoutName }) {
  if (layout === 'bubble') return <BubbleLayout {...props} />;
  return <StandardLayout {...props} />;
}
