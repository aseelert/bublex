# Webhooks

## What they are for

A webhook tells another program the moment something happens in Bublex. You give Bublex a URL; Bublex calls it when a note is created, an activity is completed or the stage of an opportunity changes. Use it to fill a chat channel, start a script on your computer or feed a workflow tool.

Webhooks are off by default. Switch on **Outgoing webhooks** in **Settings → Admin & features**; then **Settings → Webhooks** appears.

## How to use it

1. Open **Settings → Webhooks**.
2. Type a **name** and the **URL** (for example `http://localhost:9000/hook`).
3. Tick the events you want and click **Add webhook**.
4. Copy the **signing secret** shown in the blue box. It is shown once; **New secret** makes another one.
5. Click **Send test**. Bublex sends a `webhook.test` event once and shows the result (for example *Delivered (HTTP 200)*).

## The events

| Event | When |
| --- | --- |
| `note.created` | A note was created (in the app, over REST or over MCP). |
| `activity.completed` | An activity's status became *completed*. |
| `opportunity.stage_changed` | The pipeline stage of an opportunity changed. |

The call is a `POST` with a JSON body:

```json
{"event": "activity.completed", "delivery": "0b8f...", "created_at": "2026-12-08T10:15:00+00:00",
 "data": {"id": 42, "account_id": 3, "title": "Send the offer", "status": "completed"}}
```

The body holds ids and titles only, never the text of a note. The title of a sensitive note is left out.

## Checking the signature

Every call carries `X-Bublex-Event`, `X-Bublex-Delivery`, `X-Bublex-Timestamp` and `X-Bublex-Signature: sha256=<hex>`. The signature is the HMAC-SHA256 of `"<timestamp>.<raw body>"` with your secret:

```python
import hmac, hashlib
expected = "sha256=" + hmac.new(secret.encode(), timestamp.encode() + b"." + raw_body, hashlib.sha256).hexdigest()
ok = hmac.compare_digest(expected, request.headers["X-Bublex-Signature"])
```

Reject calls whose timestamp is more than a few minutes old.

## Good to know

- **Local first.** A URL on this computer or your local network is normal. A URL on the internet is marked with a warning: event data (ids and titles) then leaves your computer. Prefer `https` and a receiver you trust. Addresses used by cloud metadata services (link-local) are always refused, and redirects are not followed.
- **Light retry.** A failed delivery is tried up to three times with a short pause. Nothing is queued after that; the last result stays visible in the list until Bublex restarts.
- **Never logged.** Secrets are kept in the system credential store (or a private file), not in the database, the settings file or the log. The log only records the webhook id, the event and the result.
- Switching the feature off sends nothing; your saved webhooks are kept.

## For developers / MCP

- REST: `GET/POST /api/webhooks`, `PUT/DELETE /api/webhooks/{id}`, `POST /api/webhooks/{id}/rotate-secret`, `POST /api/webhooks/{id}/test`. See [REST API](rest-api.md).
- MCP: `bublex_list_webhooks`, `bublex_create_webhook`, `bublex_update_webhook`, `bublex_delete_webhook`, `bublex_test_webhook`. An assistant never sees a signing secret; a person reads it in Settings.
- Storage: `webhooks.json` next to the database (`BUBLEX_WEBHOOKS_CONFIG` changes the path). No database change.
