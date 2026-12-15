import {
  Building2, Shield, Plane, Cpu, Ship, Zap, Signal,
  ShoppingBag, Truck, Leaf, LucideIcon
} from 'lucide-react';
import * as LucideIcons from 'lucide-react';
import { resolveIcon } from './iconName';

/** Relative luminance 0 (black) .. 1 (white) of a #rrggbb colour; 0 for anything else. */
function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export interface AccountBrandStyle {
  bg: string;  // Tailwind class for background (e.g., "bg-[#00634B]/20")
  text: string;  // Tailwind class for text/icon color (e.g., "text-[#00634B]")
  Icon: LucideIcon;
  bgColor?: string;  // Raw hex color for background (e.g., "#00634B")
  iconColor?: string;  // Raw hex color for icon/badge (e.g., "#FFFFFF")
}

interface Account {
  name: string;
  regional_zuordnung?: string | null;
  icon_name?: string | null;
  color?: string | null;  // Background color
  icon_color?: string | null;  // Icon color
}

// Demo brand map: fictional companies. Add your own accounts here (or set an icon and colour on the account).
const brandMappings = [
  { match: /ACME RETAIL/, bg: 'bg-[#2563EB]/20', text: 'text-[#2563EB]', icon: ShoppingBag },
  { match: /BLUEFIELD ENERGY/, bg: 'bg-[#F59E0B]/20', text: 'text-[#B45309]', icon: Zap },
  { match: /HARBOR INSURANCE/, bg: 'bg-[#7C3AED]/20', text: 'text-[#7C3AED]', icon: Shield },
  { match: /DELTA FREIGHT/, bg: 'bg-[#0EA5E9]/20', text: 'text-[#0369A1]', icon: Truck },
  { match: /FJORD MARINE/, bg: 'bg-[#0D9488]/20', text: 'text-[#0D9488]', icon: Ship },
  { match: /GRANITE/, bg: 'bg-[#6B7280]/20', text: 'text-[#4B5563]', icon: Building2 },
  { match: /CEDAR HEALTH/, bg: 'bg-[#E11D48]/20', text: 'text-[#E11D48]', icon: Leaf },
  { match: /EVERGREEN BANK/, bg: 'bg-[#16A34A]/20', text: 'text-[#16A34A]', icon: Building2 },
  { match: /SKYLINE AIR/, bg: 'bg-[#1D4ED8]/20', text: 'text-[#1D4ED8]', icon: Plane },
  { match: /VOXCOM/, bg: 'bg-[#DC2626]/20', text: 'text-[#DC2626]', icon: Signal },
  { match: /QXC/, bg: 'bg-[#8A2BE2]/20', text: 'text-[#8A2BE2]', icon: Cpu },
];

export function getAccountBrand(account: Account): AccountBrandStyle {
  // The icon and colours set for the account (Settings, account page, AI or MCP) win. Icon names come in many
  // forms ("shopping-cart", "zap"); resolveIcon finds the lucide icon for each. Colour alone or icon alone works too.
  if (account.icon_name || account.color) {
    const IconComponent = resolveIcon<LucideIcon>(LucideIcons as unknown as Record<string, unknown>, account.icon_name) ?? Building2;
    const hex = (c?: string | null) => (c ? (c.startsWith('#') ? c : `#${c}`) : undefined);
    const bgHexColor = hex(account.color) ?? '#4F46E5';
    // Avatars draw the icon on a light tint of the background colour: an almost white icon colour would vanish
    // there, so the icon then takes the company colour itself.
    const wanted = hex(account.icon_color);
    const iconHexColor = wanted && luminance(wanted) < 0.8 ? wanted : bgHexColor;
    return {
      bg: `bg-[${bgHexColor}]/20`,
      text: `text-[${iconHexColor}]`,
      Icon: IconComponent,
      bgColor: bgHexColor,
      iconColor: iconHexColor,
    };
  }

  // Fall back to hardcoded logic based on account name
  const name = account.name.toUpperCase();
  const found = brandMappings.find((entry) => entry.match.test(name));
  if (found) {
    // Extract hex color from Tailwind class if possible
    const bgMatch = found.bg.match(/bg-\[([^\]]+)\]/);
    const textMatch = found.text.match(/text-\[([^\]]+)\]/);
    const bgHex = bgMatch ? (bgMatch[1].startsWith('#') ? bgMatch[1] : `#${bgMatch[1]}`) : undefined;
    const iconHex = textMatch ? (textMatch[1].startsWith('#') ? textMatch[1] : `#${textMatch[1]}`) : undefined;
    return { 
      bg: found.bg, 
      text: found.text, 
      Icon: found.icon,
      bgColor: bgHex,
      iconColor: iconHex,
    };
  }
  
  // Fall back to regional_zuordnung-based logic
  const region = (account.regional_zuordnung || '').toLowerCase();
  if (region.includes('defense')) {
    return { bg: 'bg-slate-100', text: 'text-slate-600', Icon: Shield, bgColor: '#64748b', iconColor: '#475569' };
  }
  if (region.includes('mid')) {
    return { bg: 'bg-info-light', text: 'text-info', Icon: Building2, bgColor: '#dbeafe', iconColor: '#2563eb' };
  }
  if (region.includes('north')) {
    return { bg: 'bg-teal-100', text: 'text-teal-600', Icon: Building2, bgColor: '#ccfbf1', iconColor: '#0d9488' };
  }
  if (region.includes('south east')) {
    return { bg: 'bg-techsales-light', text: 'text-techsales', Icon: Building2, bgColor: '#f3e8ff', iconColor: '#9333ea' };
  }
  if (region.includes('south west')) {
    return { bg: 'bg-warning-light', text: 'text-warning', Icon: Building2, bgColor: '#fef3c7', iconColor: '#f59e0b' };
  }
  
  // Default fallback
  return { 
    bg: 'bg-apple-blue-50', 
    text: 'text-apple-blue-500', 
    Icon: Building2,
    bgColor: '#eff6ff',
    iconColor: '#3b82f6',
  };
}
