// App-styled replacement for window.confirm().
//
//   const confirm = useConfirm();
//   if (!(await confirm({ title, message, confirmLabel, destructive }))) return;
//
// Resolves true (confirm button), false (cancel button) or null (dismissed
// by tapping outside / Escape, or replaced by a newer dialog). Pass
// cancelLabel: null for a one-button alert.

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { useModalFocus } from '../hooks/useModalFocus.js';

const ConfirmContext = createContext(() => Promise.resolve(false));

export const useConfirm = () => useContext(ConfirmContext);

let dialogCount = 0;

export function ConfirmProvider({ children }) {
  const [dialog, setDialog] = useState(null);
  // The open dialog's resolver, so a new dialog can answer the one it replaces.
  const pending = useRef(null);

  const confirm = useCallback(
    (options) =>
      new Promise((resolve) => {
        // Only one dialog at a time: a replaced dialog counts as dismissed.
        pending.current?.(null);
        pending.current = resolve;
        setDialog({ ...options, resolve, id: ++dialogCount });
      }),
    [],
  );

  function close(resolve, result) {
    resolve(result);
    // Only remove this dialog if it is still the one showing: a late tap on a
    // dialog that was just replaced must not remove the new one.
    setDialog((d) => (d?.resolve === resolve ? null : d));
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {/* key: a replacing dialog is a new one (focus moves to it). */}
      {dialog && <ConfirmDialog key={dialog.id} {...dialog} onClose={(result) => close(dialog.resolve, result)} />}
    </ConfirmContext.Provider>
  );
}

function ConfirmDialog({ title, message, confirmLabel = 'OK', cancelLabel = 'Cancel', destructive, onClose }) {
  const titleId = useId();
  const messageId = useId();
  const cancelRef = useRef(null);
  const dialogRef = useRef(null);
  useModalFocus(dialogRef, cancelRef);

  // Latest onClose in a ref: re-renders (a program refresh, …) must not re-run this.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onCloseRef.current(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="dialog-backdrop" onClick={() => onClose(null)}>
      <div
        ref={dialogRef}
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={message ? messageId : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="dialog-title">
          {title}
        </h2>
        {message && (
          <p id={messageId} className="dialog-message">
            {message}
          </p>
        )}
        <div className="dialog-actions">
          {cancelLabel !== null && (
            <button ref={cancelRef} className="button-secondary dialog-btn" onClick={() => onClose(false)}>
              {cancelLabel}
            </button>
          )}
          <button
            ref={cancelLabel === null ? cancelRef : undefined}
            className={`${destructive ? 'button-destructive' : 'button-primary'} dialog-btn`}
            onClick={() => onClose(true)}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
