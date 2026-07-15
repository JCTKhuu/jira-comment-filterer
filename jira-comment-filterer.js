// ==UserScript==
// @name         JIRA Comment Filter
// @namespace    http://tampermonkey.net/
// @version      1.1
// @description  Hide comments by specific authors in JIRA, with optional "show most recent only" per author
// @author       github.com/jctkhuu
// @match        *://*.atlassian.net/browse*
// @match        *://*.atlassian.net/jira*
// @homepageURL  https://github.com/jctkhuu/jira-comment-filterer
// @supportURL   https://github.com/jctkhuu/jira-comment-filter/issues
// @downloadURL  https://raw.githubusercontent.com/jctkhuu/jira-comment-filterer/main/jira-comment-filterer.js
// @updateURL    https://raw.githubusercontent.com/jctkhuu/jira-comment-filterer/main/jira-comment-filterer.js
// @grant        GM_setValue
// @grant        GM_getValue
// @run-at       document-end
// ==/UserScript==

(function () {
    'use strict';

    // ─── Config / constants ─────────────────────────────────────────────────────
    const STORAGE_KEY = 'jira-cf-settings';
    const HIDDEN_ATTR = 'data-jcf-hidden';

    const DEFAULT_SETTINGS = {
        enabled: true,
        authors: []
    };

    // Debounce/delay timings (ms)
    const TIMING = {
        filterDebounce: 400,   // batch rapid DOM mutations before re-filtering
        navReapply: 1000,      // wait for JIRA to render comments after SPA navigation
        postSaveApply: 100,    // let the modal close before re-applying
        focusDelay: 60         // focus the input after the modal opens
    };

    // Comment discovery selectors, tried in order (see getAllCommentEls).
    const SELECTORS = {
        commentEls: [
            '[data-testid^="comment-base-item-"]',
            '[data-testid^="issue-comment-base.ui.comment.ak-comment."]',
            '[data-testid="issue-activity.comment-list"] > li'
        ],
        authorButton: '[aria-label^="More information about"]',
        authorNameSpan: 'span.css-13xi2s2'
    };

    // Atlassian-ish palette used throughout the UI.
    const COLORS = {
        primary: '#0052cc',
        text: '#172b4d',
        subtle: '#6b778c',
        track: '#dfe1e6',
        surface: '#f4f5f7',
        danger: '#de350b',
        white: '#fff'
    };

    const FONT_STACK =
        '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Oxygen,Ubuntu,sans-serif';

    // ─── State ────────────────────────────────────────────────────────────────
    let settings = loadSettings();

    function loadSettings() {
        return GM_getValue(STORAGE_KEY, DEFAULT_SETTINGS);
    }

    function saveSettings() {
        GM_setValue(STORAGE_KEY, settings);
    }

    // ─── Comment discovery ────────────────────────────────────────────────────
    // The real JIRA DOM (confirmed from HTML inspection):
    //   Root:   <span data-testid="comment-base-item-{id}">
    //   Author: <span class="css-13xi2s2">Name here</span>
    //           OR aria-label="More information about {name}" on the button above it

    function getAllCommentEls() {
        // Try each selector in priority order; return the first that matches anything.
        for (const selector of SELECTORS.commentEls) {
            const found = Array.from(document.querySelectorAll(selector));
            if (found.length) return found;
        }
        return [];
    }

    function getAuthorOfComment(commentEl) {
        // Primary: aria-label on the profilecard trigger — stable across JIRA deploys
        const btn = commentEl.querySelector(SELECTORS.authorButton);
        if (btn) {
            const match = (btn.getAttribute('aria-label') || '')
                .match(/^More information about (.+)$/);
            if (match) return match[1].trim();
        }

        // Secondary: hashed CSS class — may break on JIRA deploys but worth trying as fallback
        const nameSpan = commentEl.querySelector(SELECTORS.authorNameSpan);
        if (nameSpan) return nameSpan.textContent.trim();

        return null;
    }

    // Extract numeric comment ID — JIRA IDs are incrementing integers, so highest = most recent.
    function getCommentId(commentEl) {
        const testid = commentEl.getAttribute('data-testid') || '';
        const m = testid.match(/comment-base-item-(\d+)/) || testid.match(/ak-comment\.(\d+)/);
        return m ? parseInt(m[1], 10) : 0;
    }

    // ─── Filter logic ─────────────────────────────────────────────────────────

    function hideComment(commentEl) {
        commentEl.style.setProperty('display', 'none', 'important');
        commentEl.setAttribute(HIDDEN_ATTR, 'true');
    }

    function clearFiltersFromDOM() {
        document.querySelectorAll(`[${HIDDEN_ATTR}]`).forEach(el => {
            el.style.setProperty('display', '', 'important');
            el.removeAttribute(HIDDEN_ATTR);
        });
    }

    // Group the given comment elements by lowercased author name, but only for the
    // authors we actually have a filter for.
    function composeAuthorMap(commentEls) {
        const authorMap = {};
        settings.authors.forEach(a => { authorMap[a.name.toLowerCase()] = []; });

        commentEls.forEach(commentEl => {
            const author = getAuthorOfComment(commentEl);
            if (!author) return;
            const key = author.toLowerCase();
            if (Object.prototype.hasOwnProperty.call(authorMap, key)) {
                authorMap[key].push(commentEl);
            }
        });

        return authorMap;
    }

    function applyAuthorFilter(authorSetting, matches) {
        if (authorSetting.enabled === false || !matches.length) return;

        if (authorSetting.showLatestOnly) {
            // Sort by numeric comment ID — highest = most recent, keep only that one.
            // This is direction-agnostic: works regardless of ascending/descending list order.
            const sorted = [...matches].sort((a, b) => getCommentId(b) - getCommentId(a));
            const latestId = getCommentId(sorted[0]);
            matches.forEach(commentEl => {
                if (getCommentId(commentEl) !== latestId) hideComment(commentEl);
            });
        } else {
            matches.forEach(hideComment);
        }
    }

    function applyFilters() {
        clearFiltersFromDOM();  // always start clean
        if (!settings.enabled || !settings.authors.length) return;

        const authorMap = composeAuthorMap(getAllCommentEls());
        settings.authors.forEach(authorSetting => {
            applyAuthorFilter(authorSetting, authorMap[authorSetting.name.toLowerCase()] || []);
        });
    }

    // ─── Settings modal ─────────────────────────────────────────────────────────
    // The modal edits `pendingSettings` — a deep copy of the live `settings` — and only
    // commits it back on Save. Each mutation triggers a full re-render for simplicity.

    // CSS for a pill toggle switch. `isLarge` = the 42x24 global toggle; otherwise
    // the 34x20 per-author variant. `isOn` drives the color + thumb position.
    function composeToggleCSS(isOn, isLarge) {
        const track = isLarge ? { w: 42, h: 24, r: 12 } : { w: 34, h: 20, r: 10 };
        return `
            width:${track.w}px;height:${track.h}px;border-radius:${track.r}px;cursor:pointer;
            background:${isOn ? COLORS.primary : COLORS.track};
            position:relative;transition:background 0.2s;flex-shrink:0;`;
    }

    function composeToggleThumbCSS(isOn, isLarge) {
        const thumb = isLarge ? { size: 18, top: 3, offOn: [3, 21] } : { size: 16, top: 2, offOn: [2, 14] };
        return `position:absolute;top:${thumb.top}px;
            left:${isOn ? thumb.offOn[1] : thumb.offOn[0]}px;
            width:${thumb.size}px;height:${thumb.size}px;border-radius:50%;background:${COLORS.white};
            transition:left 0.2s;box-shadow:0 1px 3px rgba(0,0,0,0.2);`;
    }

    function composeHeaderHTML() {
        return `
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;">
                <h2 style="margin:0;font-size:18px;font-weight:700;color:${COLORS.text};">
                    🔽 JIRA Comment Filter
                </h2>
                <button id="jcf-close" style="background:none;border:none;font-size:20px;
                    cursor:pointer;color:${COLORS.subtle};padding:4px 8px;border-radius:4px;line-height:1;">✕</button>
            </div>`;
    }

    function composeGlobalToggleHTML(pendingSettings) {
        return `
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:24px;
                padding:12px 16px;background:${COLORS.surface};border-radius:6px;">
                <span style="font-weight:600;font-size:14px;flex:1;color:${COLORS.text};">Filtering enabled</span>
                <div id="jcf-toggle" style="${composeToggleCSS(pendingSettings.enabled, true)}">
                    <div style="${composeToggleThumbCSS(pendingSettings.enabled, true)}"></div>
                </div>
            </div>`;
    }

    function composeAuthorRowHTML(author, authorIndex) {
        const off = author.enabled === false;
        return `
            <div style="display:flex;align-items:center;gap:10px;
                padding:10px 14px;margin-bottom:8px;
                background:${COLORS.surface};border-radius:6px;
                opacity:${off ? '0.45' : '1'};
                transition:opacity 0.2s;">
                <div style="flex:1;min-width:0;">
                    <div style="font-size:13px;font-weight:600;
                        word-break:break-all;
                        text-decoration:${off ? 'line-through' : 'none'};
                        color:${off ? COLORS.subtle : COLORS.text};">${author.name}</div>
                </div>
                <label style="display:flex;align-items:center;gap:5px;
                    font-size:12px;color:${COLORS.subtle};cursor:pointer;
                    white-space:nowrap;flex-shrink:0;"
                    title="Show only the most recent comment from this author instead of hiding all">
                    <input type="checkbox" class="jcf-latest-only"
                        data-index="${authorIndex}" ${author.showLatestOnly ? 'checked' : ''}
                        ${off ? 'disabled' : ''}
                        style="accent-color:${COLORS.primary};width:14px;height:14px;">
                    Latest only
                </label>
                <div class="jcf-author-toggle" data-index="${authorIndex}"
                    title="${off ? 'Enable filter' : 'Disable filter'}"
                    style="${composeToggleCSS(!off, false)}">
                    <div style="${composeToggleThumbCSS(!off, false)}"></div>
                </div>
                <button class="jcf-remove" data-index="${authorIndex}" style="
                    background:none;border:none;cursor:pointer;color:${COLORS.danger};
                    font-size:16px;padding:2px 6px;border-radius:4px;
                    flex-shrink:0;line-height:1;" title="Remove">✕</button>
            </div>`;
    }

    function composeAuthorListHTML(pendingSettings) {
        const rows = pendingSettings.authors.length === 0
            ? `<div style="color:${COLORS.subtle};font-size:14px;padding:14px;
                text-align:center;background:${COLORS.surface};border-radius:6px;">
                No authors added yet.
               </div>`
            : pendingSettings.authors.map(composeAuthorRowHTML).join('');

        return `
            <div style="font-weight:700;font-size:12px;color:${COLORS.subtle};
                text-transform:uppercase;letter-spacing:0.06em;margin-bottom:10px;">
                Filtered Authors
            </div>
            <div id="jcf-author-list" style="margin-bottom:16px;">${rows}</div>`;
    }

    function composeNewAuthorRowHTML() {
        return `
            <div style="display:flex;gap:8px;margin-bottom:8px;">
                <input id="jcf-new-author" type="text"
                    placeholder="Enter exact author name as shown in JIRA…"
                    style="flex:1;padding:9px 12px;border:2px solid ${COLORS.track};
                        border-radius:6px;font-size:14px;color:${COLORS.text};
                        outline:none;transition:border-color 0.15s;"/>
                <button id="jcf-add" style="padding:9px 16px;background:${COLORS.primary};
                    color:${COLORS.white};border:none;border-radius:6px;font-size:14px;
                    font-weight:600;cursor:pointer;white-space:nowrap;">+ Add</button>
            </div>
            <div style="font-size:11px;color:${COLORS.subtle};margin-bottom:20px;">
                The name must match exactly as displayed in the comment header.
            </div>`;
    }

    function composeFooterHTML() {
        return `
            <div style="display:flex;justify-content:flex-end;gap:10px;
                padding-top:16px;border-top:1px solid ${COLORS.track};">
                <button id="jcf-cancel" style="padding:9px 18px;background:${COLORS.surface};
                    color:${COLORS.text};border:none;border-radius:6px;font-size:14px;
                    font-weight:600;cursor:pointer;">Cancel</button>
                <button id="jcf-save" style="padding:9px 18px;background:${COLORS.primary};
                    color:${COLORS.white};border:none;border-radius:6px;font-size:14px;
                    font-weight:600;cursor:pointer;">Save & Apply</button>
            </div>`;
    }

    function composeModalContentHTML(pendingSettings) {
        return composeHeaderHTML()
            + composeGlobalToggleHTML(pendingSettings)
            + composeAuthorListHTML(pendingSettings)
            + composeNewAuthorRowHTML()
            + composeFooterHTML();
    }

    // Wire up all event handlers for the current render. `rerender` re-runs the
    // template + rebinds; `commit` writes pendingSettings to live settings and closes.
    function bindModalEvents(modal, overlay, pendingSettings, rerender, commit) {
        modal.querySelector('#jcf-close').onclick = () => overlay.remove();
        modal.querySelector('#jcf-cancel').onclick = () => overlay.remove();

        modal.querySelector('#jcf-toggle').onclick = () => {
            pendingSettings.enabled = !pendingSettings.enabled;
            rerender();
        };

        modal.querySelectorAll('.jcf-remove').forEach(btn => {
            btn.onclick = () => {
                pendingSettings.authors.splice(parseInt(btn.dataset.index), 1);
                rerender();
            };
        });

        modal.querySelectorAll('.jcf-latest-only').forEach(cb => {
            cb.onchange = () => {
                pendingSettings.authors[parseInt(cb.dataset.index)].showLatestOnly = cb.checked;
                rerender();
            };
        });

        modal.querySelectorAll('.jcf-author-toggle').forEach(tog => {
            tog.onclick = () => {
                const idx = parseInt(tog.dataset.index);
                pendingSettings.authors[idx].enabled = pendingSettings.authors[idx].enabled === false ? true : false;
                rerender();
            };
        });

        const input = modal.querySelector('#jcf-new-author');
        const addBtn = modal.querySelector('#jcf-add');

        input.onfocus = () => input.style.borderColor = COLORS.primary;
        input.onblur = () => input.style.borderColor = COLORS.track;

        const doAdd = () => {
            const val = input.value.trim();
            if (!val) return;
            if (pendingSettings.authors.some(a => a.name.toLowerCase() === val.toLowerCase())) {
                input.style.borderColor = COLORS.danger;
                setTimeout(() => { input.style.borderColor = COLORS.track; }, 1500);
                return;
            }
            pendingSettings.authors.push({ name: val, showLatestOnly: false, enabled: true });
            input.value = '';
            rerender();
            setTimeout(() => modal.querySelector('#jcf-new-author').focus(), 30);
        };

        addBtn.onclick = doAdd;
        input.onkeydown = e => { if (e.key === 'Enter') doAdd(); };

        modal.querySelector('#jcf-save').onclick = commit;
    }

    function openFilterModal() {
        const existing = document.getElementById('jcf-modal-overlay');
        if (existing) { existing.remove(); return; }

        const overlay = document.createElement('div');
        overlay.id = 'jcf-modal-overlay';
        overlay.style.cssText = `
            position:fixed;inset:0;z-index:99999;
            background:rgba(9,30,66,0.54);
            display:flex;align-items:center;justify-content:center;
            font-family:${FONT_STACK};
        `;

        const modal = document.createElement('div');
        modal.style.cssText = `
            background:${COLORS.white};border-radius:8px;padding:28px 32px;
            width:500px;max-width:95vw;max-height:85vh;overflow-y:auto;
            box-shadow:0 8px 32px rgba(9,30,66,0.28);color:${COLORS.text};
        `;

        // Work on a deep copy — nothing mutates live settings until Save is clicked
        const pendingSettings = JSON.parse(JSON.stringify(settings));

        const commit = () => {
            settings = pendingSettings;
            saveSettings();
            overlay.remove();
            setTimeout(() => {
                applyFilters();
                updateButtonLabel();
            }, TIMING.postSaveApply);
        };

        function renderModal() {
            modal.innerHTML = composeModalContentHTML(pendingSettings);
            bindModalEvents(modal, overlay, pendingSettings, renderModal, commit);
        }

        renderModal();
        overlay.appendChild(modal);
        overlay.onclick = e => { if (e.target === overlay) overlay.remove(); };
        document.body.appendChild(overlay);
        setTimeout(() => modal.querySelector('#jcf-new-author')?.focus(), TIMING.focusDelay);
    }

    // ─── Floating button ──────────────────────────────────────────────────────
    function updateButtonLabel() {
        const btn = document.getElementById('jcf-fab');
        if (!btn) return;
        const total = settings.authors.length;
        const active = settings.authors.filter(a => a.enabled !== false).length;
        const countLabel = total === active ? `${total}` : `${active}/${total}`;
        btn.textContent = settings.enabled
            ? `🔽 Comment Filter (${countLabel})`
            : `⏸ Comment Filter (off)`;
        btn.style.background = settings.enabled ? COLORS.primary : COLORS.subtle;
    }

    function createFloatingButton() {
        if (document.getElementById('jcf-fab')) return;
        const btn = document.createElement('button');
        btn.id = 'jcf-fab';
        btn.style.cssText = `
            position:fixed;bottom:30px;right:30px;z-index:10000;
            padding:11px 18px;border:none;border-radius:6px;color:${COLORS.white};
            font-weight:600;font-size:13px;cursor:pointer;
            box-shadow:0 4px 12px rgba(0,0,0,0.18);
            transition:background 0.2s,transform 0.15s,box-shadow 0.15s;
            font-family:${FONT_STACK};
        `;
        btn.onmouseenter = () => {
            btn.style.transform = 'translateY(-2px)';
            btn.style.boxShadow = '0 6px 18px rgba(0,0,0,0.22)';
        };
        btn.onmouseleave = () => {
            btn.style.transform = 'translateY(0)';
            btn.style.boxShadow = '0 4px 12px rgba(0,0,0,0.18)';
        };
        btn.onclick = openFilterModal;
        document.body.appendChild(btn);
        updateButtonLabel();
    }

    // ─── Observers ──────────────────────────────────────────────────────────────
    // JIRA loads comments dynamically and is a single-page app, so we watch for
    // both DOM mutations (new comments streaming in) and URL changes (navigating
    // between tickets without a full reload).
    let filterTimer = null;
    const observer = new MutationObserver(() => {
        clearTimeout(filterTimer);
        filterTimer = setTimeout(applyFilters, TIMING.filterDebounce);
    });

    let lastUrl = location.href;
    const navObserver = new MutationObserver(() => {
        if (location.href !== lastUrl) {
            lastUrl = location.href;
            // New page — give JIRA time to render comments before filtering
            setTimeout(applyFilters, TIMING.navReapply);
        }
    });

    // ─── Boot ─────────────────────────────────────────────────────────────────
    function init() {
        createFloatingButton();
        observer.observe(document.body, { childList: true, subtree: true });
        navObserver.observe(document.body, { childList: true, subtree: true });
        applyFilters();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
