"""Account and role look: icon names and colours as people, the AI and MCP clients write them.

The frontend draws lucide icons, whose names are PascalCase ("ShoppingCart", "Building2"). Clients often send
"shopping-cart", "shopping_cart", "zap" or "ShoppingCartIcon"; before this was normalised such accounts showed
the default icon although the API answered "saved". Colours are stored as "#RRGGBB".
"""
import re
from typing import Optional

_HEX = re.compile(r"^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")


def normalize_icon_name(raw: Optional[str]) -> Optional[str]:
    """'shopping-cart' / 'shopping_cart' / 'zap' / 'ShoppingCartIcon' -> 'ShoppingCart' / 'Zap'. None and '' stay."""
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return s
    if s.endswith("Icon") and len(s) > 4:
        s = s[:-4]
    if re.fullmatch(r"[A-Z][A-Za-z0-9]*", s):
        return s
    parts = [p for p in re.split(r"[\s_\-]+", s) if p]
    return "".join(p[:1].upper() + p[1:].lower() for p in parts)[:50]


def normalize_hex(raw: Optional[str], field: str = "color") -> Optional[str]:
    """'00634b' / '#0a5' -> '#00634B' / '#00AA55'. None and '' stay; anything else raises ValueError."""
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return s
    m = _HEX.match(s)
    if not m:
        raise ValueError(f"{field} must be a hex colour such as #00634B, got {raw!r}")
    h = m.group(1)
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return f"#{h.upper()}"
