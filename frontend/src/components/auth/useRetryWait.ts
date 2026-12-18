import { useCallback, useEffect, useState } from 'react';

/**
 * Countdown after "too many wrong tries": `wait(n)` starts it, the first value is the seconds left
 * (0 = go ahead). The button of a login form stays disabled while it runs.
 */
export function useRetryWait(initialSeconds = 0): [number, (seconds: number) => void] {
  const [until, setUntil] = useState<number>(() => (initialSeconds > 0 ? Date.now() + initialSeconds * 1000 : 0));
  const [left, setLeft] = useState<number>(Math.max(0, Math.ceil(initialSeconds)));

  useEffect(() => {
    if (!until) return;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setLeft(seconds);
      if (seconds === 0) setUntil(0);
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [until]);

  const wait = useCallback((seconds: number) => {
    if (seconds > 0) setUntil(Date.now() + seconds * 1000);
  }, []);
  return [left, wait];
}
