# IPC contract (M0)

The frontend calls the Rust backend only through these Tauri commands.
The TypeScript side is `PlatformAdapter` in `packages/core/src/platform/adapter.ts`.
Keep both files in agreement.

All names on the IPC border use camelCase in JSON.

| Command | Arguments (JSON) | Result (JSON) | Errors |
|---|---|---|---|
| `get_app_info` | none | `AppInfo` | none |
| `select_project_folder` | none | `string` or `null` | `AdapterError` (`io.failed` only) |
| `read_project_file` | `{ "projectRoot": string, "relativePath": string }` | `string` | `AdapterError` |

`select_project_folder` gives `null` if the user cancels the dialog.
It gives the error `io.failed` if the dialog fails, or if the selected path is not valid Unicode.
JSON cannot hold a path that is not valid Unicode.

`read_project_file` reads only inside a project root that the user selected with `select_project_folder` in the same session.
For a different root, the error is `path.outside_project` and `params.path` is the `projectRoot` value.
The list of selected roots is empty when the application starts.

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
