# Example data

A new Bublex is empty. On the first start it offers a ready-made **Example** database, so you can explore every feature right away, try things out safely or give a demo. You can also start empty.

![Home with the example data](../assets/screenshots/home.png)
*Home with the example data loaded.*

Everything in the example data is made up: the companies, the people and the e-mail addresses (all `example.com`). All screenshots in this documentation use it.

## What is in it

| | |
|---|---|
| **Accounts** | Fictional companies such as *Acme Retail*, *Bluefield Energy*, *Harbor Insurance* and *Northwind Logistics*, grouped in clusters |
| **Your team** | Colleagues with roles, for example *Alex Morgan* (Client Executive), *Sam Rivera* (Solution Architect) and *Jamie Chen* (Technical Specialist) |
| **Customer contacts** | People on the customer side, for example *Priya Nair* and *Marcus Lee* |
| **Notes** | Customer meetings, on-site visits, internal notes and e-mails with tags, follow-ups, references, blockers, files and one sensitive note |
| **Activities** | Overdue, due today, in progress, with a time, completed, archived, and a recurring one |
| **Opportunities and links** | A pipeline with stages and amounts (for example *Acme customer data platform*), plus Box, Mural, Teams and SharePoint links |
| **Products** | Product highlights such as *Atlas Warehouse* and *Beacon Observability* |
| **Saved views** | Two ready-made filter sets |

The dates are moved to today when you load it, so *overdue*, *due today* and *upcoming* look right.

## How to use it

1. Start Bublex with an empty database. A window **Welcome to Bublex** shows the choice.
2. Click **Example**. After a few seconds the app reloads with the data.
3. Or click **Start empty**. The window does not come back by itself. To see it again while the installation is still empty, open `http://localhost:5173/?starter=1`.

The notes are then added to the search index in the background. This needs the search model in Ollama, so for the first minutes some notes show as *waiting*.

## Good to know

- Example data is loaded **only into an empty installation** (no notes, activities, contacts or people of your own). As soon as you have data, the choice is not shown and loading is refused. It never mixes with or overwrites your data.
- Loading works like a restore: the file is checked first and a safety copy of your (empty) database is kept.
- Loading needs **Restore from the UI** to be switched on (Settings → Admin → Features, on by default).
- To go from example data to real work, either archive or delete the example accounts, or start a fresh installation.

## For API users

```bash
curl http://localhost:8000/api/starter                                   # is it empty? which templates?
curl -X POST http://localhost:8000/api/starter/example/load \
     -H 'content-type: application/json' -d '{"confirm": true}'
```

`409` means the installation already has data, `403` that restore is switched off. There is no MCP tool for this: an assistant cannot replace a database.

**For maintainers:** `scripts/demo/run_demo.sh fresh --empty` starts the demo instance without any data, to check the empty states of every page.

**For maintainers:** the file is `backend/app/starter/example.db` with `meta.json`. Rebuild it with `scripts/demo/build_starter_dbs.sh`; it runs on a separate temporary backend (port 8101, its own database), so your real data is never touched. Older starter files keep working after a database change, because loading runs the normal database updates.
