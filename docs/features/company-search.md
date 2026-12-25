# Company search (Confluence, SharePoint)

## What it is for

Your notes say what the customer wants, and the price list or the product page is in Confluence or SharePoint. With this connection you search there with the same words, without leaving the Search page.

![Company pages on the Search page](../assets/screenshots/company-search.png)

## Switch it on

Open **Settings → Connected tools** and switch on **Company search**. It is off by default. Then connect Confluence, SharePoint or both.

## How to use it

1. Open **Search**, enter your words and search as always.
2. In the box **Company pages** click **Search Confluence and SharePoint**.
3. The pages appear in a list of their own. A click on a title opens the page in the browser.

## Good to know

- **Only the words of the search are sent**, up to eight, and only when you click, or when an assistant you connected through MCP searches. Mind that a customer name in the search field is sent too.
- A page has to contain all words.
- You see what your own account may read there.
- The results are not stored, not indexed and never part of an AI answer in Bublex. The built-in assistant does not get this tool.
- When one service has a problem, the pages of the other are still listed, with the reason.

## Connect Confluence

**Confluence Cloud** (address ends in `atlassian.net`):

1. Create a token at [id.atlassian.com](https://id.atlassian.com/manage-profile/security/api-tokens) with **Create API token**, the kind without scopes.
2. In the card enter the address, for example `https://acme.atlassian.net`, the e-mail address of your Atlassian account and the token.
3. Click **Connect**. Bublex checks the token with one search.

**Your own Confluence server** (Data Center 7.9 or newer): make a personal access token in your Confluence profile, enter the address and the token, and leave the e-mail address empty. The address has to use https on the normal port. This way follows the Atlassian documentation and has not been tried with a real server yet.

To change the address, click **Remove** and connect again. A token is only ever sent to the address it was entered with.

## Connect SharePoint and OneDrive

1. Register an app as described in [Tasks](task-sync.md#register-an-app-at-microsoft). One registration is enough for all Microsoft connections.
2. Add the delegated permission **Files.Read.All**. For SharePoint pages and lists add **Sites.Read.All**. Your administrator may have to approve them.
3. Enter the application ID, tick **Also search SharePoint pages and lists** if you added the second permission, and sign in.

The search needs a work or school account.

## For developers and MCP

- REST: `GET /api/company-search`, `POST /api/company-search/search`, `PUT` and `DELETE /api/company-search/confluence`. Sign-in: `/api/microsoft/company_search`.
- MCP: `bublex_search_company_pages` with `query` and `limit`. An assistant that calls it sends the words to the connected services.
- Feature switch `company_search`, off by default. No database change.
