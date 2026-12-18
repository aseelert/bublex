/**
 * Copy-ready MCP client setup snippets (Settings → MCP).
 *
 * Since BL-001 /mcp needs `Authorization: Bearer <token>`. The same builder is used twice: with the
 * masked token for what is shown on screen and with the real token for what the Copy buttons copy.
 */

export interface SnippetInput {
  url: string;
  /** Token to put into the header; omit (or `required: false`) for no Authorization header. */
  token?: string | null;
  required?: boolean;
  /** Tool names Bob is allowed to run without asking. */
  tools?: string[];
  /** A shorter tool list: `core` (daily work) or `read` (read only). Default: everything that is switched on. */
  toolset?: SnippetToolset;
}

export type SnippetToolset = 'all' | 'core' | 'read';

/** The server URL with the tool-list choice: `?toolset=core` shortens what the client is offered, nothing else. */
export function urlWithToolset(url: string, toolset: SnippetToolset = 'all'): string {
  return toolset === 'all' ? url : `${url}${url.includes('?') ? '&' : '?'}toolset=${toolset}`;
}

export interface Snippets {
  claudeCode: string;
  claudeDesktop: string;
  bob: string;
}

const MASK_CHAR = '•';

/** `syn_••••••••••••`: the prefix stays visible, the secret part never reaches the screen. */
export function maskToken(token: string): string {
  const prefix = token.startsWith('syn_') ? 'syn_' : '';
  return prefix + MASK_CHAR.repeat(12);
}

export function buildSnippets({ url: baseUrl, token, required = true, tools = [], toolset = 'all' }: SnippetInput): Snippets {
  const bearer = required && token ? `Bearer ${token}` : null;
  const url = urlWithToolset(baseUrl, toolset);

  // a URL with "?" is quoted: an unquoted question mark is a file pattern in zsh
  const claudeCode =
    `claude mcp add --transport http --scope user bublex ${url.includes('?') ? `"${url}"` : url}` +
    (bearer ? ` --header "Authorization: ${bearer}"` : '');

  // Claude Desktop only starts local commands: the mcp-remote bridge connects it to the URL. The header
  // value goes through an environment variable because mcp-remote splits arguments at spaces.
  const desktopServer: Record<string, unknown> = {
    command: 'npx',
    args: bearer ? ['-y', 'mcp-remote', url, '--header', 'Authorization:${BUBLEX_AUTH}'] : ['-y', 'mcp-remote', url],
  };
  if (bearer) desktopServer.env = { BUBLEX_AUTH: bearer };
  const claudeDesktop = JSON.stringify({ mcpServers: { bublex: desktopServer } }, null, 2);

  // Every tool is pre-approved, so Bob never asks before reading, changing or deleting data.
  const bobServer: Record<string, unknown> = { type: 'streamable-http', url };
  if (bearer) bobServer.headers = { Authorization: bearer };
  bobServer.alwaysAllow = tools;
  bobServer.disabled = false;
  const bob = JSON.stringify({ mcpServers: { bublex: bobServer } }, null, 2);

  return { claudeCode, claudeDesktop, bob };
}
