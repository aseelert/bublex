/** Which files of a picked folder the Markdown import sends (the server applies the same rule again). */
const WANTED = /\.(md|markdown|png|jpe?g|gif|webp|zip)$/i;

/** The path inside the picked folder; for single files just the name. */
export const pathOf = (file: File): string => file.webkitRelativePath || file.name;

/** Notes, pictures and .zip files; nothing from hidden folders such as `.obsidian` or `.trash`. */
export function importableFiles(files: Iterable<File>): File[] {
  return [...files].filter((f) => WANTED.test(f.name) && !pathOf(f).split('/').some((part) => part.startsWith('.')));
}

export const countOf = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
