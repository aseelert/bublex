import { lazy, Suspense, type ComponentProps } from 'react';
import AiBubbles from './AiBubbles';

/**
 * Heavy editors and viewers (Lexical editor, dependency graph) load when they are first opened,
 * not with the app. Call sites keep using them like normal components.
 */
const NoteEditorImpl = lazy(() => import('../notes/editor/NoteEditor'));
const ActionItemEditorImpl = lazy(() => import('../activities/ActionItemEditor'));
const NoteDependencyViewerImpl = lazy(() => import('../notes/NoteDependencyViewer'));

const fallback = (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20" role="status">
    <AiBubbles variant="field" label="Loading editor…" />
  </div>
);

export function NoteEditor(props: ComponentProps<typeof NoteEditorImpl>) {
  return <Suspense fallback={fallback}><NoteEditorImpl {...props} /></Suspense>;
}
export function ActionItemEditor(props: ComponentProps<typeof ActionItemEditorImpl>) {
  return <Suspense fallback={fallback}><ActionItemEditorImpl {...props} /></Suspense>;
}
export function NoteDependencyViewer(props: ComponentProps<typeof NoteDependencyViewerImpl>) {
  return <Suspense fallback={fallback}><NoteDependencyViewerImpl {...props} /></Suspense>;
}
