"use client";

import { useEffect, useState } from "react";

/**
 * `useState` backed by localStorage.
 *
 * SSR-safe pattern: server + first client render both use `initial` so the
 * hydrated DOM matches. After mount, we read localStorage and update state.
 * This produces a brief flash of the initial value but avoids hydration
 * mismatches in Next.js. Callers that care should hide UI behind a
 * `hydrated` gate, but for our use cases (provider config, OCR mode, custom
 * rules) the flash is invisible.
 */
export function usePersistedState<T>(
  key: string,
  initial: T,
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [state, setState] = useState<T>(initial);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(key);
      if (stored !== null) setState(JSON.parse(stored) as T);
    } catch {
      // Ignore: stale or corrupted entries fall back to `initial`.
    }
    setHydrated(true);
  }, [key]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(key, JSON.stringify(state));
    } catch {
      // Quota exceeded or disabled storage — best-effort persistence only.
    }
  }, [key, state, hydrated]);

  return [state, setState];
}
