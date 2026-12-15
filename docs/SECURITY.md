# Security rules of the desktop application

This document gives the security rules of the Tauri shell and the Rust backend.
It applies from milestone M0. Milestone M1 adds the project store: sessions, writes, the trash, the history store and the recovery log.

## 1. Threat

A project often comes from a co-author, for example through Dropbox or email.
A project can contain harmful Markdown, HTML or SVG.

The application obeys these rules:

1. Text and images from a project never run as script.
2. The frontend (the WebView) cannot read or write files directly.
3. Only the Rust backend reads and writes files, and only inside a permitted project folder (Section 4).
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
| `app.security.freezePrototype` | `true` (from M3) | A key `__proto__` or `constructor` in a JSON or YAML file cannot change `Object.prototype` (prototype pollution). The editor, KaTeX, React and the M1 screens operate with a frozen `Object.prototype` (M3-DESIGN Section 13.2). `apps/desktop/src/freeze.ts`, the first import of `main.tsx`, also freezes `Object.prototype` in the browser build. Thus each e2e test runs with the freeze. |

## 3. Capabilities

A capability gives permissions to a window. The file is `apps/desktop/src-tauri/capabilities/default.json`.
It applies only to the window `main` and only to the local application content.

| Permission | Command | Reason |
|---|---|---|
| `allow-get-app-info` | `get_app_info` | Show the application version and the status of the sidecars. |
| `allow-select-project-folder` | `select_project_folder` | Open a project. Rust shows the folder dialog. |
| `allow-read-project-file` | `read_project_file` | Read one UTF-8 text file in a permitted project folder. |
| `allow-list-project-dir` | `list_project_dir` | List the names in a folder of a permitted project folder. The backend refuses the list of a hidden folder. |
| `allow-open-project` | `open_project` | Open a session for a permitted project folder. |
| `allow-close-project` | `close_project` | Close a session. |
| `allow-list-recent-projects` | `list_recent_projects` | Show the recent projects on the start screen. |
| `allow-forget-recent-project` | `forget_recent_project` | Remove an entry from the recent projects. The folder does not change. |
| `allow-assign-new-project-id` | `assign_new_project_id` | Give a new ID to a copy of a project folder. |
| `allow-read-project-text` | `read_project_text` | Read a text file of the session and its hash. |
| `allow-write-project-file` | `write_project_file` | Save a text file of the session with a condition. |
| `allow-record-edit` | `record_edit` | Keep text that the user did not save in the recovery log. |
| `allow-create-project-folder` | `create_project_folder` | Make a folder with a valid ID in the project. |
| `allow-delete-to-trash` | `delete_to_trash` | Move a file or a folder to the project trash. |
| `allow-list-trash` | `list_trash` | Show the project trash. |
| `allow-restore-from-trash` | `restore_from_trash` | Move an item from the trash back to its path. |
| `allow-take-snapshot` | `take_snapshot` | Take a snapshot of the kind `auto` or `before-export`. |
| `allow-save-milestone` | `save_milestone` | Take a snapshot with a name. |
| `allow-list-snapshots` | `list_snapshots` | Show the history. |
| `allow-restore-snapshot` | `restore_snapshot` | Restore the files of a snapshot. |
| `allow-get-history-size` | `get_history_size` | Show the size of the history store. |
| `allow-set-history-location` | `set_history_location` | Move the history store between the project folder and the application data folder. |
| `allow-get-recovery-state` | `get_recovery_state` | Show the recovered edits after a crash. |
| `allow-keep-recovered-edits` | `keep_recovered_edits` | Write recovered edits to their files. |
| `allow-discard-recovered-edits` | `discard_recovered_edits` | Remove recovered edits. The files do not change. |
| `allow-dismiss-interrupted-change` | `dismiss_interrupted_change` | Remove the marker of an interrupted change. |
| `allow-begin-bulk-change` | `begin_bulk_change` | Start a migration, an import or a change of many files after a snapshot. |
| `allow-end-bulk-change` | `end_bulk_change` | End such a change. |
| `allow-subscribe-project-events` | `subscribe_project_events` | Receive the changes of other programs through a channel. |
| `allow-unsubscribe-project-events` | `unsubscribe_project_events` | End a subscription. |
| `allow-take-snapshot-with-text` | `take_snapshot_with_text` | Before the editor saves or loads a file, keep the text in a snapshot (M3). |
| `allow-check-spelling` | `check_spelling` | Find the unknown words of the open file (M3). The command reads no file. |
| `allow-suggest-spelling` | `suggest_spelling` | Show the suggestions for an unknown word (M3). |
| `allow-read-editor-state` | `read_editor_state` | Open each file at the last place (M3). The file is in the application data folder. |
| `allow-write-editor-state` | `write_editor_state` | Keep the last place and the spelling language (M3). |
| `allow-open-external-link` | `open_external_link` | Open a link of the text with the default program of the system (M3, Section 9.2). The user must confirm the full URL first. |
| `allow-subscribe-app-events` | `subscribe_app_events` | Receive the close request of the window through a channel (M3). |
| `allow-unsubscribe-app-events` | `unsubscribe_app_events` | End this subscription. |
| `allow-confirm-close` | `confirm_close` | Close the window, or keep it open, after the editor saved its files (M3). |

The frontend has no other permission. It has no `core:` permission, so it cannot change windows, listen to events or read paths.
Add a permission only if a feature needs it. Give the reason in this table.

Project events go through a `tauri::ipc::Channel` that the frontend gives to `subscribe_project_events`. Tauri 2.13.1 does not apply the capability check to `plugin:__TAURI_CHANNEL__|fetch`. Thus a channel needs no permission, and `plugin:event|listen` stays refused.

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
They also make sure that each command of `build.rs` is in `docs/IPC.md` and has exactly one `allow-` permission in the capability file.

## 4. Project roots

`read_project_file`, `list_project_dir` and `open_project` get the project root from the frontend. The backend does not trust this value.

1. `select_project_folder` adds the folder that the user selected to a list in memory.
2. At the start, the shell adds the root of each recent project to this list. `list_recent_projects` and `open_project` also add their roots.
3. These three commands accept only a root from this list. For a different root, the error code is `path.outside_project` with the key `error.root_not_selected`.
4. `forget_recent_project` removes the root from the recent projects and from the list.

The other session commands take a `sessionId`. The session has the canonical root, so the frontend cannot change the root of a session.

The recent projects are in `recent-projects.json` in the application data folder of the user. A project folder cannot change this file.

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

On Windows, a part with a character from `<>:"|?*` or a control character gives `path.invalid_name` before the resolution. The rules of Section 5.2 for reserved paths come first. No Windows file has such a name.
Without this rule, Windows reads `a:b.md` as a drive-relative path and `a.md:x` as an NTFS stream of `a.md`.
`normalize_relative` in `crates/backend/src/project_fs.rs` applies the same rules. Thus no command joins a drive-relative path such as `D:x` to the project root.

Limit: another process can change a symbolic link after the check and before the file access.
The attacker must have write access to the project folder at that time.

IDs of figures, panels and other items obey the ID rule in `crates/backend/src/ids.rs`.
The rule refuses the names that Windows reserves (`con`, `prn`, `aux`, `nul`, `com1` to `com9`, `lpt1` to `lpt9`).

### 5.2 Reserved paths (M1)

Each command that takes a relative path from the frontend uses `resolve_frontend_path` in `crates/backend/src/project_fs.rs`. It refuses these paths with the code `path.reserved`:

1. A part `.git` at each level, and a part with the form `git~<digits>` (the Windows short name). The key is `error.path_reserved`.
2. A first part `.panelscribe`, or a first part with the form `panels~<digits>`. The key is `error.path_reserved`.
3. Each other part that starts with a dot, for example `.vscode/tasks.json` or `.envrc`. The key is `error.path_hidden`. Other programs run some hidden files when the user opens the folder.

The comparison ignores case. Before the comparison, the backend removes the dots and the spaces at the end of each part, because Windows ignores them.
Then the backend applies the same rules to the canonical path. Thus a link in the project, for example `notes` to `.git`, does not go around the rules.

The rules apply to `read_project_file`, `list_project_dir`, `read_project_text`, `write_project_file`, `record_edit`, `create_project_folder` and `delete_to_trash`.
A list of the project root shows the names `.git` and `.panelscribe`, but the backend refuses a list of their content.

### 5.3 New names and ID arguments

- A new file or folder name must agree with the Windows name rules of `crates/backend/src/names.rs` on all systems. Thus a project that a Linux user writes also opens on Windows.
- Each new folder of `create_project_folder` must be a valid ID.
- A snapshot ID and a trash entry ID must agree with the ID pattern of `docs/FORMAT.md`, Section 12. An edit ID has 16 lowercase hexadecimal digits.
- An ID argument with a different form gives the "not found" error of the command. The backend never joins such a text to a path.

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

`write_project_file` checks its condition (`absent`, `hash` or `any`) immediately before the write. Then it adds a `saved` record to the recovery log. At each open with write access, the backend removes the `.panelscribe-tmp-*` files of interrupted writes. In a cloud folder, it removes only files older than 24 h, because they can belong to a different computer.

The recovery log and the settings are in the application data folder of the user, not in the project folder.

## 8. History store

The history store is a bare Git object store in `.panelscribe/history/` or in the application data folder. The backend uses the `gix` crate with no network, no hooks and no system Git configuration. It opens the store with the isolated options of `gix`, so the `GIT_*` variables of the environment have no effect. It never opens, reads or changes the `.git` folder of the user.

A project folder can come from a different person, for example through Dropbox. Thus the backend does not trust its `.panelscribe/` folder.

### 8.1 Links in `.panelscribe/`

At each open with write access, the backend reads the metadata of `.panelscribe`, `.panelscribe/history`, `.panelscribe/trash` and `.panelscribe/restored`. It does not follow a link.

- If one of them is a symbolic link, a junction or a file, the backend renames it to `<name>-damaged-<time>`. The rename moves only the link, not its target. Then the backend makes a real folder.
- Each later access in `.panelscribe/` refuses a link. For example, a trash entry folder that is a link is not an entry.

### 8.2 Store layout

`check_store_layout` runs before each open of a store and before each prune. It refuses the store in these cases:

- The store folder, `objects`, `refs` or a folder below them is a symbolic link or a junction.
- One of these items exists: `commondir`, `gitdir`, `worktrees`, `objects/info/alternates`, `objects/info/http-alternates`.
- A file below `objects/` or `refs/` is a symbolic link.
- `HEAD`, `config` or `packed-refs` is a link or a folder. This rule is an addition to `docs/M1-DESIGN.md`, Section 5.7.

If the check refuses a store, the backend moves it to `history-damaged-<time>` and makes a new store. The session information gives the path in `damagedStoreMovedTo`.

After the check, the backend writes the `config` file of the store with a fixed content. Thus `include.path`, `core.worktree`, `core.hooksPath`, `extensions.*` and all other keys of a different person have no effect.

### 8.3 Data from the store

- The list of snapshots uses only references with the form `refs/panelscribe/snapshots/<id>` or `refs/panelscribe/milestones/<id>`. The backend ignores and logs each other reference.
- The backend reads text from the store only up to a limit. The limit is 64 KiB for a commit message, 100 characters for a milestone name and 16 MiB for `snapshot.json`.
- Before a restore changes a file, the backend checks the full tree of the snapshot. A name `.`, `..`, `.git` or a name with `/` or `\` makes the snapshot damaged. A link entry (mode `120000`) or a submodule entry (mode `160000`) also makes it damaged.
- The restore writes only regular files and folders. It moves a link on the disk to the trash and writes a real folder. It never writes through a link.
- On Windows, the restore does not write a name that breaks the Windows name rules. It reports the name with `name_not_permitted`.

### 8.4 Trash entries

`restore_from_trash` reads `originalPath` from `entry.json`. It applies the rules of Section 5.2 for `.git` and `.panelscribe`, and the check of the canonical path, to that path. It applies the Windows name rules to each new folder.
A path that breaks a rule gives `trash.not_found`. Thus a crafted entry cannot write to `.git/hooks/` or outside the project. The rule for hidden names does not apply, because a restore can move a hidden file to the trash.

### 8.5 Linked files

A figure or a table can link to a file outside the project folder. A snapshot stores such a file, but a bad link could copy a secret file of the user into the store. Thus the backend refuses a target in these cases:

- A part of the canonical path starts with a dot.
- The extension is not on the list of `docs/FORMAT.md`, Section 12.2, for the field `file` or for the field `source.script`.
- For `source_data`, the name agrees with a pattern of the list below. The comparison ignores case.
- The canonical path is in the application data folder.
- The store is in the project folder of a project in a cloud folder. Then each target is outside the project folder. The sync program would copy the file to each person who shares the folder. This rule also applies to a different folder of the same sync account. Possibly the user shares that folder with different persons.

Patterns of key files and password files:

```
id_rsa* id_dsa* id_ecdsa* id_ed25519* *.pem *.key *.p12 *.pfx *.jks *.keystore *.kdbx *.gpg *.asc credentials* *.netrc *.pgpass *.env *secret* *password* *token*
```

A restore never writes to the path of a linked file. It writes the old version to `.panelscribe/restored/<id>/` and reports the path. If the project is in a cloud folder, it writes the old version to `<appdata>/projects/<project_id>/restored/<id>/` instead. Thus the sync program does not send a private file to the other persons of the folder.

### 8.6 Second read of a snapshot

A snapshot can read a file a second time after the quiet period (`docs/M1-DESIGN.md`, Section 5.1, step 7). A save with a rename can replace the file after the walk. Thus the second read cannot use the metadata of the walk.

- Before the second read, the backend reads the metadata of the path again. It does not follow a link. The item must be a regular file.
- The backend makes the path canonical and compares the result with the path. Thus no folder of the path is a link at that time.
- The read compares the open file with this metadata.

A link can replace a project file, a linked file or one of their folders after the walk. Such a link does not give a file outside the walk. The snapshot then reports `read_failed`. The test `a_link_in_the_quiet_period_is_not_followed` checks this rule.

### 8.7 Tests

The integration tests in `crates/backend/tests/` check these rules on Linux, macOS and Windows CI:

- `user_git_untouched.rs` runs all operations with `GIT_DIR` and the other Git variables set to the user repository, with a crafted store, and with links to `.git`. The `.git` folder must not change, and no hook may run.
- `frontend_paths.rs`, `trash.rs` and `restore.rs` check the reserved paths, the crafted trash entries and the crafted trees.
- `linked_files.rs` checks the rules of Section 8.5.
- `store_fsck.rs` runs `git fsck --strict` on a store.

## 9. Section editor (M3)

Milestone M3 adds the section editor. The editor shows the text of project files as live DOM. Thus a co-author can put harmful content into a file. `docs/M3-DESIGN.md`, Section 13, gives all rules (S1 to S17). This section gives a summary.

### 9.1 Text from files

- The CSP of Section 2.1 does not change (S1). KaTeX loads its CSS and its fonts from the application.
- No HTML text from a file or from a paste becomes live DOM (S2). The code of `apps/desktop/src` does not use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `createContextualFragment`, `setHTMLUnsafe` or `dangerouslySetInnerHTML`. ESLint rules (`no-restricted-properties` and `no-restricted-syntax` in `eslint.config.js`) stop them.
- A raw HTML node of a file shows as text. It is never DOM.
- A file never sets a DOM `id`, `name`, `style` or event attribute (S5). Only the render rules of the editor write DOM attributes. A span class becomes `md-<class>`, thus a file cannot use the classes of the application.
- The editor schema has no image node (S7). M3 shows no image from a file.
- KaTeX uses `trust: false` (S8). Thus `\href`, `\url`, `\includegraphics` and the HTML commands give no link, no image and no class.
- The editor never loads JSON or HTML through `setContent`, `insertContent`, `insertContentAt` or the editor option `content` (S16). All documents and slices come from `nodeFromJson` and `checkNode`. An ESLint rule (`no-restricted-syntax`) stops these calls in `apps/desktop/src/editor`.
- A paste of HTML uses only the parse rules of the editor (S6). Only the internal clipboard with the token of the last copy can paste a raw node or an anchor (S17).
- The editor element has `spellcheck="false"` (S13). No text goes to a spelling service of the system or of the WebView.
- Problem messages from files show as React text (S15).

### 9.2 Links and navigation

- A link never opens by a click (S3). The command "Open the link" shows the full URL in a dialog. The user must confirm.
- `open_external_link` accepts only `http`, `https` and `mailto` URLs of 2,048 characters or less. An `http` or `https` URL must have a host. The backend refuses a URL with a user name or a password, because the text before `@` can hide the real host.
- The backend parses the URL with the `url` crate and opens the parsed URL with the `open` crate (`open::that_detached`). It never gives the original text to the system. A host with Unicode characters becomes its `xn--` form.
- The internal plugin `panelscribe-navigation` stops each navigation of a webview to an address outside the application (S4). The permitted addresses are `tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost` and, in a debug build only, the origin of the Vite server. The function `is_app_address` in `crates/backend/src/links.rs` has the rule and its unit tests.

### 9.3 Spell check and editor state

- The dictionaries are in the Rust backend (`crates/backend/dictionaries/`). The spell check sends no text to the network or to a service of the system.
- `check_spelling` and `suggest_spelling` read no file. Limits: 10,000 words in one call and 64 characters for each word (S11).
- The project dictionary `dictionary.txt` is a project file. The front end uses only the first 512 KiB and the first 10,000 words of the file.
- `editor-state.json` is in the application data folder, not in the project folder. The backend refuses a state that is not valid. It reads 256 KiB or less and keeps 500 files or fewer. A path key must be a normal relative path.

### 9.4 Build rules

- `app.security.freezePrototype` is `true` (S9, Section 2.3). `apps/desktop/src/freeze.ts` is the first import of `main.tsx`, thus the browser build also freezes `Object.prototype`.
- The Vite alias in `apps/desktop/vite.config.ts` makes the app and the Markdown worker use `decode-named-character-reference/index.js` (S12). The browser file of that package sets `innerHTML` of an element.
- The Markdown worker is an ES module (`worker.format: 'es'`). The worker gets and gives only plain data (S10).
- The screens import only types from `apps/desktop/src/editor/`. Only `import('./editor/SectionEditor')` and `import('./editor/sessions')` load editor code. An ESLint rule (`@typescript-eslint/no-restricted-imports` and `no-restricted-syntax`) stops other imports. Thus Tiptap, ProseMirror and KaTeX are not in the main chunk.

### 9.5 Tests

- `apps/desktop/test/security.test.ts` checks the CSP copies, `freezePrototype` and the first import of `main.tsx`.
- It also checks the Vite alias, the worker format and the ESLint rules of S2, S16 and the editor imports.
- The Rust unit tests of `crates/backend/src/links.rs` check the URL rules of S3 and S4.
- `crates/backend/tests/editor_backend.rs` checks the spell check limits and the editor state rules.
- The e2e test of the hostile project (`docs/M3-DESIGN.md`, Section 13.3) opens files with harmful content. No script runs, no request leaves the application and `Object.prototype` stays frozen.
