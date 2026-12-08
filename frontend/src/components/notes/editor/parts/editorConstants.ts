// Constants and helpers of the Insights-layout note editor (moved verbatim from NoteEditor.tsx).
import { FileText, Building2, Handshake, StickyNote, MapPin, Mail } from 'lucide-react';
import { type MeetingType } from '../../../../types';
import { describeDraftTime, parseServerTime } from '../../../../utils/editor/noteDraft';


// File types accepted by the editor attachment uploader (mirrors the rail).
export const EDITOR_FILE_ACCEPT = '.pdf,.docx,.pptx,.xlsx,.txt,.csv,.md,.html,.htm,.json,.vtt,.srt,image/*';

export const formatServerTime = (value: string) => {
  const time = parseServerTime(value);
  return time === null ? value : describeDraftTime(time);
};

// Meeting-type taxonomy. Each maps to its meeting-* color token and
// keeps >=4.5:1 text contrast via the *-dark text on *-light background.
//   internal = Internal, customer = Customer (remote),
//   onsite = On-site Customer (captures LOCATION), partner = Partner,
//   generic = Generic (no interaction).
export const MEETING_TYPES: ReadonlyArray<{
  value: MeetingType;
  label: string;
  Icon: typeof FileText;
  activeClass: string;
}> = [
  {
    value: 'internal',
    label: 'Internal',
    Icon: FileText,
    activeClass: 'bg-meeting-internal-light text-meeting-internal-dark border-2 border-meeting-internal',
  },
  {
    value: 'customer',
    label: 'Customer',
    Icon: Building2,
    activeClass: 'bg-meeting-customer-light text-meeting-customer-dark border-2 border-meeting-customer',
  },
  {
    value: 'onsite',
    label: 'On-site Customer',
    Icon: MapPin,
    activeClass: 'bg-meeting-onsite-light text-meeting-onsite-dark border-2 border-meeting-onsite',
  },
  {
    value: 'email',
    label: 'E-Mail',
    Icon: Mail,
    activeClass: 'bg-meeting-email-light text-meeting-email-dark border-2 border-meeting-email',
  },
  {
    value: 'partner',
    label: 'Partner',
    Icon: Handshake,
    activeClass: 'bg-meeting-partner-light text-meeting-partner-dark border-2 border-meeting-partner',
  },
  {
    value: 'generic',
    label: 'Generic',
    Icon: StickyNote,
    activeClass: 'bg-meeting-generic-light text-meeting-generic-dark border-2 border-meeting-generic',
  },
];
