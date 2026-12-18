# Search

**Search** finds notes across all your accounts. It looks for your words and for their meaning at the same time, so you find a note even when you only remember the topic. You can narrow the results by account and tag, or browse by tag alone.

![Search across notes with one large search field](../assets/screenshots/search.png)
*Search across notes with hybrid ranking.*

## How to use it

1. Open **Search** in the dock (or press **/** on the Search page to jump into the field). The text is limited to 200 characters (a counter appears near the limit); the **x** button clears it.
2. Type what you are looking for, for example *renewal risk* or *Atlas Warehouse pricing*. Results appear while you type; **Enter** searches at once.
3. Optionally pick the **search mode**:

    | Mode | Best for |
    | --- | --- |
    | **Hybrid** (default) | Almost everything. Combines word search and meaning search; a note found by both ranks first. |
    | **Semantic** | When you remember the topic but not the words. "Renewal risk" also finds "the contract might not be extended". |
    | **Full text** | An exact name, product or phrase. Works even for notes that are not indexed yet. |

4. Narrow the results with the filters on the left:
    - **Accounts**: one or more accounts (none = all accounts).
    - **Tags**: only notes that carry **all** chosen tags. The tag list follows the chosen accounts.
    - **Note type** and **Updated** (past week, month, 3 months, year).
    - **Include archived** and **Include private** (notes of personal accounts; their results carry a **Private** label).
5. The filters you chose show as chips above the results. Click a chip to remove that filter, or **Clear all**.
6. Sort with **Best match** or **Newest** above the results. While you scroll, the search field stays at the top.
7. Click a result (or use **↓ ↑** and **Enter**) to open the note. **Back** brings you to the same search: the words, mode and sort are kept in the address.

## Reading a result

Each result shows:

- the **title** and a **passage around the first hit**, with your words marked in yellow;
- the **account**, the **note type** and the **date** (the note's date, else the last change) as `DD.MM.YYYY`;
- **why it was found**: **Words** (contains your words), **Meaning nn %** (close in meaning, without your exact words) or **Words + meaning nn %** (both, ranks highest). The percentage is how close the meaning is;
- tags (the ones you searched for are highlighted) and people.

When no note contains your words, the closest notes by meaning are shown with a line that says so, but only when one of them is clearly similar. If nothing is, Search shows **No results** with a few tips and a button **Search anyway (show closest by meaning)**, which lists the closest notes regardless. The search field has a clear (x) button and takes at most 200 characters.

!!! tip "Search by filters alone"
    You do not need any text. Pick tags, a note type or a time range: every matching note is listed, newest first.

## Good to know

- **Several words:** when some notes contain all your words, only those are listed by word (plus the notes close in meaning). When no note contains all of them, notes with at least half of the words are listed.
- **Filler words** such as *how*, *do*, *we*, *the*, *und*, *der* are ignored, so you can type a question: *how do we move data in real time*.
- Word search also matches **parts of words**: "migration" finds "Datenbankmigration", and "Atlas" finds "Atlas Warehouse". Words shorter than three letters are ignored in word search.
- **Meaning search** only lists notes that are about as close as the best hit. When even the best hit is a weak match (for a word no note uses), at most eight notes are shown. Meaning search works across languages only partly: an English query finds German notes only when they are very close; search the German word to be sure.
- Meaning search only covers notes that are **indexed** (vectorized). New and changed notes are indexed in the background after saving. Attached files join the index only when you switch on **Vectorize** for them, see [Attachments](attachments.md).
- If the local AI (Ollama) or the vector store is not running, Hybrid search keeps working on words alone, and Semantic search falls back to full text.
- With **AI** or **Search by meaning** switched off (Settings → Admin → Features) every search finds words only, and the Search page says so. See [Search without meaning](#search-without-meaning) and [Use Bublex without AI](ai-services.md#use-bublex-without-ai).
- **After you change the embedding model**, vectors of the old model cannot be compared with your question. Until **Reindex all** has finished, search and the AI chat use **words only** and a banner above the search field says so. Meaning search comes back by itself when the last note is re-indexed.
- Renaming or deleting an account, a person or a tag, and archiving a note, queue the affected notes for re-indexing in the background.
- Archived notes and archived accounts are left out unless you switch on **Include archived**.
- [Personal accounts](sensitive-notes.md) are left out unless you switch on **Include private** for this page.
- [Sensitive notes](sensitive-notes.md) are found, but their text is never shown in search: the result says *content hidden* and you open the note to read it.
- **Privacy** above the results hides account names while you share your screen.
- The same search index feeds the AI answers, see [AI in your notes](ai-services.md).
- **Wiki pages.** With [My sources](personal-sources.md) switched on and a wiki folder chosen, **From your wiki**
  above the notes lists the wiki pages that match your text, by words and by meaning. See
  [The wiki folder](wiki-folder.md#find-wiki-pages-in-search).

## Search without meaning

Search by meaning needs the vector store (Milvus Lite) and an embedding model. On a computer without AI, for example a NAS, you can run Bublex without both: **Settings → Admin → Features → Search by meaning (vector store)**.

1. Open **Settings → Admin** and find **Search by meaning (vector store)** in the group *AI & prompts*.
2. Switch it off. The change takes effect at once.

While it is off:

- **Search finds words only.** One line above the results says so. *Semantic* searches by words as well.
- **Nothing opens the vector store and nothing asks for an embedding.** No `milvus_lite.db` file is created, and no note text goes to Ollama or to an outside embeddings server.
- **Notes are not indexed.** A saved note is not queued and is never shown as waiting or *failed* (no index row in *Needs attention*); the index markers and *Regenerate embedding* are hidden.
- **Related notes** are suggested from shared tags and words (*Shares tags or words*, no percentage). The **duplicate check** compares title and text. The **AI chat**, the **account brief**, the **Manager report** and the **wiki** use the note text and words instead of the index.
- **Backups** leave the vector file out without a warning. **Settings → AI → Search index** and the **Doctor** say *Off*, not an error.

It is also off while **AI** is switched off, and when the vector store cannot be opened when Bublex starts (for example a missing or broken `milvus-lite` package). Bublex then keeps running with word search and says why in the log, in the Search index card and in the Doctor.

Switch it on again and Bublex indexes the notes that were written or changed meanwhile, in the background. The switch row offers **Index missing notes too** (the same as **Index missing** in Settings → AI → Search index) for notes that were never indexed.

## For administrators and API users

`GET /api/search` takes `query`, `search_type` (`hybrid`, `fulltext`, `semantic`), `sort` (`relevance`, `newest`), `account_ids`, `tags`, `meeting_types`, `updated_within_days`, `include_archived`, `include_private`, `relaxed` and `limit`; `query` is at most 200 characters. When nothing contains the words and no meaning hit is plausible the list is empty and the response header `X-Search-Closest-Available: true` is set; the same request with `relaxed=true` returns the closest notes. Each result adds `snippet`, `match` (`keyword`, `meaning`, `both`, `filter`), `score`, `matched_terms`, `meeting_type`, `meeting_date`, `is_archived` and `is_sensitive`; sensitive notes have an empty `content` and `snippet`. When the search found words only, the headers `X-Search-Mode: words` and `X-Search-Reason` say why: `ai_off`, `vector_store_off` or `vector_store_unavailable`. `GET /api/index/health` reports search by meaning in `vector_store` (`enabled`, `reason`, `message`, `detail`); while it is off `POST /api/index/reindex`, `POST /api/notes/{id}/embedding` and the vector store pages answer `409` with `error` set to the reason.

MCP: `bublex_search_notes` runs the same search (default `hybrid`; arguments `search_type`, `sort`, `meeting_types`, `updated_within_days`, `tags`, `account_id`) and returns compact rows with `match`, `score`, `matched_terms` and `snippet` (none for sensitive notes). `bublex_list_notes` with `query` stays a simple substring filter.

**Index maintenance.** Scores are cosine similarity (0 to 1, higher is better) in the vector collection `notes_embeddings_v2`. An older collection from an earlier version is left untouched; fill the new one once:

```
POST /api/admin/search/rebuild-vectors                      # copy the old chunks (default); safe to repeat
POST /api/admin/search/rebuild-vectors?drop_legacy=true     # also drop the old collection afterwards
POST /api/admin/search/rebuild-vectors?mode=reembed         # build every embedding again with Ollama (background job)
GET  /api/admin/search/rebuild-vectors/status               # progress of the re-embed job
GET  /api/admin/search/status                               # state of the word index and the vector index
POST /api/admin/search/rebuild-fts                          # repair the word index (normally automatic)
```

`mode=reembed` answers `202` at once and runs in the background. The status shows `status` (`running`, `completed`, `failed`), `total`, `processed`, `succeeded`, `failed` and `stale_removed`. Only one job runs at a time (a second one gets `409`); a restart ends a running job, and starting it again is safe. Run it after you change the embedding model.

**Word index.** The word index (SQLite FTS5) is kept in step by the database itself. Pasted images and very long tokens are left out. On a SQLite build without FTS5 support, search falls back to simple substring matching; `GET /api/admin/search/status` reports this under `fts`.

**Cut-offs.** Two environment variables set the lowest score a passage needs to count (values between 0 and 1):

| Variable | Default | Used for |
| --- | --- | --- |
| `SEARCH_MIN_SCORE` | `0.4` | Hybrid and semantic search, and AI answers |
| `SEARCH_MIN_SCORE_TEAM` | `0.25` | Questions about who works on what |
| `SEARCH_SEMANTIC_ONLY_MIN` | `0.55` | When no note contains the words, the best meaning hit must reach this similarity |
| `SEARCH_MEANING_SPREAD` | `0.05` | ...and must exceed the median of the candidates by this much (gibberish gives flat scores) |
| `SEARCH_MEANING_MARGIN` | `0.06` | Search page: a meaning hit must be at most this far below the best one |

**Cut-offs per embedding model.** Scores differ from model to model, so a cut-off tuned for one model can be wrong for another. `SEARCH_SCORES_BY_MODEL` holds a JSON object with values per model name (keys `min`, `team`, `margin`); a model that is not listed uses the three values above, which is the safe default. Example: `SEARCH_SCORES_BY_MODEL='{"nomic-embed-text": {"min": 0.5, "margin": 0.05}}'`. Invalid values are ignored.

The defaults suit `mxbai-embed-large`. If relevant notes are missing, lower `SEARCH_MIN_SCORE` in steps of 0.05 or raise `SEARCH_MEANING_MARGIN` (for example to `0.1`); if unrelated notes show up, do the opposite. Restart the backend afterwards.
