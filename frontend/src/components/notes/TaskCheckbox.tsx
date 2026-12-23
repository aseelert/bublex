import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';
import type { ExtraProps } from 'react-markdown';

/** Set by the reading view when its checkboxes can be ticked. */
export const TaskToggleContext = createContext<{
  /** Has this line of the note a checkbox? */
  isTask: (line: number) => boolean;
  onToggle: (line: number, checked: boolean) => void;
} | null>(null);

const LineContext = createContext<number | undefined>(undefined);

/** List item: tells its checkbox which line of the note it stands on. */
export function TaskListItem({ node, children }: { node?: ExtraProps['node']; children?: ReactNode }) {
  return (
    <LineContext.Provider value={node?.position?.start.line}>
      <li className="mb-0.5 ml-0">{children}</li>
    </LineContext.Provider>
  );
}

export function TaskCheckbox({ node: _node, ...props }: ComponentProps<'input'> & ExtraProps) {
  const tasks = useContext(TaskToggleContext);
  const line = useContext(LineContext);
  if (props.type !== 'checkbox' || !tasks || !line || !tasks.isTask(line)) return <input {...props} />;
  return (
    <input
      type="checkbox"
      className="note-task"
      data-task-line={line}
      checked={!!props.checked}
      aria-label={props.checked ? 'Done' : 'Open'}
      title={props.checked ? 'Mark as open' : 'Mark as done'}
      onChange={e => tasks.onToggle(line, e.target.checked)}
    />
  );
}
