"use client";

import { useCallback, useEffect, useRef } from "react";

/**
 * setTimeout whose pending timers are cleared on unmount. Used for the short "let the async command settle,
 * then re-read" refresh after a write: an un-cleared timer would fire a state update after unmount (or after the
 * jsdom test environment is torn down, which surfaces as an unhandled `window is not defined` and fails the whole
 * web test task). The returned function is referentially stable.
 */
export function useSettleTimeout(): (fn: () => void, ms: number) => void {
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const t of pending) clearTimeout(t);
      pending.clear();
    };
  }, []);
  return useCallback((fn, ms) => {
    const t = setTimeout(() => {
      timers.current.delete(t);
      fn();
    }, ms);
    timers.current.add(t);
  }, []);
}
