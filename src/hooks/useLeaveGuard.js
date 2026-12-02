import { useConfirm } from '../components/ConfirmDialog.jsx';

/**
 * For an editor's back button: `guard(leave)` runs leave() right away when
 * nothing changed, else only after the user confirms discarding the changes.
 */
export function useLeaveGuard(dirty) {
  const confirm = useConfirm();
  return async function guard(leave) {
    if (
      dirty &&
      !(await confirm({
        title: 'Discard changes?',
        message: "Your changes haven't been saved.",
        confirmLabel: 'Discard',
        cancelLabel: 'Keep editing',
        destructive: true,
      }))
    )
      return;
    leave();
  };
}
