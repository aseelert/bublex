# Products heatmap

The **products heatmap** shows which account talks about which product. Each row is an account, each column a product from your [Product highlights](../settings/product-highlights.md), and each cell counts the notes that mention it. It also shows the *white space*: products an account never mentioned while other accounts in its cluster do.

![Products heatmap: accounts against products](../assets/screenshots/products-heatmap.png)
*Products: which account talks about which product.*

## How to use it

1. Open [Statistics](statistics.md) and click the **Products** tab. The period switches, the search and *White space* are on the tab; **Include private** and **Refresh** are the ones of the Statistics page.
2. Pick the period: **All**, **12 months** or **90 days**.
3. Read the grid:
    - the colour and the number of a cell are the number of notes,
    - a **ring** marks a mention in the last 30 days.
4. Type in the search box to find an account or a product.
5. Switch on **White space** to highlight products an account never mentioned while accounts in its cluster do. These are good conversation starters.
6. Click a cell. A side sheet lists the notes behind it; click one to open the note.

## Good to know

- A product counts when its name appears as a **whole word** in a note's title, text or tags. Competitor entries count like any other product.
- Add or rename products in [Settings → Product highlights](../settings/product-highlights.md); the heatmap follows.
- Sensitive notes show only their title in the side sheet.
- Archived accounts are left out. [Personal accounts](sensitive-notes.md) are left out unless you switch on **Include private**.
- The old addresses `/products` and *Settings → Products* forward to the tab (`/statistics?tab=products`).

## For API and MCP users

- `GET /api/statistics/products` and `GET /api/statistics/products/notes` (the notes of one cell).
- MCP: `bublex_get_product_heatmap` (`days`, `account_ids`; with `product` and `account_id` the notes of one cell, titles only).
- No feature flag, no database change.
