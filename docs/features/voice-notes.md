# Voice notes and Teams transcripts

Speak instead of typing. Record a voice note in the note editor, on the Home board or in an activity, and Bublex
turns it into text **on your own computer** with [faster-whisper](https://github.com/SYSTRAN/faster-whisper). The
audio never leaves the machine. You can also turn a Teams meeting transcript into a note in one step.

![Settings, Voice notes: switch, installation status and the commands to finish the setup](../assets/screenshots/settings-voice-notes.png)
*Settings → Voice notes shows whether everything needed for local transcription is installed.*

Voice notes are **off by default**. They need a speech model that Bublex never downloads on its own. Until
everything is in place, the app tells you what is missing instead of failing.

## Set it up (once)

1. Open **Settings → Voice notes** and switch **Voice notes** on. The panel shows whether `faster-whisper` and the
   speech model are installed, the model name and the exact commands to run.
2. Make sure the package is installed (a normal setup does it), then restart Bublex:

    ```bash
    ./scripts/bublex.sh setup
    ```

3. Download the speech model once. This is the only step that needs the internet; the panel shows the command for
   your model:

    ```bash
    cd backend
    ./venv/bin/python -c "from faster_whisper import download_model; download_model('small')"
    ```

4. Click **Check again**. When it says *Ready*, you are done.

The default model is `small` (about 480 MB, a good balance for German and English).

## How to use it

### Record in a note

1. Open the note editor (a new or an existing note). The voice bar is at the top, under the title.
2. Before you start, choose if you like:
    - **Spoken language:** *Detect language*, *Deutsch* or *English*.
    - **Add the text to the note** (on by default): the transcript is added to the note text, so you can write a note
      by speaking.
    - **Keep as transcript file** (saved notes only, off by default): also stores the text as an attachment
      `voice-note-<date>-<time>.txt`, marked as a transcript, so the AI summary reads it.
    - **Keep the audio file** (saved notes only, off by default): otherwise the recording is thrown away after
      transcription.
    - **Summarize afterwards** (saved notes only): runs the AI summary right after the transcript is ready.
3. Click **Record voice note**, allow the microphone and speak. The button turns red and shows the time.
4. Click **Stop**. A long recording can take a minute to transcribe. Save the note as usual.

5. **Record a meeting.** Tick **Write meeting minutes** (the model pill beside it shows which local model writes
    them; click it to choose another). After the transcript, Bublex shows animated bubbles while the model writes
    **Summary**, **Decisions** and **Next steps**. Read them and click **Add to the note** to put them into the note
    text; nothing is stored until you save the note. This also works for a new note. The minutes use only the
    transcript, and the transcript and the model both stay on your computer (Ollama by default; an external model is
    used only if you chose one for *Meeting minutes* in Settings → AI).

On a new note that is not saved yet, nothing is stored on the server: the text is simply added to the note.
Recording stops by itself after one hour.

### Record from Home

**Voice** on the Home board asks for the account, opens a new note and starts recording at once. Click **Stop** when
you are done; check the text, use **AI rewrite** if you like, and save.

### Turn a Teams transcript into a note

1. In Teams, download the transcript (*Recap → Transcript → Download as .vtt*) or copy it from the transcript pane.
2. On the Home board, click **Transcript** (or drop the `.vtt` file anywhere on the board).
3. Pick the account and click **Create note**. The note lists the participants and the transcript, one line per
   speaker turn with its start time.
4. Nothing is saved until you save the note. **AI rewrite** turns it into a summary with decisions and next steps.

The transcript is read in your browser.

### Dictate an activity

The activity editor has a **Record** button above the description, next to *AI Rewrite* and *Save*. Click it, speak,
click **Stop**: the text is added to the end of the description. A small box shows what was added; change the language
(Auto, DE, EN) if it was detected wrongly. This works for new activities too. Only the text is kept; the audio is
discarded.

### Dictate to My AI Bubbler

With voice notes ready, a microphone also appears in the message box of [My AI Bubbler](agent-chat.md).

## Good to know

| What you see | Meaning |
| --- | --- |
| No Record button | Voice notes are off (Settings → Voice notes). |
| *Voice notes are switched on, but not ready* | `faster-whisper` or the model is missing; the message says which command to run. The button is greyed out and its tooltip explains it. |
| *This browser cannot record audio* | Use a current Chrome, Edge, Firefox or Safari and open Bublex via `localhost`. |
| *No speech was recognised* | The recording was silent or too quiet; nothing was saved. |

- A transcript is a normal attachment of the note, so on a [sensitive note](sensitive-notes.md) it is hidden with
  the note.
- Other models: set `VOICE_WHISPER_MODEL` to `tiny`, `base`, `medium` or `large-v3` (or a model folder) before starting
  Bublex. `VOICE_MODEL_DIR` sets where models are kept, `VOICE_MAX_AUDIO_MB` (default 50) limits a recording.

## For API and MCP users

- `GET /api/voice/status`: switch, installed or not, model name, instructions.
- `POST /api/voice/transcribe` (multipart `file`, optional `note_id`, `language`, `keep_audio`). With a `note_id` the
  transcript is attached to the note; without one nothing is stored and the text comes back with `attachment: null`.
  Errors: `403` feature off, `415` not audio, `413` too large, `503` package or model missing.
- `POST /api/voice/summarize` (JSON `text`, optional `language` de/en): meeting minutes from a transcript with the model of
  the AI feature `meeting_summary`; nothing is stored. Errors: `403` feature off, `422` empty text, `502` model failed.
- MCP: `bublex_get_voice_status`, `bublex_transcribe_audio` (an existing audio file as base64; live recording needs
  the browser) and `bublex_summarize_meeting` (minutes from a transcript text).
- Feature flag **Voice notes** (`voice_notes`), off by default.
