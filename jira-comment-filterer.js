// ==UserScript==
// @name         JIRA Comment Filter
// @namespace    http://tampermonkey.net/
// @version      1.0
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

    // ─── State ────────────────────────────────────────────────────────────────
    let settings = GM_getValue('jira-cf-settings', {
        enabled: true,
        authors: []
    });

    function saveSettings() {
        GM_setValue('jira-cf-settings', settings);
    }

    // ─── Comment discovery ────────────────────────────────────────────────────
    // The real JIRA DOM (confirmed from HTML inspection):
    //   Root:   <span data-testid="comment-base-item-{id}">
    //   Author: <span class="css-13xi2s2">Name here</span>
    //           OR aria-label="More information about {name}" on the button above it

    function getAllCommentRoots() {
        // Primary: exact testid pattern confirmed from DOM
        const byTestId = Array.from(
            document.querySelectorAll('[data-testid^="comment-base-item-"]')
        );
        if (byTestId.length) return byTestId;

        // Fallback 1: ak-comment testid
        const byAkComment = Array.from(
            document.querySelectorAll('[data-testid^="issue-comment-base.ui.comment.ak-comment."]')
        );
        if (byAkComment.length) return byAkComment;

        // Fallback 2: any li inside a comment list
        const byLi = Array.from(
            document.querySelectorAll('[data-testid="issue-activity.comment-list"] > li')
        );
        if (byLi.length) return byLi;

        return [];
    }

    function getAuthorOfComment(root) {
        // Primary: aria-label on the profilecard trigger — stable across JIRA deploys
        const btn = root.querySelector('[aria-label^="More information about"]');
        if (btn) {
            const match = (btn.getAttribute('aria-label') || '')
                .match(/^More information about (.+)$/);
            if (match) return match[1].trim();
        }

        // Secondary: hashed CSS class — may break on JIRA deploys but worth trying as fallback
        const nameSpan = root.querySelector('span.css-13xi2s2');
        if (nameSpan) return nameSpan.textContent.trim();

        return null;
    }

    // ─── Filter logic ─────────────────────────────────────────────────────────

    // Extract numeric comment ID — JIRA IDs are incrementing integers, so highest = most recent.
    function getCommentId(root) {
        const testid = root.getAttribute('data-testid') || '';
        const m = testid.match(/comment-base-item-(\d+)/) || testid.match(/ak-comment\.(\d+)/);
        return m ? parseInt(m[1], 10) : 0;
    }

    function applyFilters() {
        // Always start clean
        document.querySelectorAll('[data-jcf-hidden]').forEach(el => {
            el.style.setProperty('display', '', 'important');
            el.removeAttribute('data-jcf-hidden');
        });

        if (!settings.enabled || !settings.authors.length) return;

        const roots = getAllCommentRoots();

        // Map: lowercased author name -> [comment roots]
        const authorMap = {};
        settings.authors.forEach(a => { authorMap[a.name.toLowerCase()] = []; });

        roots.forEach(root => {
            const author = getAuthorOfComment(root);
            if (!author) return;
            const key = author.toLowerCase();
            if (Object.prototype.hasOwnProperty.call(authorMap, key)) {
                authorMap[key].push(root);
            }
        });

        settings.authors.forEach(authorSetting => {
            if (authorSetting.enabled === false) return;
            const key = authorSetting.name.toLowerCase();
            const matches = authorMap[key] || [];
            if (!matches.length) return;

            if (authorSetting.showLatestOnly) {
                // Sort by numeric comment ID — highest = most recent, keep only that one.
                // This is direction-agnostic: works regardless of ascending/descending list order.
                const sorted = [...matches].sort((a, b) => getCommentId(b) - getCommentId(a));
                const latestId = getCommentId(sorted[0]);
                matches.forEach(root => {
                    if (getCommentId(root) !== latestId) {
                        root.style.setProperty('display', 'none', 'important');
                        root.setAttribute('data-jcf-hidden', 'true');
                    }
                });
            } else {
                // Hide all
                matches.forEach(root => {
                    root.style.setProperty('display', 'none', 'important');
                    root.setAttribute('data-jcf-hidden', 'true');
                });
            }
        });
    }

    // ─── Settings Modal ───────────────────────────────────────────────────────
    function buildModal() {
        const existing = document.getElementById('jcf-modal-overlay');
        if (existing) { existing.remove(); return; }

        const overlay = document.createElement('div');
        overlay.id = 'jcf-modal-overlay';
        overlay.style.cssText = `
            position:fixed;inset:0;z-index:99999;
            background:rgba(9,30,66,0.54);
            display:flex;align-items:center;justify-content:center;
            font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Oxygen,Ubuntu,sans-serif;
        `;

        const modal = document.createElement('div');
        modal.style.cssText = `
            background:#fff;border-radius:8px;padding:28px 32px;
            width:500px;max-width:95vw;max-height:85vh;overflow-y:auto;
            box-shadow:0 8px 32px rgba(9,30,66,0.28);color:#172b4d;
        `;

        // Work on a deep copy — nothing mutates live settings until Save is clicked
        let draft = JSON.parse(JSON.stringify(settings));

        function renderModal() {
            modal.innerHTML = `
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;">
                    <h2 style="margin:0;font-size:18px;font-weight:700;color:#172b4d;">
                        🔽 JIRA Comment Filter
                    </h2>
                    <button id="jcf-close" style="background:none;border:none;font-size:20px;
                        cursor:pointer;color:#6b778c;padding:4px 8px;border-radius:4px;line-height:1;">✕</button>
                </div>

                <div style="display:flex;align-items:center;gap:12px;margin-bottom:24px;
                    padding:12px 16px;background:#f4f5f7;border-radius:6px;">
                    <span style="font-weight:600;font-size:14px;flex:1;color:#172b4d;">Filtering enabled</span>
                    <div id="jcf-toggle" style="
                        width:42px;height:24px;border-radius:12px;cursor:pointer;
                        background:${draft.enabled ? '#0052cc' : '#dfe1e6'};
                        position:relative;transition:background 0.2s;flex-shrink:0;">
                        <div style="position:absolute;top:3px;
                            left:${draft.enabled ? '21px' : '3px'};
                            width:18px;height:18px;border-radius:50%;background:#fff;
                            transition:left 0.2s;box-shadow:0 1px 3px rgba(0,0,0,0.2);"></div>
                    </div>
                </div>

                <div style="font-weight:700;font-size:12px;color:#6b778c;
                    text-transform:uppercase;letter-spacing:0.06em;margin-bottom:10px;">
                    Filtered Authors
                </div>
                <div id="jcf-author-list" style="margin-bottom:16px;">
                    ${draft.authors.length === 0
                        ? `<div style="color:#6b778c;font-size:14px;padding:14px;
                            text-align:center;background:#f4f5f7;border-radius:6px;">
                            No authors added yet.
                           </div>`
                        : draft.authors.map((a, i) => `
                            <div style="display:flex;align-items:center;gap:10px;
                                padding:10px 14px;margin-bottom:8px;
                                background:#f4f5f7;border-radius:6px;
                                opacity:${a.enabled === false ? '0.45' : '1'};
                                transition:opacity 0.2s;">
                                <div style="flex:1;min-width:0;">
                                    <div style="font-size:13px;font-weight:600;
                                        color:#172b4d;word-break:break-all;
                                        text-decoration:${a.enabled === false ? 'line-through' : 'none'};
                                        color:${a.enabled === false ? '#6b778c' : '#172b4d'};">${a.name}</div>
                                </div>
                                <label style="display:flex;align-items:center;gap:5px;
                                    font-size:12px;color:#6b778c;cursor:pointer;
                                    white-space:nowrap;flex-shrink:0;"
                                    title="Show only the most recent comment from this author instead of hiding all">
                                    <input type="checkbox" class="jcf-latest-only"
                                        data-index="${i}" ${a.showLatestOnly ? 'checked' : ''}
                                        ${a.enabled === false ? 'disabled' : ''}
                                        style="accent-color:#0052cc;width:14px;height:14px;">
                                    Latest only
                                </label>
                                <div class="jcf-author-toggle" data-index="${i}"
                                    title="${a.enabled === false ? 'Enable filter' : 'Disable filter'}"
                                    style="width:34px;height:20px;border-radius:10px;cursor:pointer;
                                        background:${a.enabled === false ? '#dfe1e6' : '#0052cc'};
                                        position:relative;transition:background 0.2s;flex-shrink:0;">
                                    <div style="position:absolute;top:2px;
                                        left:${a.enabled === false ? '2px' : '14px'};
                                        width:16px;height:16px;border-radius:50%;background:#fff;
                                        transition:left 0.2s;box-shadow:0 1px 3px rgba(0,0,0,0.2);"></div>
                                </div>
                                <button class="jcf-remove" data-index="${i}" style="
                                    background:none;border:none;cursor:pointer;color:#de350b;
                                    font-size:16px;padding:2px 6px;border-radius:4px;
                                    flex-shrink:0;line-height:1;" title="Remove">✕</button>
                            </div>
                        `).join('')
                    }
                </div>

                <div style="display:flex;gap:8px;margin-bottom:8px;">
                    <input id="jcf-new-author" type="text"
                        placeholder="Enter exact author name as shown in JIRA…"
                        style="flex:1;padding:9px 12px;border:2px solid #dfe1e6;
                            border-radius:6px;font-size:14px;color:#172b4d;
                            outline:none;transition:border-color 0.15s;"/>
                    <button id="jcf-add" style="padding:9px 16px;background:#0052cc;
                        color:#fff;border:none;border-radius:6px;font-size:14px;
                        font-weight:600;cursor:pointer;white-space:nowrap;">+ Add</button>
                </div>
                <div style="font-size:11px;color:#6b778c;margin-bottom:20px;">
                    The name must match exactly as displayed in the comment header.
                </div>

                <div style="display:flex;justify-content:flex-end;gap:10px;
                    padding-top:16px;border-top:1px solid #dfe1e6;">
                    <button id="jcf-cancel" style="padding:9px 18px;background:#f4f5f7;
                        color:#172b4d;border:none;border-radius:6px;font-size:14px;
                        font-weight:600;cursor:pointer;">Cancel</button>
                    <button id="jcf-save" style="padding:9px 18px;background:#0052cc;
                        color:#fff;border:none;border-radius:6px;font-size:14px;
                        font-weight:600;cursor:pointer;">Save & Apply</button>
                </div>
            `;

            modal.querySelector('#jcf-close').onclick  = () => overlay.remove();
            modal.querySelector('#jcf-cancel').onclick = () => overlay.remove();

            modal.querySelector('#jcf-toggle').onclick = () => {
                draft.enabled = !draft.enabled;
                renderModal();
            };

            modal.querySelectorAll('.jcf-remove').forEach(btn => {
                btn.onclick = () => {
                    draft.authors.splice(parseInt(btn.dataset.index), 1);
                    renderModal();
                };
            });

            modal.querySelectorAll('.jcf-latest-only').forEach(cb => {
                cb.onchange = () => {
                    draft.authors[parseInt(cb.dataset.index)].showLatestOnly = cb.checked;
                    renderModal();
                };
            });

            modal.querySelectorAll('.jcf-author-toggle').forEach(tog => {
                tog.onclick = () => {
                    const idx = parseInt(tog.dataset.index);
                    draft.authors[idx].enabled = draft.authors[idx].enabled === false ? true : false;
                    renderModal();
                };
            });

            const input  = modal.querySelector('#jcf-new-author');
            const addBtn = modal.querySelector('#jcf-add');

            input.onfocus = () => input.style.borderColor = '#0052cc';
            input.onblur  = () => input.style.borderColor = '#dfe1e6';

            const doAdd = () => {
                const val = input.value.trim();
                if (!val) return;
                if (draft.authors.some(a => a.name.toLowerCase() === val.toLowerCase())) {
                    input.style.borderColor = '#de350b';
                    setTimeout(() => { input.style.borderColor = '#dfe1e6'; }, 1500);
                    return;
                }
                draft.authors.push({ name: val, showLatestOnly: false, enabled: true });
                input.value = '';
                renderModal();
                setTimeout(() => modal.querySelector('#jcf-new-author').focus(), 30);
            };

            addBtn.onclick  = doAdd;
            input.onkeydown = e => { if (e.key === 'Enter') doAdd(); };

            modal.querySelector('#jcf-save').onclick = () => {
                settings = draft;
                saveSettings();
                overlay.remove();
                setTimeout(() => {
                    applyFilters();
                    updateButtonLabel();
                }, 100);
            };
        }

        renderModal();
        overlay.appendChild(modal);
        overlay.onclick = e => { if (e.target === overlay) overlay.remove(); };
        document.body.appendChild(overlay);
        setTimeout(() => modal.querySelector('#jcf-new-author')?.focus(), 60);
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
        btn.style.background = settings.enabled ? '#0052cc' : '#6b778c';
    }

    function createFloatingButton() {
        if (document.getElementById('jcf-fab')) return;
        const btn = document.createElement('button');
        btn.id = 'jcf-fab';
        btn.style.cssText = `
            position:fixed;bottom:30px;right:30px;z-index:10000;
            padding:11px 18px;border:none;border-radius:6px;color:#fff;
            font-weight:600;font-size:13px;cursor:pointer;
            box-shadow:0 4px 12px rgba(0,0,0,0.18);
            transition:background 0.2s,transform 0.15s,box-shadow 0.15s;
            font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Oxygen,Ubuntu,sans-serif;
        `;
        btn.onmouseenter = () => {
            btn.style.transform = 'translateY(-2px)';
            btn.style.boxShadow = '0 6px 18px rgba(0,0,0,0.22)';
        };
        btn.onmouseleave = () => {
            btn.style.transform = 'translateY(0)';
            btn.style.boxShadow = '0 4px 12px rgba(0,0,0,0.18)';
        };
        btn.onclick = buildModal;
        document.body.appendChild(btn);
        updateButtonLabel();
    }

    // ─── MutationObserver — JIRA loads comments dynamically ──────────────────
    let filterTimer = null;
    const observer = new MutationObserver(() => {
        clearTimeout(filterTimer);
        filterTimer = setTimeout(applyFilters, 400);
    });

    // ─── SPA navigation detection ─────────────────────────────────────────────
    // JIRA is a single-page app — navigating between tickets doesn't reload the page.
    // We watch for URL changes and re-apply filters when the route changes.
    let lastUrl = location.href;
    const navObserver = new MutationObserver(() => {
        if (location.href !== lastUrl) {
            lastUrl = location.href;
            // New page — give JIRA time to render comments before filtering
            setTimeout(applyFilters, 1000);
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
