import { describe, expect, it } from 'vitest';
import { buildSnippets, maskToken, urlWithToolset } from './mcpSnippets';

const URL = 'http://localhost:8000/mcp';
const TOKEN = 'syn_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

describe('maskToken', () => {
  it('keeps the prefix and hides the secret part', () => {
    const masked = maskToken(TOKEN);
    expect(masked.startsWith('syn_')).toBe(true);
    expect(masked).not.toContain('abcdef');
    expect(masked.length).toBeLessThan(TOKEN.length);
  });
});

describe('buildSnippets', () => {
  it('puts the Authorization header into the Claude Code command', () => {
    const { claudeCode } = buildSnippets({ url: URL, token: TOKEN });
    expect(claudeCode).toBe(`claude mcp add --transport http --scope user bublex ${URL} --header "Authorization: Bearer ${TOKEN}"`);
  });

  it('passes the header to mcp-remote through an environment variable for Claude Desktop', () => {
    const config = JSON.parse(buildSnippets({ url: URL, token: TOKEN }).claudeDesktop);
    const server = config.mcpServers.bublex;
    expect(server.args).toEqual(['-y', 'mcp-remote', URL, '--header', 'Authorization:${BUBLEX_AUTH}']);
    expect(server.env).toEqual({ BUBLEX_AUTH: `Bearer ${TOKEN}` });
  });

  it('adds headers and the tool list for Bob', () => {
    const config = JSON.parse(buildSnippets({ url: URL, token: TOKEN, tools: ['bublex_find'] }).bob);
    expect(config.mcpServers.bublex).toEqual({
      type: 'streamable-http',
      url: URL,
      headers: { Authorization: `Bearer ${TOKEN}` },
      alwaysAllow: ['bublex_find'],
      disabled: false,
    });
  });

  it('adds the tool-list choice to the URL and quotes it for the shell', () => {
    const core = buildSnippets({ url: URL, token: TOKEN, toolset: 'core' });
    expect(core.claudeCode).toContain(`bublex "${URL}?toolset=core" --header`);
    expect(JSON.parse(core.claudeDesktop).mcpServers.bublex.args[2]).toBe(`${URL}?toolset=core`);
    expect(JSON.parse(core.bob).mcpServers.bublex.url).toBe(`${URL}?toolset=core`);
    expect(buildSnippets({ url: URL, token: TOKEN, toolset: 'all' }).claudeCode).toContain(`bublex ${URL} --header`);
    expect(urlWithToolset(`${URL}?x=1`, 'read')).toBe(`${URL}?x=1&toolset=read`);
  });

  it('never contains the real token when built with the masked one', () => {
    const shown = buildSnippets({ url: URL, token: maskToken(TOKEN) });
    for (const text of Object.values(shown)) expect(text).not.toContain(TOKEN);
  });

  it('leaves the header out when the token is not required or not loaded yet', () => {
    for (const input of [{ url: URL, token: TOKEN, required: false }, { url: URL, token: null }, { url: URL }]) {
      const snippets = buildSnippets(input);
      expect(snippets.claudeCode).toBe(`claude mcp add --transport http --scope user bublex ${URL}`);
      expect(snippets.claudeDesktop).not.toContain('Authorization');
      expect(snippets.bob).not.toContain('Authorization');
    }
  });
});
