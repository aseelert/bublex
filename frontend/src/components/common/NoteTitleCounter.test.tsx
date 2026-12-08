import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import NoteTitleCounter from './NoteTitleCounter';

describe('NoteTitleCounter', () => {
  it('shows length / 200 and the state class', () => {
    const { rerender, container } = render(<NoteTitleCounter length={12} />);
    expect(screen.getByText('12 / 200')).toBeTruthy();
    expect(container.querySelector('.is-ok')).toBeTruthy();
    rerender(<NoteTitleCounter length={200} />);
    expect(container.querySelector('.is-full')).toBeTruthy();
  });
});
