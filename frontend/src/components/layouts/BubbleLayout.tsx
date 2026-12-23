import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, PanelRightClose, PanelRightOpen } from 'lucide-react';
import AccountsSidebar from '../accounts/AccountsSidebar';
import NotesListPanel from '../notes/NotesListPanel';
import NoteContentPanel from '../notes/NoteContentPanel';
import BubbleContextTiles from './bubble/BubbleContextTiles';
import AccountPage from '../account-page/AccountPage';
import BubbleAccountPanel from './bubble/BubbleAccountPanel';
import BubbleMark from './bubble/BubbleMark';
import type { AccountSection } from '../../utils/account/accountPanel';
import type { LayoutProps } from './types';
import PanelErrorBoundary from '../common/PanelErrorBoundary';
import { getString, setString } from '../../utils/storage';

/**
 * Bubble (replaces Bento): three soft, rounded panels on a light lilac canvas,
 * next to the dock. Accounts (collapsible, from AccountsSidebar), the notes of
 * the account, and the note with its context as one column of coloured tiles.
 * The tile column collapses to an icon strip (arrow in the breadcrumb row) and
 * each tile collapses on its own. Every panel is the real component. Bubble is
 * the only layout.
 */
export default function BubbleLayout({ accountsSidebar, notesList, noteContent, accountPage, phone }: LayoutProps) {
  const navigate = useNavigate();
  const { note, account } = noteContent;
  const [sideFolded, setSideCollapsed] = useState<boolean>(() => {
    try { return getString('bentoSideCollapsed') === 'true'; } catch { return false; }
  });
  const sideCollapsed = sideFolded && !phone.pane; // on a phone the tiles are below the note, always open
  // Account panel: one section of the account (people, opportunities, ...) in place of the context tiles.
  // Never opens by itself; the last section is stored (bxAccountPanelSection) for the next session.
  const [panel, setPanel] = useState<{ section: AccountSection; focusId: number | null } | null>(null);
  const panelAccount = account ?? notesList.account;
  const openSection = useCallback((section: AccountSection, focusId: number | null = null) => {
    accountPage?.onClose();
    phone.show('note');
    setPanel((cur) => (cur && cur.section === section && focusId === null ? null : { section, focusId }));
    try { setString('bxAccountPanelSection', section); } catch { /* ignore */ }
  }, [accountPage, phone]);
  const closePanel = useCallback(() => setPanel(null), []);
  const clearFocus = useCallback(() => setPanel((cur) => (cur && cur.focusId !== null ? { ...cur, focusId: null } : cur)), []);
  // A different account: its panel would show the wrong one
  useEffect(() => { setPanel(null); }, [panelAccount?.id]);
  // On a phone the panel takes the place of the note: going back to a list closes it
  useEffect(() => { if (phone.pane && phone.pane !== 'note') setPanel(null); }, [phone.pane]);
  const [inlineSummary, setInlineSummary] = useState<string | null>(null);

  const changeSideCollapsed = (collapsed: boolean) => {
    setSideCollapsed(collapsed);
    try { setString('bentoSideCollapsed', String(collapsed)); } catch { /* ignore */ }
  };

  const handleSideChange = (collapsed: boolean, summary: string | null) => {
    setInlineSummary(collapsed ? summary : null);
    // CSS shows the note's inline summary only while the tile column is collapsed
    if (collapsed) document.documentElement.setAttribute('data-side-collapsed', '');
    else document.documentElement.removeAttribute('data-side-collapsed');
  };

  const openOpportunity = (id: number) => {
    if (!note) { navigate(`/opportunities/${id}`); return; } // it is shown in place of the note: without one, on its own page
    if (phone.pane) closePanel();
    noteContent.onOpenOpportunity?.(id);
  };

  const sidePanel = panel && panelAccount ? (
    <BubbleAccountPanel
      account={panelAccount}
      section={panel.section}
      focusActivityId={panel.focusId}
      onFocusHandled={clearFocus}
      note={note ? { id: note.id, title: note.title } : null}
      onSectionChange={(section) => { setPanel({ section, focusId: null }); try { setString('bxAccountPanelSection', section); } catch { /* ignore */ } }}
      onClose={closePanel}
      onAccountChange={notesList.onAccountUpdate}
      onOpenOpportunity={openOpportunity}
      onOpenAccountPage={(block) => { closePanel(); notesList.onOpenAccountPage?.(block); }}
    />
  ) : null;

  return (
    <div className="bx-ws" data-pane={phone.pane ?? undefined}>
      {phone.backTo && (
        <button type="button" className="bx-phone-back" onClick={phone.goBack}>
          <ChevronLeft aria-hidden="true" /> {phone.backTo === 'notes' ? 'Notes' : 'Accounts'}
        </button>
      )}
      <div className="bx-panel bx-accounts"><AccountsSidebar {...accountsSidebar} /></div>
      <div className="bx-panel bx-notes"><PanelErrorBoundary panel="notes list"><NotesListPanel
        {...notesList}
        accountSection={panel?.section ?? null}
        onOpenAccountSection={(section) => openSection(section)}
      /></PanelErrorBoundary></div>
      <div className="bento-region bx-region">
        {accountPage ? (
          <div className="bx-panel bx-accountpage">
            <AccountPage key={accountPage.accountId} embedded {...accountPage} />
          </div>
        ) : note && account ? (
          <>
            <PanelErrorBoundary panel="context tiles" resetKey={String(note.id)}><BubbleContextTiles
              note={note}
              accountId={account.id}
              onNavigateToActivity={noteContent.onNavigateToActivity}
              onNoteUpdate={noteContent.onNoteUpdate}
              onOpenOpportunity={noteContent.onOpenOpportunity}
              onSideChange={handleSideChange}
              sideCollapsed={sideCollapsed}
              onSideCollapsedChange={changeSideCollapsed}
              sidePanel={sidePanel}
              onOpenAccountSection={(section, focusId) => openSection(section, focusId ?? null)}
              notePanel={
                <div className="bento-card bento-note">
                  <button
                    type="button"
                    onClick={() => changeSideCollapsed(!sideCollapsed)}
                    title={sideCollapsed ? 'Show the context tiles' : 'Fold the context tiles to the right'}
                    aria-label={sideCollapsed ? 'Show the context tiles' : 'Fold the context tiles to the right'}
                    aria-expanded={!sideCollapsed}
                    className="bx-sidearrow"
                  >
                    {sideCollapsed ? <PanelRightOpen className="w-[17px] h-[17px]" /> : <PanelRightClose className="w-[17px] h-[17px]" />}
                  </button>
                  <PanelErrorBoundary panel="note editor" resetKey={String(noteContent.note?.id ?? '')}><NoteContentPanel
                    {...noteContent}
                    inlineSummary={sideCollapsed ? inlineSummary : null}
                  /></PanelErrorBoundary>
                </div>
              }
            /></PanelErrorBoundary>
          </>
        ) : sidePanel ? (
          <div className="bento-cols">
            <div className="bx-empty">
              <BubbleMark size={56} />
              <p>Pick a note to open it here.</p>
            </div>
            {sidePanel}
          </div>
        ) : (
          <div className="bx-empty">
            <BubbleMark size={56} />
            <p>Pick a note to open it here.</p>
          </div>
        )}
      </div>
    </div>
  );
}
