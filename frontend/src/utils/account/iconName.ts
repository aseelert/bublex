/**
 * Account and role icons are lucide icon names. People, the AI and MCP clients write them in many forms
 * ("shopping-cart", "shopping_cart", "ShoppingCartIcon", "zap"); lucide-react exports PascalCase ("ShoppingCart").
 * `toIconName` turns any of these into the PascalCase form; the backend stores the same form (see accounts API).
 */
export function toIconName(raw?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  const base = s.replace(/Icon$/, '');
  if (/^[A-Z][A-Za-z0-9]*$/.test(base)) return base;
  return base
    .split(/[\s_\-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('')
    // lucide keeps digits glued to the word before them: "building-2" -> "Building2"
    .replace(/([a-z])(\d)/g, '$1$2');
}

/** The lucide export for an icon name in any form, or undefined. */
export function resolveIcon<T>(icons: Record<string, unknown>, raw?: string | null): T | undefined {
  const name = toIconName(raw);
  if (!name) return undefined;
  const hit = icons[name] ?? icons[`${name}Icon`];
  return (hit && (typeof hit === 'function' || typeof hit === 'object') ? hit : undefined) as T | undefined;
}
