# Account health

**Account health** gives every account a score from 0 to 100 and a colour, so you see at a glance which accounts are fine and which need you. Up to three short reasons explain the score. When you know better than the rule, for example because a customer is only in touch twice a year, you can adjust it by hand.

![Account health with score, reasons and the manual settings](../assets/screenshots/account-health.png)
*Account health: score, reasons and the manual settings.*

## How to use it

### Read the health

The colour shows the level:

| Colour | Level |
| --- | --- |
| Mint | Good |
| Butter (yellow) | Watch |
| Peach | At risk |
| Grey | No notes yet |

You see it in three places:

- **Home**: the account bubbles take the health colour (violet good, amber watch, red at risk, grey snoozed) and lean by it inside one cloud, at risk to the left. Point at a bubble for a summary with the score and the reasons; its **Snooze** button opens the health menu. The chips **All · At risk · Watch · Good · Snoozed** pick a level: the other bubbles fade instead of moving, so the cloud keeps its shape, and every account at risk, on watch or snoozed has its bubble even when it has few notes. A small moon icon marks a snoozed account, a small pin icon a level you set by hand.
- **Accounts list**: a small dot next to each account.
- **Account page**: the **Health** pill.

The score looks at:

- how long ago something last happened on the account, compared with the *quiet account* limit (30 days by default),
- overdue activities,
- opportunities that were not checked,
- whether there is an open next step,
- whether you know a customer contact.

### Adjust it by hand

Right-click a bubble on Home (long-press on touch, or the **three dots** that appear on hover; they open this menu, not the account), click the dot in the accounts list, or use the **Health** pill on the account page. Then choose:

1. **Quiet is normal**: set the contact rhythm you expect for this account: 30, 60, 90 or 180 days, or your own number. The account only counts as quiet after that time.
2. **Snooze**: for 2 weeks, 1 month or 3 months. The account shows neutral grey with a moon icon and leaves Today's quiet accounts. A **Snoozed** chip appears on Home.
3. **Set level**: good, watch or at risk, until a date you choose, with a short note. The account shows a pin.
4. **Back to automatic** clears your choice.

## Good to know

- **Quiet means no activity at all.** An account is quiet only when nothing happened on it: no new note, no note update, no activity created, changed or completed, no opportunity created, changed or checked. A bulk change of ten or more items of one kind within the same minute (an import or a tidy-up) does not count. The reason then reads "No activity for N days (last: note update DD.MM.YYYY)".
- The [Today page](today-and-notifications.md) uses the same rule for its quiet accounts.
- [Personal accounts](sensitive-notes.md) have no health colour and no quiet warnings.
- Archived accounts are left out.

## For API and MCP users

- `GET /api/accounts/health` (`account_ids` optional) returns score, level, reasons, `auto_level` and `manual`. Levels: `good`, `watch`, `risk`, `no_data` (score empty), `snoozed`.
- `PUT /api/accounts/{id}/health-settings` sets the rhythm, snooze or manual level.
- MCP: `bublex_set_account_health`; `bublex_list_accounts`, `bublex_get_account` and `bublex_create_account` return `health {score, level, reasons}`.
- No feature flag.
