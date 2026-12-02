import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import PlaysList from './PlaysList';
import type { OverviewPlay } from '../../../services/api';

const base = { groups: 0, people: 0, actions: [] };

function show(plays: OverviewPlay[]) {
  return render(<MemoryRouter><PlaysList accountId={4} plays={plays} /></MemoryRouter>);
}

describe('PlaysList', () => {
  it('says why the list is empty', () => {
    show([]);
    expect(screen.getByText(/No plays/)).toBeTruthy();
  });

  it('shows a matched default play with its notes, roles and next step', () => {
    show([{ ...base, play: 'Event streaming', default: true, raised: true, mentions: 2, next_step: 'Book a workshop.',
      evidence: [{ note_id: 9, title: 'Arch call', date: '2026-11-01', matched: ['Kafka'] }],
      roles: [{ role: 'Technical evaluator', people: [{ customer_id: 1, name: 'Ann Bo', title: 'Architect' }] },
        { role: 'Economic buyer', people: [] }],
      discovery: ['Who runs Kafka today?'] }]);
    expect(screen.getByText(/In 2 notes/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Arch call' }).getAttribute('href')).toBe('/?account=4&note=9');
    expect(screen.getByText(/Ann Bo/)).toBeTruthy();
    expect(screen.getByText('nobody known')).toBeTruthy();
    expect(screen.getByText(/Book a workshop/)).toBeTruthy();
    expect(screen.getByText('Who runs Kafka today?')).toBeTruthy();
  });

  it('marks a play never raised as a gap with its trigger, and keeps group plays as before', () => {
    show([{ ...base, play: 'Security', default: true, raised: false, mentions: 0, trigger: 'An audit is due.', roles: [] },
      { play: 'Webinar', groups: 2, people: 3, actions: ['Invite'] }]);
    expect(screen.getByText(/Not raised with this customer yet. Fits when: An audit is due./)).toBeTruthy();
    expect(screen.getByText('2 groups · 3 people')).toBeTruthy();
    expect(screen.getByText('→ Invite')).toBeTruthy();
  });
});

describe('PlaysList prepare and people from notes', () => {
  it('offers discovery for a play not raised, the demo for a raised one, only when that playbook exists', async () => {
    const { prepareSkill } = await import('./PlaysList');
    const raised = { ...base, play: 'A', raised: true };
    const gap = { ...base, play: 'B', raised: false };
    expect(prepareSkill(raised, ['doing-discovery', 'great-demo'])).toBe('great-demo');
    expect(prepareSkill(gap, ['doing-discovery', 'great-demo'])).toBe('doing-discovery');
    expect(prepareSkill(gap, ['great-demo'])).toBe('great-demo');
    expect(prepareSkill(gap, [])).toBeNull();
  });

  it('shows the people of the notes and calls onPrepare with the skill', () => {
    const calls: string[] = [];
    render(<MemoryRouter><PlaysList accountId={4} skills={['doing-discovery']} onPrepare={(s, p) => calls.push(`${s}:${p.play}`)}
      plays={[{ ...base, play: 'CDC', raised: false, roles: [], in_notes: [{ customer_id: 2, name: 'Kim Lee', title: null }] }]} /></MemoryRouter>);
    expect(screen.getByText('In these notes: Kim Lee')).toBeTruthy();
    screen.getByRole('button', { name: /Prepare discovery/ }).click();
    expect(calls).toEqual(['doing-discovery:CDC']);
  });

  it('shows the play status: an opportunity links to it, a gap is marked', () => {
    show([
      { ...base, play: 'CDC', raised: true, mentions: 3, status: { kind: 'early', label: 'Opportunity at Qualify',
        opportunity: { id: 1, title: 'Replication PoC', stage: 'qualify', link: 'https://crm.example/opp/1' } } },
      { ...base, play: 'Streaming', raised: true, mentions: 2, status: { kind: 'gap', label: 'Talked about, no opportunity yet', opportunity: null } },
      { ...base, play: 'Lakehouse', raised: false, mentions: 0 },
    ]);
    const chips = screen.getAllByTestId('play-status');
    expect(chips).toHaveLength(2);
    expect(chips[0].getAttribute('href')).toBe('https://crm.example/opp/1');
    expect(chips[1].textContent).toBe('Talked about, no opportunity yet');
    expect(chips[1].className).toContain('border-dashed');
  });
});
