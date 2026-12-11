# Goals

Write down what you want to reach this year, and let your notes collect the proof. **Goals** keeps your yearly goals with the achievements that count for them. When you save a note, Bublex checks it against this year's goals: a clear match is added as an achievement at once, an unclear one waits for you to decide. At the end of the year you export everything as one document for your review.

![The Goals page: this year's goals, their achievements and a note to review](../assets/screenshots/goals.png)
*The Goals page with the example data: four goals for the year, one opened, and a note waiting in To review.*

## How to use it

### Add your goals

1. Click **Goals** in the dock (the trophy; in the Insights layout **Goals** in the top bar).
2. Pick the year at the top. This year and the next one are always there.
3. Click **New goal**. Give it a short **Goal** ("Win two reference customers") and describe **What counts as done** in a few words. Name the topics that count: notes are compared with this text.
4. Leave the status on **Active**. Only active goals are checked against your notes. Set **Achieved** or **Dropped** later.

### Achievements from your notes

Save a note as usual. A few seconds after you stop typing, Bublex compares it with the active goals of the note's year (the note date decides the year). While it checks, the bubbles show **Checking your goals…** under the note title.

![Under the note title: the note might count for a goal](../assets/screenshots/goals-note-chip.png)
*The note counts for a goal: add it with ✓ or drop it with ×.*

- **Clear match**: the achievement is added at once. Under the note title it says **Counts for** *goal*, and a message offers **Undo**.
- **Unclear match**: under the title it says **Might count for** *goal*. Click **✓** to add it or **×** to drop it. It also waits on the Goals page in **To review** with **Add** and **Dismiss**.
- The achievement gets a one-line text written by the AI, the date of the note and a link back to the note.
- One note can count for several goals. Editing the note never adds the same achievement twice, and a match you dropped never comes back.

### Add, edit and tidy up

- Open a goal with a click to see its full description (line breaks kept, links clickable) and its achievements, newest first. **from note** marks the ones that were found in a note; the note title opens it.
- Point at a goal or an achievement to see its buttons: **+** adds an achievement by hand (for things that are not in a note, like a talk you gave), the pencil edits, **Archive** hides it (with **Undo**), **Restore** brings it back, and the bin deletes it after asking.
- **Copy** (the two squares on the right of each achievement) puts its title and details on the clipboard, ready to paste into your company goal tool; a tick shows it worked. With a goal open, the same button in the goal row copies all its achievements at once, oldest first, each with its date.
- An achievement can move to another goal: edit it and pick the goal under **Counts for**.
- **Show archived** lists archived goals and achievements too.

### Link your company's goal tool

If your company keeps the official goals in its own tool (for example SAP SuccessFactors), click **Link your goal tool** under the page title, give it a name and paste the link. The page then shows **Open** *name*; it opens the tool in your browser (also from the Mac app). The pencil next to it changes the link, **Remove link** in the dialog takes it away. The link is optional and only stored in your Bublex.

### Year-end export

Click **Export 2026** (the year you look at). You get a Markdown file with every goal, its status, what counts as done and each achievement with its date and note, ready for your review or appraisal.

## Good to know

- **Sensitive notes are never checked**, and their title is never shown on the Goals page.
- Notes of personal accounts can count for a goal; they carry a lock.
- The check runs on this computer with your local AI model (Ollama). Choose the model with the model chip on the Goals page (**Goal matching**). Notes and goals in different languages work, because the AI decides, not the wording.
- Without a reachable AI model, close notes still show up as suggestions, never as added achievements.
- Deleting a goal deletes its achievements. Deleting a note keeps the achievement, only the link to the note goes.
- Admins can switch off **Goals** or only **Goals from notes** under Settings → Admin → Features.

## For developers and MCP

- REST: `GET/POST /api/goals`, `GET/PUT/DELETE /api/goals/{id}`, `POST /api/goals/{id}/archive|restore`, `POST /api/goals/{id}/achievements`, `PUT/DELETE /api/goal-achievements/{id}`, `POST /api/goal-achievements/{id}/accept|dismiss|archive|restore`, `GET /api/goals/suggestions`, `GET /api/goals/export?year=`, `GET/PUT /api/goals/settings` (link to the goal tool), `GET /api/notes/{id}/goals`, `POST /api/notes/{id}/goals/check`.
- MCP: `bublex_list_goals`, `bublex_get_goal`, `bublex_create_goal`, `bublex_update_goal`, `bublex_delete_goal`, `bublex_list_goal_suggestions`, `bublex_create_goal_achievement`, `bublex_update_goal_achievement`, `bublex_delete_goal_achievement`, `bublex_get_note_goals`, `bublex_check_note_goals`, `bublex_export_goals`, `bublex_update_goal_settings`.
- Database: tables `goals` and `goal_achievements`, and `user_preferences.goal_tool_url` / `goal_tool_label` (migration 0035). Feature flags `goals` and `goal_matching`, both on by default.
