# IPC contract (M0)

The frontend calls the Rust backend only through these Tauri commands.
The TypeScript side is `PlatformAdapter` in `packages/core/src/platform/adapter.ts`.
Keep both files in agreement.

All names on the IPC border use camelCase in JSON.

| Command | Arguments (JSON) | Result (JSON) | Errors |
|---|---|---|---|
| `get_app_info` | none | `AppInfo` | none |
| `select_project_folder` | none | `string` or `null` | none |
| `read_project_file` | `{ "projectRoot": string, "relativePath": string }` | `string` | `AdapterError` |

## AppInfo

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

## AdapterError

```json
{ "code": "path.outside_project", "messageKey": "error.path_outside_project", "params": { "path": "../x" } }
```

Error codes in M0:

| Code | Meaning |
|---|---|
| `path.outside_project` | The relative path goes outside the project root (for example `..`, an absolute path, or a symbolic link to a location outside). |
| `path.not_found` | The file does not exist. |
| `path.not_utf8` | The file is not valid UTF-8 text. |
| `io.failed` | A different input or output error. |

The `messageKey` must exist in the ui-text catalog (`packages/core/src/ui-text/en/*.json`).

## Rules

- The frontend has no access to the Tauri fs plugin and no access to the shell plugin.
- The Rust backend starts sidecars only with fixed argument lists.
- The folder dialog runs in Rust (`select_project_folder`). The frontend has no dialog permission.
