import { useCallback, useEffect, useRef, useState } from "react";
import { AdminApiError } from "./api";

/*
 * useAsync — minimal loading/empty/error lifecycle hook for promise-based loaders.
 * Handles cancellation on unmount and request-id race guard for stale updates.
 */

export type AsyncState<T> = {
  data: T | undefined;
  loading: boolean;
  error: AdminApiError | undefined;
  reload: () => void;
};

export function useAsync<T>(loader: (signal: AbortSignal) => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<AdminApiError | undefined>(undefined);
  const reqId = useRef(0);

  const run = useCallback(() => {
    const controller = new AbortController();
    const id = ++reqId.current;
    setLoading(true);
    setError(undefined);

    loader(controller.signal)
      .then((value) => {
        if (id !== reqId.current) return; // stale
        setData(value);
        setLoading(false);
      })
      .catch((cause: unknown) => {
        if (id !== reqId.current) return;
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof AdminApiError ? cause : new AdminApiError(String(cause), 0, null));
        setLoading(false);
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    const cleanup = run();
    return cleanup;
  }, [run]);

  return { data, loading, error, reload: run };
}

/*
 * useMutation — tracks submitting + error state for write actions (save/publish/test).
 * Returns a deterministic `result` and resets stale results on the next submit.
 */
export type MutationState<TResult> = {
  submit: (input: () => Promise<TResult>) => Promise<TResult | undefined>;
  submitting: boolean;
  result: TResult | undefined;
  error: AdminApiError | undefined;
  reset: () => void;
};

export function useMutation<TResult>(): MutationState<TResult> {
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<TResult | undefined>(undefined);
  const [error, setError] = useState<AdminApiError | undefined>(undefined);

  const submit = useCallback(async (run: () => Promise<TResult>): Promise<TResult | undefined> => {
    setSubmitting(true);
    setError(undefined);
    try {
      const value = await run();
      setResult(value);
      return value;
    } catch (cause) {
      setError(
        cause instanceof AdminApiError ? cause : new AdminApiError(String(cause), 0, null)
      );
      return undefined;
    } finally {
      setSubmitting(false);
    }
  }, []);

  const reset = useCallback(() => {
    setResult(undefined);
    setError(undefined);
  }, []);

  return { submit, submitting, result, error, reset };
}