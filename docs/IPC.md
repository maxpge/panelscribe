# IPC contract (M1)

The frontend calls the Rust backend only through these Tauri commands.
The TypeScript side is `PlatformAdapter` in `packages/core/src/platform/adapter.ts`.
Keep both files in agreement. [`M1-DESIGN.md`](M1-DESIGN.md) gives the behaviour behind each command.

All names on the IPC border use camelCase in JSON. Enumeration values use the exact spelling of this document.

## 1. General rules

- A relative path uses `/` or `\` as separators. The backend gives paths back with `/` only.
- All times are ISO 8601 UTC texts with milliseconds, for example `2026-12-14T09:30:00.123Z`.
- A content hash is the SHA-256 hash of the file bytes: 64 lowercase hexadecimal digits.
- An error is an `AdapterError` object (Section 9). Each command can also give `io.failed` with the key `error.io_failed`.
- On Windows, each command refuses a relative path with a part that contains a character from `<>:"|?*` or a control character. The error is `path.invalid_name` with the key `error.name_invalid_character`. The rules for reserved and hidden names come first in each command: for example, `.vscode/a:b.md` gives `path.reserved`. Linux and macOS accept such an existing name and refuse only a new one.
- The session commands take a `sessionId` from `open_project`. A closed or unknown ID gives `session.not_found`.
- Each command does its blocking work on a blocking thread. The window does not stop.

### 1.1 Reserved paths

The frontend commands refuse these paths with the code `path.reserved`:

- Each path with a part `.git`, at all levels (key `error.path_reserved`). The application never reads or writes your own `.git` folder.
- Each path in the folder `.panelscribe` at the project root (key `error.path_reserved`). Only the backend changes this folder.
- Each path with a different part that starts with a dot (key `error.path_hidden`). The project format has no hidden files. Other programs run some hidden files, for example `.vscode/tasks.json` or `.envrc`.

The comparison ignores the case of the letters, because macOS and Windows ignore it by default.
Before the comparison, the backend removes the dots and the spaces at the end of each part, because Windows ignores them (`.git.` is `.git`).
The rules also refuse the Windows short names `git~<digits>` (at all levels) and `panels~<digits>` (first part).
Then the backend applies the same rules to the canonical path. Thus a symbolic link or a junction in the project, for example `notes` to `.git`, does not go around the rules.
The rules apply to `read_project_file`, `list_project_dir`, `read_project_text`, `write_project_file`, `record_edit`, `create_project_folder` and `delete_to_trash`.
A list of the project root shows the names `.git`, `.panelscribe` and the other hidden names. It does not show their content.
`M1-DESIGN.md`, Section 7.5, gives the full procedure.

The backend also checks the form of each ID argument before it uses it. A snapshot ID and a trash entry ID must agree with the ID pattern of `docs/FORMAT.md`, Section 12. An edit ID has 16 lowercase hexadecimal digits.
An ID with a different form gives the "not found" error of the command, for example `history.not_found`.

### 1.2 Permitted roots

`read_project_file`, `list_project_dir` and `open_project` accept a root only in these two cases:

1. The user selected the root with `select_project_folder` in this session.
2. The root is in the list of recent projects (`list_recent_projects`).

For a different root, the error is `path.outside_project` with the key `error.root_not_selected` and `params.path` (the root).
`open_project` adds the root to the list of selected roots for this session.

## 2. Application commands (from M0)

| Command | Arguments (JSON) | Result (JSON) | Errors |
|---|---|---|---|
| `get_app_info` | none | `AppInfo` | none |
| `select_project_folder` | none | `string` or `null` | `io.failed` |
| `read_project_file` | `{ "projectRoot": string, "relativePath": string }` | `string` | `path.*`, `io.failed` |
| `list_project_dir` | `{ "projectRoot": string, "relativePath": string }` | `string[]` or `null` | `path.*`, `io.failed` |

`select_project_folder` gives `null` if the user cancels the dialog.
It gives the error `io.failed` if the dialog fails (message key `error.dialog_failed`, no parameters).
It gives the error `io.failed` if the selected path is not valid Unicode (message key `error.path_not_unicode`).
JSON cannot hold a path that is not valid Unicode.

`read_project_file` reads only regular files of 64 MiB or less.
For a folder or a special file, for example a FIFO, the error is `io.failed` with the message key `error.not_a_file`.
For a larger file, the error is `io.failed` with the message key `error.file_too_large` and `params.limit` (64).

`list_project_dir` is new in M1. It gives the names of the files and folders in a folder, with no path.
Use `""` for the project root. The names are in the order of UTF-16 code units, as `Array.prototype.sort()` gives them.
The result is `null` if the path does not exist or is not a folder.
The list does not contain names that are not valid Unicode.
A folder with more than 20,000 names gives `io.failed` with the key `error.folder_too_large` and `params.limit` (20000).

### 2.1 AppInfo

```json
{
  "name": "Panelscribe",
  "version": "0.0.0",
  "platform": "linux",
  "sidecars": [
    { "name": "pandoc", "pinnedVersion": "3.14", "foundVersion": "3.14" },
    { "name": "typst", "pinnedVersion": "0.15.1", "foundVersion": null }
  ]
}
```

`platform` is one of `macos`, `windows`, `linux`. The mock adapter gives `browser`.

## 3. Session commands

| Command | Arguments (JSON) | Result (JSON) |
|---|---|---|
| `open_project` | `{ "projectRoot": string }` | `SessionInfo` |
| `close_project` | `{ "sessionId": string }` | `null` |
| `list_recent_projects` | none | `RecentProject[]` |
| `forget_recent_project` | `{ "projectRoot": string }` | `null` |
| `assign_new_project_id` | `{ "sessionId": string }` | `SessionInfo` |

`open_project` gives the error `project.file_missing` with the key `validate.project_file_missing` if the folder has no `panelscribe.yaml`.
For a root that does not exist, the error is `path.not_found`.
A second `open_project` for the same canonical root gives the same session. It does not open a second session.

`close_project` makes a final automatic snapshot if the project changed after the newest snapshot. Then it stops the watcher and ends all subscriptions of the session.

`forget_recent_project` removes the entry. It does not change the folder. It also removes the root from the list of selected roots.

`assign_new_project_id` is for a copy of a project folder (`projectIdSharedWith` is not `null`). It writes a new random UUID to the line `project_id:` of `panelscribe.yaml`. All other bytes of the file stay the same. It moves the pending edits of the recovery log to the new ID. Then it closes the session and opens the project again. The result is the new session.
If `projectIdSharedWith` is `null`, the error is `project.id_not_editable` with the key `error.project_id_not_shared`. A new ID moves the folder away from its recovery log, its settings and a history store in `app_data`.
If the file has no single line `project_id: <UUID>` at the start of a line, the error is `project.id_not_editable`.
A read-only session gives `project.read_only`. This also applies to the reason `locked_by_other_process`, because the other process uses the recovery log of the project.

```json
{
  "sessionId": "c1f0a2b3d4e5f60718293a4b5c6d7e8f",
  "root": "/home/ada/papers/x-growth-paper",
  "projectId": "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b",
  "formatVersion": 1,
  "supportedFormatVersion": 1,
  "access": "read_write",
  "readOnlyReason": null,
  "cloud": { "provider": "dropbox", "syncRoot": "/home/ada/Dropbox" },
  "history": {
    "location": "app_data",
    "locationDecided": false,
    "path": "/home/ada/.local/share/app.panelscribe.desktop/projects/3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b/history",
    "damagedStoreMovedTo": null
  },
  "caseSensitive": true,
  "recoveredEditCount": 0,
  "interruptedChange": null,
  "conflictCopies": [],
  "projectIdSharedWith": null
}
```

| Field | Values |
|---|---|
| `access` | `read_write`, `read_only` |
| `readOnlyReason` | `null`, `format_too_new`, `format_needs_migration`, `project_file_invalid`, `locked_by_other_process` |
| `cloud.provider` | `dropbox`, `onedrive`, `google_drive`, `icloud_drive`, `box`, `nextcloud`, `syncthing`, `other` |
| `history.location` | `project`, `app_data` |
| `history` | `null` if `readOnlyReason` is `project_file_invalid` or `locked_by_other_process` |

```json
{
  "root": "/home/ada/papers/x-growth-paper",
  "projectId": "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b",
  "title": "X drives tumour growth in mice",
  "lastOpenedAt": "2026-12-14T09:30:00.123Z",
  "exists": true
}
```

The list of recent projects has a maximum of 10 entries, newest first.

## 4. File commands

| Command | Arguments (JSON) | Result (JSON) |
|---|---|---|
| `read_project_text` | `{ "sessionId", "relativePath" }` | `{ "text": string, "contentHash": string }` |
| `write_project_file` | `{ "sessionId", "relativePath", "text": string, "condition": WriteCondition }` | `{ "contentHash": string }` |
| `record_edit` | `{ "sessionId", "relativePath", "text": string, "baseHash": string or null }` | `null` |
| `create_project_folder` | `{ "sessionId", "relativePath" }` | `null` |

`WriteCondition` is one of these objects:

```json
{ "kind": "absent" }
{ "kind": "hash", "hash": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08" }
{ "kind": "any" }
```

`write_project_file` rules:

- The text has a maximum of 64 MiB in UTF-8.
- The parent folder must exist. If it does not exist, the error is `path.not_found` with the parent path.
- A new file name must agree with the Windows name rules (`docs/M1-DESIGN.md`, Section 10). The error keys are in Section 9.2.
- The backend checks the condition immediately before the write. If the condition is false, the error is `file.conflict` with the key `error.file_conflict`.
- The write is atomic (`docs/SECURITY.md`, Section 7). Then the backend adds a `saved` record to the recovery log.
- A read-only session gives `project.read_only`.

`record_edit` adds an edit record to the recovery log and flushes it to the disk. The file does not change.
The editor calls it at most one time in 500 ms for each file while the file has changes that the user did not save.

`create_project_folder` makes each part of the path that does not exist. Each new part must be a valid ID (`docs/FORMAT.md`, Section 3).
For a part that is not a valid ID, the error is `id.invalid` with the key `id.problem.<reason>` and `params.id`.
If the last part exists, the error is `path.exists`. On a file system that ignores case, the check ignores case.

## 5. Trash commands

| Command | Arguments (JSON) | Result (JSON) |
|---|---|---|
| `delete_to_trash` | `{ "sessionId", "relativePath" }` | `TrashEntry` |
| `list_trash` | `{ "sessionId" }` | `TrashEntry[]` (newest first) |
| `restore_from_trash` | `{ "sessionId", "entryId" }` | `{ "restoredPath": string }` |

```json
{
  "entryId": "20261214-093000-123-a1b2c3d4",
  "originalPath": "figures/growth",
  "kind": "folder",
  "deletedAt": "2026-12-14T09:30:00.123Z",
  "reason": "delete",
  "fileCount": 3,
  "size": 123456
}
```

`reason` is `delete` or `restore`. A snapshot restore moves files that the snapshot does not contain to the trash with the reason `restore`.
`delete_to_trash` of the project root (`""`) gives `path.reserved`.
`restore_from_trash` gives `path.exists` if the original path is not free, and `trash.not_found` for an unknown entry.

## 6. History commands

| Command | Arguments (JSON) | Result (JSON) |
|---|---|---|
| `take_snapshot` | `{ "sessionId", "kind": "auto" or "before-export" }` | `SnapshotResult` |
| `save_milestone` | `{ "sessionId", "name": string }` | `SnapshotResult` |
| `list_snapshots` | `{ "sessionId" }` | `SnapshotInfo[]` (newest first) |
| `restore_snapshot` | `{ "sessionId", "snapshotId" }` | `RestoreResult` |
| `get_history_size` | `{ "sessionId" }` | `HistorySize` |
| `set_history_location` | `{ "sessionId", "location": "project" or "app_data" }` | `HistoryInfo` |

The snapshot kinds are `auto`, `milestone`, `before-export`, `before-import`, `before-migration`, `before-bulk-rewrite` and `before-restore`.

```json
{
  "snapshot": {
    "snapshotId": "20261214-093000-123-a1b2c3d4",
    "kind": "milestone",
    "name": "Sent to PI",
    "createdAt": "2026-12-14T09:30:00.123Z",
    "fileCount": 21,
    "linkedFileCount": 1
  },
  "created": true,
  "largeFiles": [{ "path": "data/raw.h5", "size": 73400320, "stored": true }],
  "linkedFilesNotStored": [
    {
      "declaredIn": "figures/growth/figure.yaml",
      "field": "source_data",
      "link": "../../../analysis/out/raw.h5",
      "reason": "too_large"
    }
  ],
  "skippedFiles": [{ "path": "data/archive.zip", "reason": "not_downloaded" }]
}
```

`created` is `false` if the project did not change after the newest snapshot. Then `snapshot` is the newest snapshot.
`save_milestone` always makes a new snapshot.
`field` is `file`, `source_data` or `source.script`.
`linkedFilesNotStored[].reason` is `missing`, `not_a_file`, `not_permitted`, `too_large`, `read_failed` or `outside_sync_root`.
`outside_sync_root` is for a linked file outside the project folder. It applies if the project is in a cloud folder and the history store is in the project folder. The sync program would send the file to each person who shares the folder. The name of the value stays for compatibility.
`skippedFiles` is the list of files in the project folder that the snapshot does not contain. It is empty if `created` is `false`.
`skippedFiles[].reason` is `symbolic_link`, `special_file`, `name_not_unicode`, `read_failed` or `not_downloaded`. `not_downloaded` is for a file that a sync program keeps only in the cloud.

A milestone name has 1 to 100 characters after the backend removes the spaces at the start and at the end.
It must not contain a line break or a control character.

```json
{
  "restoredSnapshotId": "20261210-170000-000-0badf00d",
  "beforeRestoreSnapshotId": "20261214-093500-456-c0ffee00",
  "writtenFileCount": 4,
  "movedToTrash": ["results/new-result.md"],
  "linkedFiles": [
    {
      "declaredIn": "figures/growth/figure.yaml",
      "field": "file",
      "link": "../../../analysis/out/fig2.png",
      "restoredPath": ".panelscribe/restored/20261214-093501-000-77aa88bb/0-fig2.png",
      "absolutePath": "/home/ada/papers/x-growth-paper/.panelscribe/restored/20261214-093501-000-77aa88bb/0-fig2.png"
    }
  ],
  "notRestored": [{ "path": "data/raw.h5", "reason": "hash_only" }]
}
```

`notRestored[].reason` is `hash_only`, `case_collision` or `name_not_permitted`.
The restore never writes to the path of a linked file outside the project folder.
`restoredPath` is `null` if the project is in a cloud folder. Then the backend writes the old linked files to `<appdata>/projects/<projectId>/restored/<restoreId>/`, outside the project folder, and `absolutePath` gives that location (FORMAT.md, Section 12.5).
Possibly the snapshot from before the restore does not contain the content of a current file. Then the restore moves that file to the trash before it writes the path. Examples are a file with only a hash, a skipped file, a symbolic link and a cloud placeholder.

```json
{
  "bytes": 18874368,
  "objectCount": 412,
  "snapshotCount": 37,
  "milestoneCount": 2,
  "location": "project",
  "path": "/home/ada/papers/x-growth-paper/.panelscribe/history"
}
```

## 7. Recovery and change commands

| Command | Arguments (JSON) | Result (JSON) |
|---|---|---|
| `get_recovery_state` | `{ "sessionId" }` | `RecoveryState` |
| `keep_recovered_edits` | `{ "sessionId", "editIds": string[] }` | `{ "written": string[], "beforeSnapshotId": string or null }` |
| `discard_recovered_edits` | `{ "sessionId", "editIds": string[] }` | `null` |
| `dismiss_interrupted_change` | `{ "sessionId" }` | `null` |
| `begin_bulk_change` | `{ "sessionId", "kind": "migration" or "bulk-rewrite" or "import" }` | `{ "kind": string, "snapshot": SnapshotInfo }` |
| `end_bulk_change` | `{ "sessionId" }` | `SessionInfo` |

```json
{
  "edits": [
    {
      "editId": "5c2a9e01f3b74d6a",
      "path": "sections/introduction.md",
      "recordedAt": "2026-12-14T09:29:58.004Z",
      "baseHash": "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
      "diskHash": "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
      "size": 4210,
      "preview": "Tumours need X to grow. We show that ..."
    }
  ],
  "interruptedChange": {
    "kind": "restore",
    "startedAt": "2026-12-14T09:20:00.000Z",
    "snapshotId": "20261214-092000-000-12ab34cd"
  }
}
```

`interruptedChange.kind` is `migration`, `bulk-rewrite`, `import` or `restore`.
An unknown edit ID gives `recovery.not_found`.

`begin_bulk_change` makes a snapshot of the kind `before-migration`, `before-bulk-rewrite` or `before-import`. Then it writes a change record.
If a change is active, the error is `bulk.active`. `end_bulk_change` with no active change gives `bulk.not_active`.
In a session with the read-only reason `format_needs_migration`, the file commands can write only between `begin_bulk_change` with the kind `migration` and `end_bulk_change`.
The history commands `take_snapshot`, `save_milestone` and `restore_snapshot` are possible in such a session. Thus the user can restore the snapshot from before a format change.
`end_bulk_change` reads `panelscribe.yaml` again and calculates the access again.

## 8. Events

| Command | Arguments (JSON) | Result (JSON) |
|---|---|---|
| `subscribe_project_events` | `{ "sessionId", "onEvent": Channel }` | `{ "subscriptionId": string }` |
| `unsubscribe_project_events` | `{ "sessionId", "subscriptionId" }` | `null` |

The backend sends events through a Tauri channel (`tauri::ipc::Channel`), not through a global Tauri event.
The frontend makes the channel with `new Channel()` from `@tauri-apps/api/core` and gives it as the argument `onEvent`.
Thus the frontend needs no `core:event` permission. The channel receives each event in send order.
A session can have more than one subscription. `close_project` ends all subscriptions of the session.

```json
{
  "type": "filesChanged",
  "sessionId": "c1f0a2b3d4e5f60718293a4b5c6d7e8f",
  "changes": [
    {
      "path": "results/growth.md",
      "change": "modified",
      "kind": "file",
      "contentHash": "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae"
    }
  ]
}
```

| `type` | Other fields | Meaning |
|---|---|---|
| `filesChanged` | `changes` | A different program changed files. The backend does not send its own writes. |
| `rescan` | none | The watcher lost events. Load all project data again. |
| `conflictCopies` | `copies` | The full list of conflict copies changed. |
| `historyChanged` | `reason`: `snapshot`, `retention` or `location` | The list of snapshots or the history location changed. |
| `watcherFailed` | `error` (an `AdapterError`) | The watcher stopped. |

`change` is `created`, `modified` or `removed`. `kind` is `file` or `folder`.
`contentHash` is `null` for a folder, for a removed file and for a file larger than 64 MiB.
It is also `null` for a file that a sync program keeps only in the cloud. It is also `null` for a file that a different program holds after all retries.
The backend sends a rename as `removed` for the old path and `created` for the new path.

```json
{
  "path": "results/growth (Ada's conflicted copy 2026-12-14).md",
  "originalPath": "results/growth.md",
  "pattern": "dropbox_conflicted_copy",
  "provider": "dropbox"
}
```

`pattern` is one of `dropbox_conflicted_copy`, `dropbox_case_conflict`, `dropbox_unicode_conflict`, `nextcloud_conflicted_copy`, `owncloud_conflict`, `syncthing_conflict`, `onedrive_computer_name`, `google_drive_conflict`, `google_drive_numbered`, `icloud_numbered`.

## 9. AdapterError

```json
{ "code": "path.outside_project", "messageKey": "error.path_outside_project", "params": { "path": "../x" } }
```

The `messageKey` must exist in the ui-text catalog (`packages/core/src/ui-text/en/*.json`).
Each placeholder in the message must have a value in `params`.
The frontend uses the code for decisions and the message key for the text. A new message key does not change the code.

### 9.1 Error codes

| Code | Meaning |
|---|---|
| `path.outside_project` | The relative path goes outside the project root (for example `..`, an absolute path, or a symbolic link to a location outside). |
| `path.not_found` | The file or the folder does not exist. |
| `path.not_utf8` | The file is not valid UTF-8 text. |
| `path.reserved` | The path is in `.panelscribe/`, contains a `.git` part or contains a hidden part (Section 1.1). New in M1. |
| `path.exists` | The target path is not free. New in M1. |
| `path.invalid_name` | A part of the path does not agree with the Windows name rules. New in M1. |
| `id.invalid` | A new folder name is not a valid ID. New in M1. |
| `file.conflict` | The condition of `write_project_file` is false. New in M1. |
| `io.failed` | A different input or output error. |
| `io.locked` | A different program holds the file, also after all retries. New in M1. |
| `io.disk_full` | The disk has no free space. New in M1. |
| `session.not_found` | The session ID is unknown or closed. New in M1. |
| `project.file_missing` | The folder has no `panelscribe.yaml`. New in M1. |
| `project.read_only` | The session is read-only. New in M1. |
| `project.id_not_editable` | The backend cannot find the `project_id` line in `panelscribe.yaml`, or no other folder has the same `project_id`. New in M1. |
| `history.not_found` | The snapshot ID is unknown. New in M1. |
| `history.damaged` | The history store cannot open or read an object. New in M1. |
| `history.busy` | A different operation of the session used the history store for more than 30 s. New in M1. |
| `history.object_missing` | A snapshot refers to an object that the store does not contain. New in M1. |
| `history.name_invalid` | The milestone name is not valid. New in M1. |
| `trash.not_found` | The trash entry ID is unknown. New in M1. |
| `recovery.not_found` | The edit ID is unknown. New in M1. |
| `bulk.active` | A change of many files is active. New in M1. |
| `bulk.not_active` | No change of many files is active. New in M1. |
| `watcher.failed` | The watcher cannot start or stopped. New in M1. |
| `app.not_implemented` | Only the M1 adapter stubs use this code. New in M1. |

### 9.2 Message keys

| Code | Message key | Params | Use |
|---|---|---|---|
| `path.outside_project` | `error.path_outside_project` | `path` | The default key of the code. |
| `path.outside_project` | `error.root_not_selected` | `path` (the root) | A root that is not a permitted root (Section 1.2). |
| `path.not_found` | `error.path_not_found` | `path` | The default key of the code. |
| `path.not_utf8` | `error.path_not_utf8` | `path` | The default key of the code. |
| `path.reserved` | `error.path_reserved` | `path` | The default key of the code. |
| `path.reserved` | `error.path_hidden` | `path` | A part of the path starts with a dot (Section 1.1). |
| `path.exists` | `error.path_exists` | `path` | The default key of the code. |
| `path.invalid_name` | `error.name_windows_reserved` | `path`, `name` | A Windows device name, for example `con` or `nul.txt`. |
| `path.invalid_name` | `error.name_invalid_character` | `path`, `name`, `character` | A character from `<>:"/\|?*` or a control character. |
| `path.invalid_name` | `error.name_trailing_dot_or_space` | `path`, `name` | The name ends with a dot or a space. |
| `path.invalid_name` | `error.name_too_long` | `path`, `name`, `limit` (255) | A name with more than 255 UTF-16 code units. |
| `path.invalid_name` | `error.path_too_long` | `path`, `limit` (200) | A relative path with more than 200 UTF-16 code units. |
| `id.invalid` | `id.problem.<reason>` | `id` | The reasons of `docs/FORMAT.md`, Section 3. |
| `file.conflict` | `error.file_conflict` | `path` | The default key of the code. |
| `io.failed` | `error.io_failed` | `path` | The default key of the code. |
| `io.failed` | `error.dialog_failed` | none | The folder dialog did not open or did not give a path. |
| `io.failed` | `error.path_not_unicode` | `path` | The selected folder path is not valid Unicode. |
| `io.failed` | `error.not_a_file` | `path` | The path is a folder or a special file. |
| `io.failed` | `error.file_too_large` | `path`, `limit` | The file is larger than `limit` MiB. |
| `io.failed` | `error.folder_too_large` | `path`, `limit` | The folder has more than `limit` names. |
| `io.locked` | `error.file_locked` | `path` | The default key of the code. |
| `io.disk_full` | `error.disk_full` | `path` | The default key of the code. |
| `session.not_found` | `error.session_not_found` | none | The default key of the code. |
| `project.file_missing` | `validate.project_file_missing` | none | The default key of the code. |
| `project.read_only` | `error.project_read_only_format_too_new` | `found`, `supported` | The reason `format_too_new`. |
| `project.read_only` | `error.project_read_only_needs_migration` | `found`, `supported` | The reason `format_needs_migration`. |
| `project.read_only` | `error.project_read_only_file_invalid` | none | The reason `project_file_invalid`. |
| `project.read_only` | `error.project_read_only_locked` | none | The reason `locked_by_other_process`. |
| `project.id_not_editable` | `error.project_id_not_editable` | none | The default key of the code. |
| `project.id_not_editable` | `error.project_id_not_shared` | none | No other folder has the same `project_id` (Section 3). |
| `history.not_found` | `error.snapshot_not_found` | `snapshotId` | The default key of the code. |
| `history.damaged` | `error.history_damaged` | `path` | The default key of the code. |
| `history.busy` | `error.history_busy` | none | The default key of the code. |
| `history.object_missing` | `error.history_object_missing` | `snapshotId` | The default key of the code. |
| `history.name_invalid` | `error.milestone_name_empty` | none | The name is empty. |
| `history.name_invalid` | `error.milestone_name_too_long` | `limit` (100) | The name is too long. |
| `history.name_invalid` | `error.milestone_name_invalid_character` | none | The name has a line break or a control character. |
| `trash.not_found` | `error.trash_entry_not_found` | `entryId` | The default key of the code. |
| `recovery.not_found` | `error.recovered_edit_not_found` | `editId` | The default key of the code. |
| `bulk.active` | `error.bulk_change_active` | none | The default key of the code. |
| `bulk.not_active` | `error.bulk_change_not_active` | none | The default key of the code. |
| `watcher.failed` | `error.watcher_failed` | none | The default key of the code. |
| `app.not_implemented` | `error.not_implemented` | `operation` | The default key of the code. |

## 10. Rules

- The frontend has no access to the Tauri fs plugin and no access to the shell plugin.
- The frontend has no `core:event` permission. Events come only through the channel of `subscribe_project_events`.
- The Rust backend starts sidecars only with fixed argument lists.
- The folder dialog runs in Rust (`select_project_folder`). The frontend has no dialog permission.
- Each command has its own `allow-<command>` permission in `apps/desktop/src-tauri/capabilities/default.json`.
