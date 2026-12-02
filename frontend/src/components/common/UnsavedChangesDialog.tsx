import ModalDialog from './ModalDialog';

interface Props {
  /** Omit when the dialog cannot save on its own: then only Keep editing / Discard are offered. */
  onSaveAndClose?: () => void;
  onDiscard: () => void;
  onKeepEditing: () => void;
}

/** The one confirm box for closing a dialog with unsaved input (#156). Esc = Keep editing. */
function UnsavedChangesDialog({ onSaveAndClose, onDiscard, onKeepEditing }: Props) {
  if (onSaveAndClose) {
    return (
      <ModalDialog
        title="Unsaved changes"
        message="You have unsaved changes. Save them before closing, discard them, or keep editing."
        confirmLabel="Save and close"
        onConfirm={onSaveAndClose}
        secondaryLabel="Discard changes"
        onSecondary={onDiscard}
        cancelLabel="Keep editing"
        onCancel={onKeepEditing}
      />
    );
  }
  return (
    <ModalDialog
      title="Unsaved changes"
      message="You have unsaved changes. Discard them, or keep editing."
      confirmLabel="Discard changes"
      onConfirm={onDiscard}
      cancelLabel="Keep editing"
      onCancel={onKeepEditing}
    />
  );
}

export default UnsavedChangesDialog;
