# Goals

Write down what you want to reach this year, and let your notes collect the proof. **Goals** keeps your yearly goals with the achievements that count for them. When you save a note or complete an activity, Bublex checks it against this year's goals: a clear match is added as an achievement at once, an unclear one waits for you to decide. At the end of the year you export everything as one document for your review.

![The Goals page: this year's goals in groups and a note to review](../assets/screenshots/goals.png)
*The Goals page with the example data: goals grouped like a company goal plan, the status counts and a note waiting in To review.*

## How to use it

### Add your goals

1. Click **Goals** in the dock (the trophy; in the Insights layout **Goals** in the top bar).
2. Pick the year at the top. This year and the next one are always there.
3. Click **New goal**. Give it a short **Goal** ("Win two reference customers") and describe **What counts as done**; long texts and links are fine. Name the topics that count: notes are compared with this text.
4. Pick a **Group** of that year, or **New group…** to create one right there. Goals without a group show under *Other goals*.
5. Leave the status on **In progress**. Only goals in progress are checked against your notes. At the end set **Overachieved**, **Achieved** or **Not achieved** (or **Dropped**).

### Groups

Groups sort your goals like the groups of your company goal plan, for example **Business Outcomes**, **Skills** and **Behaviors**. Each year has its own groups.

- A year without groups offers **Add Business Outcomes, Skills and Behaviors** and **Own group**.
- **New group for 2026** under the last group adds one.
- Point at a group header for its buttons: **+** adds a goal to this group, the pencil renames it, the arrows move it up or down, the bin deletes it. Deleting a group keeps its goals; they show under *Other goals*.
- An empty group shows **No goals yet. Add one**.
- When you move a goal to another year, it keeps its group by name (the group is created in that year if needed).

### The page

- Goals are grouped (Business Outcomes, Skills, Behaviors, then your own groups) as cards. Click a group header to fold it.
- The row of numbers on top counts the goals per status; click one to show only those goals.
- Each card shows the status (click it to change it, with **Undo**), the number of achievements, the last one and the due date (end of the year).
- Under the goal's text, small links show the notes and activities it counts from (the newest three, then *+2* and so on). Click one to open the note or activity; click *+2* to open the goal with all of them. Achievements you typed in by hand have no such link.
- Click a card to open the goal large: the full description with clickable links, the status, and all achievements with their buttons. **Esc** closes it.

![A goal opened: full description, status and achievements with copy buttons](../assets/screenshots/goals-view.png)
*A goal opened large, with the copy button next to each achievement.*

### Achievements from your notes

Save a note as usual. A few seconds after you stop typing, the AI reads it together with all active goals of the note's year (the note date decides the year) and names the goals it is evidence for, if any. Most notes count for no goal, and that is the normal answer. While it checks, the bubbles show **Checking your goals…** under the note title.

![Under the note title: the note might count for a goal](../assets/screenshots/goals-note-chip.png)
*The note counts for a goal: add it with ✓ or drop it with ×.*

- **A match**: under the title it says **Might count for** *goal*. Click **✓** to add it or **×** to drop it. It also waits on the Goals page in **To review** with **Add** and **Dismiss**.
- **Add clear matches at once** (Settings → Admin → Features, off by default): a match the AI calls clear is added right away; under the note title it says **Counts for** *goal*, and a message offers **Undo**.
- **Why everything waits for you by default:** we checked the matching against 183 real notes and activities, judged by three independent reviewers. With a small local model, about a third of its clear matches were right, and it found about half of the real achievements. That is useful as suggestions, not good enough to add on its own. A stronger model (choose it in the **Goal matching** chip) does better; your notes then go to that provider.
- The achievement gets a one-line text written by the AI, the date of the note and a link back to the note.
- One note can count for several goals. Editing the note never adds the same achievement twice, and a match you dropped never comes back.

### Achievements from your activities

When you mark an activity as **Completed**, Bublex checks it the same way: its title and description against the goals of the year it was completed in. Open, in-progress and cancelled activities are not checked. A match from an activity shows the activity's name with a link; click it to open the activity.

### Add a note or activity to a goal yourself

The automatic check does not catch everything. To count a note or activity for a goal yourself:

1. Open the note, or open the activity.
2. Click **+ Goal** under the note title (in the activity window: under the date and account).
3. Pick the goal. The list shows the active goals of the note's or activity's year, with their group and the start of their text, so goals with the same title are easy to tell apart.

The achievement is added with the title and date of the note or activity and a link back to it, and a message offers **Undo**. A goal it already counts for is shown with a check mark.

### Find evidence in your e-mails

Much of what counts for a goal is in your mailbox, not in Bublex. The **Mail prompt** button in an opened goal copies a ready prompt for an e-mail assistant, for example Copilot in Outlook.

1. Open the goal and click **Mail prompt**.
2. Paste it into Copilot in Outlook. It searches your mails, meetings and chats of the goal's year and answers with one block per piece of evidence: date, title, details and source. Title and details stay within the 1,000-character limit.
3. Copy the answer, open the **AI Bubbler** and paste it with a sentence like *Add these as achievements of the goal named at the top, skip what is already there, and show me the list before saving.*
4. The Bubbler shows what it wants to add; nothing is saved until you click **Confirm**.

The prompt is in German for German goals and in English otherwise. Its first line names the goal (*Bublex-Ziel 4* / *Bublex goal 4*), so the Bubbler knows where the achievements belong. The Bubbler needs a model that can use the goal tools: choose Claude or another external model in its model chip; the small local model has a smaller set of tools.

### Check the whole year

Achievements are often past events. To look through everything you already wrote, click **Check 2026** (the button carries the year you are looking at) next to the line about automatic matching.

1. Bublex checks every note of that year, **archived notes too**, and every completed activity, also archived ones.
2. The bubbles show how far it is (**Checking 40 of 180**). You can keep working; the check runs in the background.
3. At the end a message says how many achievements were added and how many wait in **To review**.

Matches you already have, and matches you dismissed, are skipped, so you can run the check again at any time. With a local model it takes some seconds per note.

### Add, edit and tidy up

- In the opened goal the achievements are listed newest first. **from note** marks the ones that were found in a note; the note title opens it.
- In the opened goal: **+ Achievement** adds one by hand (for things that are not in a note, like a talk you gave), the pencil edits, **Archive** hides it (with **Undo**), **Restore** brings it back, and the bin deletes it after asking. Point at an achievement for the same buttons.
- **Copy** (the two squares on the right of each achievement, always visible) puts its title and details on the clipboard, ready to paste into your company goal tool; a tick shows it worked. The same button at the top of the opened goal copies all its achievements at once, oldest first, each with its date.
- **At most 1,000 characters** for title and text together, as SAP SuccessFactors allows per comment. The achievement dialog counts while you type (amber from 900, red above 1,000) and does not save a longer one; in the opened goal an achievement close to the limit shows its count.
- An achievement can move to another goal: edit it and pick the goal under **Counts for**.
- **Show archived** lists archived goals and achievements too.

### Link your company's goal tool

If your company keeps the official goals in its own tool (for example SAP SuccessFactors), click **Link your goal tool** under the page title, give it a name and paste the link. The page then shows **Open** *name*; it opens the tool in your browser (also from the Mac app). The pencil next to it changes the link, **Remove link** in the dialog takes it away. The link is optional and only stored in your Bublex.

### Year-end export

Click **Export 2026** (the year you look at). You get a Markdown file with every goal, its status, what counts as done and each achievement with its date and note, ready for your review or appraisal.

## Good to know

- **Sensitive notes are never checked**, also not by **Check 2026**, and their title is never shown on the Goals page.
- Not every note or activity counts for a goal, and most don't: a customer status call or travel expenses stay without a match.
- Notes of personal accounts can count for a goal; they carry a lock.
- The check runs on this computer with your local AI model (Ollama). Choose the model with the model chip on the Goals page (**Goal matching**). Notes and goals in different languages work, because the AI decides, not the wording.
- Without a reachable AI model, close notes still show up as suggestions, never as added achievements.
- Deleting a goal deletes its achievements. Deleting a note keeps the achievement, only the link to the note goes.
- Admins can switch off **Goals** or only **Goals from notes** under Settings → Admin → Features.

## For developers and MCP

- REST: `GET/POST /api/goals`, `GET/PUT/DELETE /api/goals/{id}`, `POST /api/goals/{id}/archive|restore`, `POST /api/goals/{id}/achievements`, `PUT/DELETE /api/goal-achievements/{id}`, `POST /api/goal-achievements/{id}/accept|dismiss|archive|restore`, `GET /api/goals/suggestions`, `GET /api/goals/export?year=`, `GET/PUT /api/goals/settings` (link to the goal tool), `GET/POST /api/goal-groups`, `PUT/DELETE /api/goal-groups/{id}`, `POST /api/goal-groups/defaults`, `GET /api/notes/{id}/goals`, `POST /api/notes/{id}/goals/check`, `GET /api/action-items/{id}/goals`, `POST /api/action-items/{id}/goals/check`, `POST /api/goals/{id}/achievements` with `note_id` or `action_item_id` (add a note or activity by hand), `POST /api/goal-scan` (body `{"year": 2026}`, the year check) and `GET /api/goal-scan` (its progress).
- MCP: `bublex_list_goals`, `bublex_get_goal`, `bublex_create_goal`, `bublex_update_goal`, `bublex_delete_goal`, `bublex_list_goal_suggestions`, `bublex_create_goal_achievement`, `bublex_update_goal_achievement`, `bublex_delete_goal_achievement`, `bublex_get_note_goals` and `bublex_check_note_goals` (with `note_id` or `activity_id`), `bublex_create_goal_achievement` (with `note_id` or `activity_id`), `bublex_scan_goals` (`start: true` starts the year check, without it the progress), `bublex_export_goals`, `bublex_update_goal_settings`. Groups are managed on the Goals page only (no MCP tools); a goal names its group with `group` in `bublex_create_goal` / `bublex_update_goal`, and a missing group is created in the goal's year.
- Database: tables `goals` and `goal_achievements`, and `user_preferences.goal_tool_url` / `goal_tool_label` (migration 0035); table `goal_groups` and `goals.group_id` (migration 0036); `goal_achievements.action_item_id` for achievements from activities (migration 0037). Statuses: `active` (in progress), `overachieved`, `achieved`, `not_achieved`, `dropped`. Feature flags `goals` and `goal_matching`, both on by default.
