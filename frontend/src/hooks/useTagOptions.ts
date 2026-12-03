import { useCallback, useEffect, useMemo, useState } from 'react';
import { getAllTags } from '../services/api/search.api';
import { allTagOptions, type TagOption } from '../utils/editor/tagOptions';

/**
 * The tags the tag picker offers: every tag used on notes (all business accounts, most used first) plus the
 * built-in examples, and the tags typed in this editor. Loaded when the editor opens, so a tag saved on any
 * note is offered the next time.
 */
export function useTagOptions(builtIn: readonly string[], extra: readonly string[] = []): { options: TagOption[]; reload: () => void } {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const load = useCallback(() => {
    getAllTags().then((r) => setCounts(r.counts || {})).catch(() => setCounts({}));
  }, []);
  useEffect(load, [load]);
  const extraKey = extra.join('\u0000');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const options = useMemo(() => allTagOptions(counts, builtIn, extra), [counts, builtIn, extraKey]);
  return { options, reload: load };
}
