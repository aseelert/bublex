import { useCallback, useEffect, useRef, useState } from 'react';
import { NETWORK_ERROR_EVENT } from '../services/api/client';
import { pingBackend } from '../services/api/admin.api';
import { checkOllamaStatus } from '../services/api/ai-settings.api';
import { getIndexHealth } from '../services/api/index-health.api';
import { useAiEnabled } from './useAiEnabled';
import {
  BACKEND_FAILURES_BEFORE_DOWN,
  deriveConnectivity,
  summarizeServiceHealth,
  type Connectivity,
  type ServiceIssue,
} from '../utils/health/appHealth';
import { backoffDelay, isTabVisible } from '../utils/health/pollPolicy';

const PING_MS = 15_000;
const PING_WHEN_DOWN_MS = 5_000;
const SERVICES_MS = 60_000;
const PING_MAX_BACKOFF_MS = 60_000;
const REQUEST_TIMEOUT_MS = 8_000;

/**
 * Watches the connection to the backend (browser online/offline events plus a cheap probe) and,
 * while the backend answers, whether Ollama and the search index are healthy. Polling pauses
 * while the tab is hidden and re-checks as soon as it is shown again.
 */
export function useAppHealth(): { connectivity: Connectivity; issues: ServiceIssue[]; retryNow: () => void } {
  const [browserOnline, setBrowserOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [failures, setFailures] = useState(0);
  const [issues, setIssues] = useState<ServiceIssue[]>([]);
  const failuresRef = useRef(0);
  const lastServicesAt = useRef(0);
  // AI switched off (#94): Ollama is not asked and never reported as unreachable
  const aiOn = useAiEnabled();
  const aiOnRef = useRef(aiOn);
  aiOnRef.current = aiOn;

  const checkServices = useCallback(async () => {
    lastServicesAt.current = Date.now();
    const [ollama, index] = await Promise.allSettled([
      aiOnRef.current ? checkOllamaStatus(REQUEST_TIMEOUT_MS) : Promise.resolve(null),
      getIndexHealth(REQUEST_TIMEOUT_MS),
    ]);
    setIssues(
      summarizeServiceHealth({
        // An unanswered status call is "unknown", not "broken": only an answer of connected=false counts.
        ollama: ollama.status === 'fulfilled' ? ollama.value : null,
        index: index.status === 'fulfilled' ? index.value : null,
        aiOn: aiOnRef.current,
      }),
    );
  }, []);

  const probe = useCallback(async () => {
    try {
      await pingBackend(REQUEST_TIMEOUT_MS);
      failuresRef.current = 0;
      setFailures(0);
      if (Date.now() - lastServicesAt.current >= SERVICES_MS) void checkServices();
    } catch {
      failuresRef.current += 1;
      setFailures(failuresRef.current);
    }
  }, [checkServices]);

  useEffect(() => {
    const onOnline = () => { setBrowserOnline(true); void probe(); };
    const onOffline = () => setBrowserOnline(false);
    const onVisible = () => { if (document.visibilityState === 'visible') void probe(); };
    // A real request that never reached the server: check the connection now instead of waiting for the next poll.
    const onNetworkError = () => { void probe(); };
    window.addEventListener(NETWORK_ERROR_EVENT, onNetworkError);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    void probe();
    return () => {
      window.removeEventListener(NETWORK_ERROR_EVENT, onNetworkError);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [probe]);

  const connectivity = deriveConnectivity(browserOnline, failures);

  // One timer chain: nothing runs while the tab is hidden (the visibility handler above probes on
  // return), and a backend that stays down is probed ever less often (5 s, 10 s ... up to 60 s).
  useEffect(() => {
    let timer: number | undefined;
    const delay = connectivity === 'online'
      ? PING_MS
      : backoffDelay(PING_WHEN_DOWN_MS, Math.max(0, failuresRef.current - BACKEND_FAILURES_BEFORE_DOWN), PING_MAX_BACKOFF_MS);
    const tick = () => {
      if (isTabVisible(document.visibilityState)) void probe();
      timer = window.setTimeout(tick, delay);
    };
    timer = window.setTimeout(tick, delay);
    return () => window.clearTimeout(timer);
  }, [connectivity, failures, probe]);

  const retryNow = useCallback(() => {
    lastServicesAt.current = 0;
    void probe();
  }, [probe]);

  const shown = aiOn ? issues : issues.filter((i) => i.key !== 'ollama');
  return { connectivity, issues: connectivity === 'online' ? shown : [], retryNow };
}
