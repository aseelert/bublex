# Goals

Write down what you want to reach this year, and let your notes collect the proof. **Goals** keeps your yearly goals with the achievements that count for them. The **Year review** looks through your notes and activities in one run, merges what belongs together, asks you the questions your manager would ask and suggests a status for each goal. At the end of the year you export everything as one document for your review.

![The Goals page: this year's goals in groups and a note to review](../assets/screenshots/goals.png)
*The Goals page with the example data: goals grouped like a company goal plan, the status counts and a note waiting in To review.*

## How to use it

### Add your goals

1. Click **Goals** in the dock (the trophy).
2. Pick the year at the top. This year and the next one are always there.
3. Click **New goal**. Give it a short **Goal** ("Win two reference customers") and describe **What counts as done**; long texts and links are fine. Name the topics that count: notes are compared with this text.
4. Pick a **Group** of that year, or **New group…** to create one right there. Goals without a group show under *Other goals*.
5. Leave the status on **In progress**. All goals of the year except **Dropped** ones are checked against your notes, so a goal you reached early still collects proof. At the end set **Overachieved**, **Achieved** or **Not achieved** (or **Dropped**).

### Groups

Groups sort your goals like the groups of your company goal plan, for example **Business Outcomes**, **Skills** and **Behaviors**. Each year has its own groups.

- A year without groups offers **Add Business Outcomes, Skills and Behaviors** and **Own group**.
- **New group for 2026** under the last group adds one.
- Point at a group header for its buttons: **+** adds a goal to this group, the pencil renames it, the arrows move it up or down, the bin deletes it. Deleting a group keeps its goals; they show under *Other goals*.
- An empty group shows **No goals yet. Add one**.
- When you move a goal to another year, it keeps its group by name (the group is created in that year if needed).

### The page

- On a wide window, **To review** is a column on the right that stays in view while you scroll; on a narrow one it sits above the goals. The status strip spans the page, and the goal cards form a responsive grid.
- Goals are grouped (Business Outcomes, Skills, Behaviors, then your own groups) as cards. Click a group header to fold it. A card shows up to nine lines of the goal text and its sources on two lines, so you can read a goal without opening it.
- The row of numbers on top counts the goals per status; click one to show only those goals.
- Each card shows the status (click it to change it, with **Undo**), the number of achievements, the last one and the due date (end of the year).
- Under the goal's text, small links show the notes and activities it counts from (the newest three, then *+2* and so on). Click one to open the note or activity; click *+2* to open the goal with all of them. Achievements you typed in by hand have no such link.
- Click a card to open the goal large: the full description with clickable links, the status, and all achievements with their buttons. **Esc** closes it.

![A goal opened: full description, status and achievements with copy buttons](../assets/screenshots/goals-view.png)
*A goal opened large, with the copy button next to each achievement.*

### Achievements from your notes

Checking every note the moment you save it is **off by default** since the year review exists: with a local model and many goals it kept the AI busy all day. Use **Year review** or **Check 2026** instead; both look through everything in one run. To get the check on every save back, switch on **Goals: check every note when it is saved** (Settings → Admin → Features). The rest of this section describes that mode.

Save a note as usual. A few seconds after you stop typing, the AI reads it together with all goals of the note's year (in progress, achieved, overachieved or not achieved; not dropped ones) (the note date decides the year) and names the goals it is evidence for, if any. Most notes count for no goal, and that is the normal answer. While it checks, the bubbles show **Checking your goals…** under the note title.

![Under the note title: the note might count for a goal](../assets/screenshots/goals-note-chip.png)
*The note might count for a goal: click it to review, ✓ adds it as written, × drops it.*

- **A match** comes with the text the AI wrote for the goal: an **achievement** title (one line) and a **summary** (two to four sentences in the first person: what you did, with which customer, the result, which part of the goal it serves). Title and summary together stay within 1,000 characters, so they fit into the goal tool. The text is written in the language of your goals, uses only facts from the note, and never turns open to-dos (yours or other people's) into achievements.
- Under the note title it says **Might count for** *goal*. Click it to review, **✓** adds it as written, **×** drops it. It also waits on the Goals page in **To review**.
- **Add clear matches at once** (Settings → Admin → Features, off by default): a match the AI calls clear is added right away; under the note title it says **Counts for** *goal*, and a message offers **Undo**.
- **Why everything waits for you by default:** we checked the matching against 183 real notes and activities, judged by three independent reviewers. With a small local model, about a third of its clear matches were right, and it found about half of the real achievements. That is useful as suggestions, not good enough to add on its own. A stronger model (choose it in the **Goals** model chip, or under Settings → AI → Models per feature) does better; your notes then go to that provider.
- The achievement gets the date of the note and a link back to it.

### Review before it counts

**To review** on the Goals page lists every match with where it comes from: the note or activity (click to open it), the account, the people on it and its date, the goal it would count for and the text the AI wrote.

![To review: source, goal and the proposed text](../assets/screenshots/goals-review-list.png)
*Each suggestion shows the note, account, people and date, the goal and the proposed achievement.*

1. Click **Review**. The review window shows the start of the note or activity, so you can check what the AI read.
2. Check **Counts for**: pick another goal if it fits better. If you have not changed the text yet, the AI writes it again for the new goal.
3. Edit the **Achievement** and the **Summary**. The counter shows how many of the 1,000 characters are used.
4. **Write again with AI** writes title and summary again (the chip next to it shows and changes the model). The label next to it says how well the note fits: *Fits clearly*, *Might fit* or *Hardly fits*, and a line below says why, or what is missing. That line is for you; it is not part of the text.
5. Click **Add to goal**. A message offers **Undo**. **Not for a goal** drops the suggestion; it does not come back.

![The review window: source, goal, title and summary](../assets/screenshots/goals-review.png)
*Review: where it comes from, which goal, and the text as it goes into the goal tool.*

**Add** in the list takes the text as written, without opening the review. Achievements that came from a note or activity open in the same window when you edit them, so you can let the AI write the summary again.
- To pick the goal, the AI also sees what already counts for each goal, so confirming good matches makes later suggestions better. It must quote the sentence of the note that proves a match; a match without such a sentence is dropped.
- One note can count for several goals. Editing the note never adds the same achievement twice, and a match you dropped never comes back.

### Achievements from your activities

When you mark an activity as **Completed**, Bublex checks it the same way: its title and description against the goals of the year it was completed in. Open, in-progress and cancelled activities are not checked. A match from an activity shows the activity's name with a link; click it to open the activity.

### Add a note or activity to a goal yourself

The automatic check does not catch everything. To count a note or activity for a goal yourself:

1. Open the note, or open the activity.
2. Click **+ Goal** under the note title (in the activity window: under the date and account).
3. Pick the goal. The list shows the goals of the note's or activity's year (all but dropped ones), with their group and the start of their text, so goals with the same title are easy to tell apart. A goal it already counts for is shown with a check mark.
4. The review window opens and the AI writes the achievement and its summary for that goal (the bubbles show it is writing). Change what you like, then click **Add to goal**. A message offers **Undo**.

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

Matches you already have, and matches you dismissed, are skipped, so you can run the check again at any time. With a local model it takes some seconds per note. **Stop** next to the progress ends the check at once, also in the middle of a note; what it found so far stays in *To review*.

When **Goals from notes** is switched off in Settings → Admin → Features, the page says so: **Check {year}** stays visible but greyed out, with a link to the switch, and no new suggestions come in. What is already in **To review** stays there.

### Add, edit and tidy up

- In the opened goal the achievements are listed newest first. **from note** marks the ones that were found in a note; the note title opens it.
- In the opened goal: **+ Achievement** adds one by hand (for things that are not in a note, like a talk you gave), the pencil edits, **Archive** hides it (with **Undo**), **Restore** brings it back, and the bin deletes it after asking. Point at an achievement for the same buttons.
- **Copy** (the two squares on the right of each achievement, always visible) puts its title and details on the clipboard, ready to paste into your company goal tool; a tick shows it worked. The same button at the top of the opened goal copies all its achievements at once, oldest first, each with its date.
- **At most 1,000 characters** for title and text together, as SAP SuccessFactors allows per comment. The achievement dialog counts while you type (amber from 900, red above 1,000) and does not save a longer one; in the opened goal an achievement close to the limit shows its count. An assistant that writes over MCP is refused a longer achievement and told how long it is; the year review offers to **Split** entries that are too long.
- An achievement can move to another goal: edit it and pick the goal under **Counts for**.
- **Show archived** lists archived goals and achievements too.

### Link your company's goal tool

If your company keeps the official goals in its own tool (for example SAP SuccessFactors), click **Link your goal tool** under the page title, give it a name and paste the link. The page then shows **Open** *name*; it opens the tool in your browser (also from the Mac app). The pencil next to it changes the link, **Remove link** in the dialog takes it away. The link is optional and only stored in your Bublex.

### Copy your goals from last year

Goals often stay the same from year to year. Click **Copy from 2025** (the year before the one you look at) at the top of the Goals page, or **Copy the goals of 2025** on an empty year.

1. The window lists last year's goals, all ticked except dropped ones. Untick what you do not want.
2. Click **Copy 6 goals to 2026**. Title, text and group are copied; the copies start *In progress* and without achievements. A goal that is already in the year is skipped, so copying twice adds nothing.
3. A message offers **Undo**.

### Year review

At the end of the year your manager reads what you wrote. Many small entries are hard to read, and a text that says "see note 12" helps nobody who cannot open your notes. The year review turns a year of entries into a short, honest self-assessment, in four steps. Open it with **Year review** at the top of the Goals page.

![Year review: a question with three answers, the first one recommended](../assets/screenshots/goals-year-review.png)
*The Questions step with the example data: one question at a time, three answers, the first is the recommendation.*

**1. Analyse**

1. Tick **Look through my notes and activities of 2026 first** if you want Bublex to read every note and completed activity of that year again (only the year you picked at the top). This takes a while with a local model; start it before lunch. A note that did not change since the last run is skipped, so a second run is quick. Without the tick, the review works on the entries and suggestions that are already there.
    - **Accounts**: **All accounts**, one of your clusters, or **Choose accounts…** to pick some. Only their notes and activities are read.
    - **Also my private accounts** is ticked: learning in your own time counts too. The name of a private account is never sent to the AI or written into a text; the AI is told that this is your own time and not customer work.
    - **Sensitive notes are never read.** The summary says how many there were, so you know to add by hand what counts from them.
2. Choose the **Reviewer**: **Gentle** gives the benefit of the doubt, **Balanced** reads the goals the way your manager would, **Strict** reads every requirement literally. Bublex remembers your choice.
3. Pick the model in the model chip and click **Start analysis**. As long as the review has no model of its own, it uses the model you chose for **Goals**. The analysis runs in the background: leave the page, keep working, come back any time; the bubbles show how far it is.
    - **Stop the analysis** ends it at once, also while the model is writing. Nothing has been changed by then; what a reading of your notes found until then waits in *To review*.
    - The same works from anywhere: while the year review or the year check runs, the AI button in the dock carries a small **X** on its top right corner. Click it to stop.
    - Answering a question or **Judge again** can take a moment, because the AI rewrites the entry or judges the goal. The lilac **Stop** button next to the bubbles ends it: the answer is not saved, the entry and the status stay as they were, and your own text stays in the field.
4. When it is done you see a short summary: one line per goal with the number of entries, how many can be merged, how many questions there are and the suggested status, and below it the verdict per goal with its reason and what is still missing.

**Reviewer only** next to *Start analysis* runs the reviewer alone: no reading of notes and no merging, only the critical questions and the status again. Use it as often as you like once your entries are in place, for example with a stricter reviewer. What you answered in the last review is not asked again, and the summary shows what the last review said per goal (*achieved (gentle) → changed*).

**2. Combine**

Entries that tell the same story become one: a project from the first meeting to the result, all work for one customer topic, the same kind of task done all year. Each proposal shows the new text, the colleagues and customer contacts named in it, and the entries it replaces.

- Change the title or the text if you like, then click **Replace 4 entries with this one**. One entry stays with the new text, the others are archived, and every note and activity stays linked to the combined entry.
- **Count this for the goal** takes a suggestion that stands alone. **Remove the note references** takes pointers to notes ("Note 12", "(#118)", "Sources: Notes …") out of your texts.
- **Split into 2 entries** appears for an entry that is longer than the 1,000 characters an achievement may have: it becomes two or more entries, each within the limit and each linked to the same notes.
- **Keep as it is** skips a proposal. Every step has **Undo**; the entries are then exactly as before.

**3. Questions**

The AI reads each goal the way a strict manager would and asks about what does not hold: a number the goal asks for that your entries do not reach, a result that is still open but reads like a win, work that sounds like yours alone but was teamwork, a date that has passed.

- Each question has **three answers**. The first one is the recommendation: the most honest wording that still shows what you achieved. Every answer says in two sentences what it means, and shows in quotes how the entry would read with it.
- Click an answer, or write your own in **Or in your own words**. **Start from an answer and adjust it** puts an answer's wording into that field, so you only change what does not fit and click **Send**. If the answer changes the text, the AI rewrites the entry right away and tells you. **Take back** restores the text.
- **Skip** leaves a question open. Keys **1**, **2** and **3** pick an answer.

**4. Status**

For each goal the review suggests **Achieved**, **Overachieved** or **Not achieved**, with the reason and what would still turn it. Pick one of the three; the suggested one comes first. **Judge again** takes your merged entries and answers into account.

How the texts are written:

- In the first person, with facts from your entries only, in the language of your goals, within the 1,000 characters of an achievement.
- **Never a pointer to a note.** The notes stay linked to the entry and are what the AI reads, but the text stands on its own.
- Colleagues are named with their role and customer contacts with their company. Both come from the people you assigned to the notes and activities; the AI cannot add names that are not there.
- What was not won is said plainly, followed by what you did achieve or have ready for next year.

### Year-end export

Click **Export 2026** (the year you look at). You get a Markdown file with every goal, its status, what counts as done and each achievement with its date, ready for your review or appraisal. The export contains the texts only, without the titles of the notes they came from.

## Good to know

- **Sensitive notes are never checked**, also not by **Check 2026**, and their title is never shown on the Goals page.
- Not every note or activity counts for a goal, and most don't: a customer status call or travel expenses stay without a match.
- Notes of personal accounts can count for a goal; they carry a lock.
- The check and the writing run on your local AI model (Ollama) unless you choose another: the model chip on the Goals page and in the review window, or Settings → AI → **Models per feature** → **Goals**. Claude or ChatGPT write noticeably better summaries and are much faster than a small local model; the text of the note then goes to that provider. Notes and goals in different languages work, because the AI decides, not the wording.
- Sensitive notes are never sent to the AI, also not by **Write with AI**; write their achievement yourself.
- Without a reachable AI model, close notes still show up as suggestions, never as added achievements.
- Deleting a goal deletes its achievements. Deleting a note keeps the achievement, only the link to the note goes.
- The year review sends the text of your entries (not the notes themselves) to the model you chose for **Goals: year review**. Sensitive notes are left out as a source.
- A review run is kept, so you can stop after any step and go on later. Deleting a run keeps what it changed.
- Admins can switch off **Goals**, **Goals from notes**, **Goals: year review** or the check on every save under Settings → Admin → Features. With **Goals** off the dock icon, the **+ Goal** buttons and the matching are gone and the Goals page says it is switched off and how to switch it on; your goals and achievements are kept, and the Goals MCP tools are hidden.
- **To review** shows the first three suggestions; **Show all** lists the rest. An empty year offers **Show archived goals**.

## For developers and MCP

- REST: `GET/POST /api/goals`, `GET/PUT/DELETE /api/goals/{id}`, `POST /api/goals/{id}/archive|restore`, `POST /api/goals/{id}/achievements`, `PUT/DELETE /api/goal-achievements/{id}`, `POST /api/goal-achievements/{id}/accept|dismiss|archive|restore`, `GET /api/goals/suggestions`, `GET /api/goals/export?year=`, `GET/PUT /api/goals/settings` (link to the goal tool), `GET/POST /api/goal-groups`, `PUT/DELETE /api/goal-groups/{id}`, `POST /api/goal-groups/defaults`, `GET /api/notes/{id}/goals`, `POST /api/notes/{id}/goals/check`, `GET /api/action-items/{id}/goals`, `POST /api/action-items/{id}/goals/check`, `POST /api/goals/{id}/achievements` with `note_id` or `action_item_id` (add a note or activity by hand), `POST /api/goal-scan` (body `{"year": 2026}`, the year check) and `GET /api/goal-scan` (its progress). `POST /api/goals/{id}/draft` and `POST /api/goal-achievements/{id}/draft` (AI writes, does not save); `GET/PUT /api/goals/settings` also carry `model`. Achievements carry `people`, `source_date` and `source_excerpt` (never for sensitive notes).
- MCP: `bublex_list_goals`, `bublex_get_goal`, `bublex_create_goal`, `bublex_update_goal`, `bublex_delete_goal`, `bublex_list_goal_suggestions`, `bublex_create_goal_achievement`, `bublex_update_goal_achievement`, `bublex_delete_goal_achievement`, `bublex_get_note_goals` and `bublex_check_note_goals` (with `note_id` or `activity_id`), `bublex_create_goal_achievement` (with `note_id` or `activity_id`), `bublex_scan_goals` (`start: true` starts the year check, without it the progress), `bublex_draft_goal_achievement` (the AI writes, without saving, the achievement a note or activity would add to a goal), `bublex_export_goals`, `bublex_update_goal_settings` (goal tool link, and `provider_id` + `model` for the Goals AI). Groups are managed on the Goals page only (no MCP tools); a goal names its group with `group` in `bublex_create_goal` / `bublex_update_goal`, and a missing group is created in the goal's year.
- Copy goals: `POST /api/goals/copy` (`from_year`, `to_year`, `goal_ids`), MCP `bublex_copy_goals`. Starting a review takes `scan`, `account_ids`, `include_private`, `mode` (`full` | `review`) and `strictness` (`low` | `medium` | `high`). `bublex_create_goal_achievement` and `bublex_update_goal_achievement` refuse more than 1,000 characters.
- Year review: `GET/POST /api/goal-reviews`, `GET/DELETE /api/goal-reviews/{id}`, `POST /api/goal-reviews/{id}/proposals/{pid}/apply|dismiss|revert`, `POST /api/goal-reviews/{id}/questions/{qid}/answer|skip|revert`, `POST /api/goal-reviews/{id}/statuses/{goal_id}`, `POST /api/goal-reviews/{id}/rejudge`, `POST /api/goal-reviews/{id}/stop`, `POST /api/goal-scan/stop`, and `POST /api/index/activity/stop` (the X on the AI button: stops both). MCP: `bublex_get_goal_review`, `bublex_start_goal_review`, `bublex_delete_goal_review`, `bublex_goal_review_proposal`, `bublex_goal_review_answer`, `bublex_goal_review_status`. An achievement lists `sources` (all its notes and activities), `people` and `customers`. Tables `goal_review_runs` and `goal_achievement_sources` (migration 0038). Feature flags `goal_review` (on) and `goal_match_on_save` (off). AI feature `goal_review`.
- Database: tables `goals` and `goal_achievements`, and `user_preferences.goal_tool_url` / `goal_tool_label` (migration 0035); table `goal_groups` and `goals.group_id` (migration 0036); `goal_achievements.action_item_id` for achievements from activities (migration 0037). Statuses: `active` (in progress), `overachieved`, `achieved`, `not_achieved`, `dropped`. Feature flags `goals` and `goal_matching`, both on by default.
