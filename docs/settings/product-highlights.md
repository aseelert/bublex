# Product highlights

**Product highlights** is a small dictionary of product names. Add the names you care about once, and Bublex picks
them out wherever they appear: your own products in **blue**, competitors in **red**. The same list feeds the note
keywords, the tag suggestions and the [products heatmap](../features/products-heatmap.md).

![Settings, Product highlights: own products and competitors in two tabs, grouped by letter](../assets/screenshots/settings-product-highlights.png)
*Settings → Product highlights: one tab for own products and one for competitors, the names grouped by letter.*

## How to use it

1. Open **Settings → Product highlights** and click **Add product**.
2. Enter the **product name**, for example *Atlas Warehouse* or *Beacon Observability*.
3. Tick **Mark as competitor product** for a rival product (for example a made-up *Nimbus Analytics*); it is then
   shown in red.
4. Check the live preview and click **Add**.

### Find and change a name

The list stays short even with hundreds of names:

- Two tabs, **Own products** and **Competitors**, each with its count. The tab you chose stays in the address
  (`?ptab=competitor`), so a reload or a link keeps it.
- The names are a dense grid, **grouped by first letter**. The **A–Z** bar above jumps to a letter; letters without
  names are grey.
- The **search** box filters both tabs at once and the tabs show the hits (*3 / 109*). When the open tab has no hit,
  a link takes you to the other tab.
- Point at a name (or move to it with **Tab**) to see its three buttons: **edit** (rename, change the competitor flag),
  **move to the other tab** (own product ↔ competitor, with **Undo**) and **delete**.

## Where the names show up

- **In notes:** in the note view, search results and the note's keywords tile.
- **Keywords tile:** a product named in a note appears there automatically; **+** turns it into a tag.
- **Tag suggestions** in the note editor offer the products a note mentions (competitors are marked).
- **Products heatmap:** which account talks about which product.
- **Account overview:** the top topics of an account.

## Good to know

- The list is global: it applies to every account and note.
- Matching ignores upper and lower case: *atlas warehouse* and *ATLAS WAREHOUSE* both match.
- Names are unique (ignoring case); adding an existing one is refused with a clear message.
- Highlighting only changes how text is **shown**. It never edits your notes and does not change search ranking.
- Deleting a name from the keywords tile of a note deletes it from the whole dictionary, after a confirmation.

## For API and MCP users

MCP: `bublex_list_product_highlights`, `bublex_create_product_highlight` (returns the existing one with
`created: false`), `bublex_update_product_highlight`, `bublex_delete_product_highlight`.
