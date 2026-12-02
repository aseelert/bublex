// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { detectLinkType, getLinkIconInfo } from './linkIcons';

describe('detectLinkType', () => {
  it('recognises a sizing tool as Sizing', () => {
    expect(detectLinkType('https://app.salesconfigurator.example/#/configure/1234')).toBe('sizing');
    expect(detectLinkType('https://salesconfigurator.example/')).toBe('sizing');
    expect(detectLinkType('HTTPS://APP.SALESCONFIGURATOR.EXAMPLE/X')).toBe('sizing');
    expect(getLinkIconInfo('https://app.salesconfigurator.example/x').name).toBe('Sizing');
  });

  it('keeps every other classification unchanged', () => {
    expect(detectLinkType('https://acme.lightning.force.com/lightning/r/Opportunity/006/view')).toBe('salesforce');
    expect(detectLinkType('https://acme.ent.box.com/folder/123')).toBe('box');
    expect(detectLinkType('https://acme-my.sharepoint.com/personal/x')).toBe('sharepoint');
    expect(detectLinkType('https://app.mural.co/t/team/m/board')).toBe('mural');
    expect(detectLinkType('https://acme.monday.com/boards/1')).toBe('monday');
    expect(detectLinkType('https://intranet.acme.example/wiki/page')).toBe('internal');
    expect(detectLinkType('https://git.acme.internal/org/repo')).toBe('internal');
    expect(detectLinkType('https://example.com/page')).toBe('other');
    expect(detectLinkType('')).toBe('other');
  });
});
