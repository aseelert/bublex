import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import MissingSources from './MissingSources';

describe('MissingSources', () => {
  it('renders nothing when everything is set up', () => {
    expect(render(<MemoryRouter><MissingSources missing={[]} /></MemoryRouter>).container.innerHTML).toBe('');
  });

  it('says what is missing and links to My sources for a source', () => {
    render(<MemoryRouter><MissingSources missing={['wiki', 'org_chart', 'job_titles', 'unknown']} /></MemoryRouter>);
    expect(screen.getByRole('note').textContent).toMatch(/no wiki folder · no org chart · no job titles/);
    expect(screen.getByRole('link', { name: 'Settings → My sources' }).getAttribute('href')).toBe('/settings?section=my-sources&tab=wiki');
  });

  it('has no settings link when only contacts are missing', () => {
    render(<MemoryRouter><MissingSources missing={['contacts']} /></MemoryRouter>);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
