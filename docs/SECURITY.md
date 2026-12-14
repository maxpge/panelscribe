# Security rules of the desktop application

This document gives the security rules of the Tauri shell and the Rust backend.
It applies from milestone M0.

## 1. Threat

A project often comes from a co-author, for example through Dropbox or email.
A project can contain harmful Markdown, HTML or SVG.

The application obeys these rules:

1. Text and images from a project never run as script.
2. The frontend (the WebView) cannot read or write files directly.
3. Only the Rust backend reads files, and only inside a project folder that the user selected.
4. Only the Rust backend starts programs. It starts only the pinned sidecars, with fixed argument lists.

If a harmful script runs in the WebView, rules 2 to 4 limit the damage.

## 2. Content Security Policy (CSP)

### 2.1 Production policy

Tauri and the browser preview server use this exact policy:

```text
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' asset: http://asset.localhost data: blob:; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; frame-src 'none'
```

The policy is in these locations:

- `apps/desktop/src-tauri/tauri.conf.json` (`app.security.csp`). Tauri uses this copy.
- `apps/desktop/csp.ts` (`PRODUCTION_CSP`). The browser preview server (`vite preview`) sends this copy as a header.

If you change the policy, change it in all locations at the same time.
The unit test `apps/desktop/test/security.test.ts` makes sure that the two copies agree.

| Directive | Value | Reason |
|---|---|---|
| `default-src` | `'self'` | Load all other content only from the application. |
| `script-src` | `'self'` | Run only the script files of the application. Inline script does not run. `eval` does not run. |
| `style-src` | `'self'` | Use only the style files of the application. |
| `img-src` | `'self' asset: http://asset.localhost data: blob:` | Show figure files through the Tauri asset protocol (from M4), and images from memory. |
| `font-src` | `'self' data:` | Use the fonts of the application. |
| `connect-src` | `'self' ipc: http://ipc.localhost` | Permit the Tauri IPC only. `http://ipc.localhost` is the IPC address on Windows. The frontend has no other network access. |
| `object-src` | `'none'` | Block plug-in content. |
| `base-uri` | `'none'` | Block a `<base>` element that changes the address of relative links. |
| `form-action` | `'none'` | Block form submission to an address. |
| `frame-ancestors` | `'none'` | Block the application inside a frame. |
| `frame-src` | `'none'` | Block frames in the application. |

At build time, Tauri adds the hashes of the script and style elements in the built `index.html` to `script-src` and `style-src`.
Thus only scripts and styles from the build can run.
A script that the page makes at run time does not run. An inline event handler (for example `onerror`) does not run.
Keep `dangerousDisableAssetCspModification` at `false`.

### 2.2 Development policy

`app.security.devCsp` applies only to debug builds. It adds the Vite development server (`http://localhost:5173` and `ws://localhost:5173`).
It also permits inline scripts and inline styles, because Vite and React Refresh use them during development.
Do not use this policy for a release.

On desktop platforms, Tauri loads the Vite development server directly. Tauri does not add `devCsp` to these pages.
If you must have a policy during development, configure the Vite server to send it.

### 2.3 Other WebView settings

| Setting | Value | Reason |
|---|---|---|
| `app.withGlobalTauri` | `false` | The page gets no global `window.__TAURI__` object. The frontend imports `@tauri-apps/api`. |
| `app.security.assetProtocol.enable` | `false` | M0 shows no figure files. M4 turns on the asset protocol with a scope for figure files. |
| `app.security.freezePrototype` | `false` | A frozen `Object.prototype` can stop libraries. We can examine this option again in M3. |

## 3. Capabilities

A capability gives permissions to a window. The file is `apps/desktop/src-tauri/capabilities/default.json`.
It applies only to the window `main` and only to the local application content.

| Permission | Command | Reason |
|---|---|---|
| `allow-get-app-info` | `get_app_info` | Show the application version and the status of the sidecars. |
| `allow-select-project-folder` | `select_project_folder` | Open a project. Rust shows the folder dialog. |
| `allow-read-project-file` | `read_project_file` | Read one UTF-8 text file in a project folder that the user selected. |

The frontend has no other permission. It has no `core:` permission, so it cannot change windows, listen to events or read paths.
Add a permission only if a feature needs it. Give the reason in this table.

`apps/desktop/src-tauri/build.rs` makes an app manifest. Thus each IPC command needs a permission.
A new command is not available to the frontend until a capability contains its `allow-` permission.
The files in `apps/desktop/src-tauri/permissions/autogenerated/` come from the build. Do not edit them.

### 3.1 Why the frontend has no fs, shell or dialog permission

| Plugin | Status | Reason |
|---|---|---|
| fs | Not registered. No permission. | With fs access, a harmful script could read or write all files of the user. All file access is in Rust, with the path rules of Section 5. |
| shell | Not a dependency. No permission. | With shell access, a harmful script could start any program. Only Rust starts the sidecars (Section 6). |
| dialog | Registered for Rust only. No permission. | Rust shows the folder dialog in `select_project_folder`. A dialog that the frontend opens could make the user select a sensitive folder. |
| single-instance | Registered. It has no frontend commands. | A second start of the application shows the first window. |
| window-state | Registered for Rust only. No permission. | Rust keeps the size and position of the window. |
| updater | Not in M0. | M9 adds it with mandatory signatures. |

The dialog plugin needs the `tauri-plugin-fs` crate as a Rust library. The application does not register the fs plugin.

The IPC tests in `apps/desktop/src-tauri/src/ipc_tests.rs` use the real capability file.
They make sure that the frontend cannot call dialog, fs, shell, window-state, window or event commands.

## 4. Project roots

`read_project_file` gets the project root from the frontend. The backend does not trust this value.

1. `select_project_folder` adds the folder that the user selected to a list in memory.
2. `read_project_file` reads files only in a root from this list. For a different root, the error code is `path.outside_project`.
3. The list is empty when the application starts. After a restart, the user selects the folder again. M1 adds a stored list of known projects.

## 5. Path rules

All file access from the frontend goes through `resolve_in_project` in `crates/backend/src/paths.rs`.
The function refuses these paths with the error code `path.outside_project`:

- An absolute path, for example `/etc/passwd` or `\temp\x`.
- A Windows drive prefix, for example `C:\x` or `C:x`.
- A Windows UNC or device path, for example `\\server\share\x` or `\\?\C:\x`.
- A `..` part that goes above the project root.
- A symbolic link that points outside the project root. The function canonicalizes the path and compares it with the canonical root.
- A symbolic link whose target does not exist. The function cannot examine the target.

Both `/` and `\` are separators on all platforms. Thus a project gives the same result on all platforms.

Limit: another process can change a symbolic link after the check and before the file access.
The attacker must have write access to the project folder at that time.

IDs of figures, panels and other items obey the ID rule in `crates/backend/src/ids.rs`.
The rule refuses the names that Windows reserves (`con`, `prn`, `aux`, `nul`, `com1` to `com9`, `lpt1` to `lpt9`).

### 5.1 Error messages

An error that crosses the IPC border has a code, a key in the ui-text catalog and parameters.
The UI shows the text from the catalog. Rust sends no text that the UI shows.

## 6. Sidecar rules

The sidecars are pandoc and Typst. `sidecars.json` gives the pinned versions.

1. Only the Rust backend starts a sidecar. The frontend cannot start a program.
2. Each start uses a fixed argument list. The backend never uses a shell.
3. Standard input is empty. The backend reads a limited quantity of output.
4. Each start has a timeout. For `--version`, the timeout is 5 seconds. After the timeout, the backend stops the program.
5. The backend looks for the sidecars only in the folder of the application executable. It does not search `PATH`. It accepts only the file names with the prefix `panelscribe-`, for example `panelscribe-pandoc`. Thus it does not use a system pandoc, also in `/usr/bin`.
6. On Windows, the backend starts a sidecar with no console window.
7. CI downloads the pinned sidecars and checks the SHA-256 values in `sidecars.json`.

Tauri copies each `externalBin` file into the folder of the executable, without the target triple in the name: `panelscribe-pandoc` and `panelscribe-typst`.
The source files are `apps/desktop/src-tauri/binaries/panelscribe-<name>-<target triple>[.exe]`. Git does not keep these files.

The `.deb` and `.rpm` packages put the executable and the sidecars in `/usr/bin`.
The prefix `panelscribe-` prevents a conflict with the `pandoc` package of the distribution.
It also makes sure that the installation does not replace the `pandoc` or `typst` of the user on `PATH`.

## 7. File writes

`atomic_write` in `crates/backend/src/atomic.rs` writes each file atomically:

1. Write to a temporary file in the same folder. The name starts with `.panelscribe-tmp-`.
2. Flush the temporary file to the disk.
3. Rename the temporary file to the target name. On Windows, try again with a delay if another program holds the file.
4. On Unix, flush the folder to the disk.

A reader sees the old file or the new file. A reader never sees a half-written file.
If the target is a symbolic link, the write replaces the link. It does not write to the target of the link.
