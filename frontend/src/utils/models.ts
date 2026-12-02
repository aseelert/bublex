/** Ollama lists "name:latest"; settings often store just "name". Both mean the same model. */
export const sameModel = (a: string, b: string) => a.replace(/:latest$/, '') === b.replace(/:latest$/, '');
