import { lazy } from 'react';

/**
 * Settings sections load on demand: opening Settings fetches only the section you look at,
 * not all of them. Same names and props as the eager exports in ./index.ts.
 */
export const AdminSection = lazy(() => import('./AdminSection').then((m) => ({ default: m.AdminSection })));
export const McpSection = lazy(() => import('./McpSection').then((m) => ({ default: m.McpSection })));
export const AppearanceSection = lazy(() => import('./AppearanceSection').then((m) => ({ default: m.AppearanceSection })));
export const AISettingsSection = lazy(() => import('./AISettingsSection').then((m) => ({ default: m.AISettingsSection })));
export const AccountsSection = lazy(() => import('./AccountsSection').then((m) => ({ default: m.AccountsSection })));
export const PersonsSection = lazy(() => import('./PersonsSection').then((m) => ({ default: m.PersonsSection })));
export const CustomersSection = lazy(() => import('./CustomersSection').then((m) => ({ default: m.CustomersSection })));
export const ClustersSection = lazy(() => import('./ClustersSection').then((m) => ({ default: m.ClustersSection })));
export const RolesSection = lazy(() => import('./RolesSection').then((m) => ({ default: m.RolesSection })));
export const OpportunitiesSection = lazy(() => import('./OpportunitiesSection').then((m) => ({ default: m.OpportunitiesSection })));
export const ActivitiesSection = lazy(() => import('./ActivitiesSection').then((m) => ({ default: m.ActivitiesSection })));
export const EmailCaptureSection = lazy(() => import('./EmailCaptureSection').then((m) => ({ default: m.EmailCaptureSection })));
export const MySourcesSection = lazy(() => import('./MySourcesSection').then((m) => ({ default: m.MySourcesSection })));
export const CalendarSection = lazy(() => import('./CalendarSection').then((m) => ({ default: m.CalendarSection })));
export const VoiceNotesSection = lazy(() => import('./VoiceNotesSection').then((m) => ({ default: m.VoiceNotesSection })));
export const ProductHighlightsSection = lazy(() => import('./ProductHighlightsSection').then((m) => ({ default: m.ProductHighlightsSection })));
export const ImagesSection = lazy(() => import('./ImagesSection').then((m) => ({ default: m.ImagesSection })));
export const BackupSettingsSection = lazy(() => import('./BackupSettingsSection').then((m) => ({ default: m.BackupSettingsSection })));
export const SecuritySection = lazy(() => import('./SecuritySection').then((m) => ({ default: m.SecuritySection })));
export const ImportExportSection = lazy(() => import('./ImportExportSection').then((m) => ({ default: m.ImportExportSection })));
export const DebugSection = lazy(() => import('./DebugSection').then((m) => ({ default: m.DebugSection })));
export const LinkedInSection = lazy(() => import('./LinkedInSection').then((m) => ({ default: m.LinkedInSection })));
export const ArchiveSection = lazy(() => import('./ArchiveSection').then((m) => ({ default: m.ArchiveSection })));
export const AboutSection = lazy(() => import('./AboutSection').then((m) => ({ default: m.AboutSection })));
export const SponsorshipSection = lazy(() => import('./SponsorshipSection').then((m) => ({ default: m.SponsorshipSection })));
export const WebhooksSection = lazy(() => import('./WebhooksSection').then((m) => ({ default: m.WebhooksSection })));
export const ConnectionsSection = lazy(() => import('./ConnectionsSection').then((m) => ({ default: m.ConnectionsSection })));
