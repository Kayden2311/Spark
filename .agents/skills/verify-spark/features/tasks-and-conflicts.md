# Tasks and version conflicts

Tasks on the Kanban board support creation, column moves, and optimistic concurrency so a teammate's newer edit is never silently overwritten (`US-E4`, `US-E5`).

## Sub-features

- `project-create-kanban` sets up a Kanban project (`VB`) in the workspace.
- `task-create` adds a task via quick-add on the first column.
- `task-move` moves the card between columns via the `Move to…` menu and increments `version`.
- `task-conflict-refresh` rejects a stale `If-Match` write with HTTP `412`, refreshes the board, and displays the teammate-updated notice.

## How to get to it (user POV)

- Open `/w/<slug>/projects/new`, select the `Kanban` radio card, fill project name and key, and click `Create project`.
- Use quick-add at the bottom of a column to create a task.
- Click `Move to… (<KEY>-<n>)` on a card and select another column.

## Driving it with verify-spark

Preconditions:

- Workspace with owner and invited teammate (Journeys 1 and 2 run automatically first).
- Run `pnpm verify --lane <n> --journey 3`.

- **Create project.** Select `Kanban`, fill `Project name` and `Project key` (`VB`), click `Create project`. Board region becomes visible.
- **Create task.** Read column names dynamically from `GET /api/v1/projects/<id>/board`. Quick-add `Verify conflict <runId>` in the first column. Confirm card appears and record its `id` and `version`.
- **Move task.** Click `Move to… (VB-1)` and pick the second column. Confirm via board API that `statusId` changed and `version` incremented by 1. Reload owner board so it holds that version cleanly.
- **Block outsider (WSP-5).** From a separate verified outsider account not in the workspace, send `GET /api/v1/issues/<id>` and `PATCH /api/v1/issues/<id>` with `If-Match: "v<version>"`. Assert both return HTTP `404` with `code === "issue_not_found"`.
- **Simulate teammate edit.** From the invitee browser context, send `PATCH /api/v1/issues/<id>` with `If-Match: "v<version>"` moving the card to the final column. Confirm `200` and version increment.
- **Trigger conflict in UI.** On owner's stale board, click `Move to… (VB-1)` and pick the first column. Assert the `PATCH` returns HTTP `412` with `code === "version_mismatch"`, the UI displays `Updated by a teammate — the board was refreshed.`, and the card appears in the teammate's column with the newer version preserved.
- **Proof.** Screenshots `j3-01` through `j3-04` and the `412` API event in `summary.json`.

## Gotchas

- Moving a card triggers a Chromium console error for the expected HTTP `412` response; this is recorded in `consoleErrors` and does not mean a broken journey when the `412` is asserted.
- Column names come from the board API so changes to default column order do not mask real bugs.
- A move inside the same column does not exercise cross-column version conflict semantics.
