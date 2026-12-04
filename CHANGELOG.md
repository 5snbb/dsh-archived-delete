# Changelog

All notable changes to this project are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.1] - 2026-12-04

### Changed

- Deletion now also purges the leftovers outside the conversation store: the ops
  spill-ledger lines that belong to the session, the `%TEMP%` logs they point at,
  the cost-meter detail caches, `recent.json`, `ledger.json` and attachments.
- An emptied project directory under `sessions/` is removed; other projects and
  every unarchived session keep their files.

### Fixed

- cost-meter keeps its ledger in memory and flushed the deleted session back after
  the delete. Every delete now schedules a re-sweep (1.5 s and 10 s) and the archive
  listing sweeps too, so the resurrected entries are pruned again.

## [1.0.0] - 2026-11-30

### Added

- First public release as an open-source DeepSeek Harness bundle plugin.
- Archived-conversation row actions: single delete and batch manager.
- Session context-menu entries for deleting one archived conversation or managing all of them.
- Batch manager with select-all, per-row delete, delete-selected and delete-all, each with a second confirmation.
- Host-side deletion pipeline using public DSH services only: archived-set verification, idle Agent teardown, live SessionStore detach, session artifact removal, projection-cache removal, archive/workspace accounting detach and post-delete verification.
- Loopback-only, same-origin guarded JSON routes:
  - `POST /api-ext/archived-delete/delete`
  - `GET /api-ext/archived-delete/list`
  - `GET /api-ext/archived-delete/health`
- Bilingual UI strings (zh / en) resolved through the host locale service.
- Offline test suite for the deletion pipeline and the bundle manifest contract.

### Security

- Unarchived conversations are rejected twice: the UI never renders an entry for them and the host re-checks the registry's archived set.
- Requests are limited to 100 session ids per call and 1 MiB bodies, and must be same-origin (loopback or the Desktop `dsh-app:` origin).
