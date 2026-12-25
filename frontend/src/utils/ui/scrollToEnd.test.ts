import { expect, it, vi } from 'vitest';
import { scrollToEnd } from './scrollToEnd';

it('scrolls only the box, never the page', () => {
  const box = document.createElement('div');
  const end = box.appendChild(document.createElement('div'));
  Object.defineProperty(box, 'scrollHeight', { value: 640 });
  box.scrollTo = vi.fn() as unknown as typeof box.scrollTo;
  end.scrollIntoView = vi.fn();
  scrollToEnd(end);
  expect(box.scrollTo).toHaveBeenCalledWith({ top: 640, behavior: 'smooth' });
  expect(end.scrollIntoView).not.toHaveBeenCalled();
  scrollToEnd(null);
});
