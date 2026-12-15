import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function Editor({
  title, close, submit, remove, removeLabel = 'Delete', children, blocked,
}: {
  title: string;
  close: () => void;
  submit: (values: FormData) => Promise<boolean>;
  remove?: () => Promise<boolean>;
  removeLabel?: string;
  children: ReactNode;
  blocked?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function run(operation: () => Promise<boolean>) {
    setPending(true);
    setError('');
    try {
      if (await operation()) close();
      else setError('The change could not be confirmed. Close this editor to review sync status.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save this change.');
    } finally {
      setPending(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || blocked) return;
    const values = new FormData(event.currentTarget);
    void run(() => submit(values));
  }

  return (
    <dialog
      className="panel domain-editor"
      ref={dialog}
      aria-labelledby="domain-editor-title"
      onCancel={(event) => { event.preventDefault(); if (!pending) close(); }}
    >
      <header className="flex items-center justify-between gap-3">
        <h2 id="domain-editor-title">{title}</h2>
        <button className="icon-button" aria-label="Close editor" onClick={close} disabled={pending}>
          <X aria-hidden="true" />
        </button>
      </header>
      <form className="poros-form" onSubmit={onSubmit}>
        <fieldset className="editor-fields" disabled={pending}>
          {children}
        </fieldset>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <div className="editor-actions">
          {remove && (
            <button
              type="button"
              className="danger-button me-auto"
              disabled={pending || blocked}
              onClick={() => { if (window.confirm(`${removeLabel}?`)) void run(remove); }}
            >
              {removeLabel}
            </button>
          )}
          <button type="submit" className="primary-button" disabled={pending || blocked}>
            {pending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function field(values: FormData, name: string) {
  return String(values.get(name) ?? '').trim();
}
