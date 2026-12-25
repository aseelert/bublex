/** Scrolls the box around `end` (its last child) to the bottom. Not `scrollIntoView`: that also moves the whole page. */
export function scrollToEnd(end: HTMLElement | null): void {
  const box = end?.parentElement;
  box?.scrollTo?.({ top: box.scrollHeight, behavior: 'smooth' });
}
