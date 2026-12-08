import { lazy, Suspense, type ComponentProps } from 'react';
import AiBubbles from '../common/AiBubbles';

/**
 * The icon picker pulls in the whole lucide-react icon set. It loads on first use (when an
 * account is edited or created), so the set stays out of the main bundle.
 */
const IconColorSelector = lazy(() => import('./IconColorSelector'));

export default function IconColorSelectorLazy(props: ComponentProps<typeof IconColorSelector>) {
  return (
    <Suspense fallback={<AiBubbles variant="field" label="Loading icons…" />}>
      <IconColorSelector {...props} />
    </Suspense>
  );
}
