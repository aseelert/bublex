import { resolveMode } from '../../../utils/layout/layoutManager';
import { useLayoutContext } from '../../../contexts/LayoutContext';
import ModeToggle from '../../common/ModeToggle';
import { SectionHeader } from './SectionHeader';
import { NOTE_TILES, setTileHidden, useHiddenNoteTiles } from '../../../utils/notes/noteTiles';

/**
 * Appearance settings: light, dark, or follow the system. Bubble is the only layout;
 * the preview shows it in the chosen look. Stored on this device (utils/layout/layoutManager.ts).
 * Below it, which context tiles show next to a note (stored on this device, utils/notes/noteTiles.ts).
 */
export function AppearanceSection() {
  const { mode, setMode } = useLayoutContext();
  const resolved = resolveMode(mode);

  return (
    <div>
      <SectionHeader
        className="mb-6"
        title="Appearance"
        description="Choose a light or dark look, or follow the system setting of this computer."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-4xl bx-app-grid">
        <div className="bx-app-card is-active relative rounded-xl border p-4 transition-all border-primary ring-2 ring-primary bg-primary-light">
          <BubblePreview dark={resolved === 'dark'} />
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 bx-app-modes">
            <ModeToggle label="Appearance" value={mode} onChange={setMode} />
          </div>
        </div>
      </div>

      <NoteTilesCard />
    </div>
  );
}

/** One switch per context tile next to a note; "Hide this tile" in a tile header turns the same switch off. */
function NoteTilesCard() {
  const hidden = useHiddenNoteTiles();
  const shownCount = NOTE_TILES.filter((t) => !hidden.has(t.key)).length;
  return (
    <div className="bz-card max-w-4xl mt-6" id="appearance-note-tiles" data-testid="note-tiles-card">
      <div className="bz-card-h">
        <h3 id="sc-note-tiles">Tiles next to a note</h3>
        <span className="bz-cnt">{shownCount} of {NOTE_TILES.length} shown</span>
      </div>
      <p className="bz-sub">
        Choose which tiles show on the right of an open note. A hidden tile is gone on every note; what it shows stays
        (summaries can still be made from the note toolbar, the API and MCP). Saved on this device; Reset view shows all again.
      </p>
      {NOTE_TILES.map((t) => {
        const on = !hidden.has(t.key);
        const label = t.key === 'ai' ? 'Show AI summary next to notes' : `Show ${t.label.toLowerCase()}`;
        return (
          <div key={t.key} className="bz-frow" data-testid={`note-tile-row-${t.key}`}>
            <div className="bz-tx">
              <b>{label}</b>
              <small>{t.hint}</small>
            </div>
            <span className={`bz-onoff ${on ? 'on' : ''}`}>{on ? 'On' : 'Off'}</span>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={label}
              onClick={() => setTileHidden(t.key, on)}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${on ? 'bg-primary' : 'bg-apple-gray-300'}`}
            >
              <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
            </button>
          </div>
        );
      })}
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
