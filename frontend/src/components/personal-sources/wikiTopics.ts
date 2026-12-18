import { useEffect, useState } from 'react';
import { getWikiTopics, type WikiTopic, type WikiTopics } from '../../services/api/personal-sources.api';
import { usePersonalSourcesEnabled } from './usePersonalSourcesEnabled';

/**
 * Products and tags that have a wiki page (issue #100). The backend matches the names to wiki page titles with the
 * rules of account names; here they are only looked up by name, so a product pill or a tag can open its page.
 */
export interface TopicIndex {
  products: Map<string, WikiTopic>;
  tags: Map<string, WikiTopic>;
}

/** How a name is looked up: upper and lower case and outer spaces do not matter. */
export const topicKey = (name: string): string => name.trim().toLowerCase();

export function indexTopics(topics: WikiTopics | null | undefined): TopicIndex {
  const products = new Map<string, WikiTopic>();
  const tags = new Map<string, WikiTopic>();
  for (const t of topics?.products ?? []) products.set(topicKey(t.name), t);
  for (const t of topics?.tags ?? []) tags.set(topicKey(t.name), t);
  return { products, tags };
}

/** The wiki page of a product or tag, if it has one. A tag equal to a product name also finds the product's page. */
export function topicFor(index: TopicIndex | null, kind: 'products' | 'tags', name: string | null | undefined): WikiTopic | undefined {
  if (!index || !name) return undefined;
  const key = topicKey(name);
  return kind === 'tags' ? index.tags.get(key) ?? index.products.get(key) : index.products.get(key);
}

/** Lower-case names of the products that have a page, for the pills in note text. */
export function linkedProductNames(index: TopicIndex | null): Set<string> {
  return new Set(index ? index.products.keys() : []);
}

// One request for every note on screen; read again after a minute (new products, new tags, an edited wiki).
const TTL_MS = 60_000;
let cache: { at: number; promise: Promise<TopicIndex | null> } | null = null;

export function loadWikiTopics(now: number = Date.now()): Promise<TopicIndex | null> {
  if (!cache || now - cache.at > TTL_MS) {
    const promise = getWikiTopics()
      .then(indexTopics)
      .catch(() => {
        cache = null; // retried by the next caller
        return null;
      });
    cache = { at: now, promise };
  }
  return cache.promise;
}

export function resetWikiTopics(): void {
  cache = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('feature-flags-changed', resetWikiTopics);
}

/** The products and tags with a wiki page; null while Personal sources is off or unknown. */
export function useWikiTopics(): TopicIndex | null {
  const enabled = usePersonalSourcesEnabled();
  const [index, setIndex] = useState<TopicIndex | null>(null);
  useEffect(() => {
    if (!enabled) {
      setIndex(null);
      return;
    }
    let cancelled = false;
    void loadWikiTopics().then((i) => { if (!cancelled) setIndex(i); });
    return () => { cancelled = true; };
  }, [enabled]);
  return index;
}
