import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './client';
import {
  emptySnapshot, pullSnapshot, withSession,
  type Operation, type PendingBatch, type Revalidate,
} from './sync';

export function useSync(sessionId: string | undefined, revalidate: Revalidate) {
  const [snapshot, setSnapshot] = useState(emptySnapshot);
  const [status, setStatus] = useState<'Loading' | 'Synced' | 'Needs attention'>('Loading');
  const [notice, setNotice] = useState('');
  const [retryable, setRetryable] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const cursor = useRef(emptySnapshot);
  const lifetime = useRef<AbortController>(null);
  const pulling = useRef<Promise<void>>(null);
  const pending = useRef<PendingBatch>(null);
  const saving = useRef(false);

  const refresh = useCallback(async () => {
    if (pulling.current) return pulling.current;
    const signal = lifetime.current?.signal;
    if (!sessionId || !signal || signal.aborted) return;
    setRefreshing(true);
    const request = pullSnapshot(cursor.current, sessionId, revalidate, signal)
      .then((next) => {
        if (signal.aborted) return;
        cursor.current = next;
        setSnapshot(next);
        setLastSyncedAt(Date.now());
        setStatus('Synced');
      })
      .catch(() => {
        if (signal.aborted) return;
        setStatus('Needs attention');
      })
      .finally(() => {
        if (pulling.current === request) {
          pulling.current = null;
          setRefreshing(false);
        }
      });
    pulling.current = request;
    return request;
  }, [sessionId, revalidate]);

  useEffect(() => {
    if (!sessionId) return;
    const controller = new AbortController();
    lifetime.current = controller;
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 45_000);
    void refresh();

    return () => {
      controller.abort();
      pulling.current = null;
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [refresh, sessionId]);

  async function retry() {
    const signal = lifetime.current?.signal;
    const operations = pending.current;
    if (!sessionId || !operations || !signal || signal.aborted || saving.current) return false;
    saving.current = true;
    setNotice('Saving…');

    try {
      await withSession(sessionId, revalidate, () => api('/sync/push', {
        method: 'POST', body: { operations }, sessionId, signal,
      }));
      pending.current = null;
      setRetryable(false);
      await pulling.current;
      await refresh();
      setNotice('');
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      const uncertain = !(error instanceof ApiError) || error.status >= 500 || error.status === 429;
      setRetryable(uncertain);
      if (uncertain) {
        setNotice('Save could not be confirmed. Retry before making another change.');
      } else {
        pending.current = null;
        await refresh();
        setNotice(error.status === 409
          ? `Save conflicted (${error.code}). The latest records were requested. Review them before saving again.`
          : `Save failed (${error.code}). Review the values and try again.`);
      }
      return false;
    } finally {
      saving.current = false;
    }
  }

  async function save(...operations: Operation[]) {
    if (pending.current || status !== 'Synced') return false;
    pending.current = operations.map((operation) => ({ ...operation, operationId: crypto.randomUUID() }));
    return retry();
  }

  return {
    snapshot, status, notice, retryable, refresh, retry, save, lastSyncedAt, refreshing,
    hasSnapshot: snapshot !== emptySnapshot,
  };
}

export type CloudData = ReturnType<typeof useSync>;
