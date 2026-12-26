# Design rules (Bublex UI)

These rules come from the owner's reviews. Follow them for every UI change.

## Look and feel
- **Bubble** is the default layout (`html[data-layout="bubble"]`, CSS variables `--bx-*`); **Insights** is the second layout. Scope new CSS to the layout it belongs to.
- A mockup, when one exists, is the source of truth: rebuild its structure 1:1, then fit existing functions into its places (menus, popovers, hover). Never drop a function to make a screen look cleaner.
- Remove, fold and drag controls appear on hover; the function stays reachable by keyboard.
- Account icons the user set stay (round 28 px avatars); pastel initials are only the fallback. People avatars are pastel.
- Product names in notes are sky-blue pills. Dates in note text stay German style `DD.MM.YYYY`; never auto-convert them to ISO.
- Account names are wrapped with `ACCOUNT_NAME_CLASS` so masking (screen sharing) works.

## Waiting states
- Every waiting or working state shows the animated bubbles: `AiBubbles` (`variant="field"` with a label for an area, the inline dots next to button text). Never an empty area, never plain "Loading…" alone.
- Every AI action lets the user choose the model (`AiModelPill feature="..."`) and shows which one runs.
- The AI controls are one family in the lilac of *Overachieved* in Goals (`--ai-*` in `globals.css`): the model button (`AiModelPill`), the round Send button of a chat field (`AiSendButton`; it turns into Stop while the answer is written) and Stop next to the bubbles (`AiStopButton`). Use these components; do not style a send, stop or model button by hand.

## Suggested text
- A placeholder that shows an example, a default or a question carries `data-suggest`, so `Tab` writes it into the empty field (`utils/suggest/suggestTab.ts`). Show one usable suggestion, not a list. Never on search boxes, labels, formats, secrets, amounts or facts about people.

## Layout quality
- **Nothing may overlap**: badges over icons, headers touching cards, clipped labels, buttons under scroll bars. Check new or changed layouts at 1280 and 1600 px width (and dark mode) before reporting done; see `checks.md`.
- Foldable groups (cards, date headers, panels) must fold and unfold, and remember their state where the user expects it.
- Lists that change after an action update at once (optimistic update), and Refresh really reloads the data shown.

## Behaviour
- Destructive actions ask first (`ModalDialog`), reversible ones offer Undo (`showUndoToast`).
- Anything that archives or deletes automatically must be reversible and say what it did.
- Sensitive notes never show their content in new surfaces (search snippets, MCP, reports, AI context, exports).
- Personal accounts are hidden or masked where the user chose so; a lock marks them.
