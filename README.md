# JIRA Comment Filter

A Tampermonkey / Greasemonkey userscript that hides comments by specific authors on JIRA Cloud tickets, with an optional "show most recent only" mode per author.

Useful for cutting out the noise from automation bots, integrations, or other accounts that post a lot of repetitive comments — while still letting you keep their latest update visible if you want it.

## Features

- Hide all comments from one or more named authors
- Per-author "Latest only" mode — keeps just the most recent comment from that author and hides the rest
- Per-author enable/disable toggle so you can keep filters configured but pause them individually
- Global on/off toggle
- Floating button in the bottom-right corner of every JIRA page, showing active/total filtered authors
- Settings persist across sessions via `GM_setValue` / `GM_getValue`
- Handles JIRA's SPA navigation — filters re-apply when you switch between tickets without a full reload

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) (Chrome, Edge, Firefox, Safari) or Greasemonkey (Firefox)
2. Open the userscript dashboard and create a new script
3. Paste the contents of [`jira-comment-filterer.js`](./jira-comment-filterer.js) into the editor
4. Save, then reload any JIRA ticket

The script matches `*://*.atlassian.net/browser*` and `*://*.atlassian.net/jira*` by default. Adjust the usermatch settings if your JIRA lives on a different host.

## Usage

1. Open a JIRA ticket
2. Click the **🔽 Comment Filter** button in the bottom-right corner
3. Type the author's display name exactly as it appears in the comment header, then click **+ Add**
4. Optionally tick **Latest only** to keep that author's most recent comment visible
5. Click **Save & Apply**

The author name must match what JIRA displays in the comment header. The filter is case-insensitive but otherwise requires an exact match.

## How it works

- Comments are discovered via `[data-testid^="comment-base-item-"]` (with fallbacks for older JIRA DOMs)
- Author names are read from the profile-card trigger's `aria-label` (stable across deploys), with a hashed-class fallback
- "Latest only" sorts by numeric comment ID — JIRA IDs are monotonically increasing, so the highest is the most recent regardless of ascending/descending list order
- A `MutationObserver` re-runs the filter (debounced) as JIRA streams comments in, and a second observer watches `location.href` for SPA route changes

For a full breakdown of the code structure and every function, see [`ARCHITECTURE.md`](./ARCHITECTURE.md).

## Settings storage

Settings live in Tampermonkey storage under the key `jira-cf-settings` and have the shape:

```js
{
  enabled: true,
  authors: [
    { name: 'some.bot.account', showLatestOnly: true, enabled: true }
  ]
}
```
