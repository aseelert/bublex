/**
 * NoteInsightsRail
 * ================
 *
 * Collapsible right-hand "Insights" rail for the note view. Everything is
 * scoped to the CURRENT note:
 *   1. Action Items   — GET /action-items?note_id=
 *   2. Related Notes  — getNoteLinks(noteId)  (bidirectional + parent)
 *   3. Assigned Team  — note.assigned_persons  (the note's own members only,
 *                       NOT the account's full team)
 *   4. Tags           — note.tags
 *   5. Attachments    — getNoteImages(noteId)  (insertion order)
 *
 * The whole rail collapses to a thin icon strip; each section is an
 * independent accordion. Collapse/section state persists in localStorage
 * (key: "noteInsightsRail"), mirroring the chevron pattern used in
 * AccountsSidebar / NotesListPanel.
 */
import {
  ChevronLeft, ChevronRight, ChevronDown, ListChecks, Link2, Users, Tag,
  Image as ImageIcon, Contact,
} from 'lucide-react';
import type { Note, SalesforceOpportunity } from '../../types';
import { RAIL_MAX, RAIL_MIN } from '../../utils/notes/railWidth';
import { normalizeNoteType, NOTE_TYPE_BADGE, type SectionKey } from './insights/railUtils';
import { useRailCore } from './insights/useRailCore';
import { useRailEditing } from './insights/useRailEditing';
import type { RailCtx } from './insights/railContext';
import { ActionItemsSection, RelatedNotesSection } from './insights/ActionAndRelatedSections';
import { TeamSection, CustomersSection } from './insights/PeopleSections';
import { ExtLinksSection, TagsSection, KeywordsSection } from './insights/LinksTagsSections';
import { AttachmentsSection, DetailsSection } from './insights/AttachmentsDetailsSections';
import { RailLightboxAndPreview, RailNewPersonPopup, RailNewCustomerPopup, RailDeleteAttachmentDialog } from './insights/RailOverlays';

interface NoteInsightsRailProps {
  note: Note;
  onNavigateToActivity?: (activityId: number) => void;
  opportunities?: SalesforceOpportunity[];
  /** Notify the parent that the note changed (assigned team / tags edited here). */
  onNoteUpdate?: (note: Note) => void;
  /** Open an opportunity in the workspace (in place of the note). Without it the opportunity page route is used. */
  onOpenOpportunity?: (id: number) => void;
}

function NoteInsightsRail({ note, onNavigateToActivity, onNoteUpdate, onOpenOpportunity }: NoteInsightsRailProps) {
  const core = useRailCore(note);
  const edit = useRailEditing(note, onNoteUpdate, core);
  const { state, actionItems, links, images, toggleRail, expandRail, toggleSec, railWidth, startResize, onResizeKey, resetRailWidth } = core;
  const { team, customers, tags } = edit;

  // ---- collapsed strip ----
  if (state.collapsed) {
    const stripBtn = (Icon: typeof ListChecks, label: string, count: number) => (
      <button
        onClick={expandRail}
        title={label}
        aria-label={`Expand insights – ${label}`}
        className="relative w-9 h-9 rounded-lg flex items-center justify-center text-apple-gray-500 hover:bg-apple-gray-200 hover:text-apple-gray-800 transition-colors"
      >
        <Icon className="w-[18px] h-[18px]" />
        {count > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-apple-blue-600 text-white text-[9px] font-bold flex items-center justify-center">
            {count}
          </span>
        )}
      </button>
    );
    return (
      <div className="w-12 flex-shrink-0 border-l border-apple-gray-200 bg-apple-gray-50 flex flex-col items-center">
        <button
          onClick={toggleRail}
          aria-label="Expand insights panel"
          title="Expand insights"
          className="w-12 h-11 flex items-center justify-center text-apple-gray-500 hover:text-apple-gray-800 border-b border-apple-gray-200"
        >
          <ChevronLeft className="w-[18px] h-[18px]" />
        </button>
        <div className="flex flex-col items-center gap-1.5 pt-2.5">
          {stripBtn(ListChecks, 'Action Items', actionItems.length)}
          {stripBtn(Link2, 'Related Notes', links.length)}
          {stripBtn(Users, 'Assigned Team', team.length)}
          {stripBtn(Contact, 'Customer Contacts', customers.length)}
          {stripBtn(Tag, 'Tags', tags.length)}
          {stripBtn(ImageIcon, 'Attachments', images.length)}
        </div>
      </div>
    );
  }

  // ---- expanded rail ----
  const SectionHeader = ({ icon, title, count, k, accent }: {
    icon: React.ReactNode; title: string; count?: number; k: SectionKey; accent?: boolean;
  }) => (
    <button
      onClick={() => toggleSec(k)}
      className="w-full flex items-center gap-2 px-3 py-2.5 text-[11px] font-bold uppercase tracking-wide text-apple-gray-700 hover:bg-apple-gray-50 transition-colors"
    >
      <span className={accent ? 'text-apple-blue-600' : 'text-apple-gray-500'}>{icon}</span>
      {title}
      {count !== undefined && (
        <span className="ml-auto bg-apple-gray-100 text-apple-gray-600 text-[10px] font-bold rounded-full px-1.5 py-px tracking-normal">{count}</span>
      )}
      <ChevronDown className={`w-3.5 h-3.5 text-apple-gray-400 transition-transform ${count === undefined ? 'ml-auto' : ''} ${state.open[k] ? '' : '-rotate-90'}`} />
    </button>
  );

  // flex-shrink-0 is critical: the scroll container below is `flex flex-col`,
  // so without it the section cards would compress to fit the viewport and—
  // because each card is overflow-hidden—clip their own content instead of
  // letting the panel scroll. shrink-0 keeps every box at its full content
  // height and lets the parent scroll.
  const card = (accent: boolean) =>
    `bg-surface border rounded-lg overflow-hidden flex-shrink-0 ${accent ? 'border-apple-blue-200 shadow-[0_0_0_1px_#d8e4ff,0_1px_3px_rgba(0,0,0,0.08)]' : 'border-apple-gray-200 shadow-sm'}`;

  const ctx: RailCtx = { ...core, ...edit, note, onNavigateToActivity, onOpenOpportunity, onNoteUpdate, SectionHeader, card };

  return (
    <div className="note-rail relative flex-shrink-0 h-full border-l border-apple-gray-200 bg-apple-gray-50 flex flex-col overflow-hidden" style={{ width: railWidth }}>
      <div
        className="note-rail-grip"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the insights column (arrow keys, Home resets)"
        aria-valuemin={RAIL_MIN}
        aria-valuemax={RAIL_MAX}
        aria-valuenow={railWidth}
        tabIndex={0}
        title="Drag to resize"
        onPointerDown={startResize}
        onKeyDown={onResizeKey}
        onDoubleClick={resetRailWidth}
      />
      {/* rail header */}
      <div className="h-11 flex-shrink-0 flex items-center justify-between pl-3.5 pr-2 border-b border-apple-gray-200">
        <span className="text-[11px] font-bold uppercase tracking-wider text-apple-gray-600 flex items-center gap-1.5">
          <ListChecks className="w-3.5 h-3.5" /> Insights
        </span>
        <button
          onClick={toggleRail}
          aria-label="Collapse insights panel"
          title="Collapse insights"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-apple-gray-500 hover:bg-apple-gray-200 hover:text-apple-gray-800 transition-colors"
        >
          <ChevronRight className="w-[18px] h-[18px]" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 flex flex-col gap-2.5">
        {/* 0. NOTE-TYPE BADGE */}
        {(() => {
          const badge = NOTE_TYPE_BADGE[normalizeNoteType(note.meeting_type)] ?? NOTE_TYPE_BADGE.internal;
          return (
            <div
              className={`flex-shrink-0 flex items-center justify-center text-[12px] font-bold uppercase tracking-wider rounded-lg py-2 ${badge.cls}`}
              title={`Note type: ${badge.label}`}
            >
              {badge.label}
            </div>
          );
        })()}

        <ActionItemsSection ctx={ctx} />
        <RelatedNotesSection ctx={ctx} />
        <TeamSection ctx={ctx} />
        <CustomersSection ctx={ctx} />
        <ExtLinksSection ctx={ctx} />
        <TagsSection ctx={ctx} />
        <KeywordsSection ctx={ctx} />
        <AttachmentsSection ctx={ctx} />
        <DetailsSection ctx={ctx} />

      </div>

      <RailLightboxAndPreview ctx={ctx} />
      <RailNewPersonPopup ctx={ctx} />
      <RailNewCustomerPopup ctx={ctx} />
      <RailDeleteAttachmentDialog ctx={ctx} />
    </div>
  );
}

export default NoteInsightsRail;
