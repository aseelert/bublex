import { Check } from 'lucide-react';
import { LAYOUTS, resolveMode, type LayoutName } from '../../../utils/layout/layoutManager';
import { useLayoutContext } from '../../../contexts/LayoutContext';
import ModeToggle, { ChromeToggle } from '../../common/ModeToggle';
import { SectionHeader } from './SectionHeader';

/**
 * Appearance settings — pick the workspace layout (Insights or Bubble) and,
 * independently for each layout, whether it renders light, dark, or follows the
 * system. In light mode Insights also chooses a dark or white side rail + top
 * bar; Bubble always uses its own dock. Selection persists to localStorage;
 * data and behaviour stay identical.
 */
export function AppearanceSection() {
  const { layout, setLayout, modes, setMode, chromes, setChrome } = useLayoutContext();

  return (
    <div>
      <SectionHeader
        className="mb-6"
        title="Appearance"
        description="Pick a layout and a light or dark look for each one — Bubble can stay light while Insights runs dark. Your selected account, note and filters are preserved when you switch."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-4xl bx-app-grid">
        {LAYOUTS.map((l) => {
          const isActive = layout === l.id;
          const resolved = resolveMode(modes[l.id]);
          return (
            <div
              key={l.id}
              className={`bx-app-card ${isActive ? 'is-active' : ''} relative rounded-xl border p-4 transition-all ${
                isActive
                  ? 'border-primary ring-2 ring-primary bg-primary-light'
                  : 'border-apple-gray-200 hover:border-apple-gray-300 bg-surface'
              }`}
            >
              <button
                type="button"
                onClick={() => setLayout(l.id)}
                aria-pressed={isActive}
                className="block w-full text-left"
              >
                <LayoutPreview
                  id={l.id}
                  dark={resolved === 'dark'}
                  darkChrome={resolved !== 'dark' && l.id !== 'bubble' && chromes[l.id] === 'dark'}
                />
                {isActive && (
                  <span className="absolute top-6 right-6 flex items-center justify-center w-5 h-5 rounded-full bg-primary text-white">
                    <Check className="w-3.5 h-3.5" />
                  </span>
                )}
                <span className="block text-sm font-semibold text-apple-gray-900 mt-3 mb-1">
                  {l.label}
                  {isActive && <span className="bx-count bx-app-now">Active now</span>}
                </span>
                <p className="text-xs text-apple-gray-500 leading-snug">{l.description}</p>
              </button>

              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 bx-app-modes">
                <ModeToggle
                  label={`${l.label} appearance`}
                  value={modes[l.id]}
                  onChange={(m) => setMode(l.id, m)}
                />
                {l.id !== 'bubble' && (
                  <span className="inline-flex items-center gap-2 text-xs text-apple-gray-600">
                    Side &amp; top navigation
                    <ChromeToggle value={chromes[l.id]} onChange={(c) => setChrome(l.id, c)} disabled={resolved === 'dark'} />
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Miniature of a layout in a given mode. Uses fixed colours so each card previews its own palette. */
function LayoutPreview({ id, dark, darkChrome }: { id: LayoutName; dark: boolean; darkChrome: boolean }) {
  if (id === 'bubble') return <BubblePreview dark={dark} />;
  const canvas = dark ? '#121217' : '#f5f5f7';
  const card = dark ? '#1b1b22' : '#ffffff';
  const line = dark ? '#3a3a46' : '#d2d2d7';
  const chrome = darkChrome ? '#15151C' : card;
  const chromeLine = darkChrome ? '#33333d' : line;
  const accent = dark ? '#4f8dff' : '#2563EB';

  const bar = (w: string, c = line) => <span className="block h-1 rounded-full" style={{ width: w, background: c }} />;

  return (
    <div
      className="rounded-lg overflow-hidden border flex flex-col h-28"
      style={{ background: canvas, borderColor: dark ? '#2c2c36' : '#e5e5ea' }}
      aria-hidden="true"
    >
      {/* top bar */}
      <div className="flex items-center gap-1.5 px-2 h-5 shrink-0" style={{ background: chrome, borderBottom: `1px solid ${chromeLine}` }}>
        <span className="w-2 h-2 rounded-sm" style={{ background: accent }} />
        {bar('18%', chromeLine)}
        <span className="ml-auto block h-1.5 w-8 rounded-full" style={{ background: chromeLine }} />
      </div>
      <div className="flex flex-1 min-h-0">
        {/* accounts rail */}
        <div className="w-[18%] p-1.5 flex flex-col gap-1.5" style={{ background: chrome, borderRight: `1px solid ${chromeLine}` }}>
          {bar('90%', chromeLine)}{bar('70%', chromeLine)}{bar('80%', chromeLine)}
        </div>
        {/* notes list */}
        <div className="w-[26%] p-1.5 flex flex-col gap-1.5" style={{ borderRight: `1px solid ${dark ? '#2c2c36' : '#e5e5ea'}` }}>
          <span className="block rounded h-4" style={{ background: card }} />
          <span className="block rounded h-4" style={{ background: card }} />
          <span className="block rounded h-4" style={{ background: card }} />
        </div>
        {/* note content */}
        <div className="flex-1 flex">
          <div className="flex-1 p-2 flex flex-col gap-1.5" style={{ background: card }}>
            {bar('60%', dark ? '#c9c9d2' : '#1d1d1f')}{bar('90%')}{bar('80%')}{bar('85%')}
          </div>
          <div className="w-[28%] p-1.5 flex flex-col gap-1.5" style={{ borderLeft: `1px solid ${dark ? '#2c2c36' : '#e5e5ea'}` }}>
            {bar('80%', accent)}{bar('60%')}{bar('70%')}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Miniature of the Bubble layout: round dock, soft panels, the note and its coloured tiles. */
function BubblePreview({ dark }: { dark: boolean }) {
  const canvas = dark ? '#15141F' : '#EFEEF4';
  const panel = dark ? '#201F2E' : '#FFFFFF';
  const ink = dark ? '#E9E8F5' : '#17162A';
  const line = dark ? '#3A3950' : '#E6E4EF';
  const tiles = dark ? ['#3B3420', '#2E2944', '#1F3346', '#1E3A2D'] : ['#FBF0C9', '#ECE5FB', '#DDEBFB', '#DDF3E8'];
  const bar = (w: string, c = line) => <span className="block h-1 rounded-full" style={{ width: w, background: c }} />;
  return (
    <div className="rounded-lg overflow-hidden border flex h-28 gap-1 p-1" style={{ background: canvas, borderColor: dark ? '#2c2c36' : '#e5e5ea' }} aria-hidden="true">
      <div className="w-4 flex flex-col items-center gap-1 pt-1">
        <span className="w-2.5 h-2.5 rounded-full" style={{ background: ink }} />
        {[0, 1, 2, 3].map((i) => <span key={i} className="w-2 h-2 rounded-full" style={{ background: line }} />)}
      </div>
      <div className="w-[18%] rounded-md p-1 flex flex-col gap-1" style={{ background: panel }}>
        {bar('80%')}{bar('60%')}{bar('70%')}
      </div>
      <div className="w-[22%] rounded-md p-1 flex flex-col gap-1" style={{ background: panel }}>
        <span className="block rounded h-3" style={{ boxShadow: 'inset 0 0 0 1px #4F46E5' }} />
        <span className="block rounded h-3" style={{ boxShadow: `inset 0 0 0 1px ${line}` }} />
      </div>
      <div className="flex-1 rounded-md p-1.5 flex flex-col gap-1" style={{ background: panel }}>
        {bar('70%', ink)}{bar('90%')}{bar('80%')}
      </div>
      <div className="w-[20%] flex flex-col gap-1">
        <span className="block rounded-md h-4" style={{ background: dark ? '#2B2A45' : ink, borderBottomLeftRadius: 2 }} />
        {tiles.map((c) => <span key={c} className="block rounded-md flex-1" style={{ background: c }} />)}
      </div>
    </div>
  );
}
