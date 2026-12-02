import { describe, expect, it } from 'vitest';
import { composeRequest, exampleQuestions, playbookLabel } from './overview/playbookUtils';

describe('AccountOverviewCard', () => {
  it('fills the top topic into the example questions', () => {
    expect(exampleQuestions('Sentinel')[0]).toBe('Who is responsible for Sentinel?');
    expect(exampleQuestions()[2]).toBe('Who is working with this product?');
  });
  it('turns skill names into button labels', () => {
    expect(playbookLabel('presales-meeting-prep')).toBe('Presales meeting prep');
    expect(playbookLabel('great_demo')).toBe('Great demo');
  });
  it('puts the seller input into the request, leaving empty parts out', () => {
    expect(composeRequest({ goal: ' Sentinel intro ', attendees: [{ name: 'Kim Lee', title: 'SOC' }, { name: 'Pat Roe' }], topic: 'Sentinel', notes: '' }))
      .toBe('Meeting / goal: Sentinel intro\nAttendees: Kim Lee (SOC); Pat Roe\nTopic / product: Sentinel');
    expect(composeRequest({ goal: '', attendees: [], topic: '', notes: '' })).toBe('');
  });
  it('keeps only the parts that have text and ignores a null title', () => {
    expect(composeRequest({ goal: '  ', attendees: [{ name: 'Kim Lee', title: null }], topic: ' ', notes: ' budget in Q1 ' }))
      .toBe('Attendees: Kim Lee\nWhat I know: budget in Q1');
  });
});
