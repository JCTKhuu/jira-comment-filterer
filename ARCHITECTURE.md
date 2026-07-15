# Architecture

This document explains how `jira-comment-filterer.js` is organized: why it's shaped the way it is, and what every function does.

## Shape: one file, one IIFE

The script ships as a **single file** because that's how userscripts are installed — you paste the whole thing into Tampermonkey/Greasemonkey. It can't be split into multiple imported modules.

Everything lives inside a single **IIFE** (Immediately Invoked Function Expression):

```js
(function () {
    'use strict';
    // ... all code ...
})();
```

This is deliberate, not accidental:

- **No global pollution.** The script runs in the JIRA page's context. Declaring `settings`, `applyFilters`, `COLORS`, etc. at the top level would attach them to the page's global scope, where they could collide with JIRA's own code (or another userscript) — last-one-loaded wins, and those bugs are miserable to trace.
- **No leakage.** The page's own JavaScript can't read or overwrite our internals.
- **Scoped strict mode.** `'use strict'` applies to our code only.

The alternative would be a native ES module (which gets its own scope for free, so the IIFE becomes unnecessary), but that's a bigger change and less universally compatible across older Greasemonkey setups. For a single-file, paste-anywhere userscript, the IIFE is the right, conventional choice.

The functions being lexically "inside" the wrapper costs nothing in readability — the section comments provide the structure.

## Config / constants

All tunable values live in one block at the top so behavior can be adjusted in one place:

| Constant | Purpose |
|---|---|
| `STORAGE_KEY` | Tampermonkey storage key for persisted settings. |
| `HIDDEN_ATTR` | Marker attribute stamped on comments we've hidden, so we can find and un-hide them later. |
| `DEFAULT_SETTINGS` | Fallback settings shape when nothing is stored yet. |
| `TIMING` | Debounce/delay values (ms) — previously magic numbers. |
| `SELECTORS` | Comment-element selectors (tried in priority order) plus the author-name selectors. Isolates the fragile DOM knowledge. |
| `COLORS` | Atlassian-ish palette reused across the UI. |
| `FONT_STACK` | Shared system font stack. |

## Functions

### Settings

| Function | What it does |
|---|---|
| `loadSettings()` | Reads saved settings from storage, falling back to `DEFAULT_SETTINGS`. |
| `saveSettings()` | Writes the current `settings` back to storage. |

### Comment discovery

The fragile, JIRA-DOM-specific logic is quarantined here so DOM changes only affect this section.

> **Terminology:** a `commentEl` is the top-level DOM element wrapping a single comment (in the real JIRA DOM, `<span data-testid="comment-base-item-{id}">`). It's the root of that comment's subtree — everything about the comment (author, body, ID) lives inside it, and it's the element we hide.

| Function | What it does |
|---|---|
| `getAllCommentEls()` | Returns the array of comment container elements (each is a `commentEl` — the root of one comment's DOM subtree), trying `SELECTORS.commentEls` in priority order and returning the first that matches. |
| `getAuthorOfComment(commentEl)` | Extracts the author display name from one comment element (aria-label first, hashed CSS class as fallback). |
| `getCommentId(commentEl)` | Parses the numeric comment ID from `data-testid`. JIRA IDs are monotonically increasing, so highest = most recent. |

### Filter logic

| Function | What it does |
|---|---|
| `hideComment(commentEl)` | Sets `display:none` and stamps `HIDDEN_ATTR`. |
| `clearFiltersFromDOM()` | Un-hides everything previously hidden (removes the inline style + attribute). |
| `composeAuthorMap(commentEls)` | Groups comment elements by lowercased author name, but only for authors we have a filter for. |
| `applyAuthorFilter(authorSetting, matches)` | Hides the matches for one author — either all of them, or all-but-the-latest when `showLatestOnly` is set. |
| `applyFilters()` | Orchestrator: clear → bail if disabled/empty → group → apply per author. |

### Modal — string composers

The settings modal is assembled from small string-returning helpers (all `compose*`, since they build and return a value with no side effect) instead of one giant `innerHTML` blob.

| Function | What it does |
|---|---|
| `composeToggleCSS(isOn, isLarge)` | Returns the **CSS text** for a pill toggle switch (the outer track). `isLarge` = the 42×24 global toggle; otherwise the 34×20 per-author variant. `isOn` drives the color + thumb position. |
| `composeToggleThumbCSS(isOn, isLarge)` | Returns the **CSS text** for the switch's sliding thumb (the moving circle). |
| `composeHeaderHTML()` | Modal title bar + close button. |
| `composeGlobalToggleHTML(pendingSettings)` | The "Filtering enabled" row with the global switch. |
| `composeAuthorRowHTML(author, authorIndex)` | One filtered-author row: name, "Latest only" checkbox, enable/disable switch, remove button. `authorIndex` is the row's position in `pendingSettings.authors`, stamped as `data-index` for the event handlers. |
| `composeAuthorListHTML(pendingSettings)` | The section heading plus either the empty state or all author rows. |
| `composeNewAuthorRowHTML()` | The "add new author" input + button + hint text. |
| `composeFooterHTML()` | Cancel / Save & Apply buttons. |
| `composeModalContentHTML(pendingSettings)` | Concatenates all the fragments into the full modal body. |

### Modal — behavior

| Function | What it does |
|---|---|
| `bindModalEvents(modal, overlay, pendingSettings, rerender, commit)` | Wires all click/change/keydown handlers for the current render. |
| `openFilterModal()` | Creates the overlay + modal, sets up the `pendingSettings`/`commit`/`renderModal` closures, and mounts it. Toggles closed if already open. Bound to the floating button's click. |
| `renderModal()` *(nested)* | Sets `modal.innerHTML` then re-binds events. Nested because it closes over `modal`/`pendingSettings`. |
| `commit` *(nested arrow)* | Copies `pendingSettings` into live `settings`, saves, re-applies filters, updates the button, and closes. |

The modal edits `pendingSettings` — a **deep copy** of the live `settings` — and only commits it back on Save; each mutation triggers a full re-render for simplicity.

### Floating button + boot

| Function | What it does |
|---|---|
| `updateButtonLabel()` | Refreshes the floating button's text + color from current settings (active/total count, on/off state). |
| `createFloatingButton()` | Builds and mounts the bottom-right floating action button (FAB). |
| `init()` | Boot: create the button, start the observers, run the first filter pass. |

### Observers (not functions, but part of the flow)

JIRA is a single-page app that streams comments in dynamically, so two `MutationObserver`s keep the filter current:

- **`observer`** — watches the DOM for new comments and re-runs `applyFilters` (debounced by `TIMING.filterDebounce`).
- **`navObserver`** — watches `location.href` for SPA route changes (navigating between tickets) and re-applies after `TIMING.navReapply`.

## Naming conventions

Every function name starts with a verb describing what it does. The verb signals the *kind* of work — in particular, whether there's a side effect:

- **`get*`** — reads and returns existing state (e.g. a DOM query or attribute), no side effect.
- **`compose*`** — constructs and returns a new value (a string or object) from its inputs, no side effect. All the modal's HTML/CSS builders are `compose*`, as is `composeAuthorMap`.
- **`render*`** — writes to the DOM (`renderModal`).
- **`apply*`** — applies the hide/show effect to the DOM (`applyFilters`, `applyAuthorFilter`).
- **specific verbs** where they say more — `load`/`save` (storage), `hide` (a comment), `bind` (events), `update` (the button), `create` (the FAB), `open` (the modal), `commit` (`pendingSettings` into live `settings`).

