/** Ollama lists "name:latest"; settings often store just "name". Both mean the same model. */
export const sameModel = (a: string, b: string) => a.replace(/:latest$/, '') === b.replace(/:latest$/, '');

/**
 * The installed tag that is this recommended model, or null. Matches the exact tag ("gemma4:26b"), the same name with
 * or without ":latest", and the listed aliases (gemma4:e4b is also published as "gemma4"). Another size of the same
 * family does not count: gemma4:e4b installed does not make gemma4:26b "Installed".
 */
export function findInstalledModel(name: string, aliases: readonly string[], available: readonly string[]): string | null {
  const wanted = [name, ...aliases];
  return available.find((tag) => wanted.some((w) => sameModel(tag, w))) ?? null;
}

/** Group heading of a row in Download models: by the Mac memory it needs, embedding models last. */
export function recommendedGroup(model: { kind?: string; rank: number | null; min_ram_gb?: number | null }): string {
  if (model.kind === 'embedding' || (model.kind === undefined && model.rank === null)) return 'Embedding models (search by meaning)';
  const ram = model.min_ram_gb;
  return ram ? `Chat models for Macs with ${ram} GB or more` : 'Chat models';
}
