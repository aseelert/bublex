import React from 'react';

export type LinkType = 'salesforce' | 'box' | 'sharepoint' | 'mural' | 'monday' | 'sizing' | 'internal' | 'other';

export interface LinkIconInfo {
  type: LinkType;
  icon: React.ReactNode;
  name: string;
}

/**
 * Detects the link type based on URL domain
 */
export function detectLinkType(url: string): LinkType {
  if (!url) return 'other';
  
  const urlLower = url.toLowerCase();
  
  // Salesforce - check for lightning.force.com first (more specific), then other salesforce domains
  if (urlLower.includes('lightning.force.com') || 
      urlLower.includes('salesforce.com') || 
      urlLower.includes('my.salesforce.com') ||
      urlLower.includes('.force.com')) {
    return 'salesforce';
  }
  
  // Sizing - a sizing tool (a sizing or configurator tool). Before the generic
  // internal rule below so it keeps its own type.
  if (urlLower.includes('salesconfigurator')) {
    return 'sizing';
  }

  // Box - check for .box.com domains (including acme.ent.box.com)
  if (urlLower.includes('.box.com') || urlLower.includes('box.com')) {
    return 'box';
  }
  
  // SharePoint - check for .sharepoint.com domains (including acme-my.sharepoint.com)
  if (urlLower.includes('.sharepoint.com') || urlLower.includes('sharepoint.com')) {
    return 'sharepoint';
  }
  
  // Mural - check for app.mural.co and other mural.co domains
  if (urlLower.includes('app.mural.co') || urlLower.includes('mural.co')) {
    return 'mural';
  }

  // monday.com - work-management boards (monday.com, *.monday.com, view.monday.com)
  if (urlLower.includes('monday.com')) {
    return 'monday';
  }

  // Internal — checked AFTER the SaaS domains above so that company-hosted SaaS (a Box, SharePoint or
  // Salesforce tenant) keeps its specific provider icon. Anything else on an intranet / internal host is
  // flagged as internal.
  if (/\/\/[^/]*(intranet|\.internal|\.corp)(\.|\/|:|$)/.test(urlLower) || /\/\/(wiki|intranet)\./.test(urlLower)) {
    return 'internal';
  }

  return 'other';
}

/**
 * Gets icon component for a link type with appropriate colors
 */
export function getLinkIcon(type: LinkType, className: string = 'w-4 h-4'): React.ReactNode {
  switch (type) {
    case 'salesforce':
      // Salesforce cloud icon - light blue (#00A1E0)
      return (
        <svg className={className} viewBox="0 0 24 24" fill="#00A1E0">
          <path d="M8.5 4.5c-.3 0-.5.2-.5.5v14c0 .3.2.5.5.5h7c.3 0 .5-.2.5-.5V5c0-.3-.2-.5-.5-.5h-7zm0-1.5h7c1.1 0 2 .9 2 2v14c0 1.1-.9 2-2 2h-7c-1.1 0-2-.9-2-2V5c0-1.1.9-2 2-2z"/>
          <path d="M10 8h4v1h-4V8zm0 2h4v1h-4v-1zm0 2h4v1h-4v-1z"/>
        </svg>
      );
    case 'box':
      // Box icon - black
      return (
        <svg className={className} viewBox="0 0 24 24" fill="#000000">
          <path d="M12 2L2 7v10l10 5 10-5V7L12 2zm0 2.18l8 4v8.64l-8 4-8-4V8.18l8-4z"/>
          <path d="M12 8L4 12l8 4 8-4-8-4z"/>
        </svg>
      );
    case 'sharepoint':
      // SharePoint icon - dark green with "S" letter and cloud
      return (
        <svg className={className} viewBox="0 0 24 24" fill="#107C10">
          <path d="M19.5 10.5c0-2.5-2-4.5-4.5-4.5-1.2 0-2.3.5-3.1 1.3C11.2 6.5 10 6 8.5 6 6 6 4 8 4 10.5c0 .3 0 .6.1.9C2.8 12.2 2 13.5 2 15c0 2.2 1.8 4 4 4h13c2.2 0 4-1.8 4-4 0-1.5-.8-2.8-2-3.6.1-.3.1-.6.1-.9z"/>
          <text x="12" y="16" fontSize="10" fontWeight="bold" fill="white" textAnchor="middle" fontFamily="Arial, sans-serif">S</text>
        </svg>
      );
    case 'mural':
      // Mural icon - purple with "M" letter
      return (
        <svg className={className} viewBox="0 0 24 24" fill="#6366F1">
          <rect x="4" y="4" width="16" height="16" rx="2"/>
          <text x="12" y="16" fontSize="12" fontWeight="bold" fill="white" textAnchor="middle" fontFamily="Arial, sans-serif">M</text>
        </svg>
      );
    case 'monday':
      // monday.com — three rounded dots (red / yellow / green) on its brand
      return (
        <svg className={className} viewBox="0 0 24 24">
          <circle cx="5.5" cy="12" r="2.6" fill="#E2445C" />
          <circle cx="12" cy="12" r="2.6" fill="#FFCB00" />
          <circle cx="18.5" cy="12" r="2.6" fill="#00CA72" />
        </svg>
      );
    case 'sizing':
      // Sizing (Sales Configurator) — teal tile with three sliders
      return (
        <svg className={className} viewBox="0 0 24 24">
          <rect x="2" y="3" width="20" height="18" rx="3" fill="#009D9A" />
          <g stroke="white" strokeWidth="1.6" strokeLinecap="round">
            <line x1="6" y1="8" x2="18" y2="8" />
            <line x1="6" y1="12" x2="18" y2="12" />
            <line x1="6" y1="16" x2="18" y2="16" />
          </g>
          <g fill="white" stroke="#009D9A" strokeWidth="1">
            <circle cx="10" cy="8" r="2" />
            <circle cx="15" cy="12" r="2" />
            <circle cx="9" cy="16" r="2" />
          </g>
        </svg>
      );
    case 'internal':
      // Internal (intranet / internal hosts) — blue mark
      return (
        <svg className={className} viewBox="0 0 24 24" fill="#0F62FE">
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <g fill="white">
            <rect x="4.5" y="8" width="15" height="1.4" />
            <rect x="4.5" y="11.3" width="15" height="1.4" />
            <rect x="4.5" y="14.6" width="15" height="1.4" />
          </g>
        </svg>
      );
    default:
      // Generic link icon - black
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="#000000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
        </svg>
      );
  }
}

/**
 * Gets link type name for display
 */
export function getLinkTypeName(type: LinkType): string {
  switch (type) {
    case 'salesforce':
      return 'Salesforce';
    case 'box':
      return 'Box';
    case 'sharepoint':
      return 'SharePoint';
    case 'mural':
      return 'Mural';
    case 'monday':
      return 'monday.com';
    case 'sizing':
      return 'Sizing';
    case 'internal':
      return 'Internal';
    default:
      return 'Link';
  }
}

/**
 * Gets full link icon info
 */
export function getLinkIconInfo(url: string): LinkIconInfo {
  const type = detectLinkType(url);
  return {
    type,
    icon: getLinkIcon(type),
    name: getLinkTypeName(type),
  };
}

/**
 * Checks if a link is a Salesforce Opportunity (OI)
 */
export function isSalesforceOpportunity(url: string): boolean {
  return detectLinkType(url) === 'salesforce';
}

/**
 * Separates opportunities (Salesforce) from other links
 */
export function separateOpportunitiesAndLinks(links: Array<{ title: string; link: string; note_ids?: number[] }>): {
  opportunities: Array<{ title: string; link: string; note_ids?: number[] }>;
  otherLinks: Array<{ title: string; link: string; note_ids?: number[] }>;
} {
  const opportunities: Array<{ title: string; link: string; note_ids?: number[] }> = [];
  const otherLinks: Array<{ title: string; link: string; note_ids?: number[] }> = [];
  
  links.forEach(link => {
    if (isSalesforceOpportunity(link.link)) {
      opportunities.push(link);
    } else {
      otherLinks.push(link);
    }
  });
  
  return { opportunities, otherLinks };
}
