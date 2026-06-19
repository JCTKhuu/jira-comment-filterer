# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-06-19

### Added

- Initial release.
- Hide comments by named authors on JIRA Cloud tickets (`*.atlassian.net`).
- Per-author "Latest only" mode — keeps the most recent comment from an author and hides the rest.
- Per-author enable/disable toggle.
- Global on/off toggle.
- Floating settings button in the bottom-right of every JIRA page, showing active/total filtered authors.
- Settings persisted via `GM_setValue` / `GM_getValue` under the `jira-cf-settings` key.
- `MutationObserver`-based re-filtering as comments stream in, plus SPA route-change detection so filters re-apply between tickets without a page reload.
- `@downloadURL` / `@updateURL` directives so Tampermonkey can auto-update from the `main` branch on GitHub.

[Unreleased]: https://github.com/jason-khuu-fanduel/jira-comment-filter/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/jason-khuu-fanduel/jira-comment-filter/releases/tag/v1.0.0
