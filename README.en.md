# dsh-archived-delete

English | [中文](./README.md)

[![License: MIT](./LICENSE)](./LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.2.2.x-4d6bfe)](https://github.com/deepseek-ai/deepseek-harness)
[![GitHub release](https://img.shields.io/github/v/release/5snbb/dsh-archived-delete)](https://github.com/5snbb/dsh-archived-delete/releases/latest)

A community plugin that **permanently deletes archived conversations** in DeepSeek Harness. You no longer have to unarchive a conversation first: delete one from the archived list, multi-select a batch, or wipe every archived conversation at once. Every path asks for a second confirmation, and the host really removes the session log, the derived projection cache, the archive record, and the workspace accounting — it never just hides rows in the UI.

## Features

- **Single delete**: a red delete button on every archived conversation row, plus a "Delete archived conversation" row-menu entry.
- **Batch manager**: "Manage archived conversations" opens a dialog listing every archived conversation, with select-all, per-row delete, delete-selected, and delete-all.
- **Second confirmation**: the confirmation dialog lists the target titles and the exact count.
- **Real server-side removal**: session artifact directory, derived projection cache, archive set, workspace accounting and pin records are all cleared, then re-verified.
- **Archived only**: unarchived conversations never render an entry, and the host re-checks the archive set to reject anything else.
- **Bilingual UI**: strings follow the host locale (zh / en).
- **Zero runtime dependencies**: no third-party packages, no changes to DSH sources, only DSH's public services and slot contract.

## Compatibility

| Item | Requirement |
| --- | --- |
| DeepSeek Harness | `>=0.2.2-rc.5 <0.3.0` (verified on 0.2.2-rc.5) |
| Node.js | `>=22` |
| Platforms | Windows, macOS, Linux (pure Node plus a browser bundle) |
| Install sources | GitHub source, tarball, local directory `link:` |

The package declares `dsh.bundle.patch`, `dsh.client` and `engines.dsh`; DSH checks the `engines.dsh` range when it boots the profile.

## Installation

> Make sure the `dsh` CLI is available: `dsh --version`.

### Option 1: install from GitHub (recommended)

```sh
dsh plugin --profile desktop add github:5snbb/dsh-archived-delete
```

- `desktop` is the target profile name; use `web` for the browser build or `tui` for the terminal build (this plugin only ships a Web UI, so other profiles enable the host half only).
- The command adds the dependency to `$DSH_HOME/profiles/<profile>/package.json` and appends `dsh-archived-delete` to `dsh.profile.bundles`.
- Pin a version with a tag or commit: `github:5snbb/dsh-archived-delete#v1.0.1`.
- The repository ships runnable JavaScript (`lib/index.js` and `client.js`) with no `prepare` build step, so pnpm never asks you to allow `allowBuilds`.

### Option 2: install a tarball

```sh
npm pack                       # produces dsh-archived-delete-1.0.1.tgz
dsh plugin --profile desktop add ./dsh-archived-delete-1.0.1.tgz
```

Every release also ships a prebuilt `dsh-archived-delete-1.0.1.tgz`, so no local packaging is needed:

```sh
curl -LO https://github.com/5snbb/dsh-archived-delete/releases/download/v1.0.1/dsh-archived-delete-1.0.1.tgz
dsh plugin --profile desktop add ./dsh-archived-delete-1.0.1.tgz
```

### Option 3: link a local checkout (development)

```sh
dsh plugin --profile desktop add ./dsh-archived-delete
```

Equivalent to editing `$DSH_HOME/profiles/desktop/package.json` by hand:

```json
{
  "dependencies": {
    "dsh-archived-delete": "link:D:/path/to/dsh-archived-delete"
  },
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-archived-delete"]
    }
  }
}
```

### Enable and verify

```sh
# 1. the patch layer must be part of the composed config
dsh --profile desktop --dump-config | grep -i archived-delete

# 2. restart DSH Desktop, or run dsh --profile desktop again
# 3. probe the host half once the Web UI is up
curl http://127.0.0.1:<port>/api-ext/archived-delete/health
# => {"ok":true,"value":{"plugin":"dsh-archived-delete","pid":1234,"at":1730000000000}}
```

In the UI, archived rows grow a delete button and every row menu grows "Delete archived conversation / Manage archived conversations…". If neither appears, confirm the bundle layer loaded and refresh the page.

### Uninstall

```sh
dsh plugin --profile desktop remove dsh-archived-delete
```

This removes both the dependency and the layer from `dsh.profile.bundles`; after a restart the host routes and UI entries are gone.

## Usage

1. Archive the conversations you want to clean up (the plugin only touches archived sessions).
2. Open the archived list:
   - Single: click the trash button on the row, or use "Delete archived conversation" in the row menu.
   - Batch: click the list button on the row, or use "Manage archived conversations…", select rows and delete them, or hit "Delete all".
3. Confirm in the dialog; the session list refreshes on success and failures show the server message.

> Deletion is permanent. Stop a running conversation first, otherwise the host answers `session-running`.

## HTTP API

The host half registers three loopback-only, same-origin-checked JSON routes:

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api-ext/archived-delete/delete` | Delete a batch of archived sessions; body `{ "sessionIds": ["session-..."] }`, at most 100 per call |
| `GET` | `/api-ext/archived-delete/list` | List the archive set and any session directories still present |
| `GET` | `/api-ext/archived-delete/health` | Liveness probe |

```sh
curl -s http://127.0.0.1:<port>/api-ext/archived-delete/list
curl -s -X POST http://127.0.0.1:<port>/api-ext/archived-delete/delete \
  -H 'content-type: application/json' \
  -d '{"sessionIds":["session-00000000-0000-4000-8000-000000000000"]}'
```

Results are per id; a partial failure still returns HTTP 200 with a top-level `ok: false`:

```json
{
  "ok": true,
  "value": {
    "deleted": 1,
    "failed": 0,
    "results": [{ "id": "session-...", "ok": true, "files": 1, "caches": 1, "workspaces": 1 }]
  }
}
```

## How it works

DSH 0.2.2 has no `session.delete` RPC yet, so the plugin reuses DSH's own services on the host to perform real deletion:

| Step | DSH capability |
| --- | --- |
| Delete archived only | `ctx.workspaceRegistry.archivedSessionIds` |
| Stop idle Agents | `ctx.agents` + Agent fiber unload (running turns are refused) |
| Detach live sessions | `ctx.sessions` SessionStore `detach()` (emits `session/disposed`) |
| Remove session logs | `ctx.sessionPersistence.stat()` location + recursive directory removal |
| Remove derived cache | `~/.dsh/storages/session_projcache/sessions/<id>.json` |
| Clear archive and workspace accounting | `registry.unarchiveSession()`, `unpinSession()`, `Workspace.detachSession()` |
| Verify removal | re-run `sessionPersistence.stat()` and rescan the session directories |

Deletion runs serially and reports a result per id, so one failure never aborts the rest of the batch. The pipeline follows the proven approach of [fountunt/dsh-session-cleaner](https://github.com/fountunt/dsh-session-cleaner) (MIT) and [DDDDMUC/dsh-delete-session](https://github.com/DDDDMUC/dsh-delete-session) (MIT).

## Security and privacy

- No network calls, no telemetry, no session content reading; only host-provided metadata and paths.
- Same-origin only: `Host` must be loopback, and `Origin` must be absent (curl/CLI), same-origin, or the Desktop `dsh-app://app` origin; everything else gets 403.
- 1 MiB body limit, at most 100 session ids per call, ids must match `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`.
- Unarchived conversations are never deleted: no UI entry, and the host re-checks the archive set and answers `not-archived`.
- The repository and release artifacts contain no personal paths, secrets, or local session data.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| No delete entry in the UI | Run `dsh --profile <profile> --dump-config` and look for the `archived-delete` layer; make sure the profile is `desktop` or `web`, then restart |
| `health` returns 404 | The host half is not enabled: check `dsh.profile.bundles` and `node_modules/dsh-archived-delete` |
| `not-archived` on delete | The conversation is not archived (or another window changed it); refresh and retry |
| `session-running` on delete | Stop the running turn first |
| `files-busy` on delete | The host still has the session open; close the tab or restart DSH |
| pnpm blocks a build during install | This package has no `prepare` script; if it still happens you may be installing a fork that added one |

## Releasing

```sh
npm run verify                  # syntax check + offline tests
npm pack                        # produces dsh-archived-delete-<version>.tgz
git tag -a v<version> -m "dsh-archived-delete <version>" && git push origin v<version>
scripts/publish-release.sh      # creates the release and uploads the tgz; safe to re-run
```

`scripts/publish-release.sh` reads the GitHub token from the Windows credential store (it is never printed), creates the release for the version in `package.json`, and takes the release body from this repository's `CHANGELOG.md` section. An existing release or asset is reused, so a re-run only fills in what is missing.

## Development

```text
dsh-archived-delete/
├── package.json          # dsh.bundle / dsh.client / engines.dsh declarations
├── cordis.patch.yml      # bundle patch: inserts the archived-delete row
├── lib/index.js          # host half: three JSON routes + deletion pipeline
├── client.js             # browser half: row actions, menu items, manager and confirm dialog
├── test/                 # offline tests (deletion pipeline + manifest contract)
└── .github/workflows/    # CI: node --check + node:test
```

```sh
npm run check   # syntax check
npm test        # offline tests using a temporary DSH_HOME, never real sessions
npm run verify  # both
```

For development, install with `dsh plugin --profile desktop add ./dsh-archived-delete`. DSH Desktop enables HMR by default: the host half hot-reloads on save, the client half after a page refresh.

## License

[MIT](./LICENSE)
