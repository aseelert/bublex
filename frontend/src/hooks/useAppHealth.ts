import { useCallback, useEffect, useRef, useState } from 'react';
import { NETWORK_ERROR_EVENT } from '../services/api/client';
import { pingBackend } from '../services/api/admin.api';
import { checkOllamaStatus } from '../services/api/ai-settings.api';
import { getIndexHealth } from '../services/api/index-health.api';
import {
  deriveConnectivity,
  summarizeServiceHealth,
  type Connectivity,
  type ServiceIssue,
} from '../utils/health/appHealth';

const PING_MS = 15_000;
const PING_WHEN_DOWN_MS = 5_000;
const SERVICES_MS = 60_000;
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

  const checkServices = useCallback(async () => {
    lastServicesAt.current = Date.now();
    const [ollama, index] = await Promise.allSettled([
      checkOllamaStatus(REQUEST_TIMEOUT_MS),
      getIndexHealth(REQUEST_TIMEOUT_MS),
    ]);
    setIssues(
      summarizeServiceHealth({
        // An unanswered status call is "unknown", not "broken": only an answer of connected=false counts.
        ollama: ollama.status === 'fulfilled' ? ollama.value : null,
        index: index.status === 'fulfilled' ? index.value : null,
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

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void probe();
    }, connectivity === 'online' ? PING_MS : PING_WHEN_DOWN_MS);
    return () => window.clearInterval(interval);
  }, [connectivity, probe]);

  const retryNow = useCallback(() => {
    lastServicesAt.current = 0;
    void probe();
  }, [probe]);

  return { connectivity, issues: connectivity === 'online' ? issues : [], retryNow };
}
