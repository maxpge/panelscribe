# Build Panelscribe

This document tells you how to build and test Panelscribe on your computer. It also describes the sidecar script, the CI jobs and the unsigned installers.

## 1. Prerequisites

### 1.1 All operating systems

| Tool | Version | Use |
|---|---|---|
| Node.js | 22.18 or later in the 22 line | Build, tests, CLI, scripts |
| npm | 10 (with Node.js 22) | Packages and workspaces |
| Rust | 1.97.0, with `rustfmt` and `clippy` | Backend and desktop shell |
| Git | a current version | Source code, and the test `store_fsck.rs` (`git fsck`) |

`npm run generate -w packages/core` runs a TypeScript file directly. Node.js 22.18 is the first 22 release that can do this.

Install Rust with `rustup`. The file `rust-toolchain.toml` sets the Rust version 1.97.0 and the components `rustfmt` and `clippy`. At the first `cargo` command in the repository, `rustup` installs them.

### 1.2 Linux (Debian and Ubuntu)

Install the WebKitGTK packages and the build tools:

```sh
sudo apt-get update
sudo apt-get install -y build-essential file xz-utils libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
```

The sidecar script needs `xz-utils`. The Typst archives for Linux and macOS are `.tar.xz` files.

### 1.3 macOS

1. Install the Xcode Command Line Tools: `xcode-select --install`.
2. To build the Intel installer on Apple silicon, add the Intel target: `rustup target add x86_64-apple-darwin`.

The tar program of macOS can read `.tar.xz` files. You need no other tool.

### 1.4 Windows

1. Install the Microsoft C++ Build Tools. Select "Desktop development with C++".
2. Windows 10 and Windows 11 contain WebView2. On an old Windows 10 installation, install the WebView2 runtime from Microsoft.

The sidecar script reads `.zip` files with Node.js only. The Windows target needs no other tool.

## 2. Local build

Run these commands in the root folder of the repository.

| Step | Command | Result |
|---|---|---|
| 1 | `npm ci` | Installs the npm packages from `package-lock.json`. |
| 2 | `npm run build` | Builds all workspaces: first the core, then the CLI, then the desktop user interface. |
| 3 | `npm run lint` | Runs ESLint. |
| 4 | `npm run typecheck` | Runs the TypeScript check in each workspace. |
| 5 | `npm test` | Runs the Vitest unit tests of all workspaces. |
| 6 | `npm run check:text` and `npm run check:text:docs` | Checks the text catalog and the documentation against the ASD-STE100 rules. |
| 7 | `npm run check:licences` | Checks the licences of the production dependencies. |
| 8 | `npm run fetch-sidecars` | Gets pandoc and Typst for your computer. |
| 9 | `cargo test --workspace` | Runs the Rust tests. |
| 10 | `npm run format:check` | Checks the format of the files with Prettier. To correct the format, run `npm run format`. |
| 11 | `npx playwright install chromium` | Installs the Chromium browser for Playwright. Do this step one time. |
| 12 | `npm run test:e2e` | Runs the Playwright e2e tests of the browser build in Chromium. |

Do step 2 before step 5. Some CLI tests start the built program `packages/cli/dist/main.js`.

Do step 8 before step 9. The Tauri build script stops if the sidecar files for the target do not exist.

The CLI and the desktop application import `@panelscribe/core` from `packages/core/dist`. After a change in the core, build the core again: `npm run build -w packages/core`.

### 2.1 Desktop application

- To start the desktop application in development mode, run `npm run tauri -w apps/desktop -- dev`.
- To build the installers for your computer, run `npm run tauri -w apps/desktop -- build`.
- To build the installers for a different target, add the target: `npm run tauri -w apps/desktop -- build --target x86_64-apple-darwin`. Get the sidecars for that target first.

Tauri writes the installers to `target/<target triple>/release/bundle/`. If you give no target, the folder is `target/release/bundle/`.

To show the installer sizes, run `node scripts/installer-sizes.mjs target/release/bundle`.

### 2.2 Installer sizes on Linux

We built the Linux installers in the build container on 2026-12-13 with `npx tauri build --bundles deb,rpm,appimage` (release profile, host target x86_64-unknown-linux-gnu).

| File | Size |
|---|---|
| `Panelscribe_0.0.0_amd64.deb` | 62.5 MiB |
| `Panelscribe-0.0.0-1.x86_64.rpm` | 62.5 MiB |
| `Panelscribe_0.0.0_amd64.AppImage` | 129.8 MiB |

The application program is 7.5 MiB. pandoc (162.0 MiB) and Typst (53.2 MiB) are the largest parts. The AppImage also contains the WebKitGTK libraries. CI measures the sizes for macOS and Windows.

`docs/installer-sizes.md` gives all measured sizes and the versions of the tools.

### 2.3 CLI

The CLI is in `packages/cli`. Build it with `npm run build -w packages/cli`. Then run `node packages/cli/dist/main.js <command>`.

| Command | What it does | Exit codes |
|---|---|---|
| `panelscribe validate <project-folder> [--json]` | Checks a project folder. | 0: no errors. 1: errors. 2: wrong usage, or the folder is not a project. 3: unexpected error. |
| `panelscribe check-text [--json] [files...]` | Checks the text catalog, or the given files. | 0: no errors. 1: errors. 2: wrong usage, or the CLI cannot read a file. 3: unexpected error. |
| `panelscribe version` | Shows the CLI version and the pinned sidecar versions. | 0: completed. 2: wrong usage. 3: unexpected error. |
| `panelscribe --help`, `panelscribe <command> --help` | Shows the help. | 0 |

A folder with no `panelscribe.yaml` file is not a project. For such a folder, `validate` shows the error and gives exit code 2.

Exit code 3 means that the CLI stopped because of an unexpected error. The CLI writes the error text to the error output. Report the error and the command.

All text of the CLI is in `packages/core/src/ui-text/en/cli.json`.

## 3. Sidecar programs

Panelscribe uses two sidecar programs: pandoc 3.14 and Typst 0.15.1. The file `sidecars.json` gives the pinned version of each program. For each target triple, it gives the download URL, the SHA-256 value and the path of the program in the archive.

### 3.1 The sidecar script

`scripts/fetch-sidecars.mjs` needs only Node.js 22. It has no npm dependencies.

```sh
npm run fetch-sidecars                                   # the host target from "rustc -vV"
npm run fetch-sidecars -- --target x86_64-apple-darwin   # one target
npm run fetch-sidecars -- --all                          # all targets in sidecars.json
```

For each sidecar and target, the script does these steps:

1. It downloads the archive into `.sidecar-cache/<name>-<version>/`. If the cache contains the archive, it uses the cached file.
2. It calculates the SHA-256 value of the archive. If the value is not the value in `sidecars.json`, the script deletes the file and stops with exit code 1.
3. It extracts the program to `apps/desktop/src-tauri/binaries/panelscribe-<name>-<target triple>`. On Windows targets, the name ends with `.exe`.
4. It sets the executable bit.
5. If the target is the host, it runs the program with `--version` and compares the version.

The script writes over the files in `binaries/`, also over placeholder files. Git ignores the `binaries/` folder and the `.sidecar-cache/` folder.

The file names start with `panelscribe-`. Tauri puts the sidecars next to the application program, for example in `/usr/bin` for the `.deb` package. The prefix prevents a conflict with the `pandoc` package of the distribution. The backend finds only names with this prefix. See `docs/SECURITY.md` Section 6.

The script reads `.zip` and `.tar.gz` files with Node.js only. For `.tar.xz` files, it uses the system `tar` program. GNU tar on Linux (with `xz-utils`) and the tar program of macOS can read `.tar.xz` files. On Windows, `--all` also needs a tar program that can read `.tar.xz` files. We did not test this on Windows.

Other options: `--manifest <file>`, `--cache-dir <dir>`, `--out-dir <dir>`. Run `node scripts/fetch-sidecars.mjs --help`.

Node.js does not use the `HTTPS_PROXY` variable by default. Behind a proxy, set `NODE_USE_ENV_PROXY=1` (Node.js 22.21 or later).

### 3.2 Archives and sizes

Measured on 2026-12-13. 1 MiB is 1,048,576 bytes.

| Program | Target triple | Archive | Archive size | Program size |
|---|---|---|---|---|
| pandoc | x86_64-unknown-linux-gnu | `pandoc-3.14-linux-amd64.tar.gz` | 34.9 MiB | 162.0 MiB |
| pandoc | aarch64-unknown-linux-gnu | `pandoc-3.14-linux-arm64.tar.gz` | 37.4 MiB | 173.3 MiB |
| pandoc | x86_64-apple-darwin | `pandoc-3.14-x86_64-macOS.zip` | 26.2 MiB | 120.5 MiB |
| pandoc | aarch64-apple-darwin | `pandoc-3.14-arm64-macOS.zip` | 41.7 MiB | 187.8 MiB |
| pandoc | x86_64-pc-windows-msvc | `pandoc-3.14-windows-x86_64.zip` | 41.6 MiB | 229.8 MiB |
| typst | x86_64-unknown-linux-gnu | `typst-x86_64-unknown-linux-musl.tar.xz` | 16.7 MiB | 53.2 MiB |
| typst | aarch64-unknown-linux-gnu | `typst-aarch64-unknown-linux-musl.tar.xz` | 15.5 MiB | 46.4 MiB |
| typst | x86_64-apple-darwin | `typst-x86_64-apple-darwin.tar.xz` | 14.9 MiB | 45.4 MiB |
| typst | aarch64-apple-darwin | `typst-aarch64-apple-darwin.tar.xz` | 13.8 MiB | 42.9 MiB |
| typst | x86_64-pc-windows-msvc | `typst-x86_64-pc-windows-msvc.zip` | 21.4 MiB | 50.1 MiB |

The Typst release has no Linux build for glibc. The Linux targets use the static musl build. It operates on glibc systems.

### 3.3 Change a sidecar version

1. Download each archive for the new version from the release page of the project.
2. Calculate the SHA-256 value of each archive, for example with `sha256sum` or `shasum -a 256`.
3. List each archive. Find the path of the program.
4. Write the version, the URLs, the SHA-256 values and the paths into `sidecars.json`.
5. Run `npm run fetch-sidecars -- --all --out-dir <a temporary folder>`. Make sure that the script completes.
6. From milestone M7, run the golden export tests. They must pass with the new versions.

## 4. Licence check

`npm run check:licences` runs `scripts/check-licences.mjs`. The script reads:

- the production npm packages of all workspaces (`npm ls --omit=dev --all`),
- the normal and build dependencies of the Cargo workspace (`cargo metadata --locked`).

The script compares each licence with an allowlist of licences that agree with AGPL-3.0-or-later. It reads SPDX expressions with OR, AND and WITH. If a licence is not on the allowlist, the script stops with exit code 1.

`scripts/licence-overrides.json` contains decisions for packages with incorrect metadata. Each entry gives the versions, the declared licence, the decision, a reason and a source. An entry applies only if the version and the declared licence agree. Thus a new version of the package needs a new review.

To write `THIRD_PARTY_NOTICES.md` again, run `npm run notices`. The check shows a note if the file does not agree with the dependencies.

## 5. CI jobs

The workflows are in `.github/workflows/`.

### 5.1 `ci.yml`

A push, a pull request or a manual start runs this workflow.

**Job "checks"** (ubuntu-24.04):

1. Installs Node.js 22, the WebKitGTK packages and Rust 1.97.0.
2. Runs `npm ci` and `npm run build`.
3. Runs lint, the format check, type check, unit tests, the text checks of the catalog and of the documentation, and the licence check.
4. Runs `cargo fmt --check`.
5. Gets the sidecars for the host.
6. Runs `cargo clippy` with `-D warnings` and `cargo test`. The variable `PANELSCRIBE_REQUIRE_GIT=1` makes the test `store_fsck.rs` fail if `git` is missing.
7. Installs the Playwright browsers. Then it runs the e2e tests in Chromium and in WebKit.

**Job "bundle"** (after "checks"):

| Runner | Target triple | Installers |
|---|---|---|
| macos-latest | aarch64-apple-darwin | `.dmg`, `.app` |
| macos-latest | x86_64-apple-darwin | `.dmg`, `.app` |
| ubuntu-22.04 | x86_64-unknown-linux-gnu | `.AppImage`, `.deb`, `.rpm` |
| windows-latest | x86_64-pc-windows-msvc | `.msi`, NSIS `.exe` |

Each bundle job runs the Rust tests of the backend crate (`cargo test -p panelscribe-backend`) on its operating system. Thus CI also tests the code for macOS and Windows. Then the job gets the sidecars for its target, and `tauri-apps/tauri-action@v1` builds the installers with `--target <triple>`. The job uploads the installers as a workflow artifact with the name `panelscribe-<target triple>`. It writes the installer sizes to the job summary.

### 5.2 `release.yml`

A tag that starts with `v` runs this workflow, for example `v0.1.0`.

1. The first job compares the tag with the version in `apps/desktop/src-tauri/tauri.conf.json`. If they do not agree, the job stops.
2. The first job stops if the installers do not contain the licence texts of the sidecars. The pandoc licence (GPL) needs the licence text and a source offer. Milestone M9 adds them. Until then, the workflow makes no release.
3. The first job makes one draft release.
4. The bundle jobs build the installers for the same four targets. `tauri-action` adds the installers to the draft release.
5. A maintainer examines the draft release and publishes it.

## 6. Get the unsigned installers

### 6.1 From a CI run

1. Open the "Actions" page of the repository on GitHub.
2. Select the workflow "CI". Then select a run with a green "bundle" job.
3. In the "Artifacts" section, download `panelscribe-<target triple>`.
4. Extract the zip file.

You can also use the GitHub CLI: `gh run download <run ID> --name panelscribe-aarch64-apple-darwin`.

GitHub keeps the artifacts for 30 days.

### 6.2 From a release

1. Set the version in `tauri.conf.json`, for example `0.1.0`.
2. Push the tag `v0.1.0`.
3. Wait for the "Release" workflow. Then open the draft release on the "Releases" page.

Until milestone M9, the workflow stops before it makes the release. See Section 5.2. Use the installers from a CI run.

### 6.3 Open an unsigned installer

The installers have no signature from Apple or Microsoft.

- **macOS.** The macOS build has an ad-hoc signature with no identity. Open the application one time. Open System Settings, then Privacy & Security. Click "Open Anyway".
- **Windows.** SmartScreen can show a warning. Click "More info". Then click "Run anyway".
- **Linux.** For the AppImage, set the executable bit: `chmod +x Panelscribe_*.AppImage`. For the `.deb` file, run `sudo apt install ./<file>.deb`.

## 7. Known limits

- **SHA-256 values.** The values in `sidecars.json` come from our download on 2026-12-13. We could not compare them with values from the publishers. The release pages and the GitHub API were not available from the build container.
- **Code signatures.** The installers have no Apple or Microsoft signature and no notarization. Milestone M9 adds the signatures.
- **macOS ad-hoc signature.** CI sets `APPLE_SIGNING_IDENTITY` to `-`. This gives an ad-hoc signature. We did not test if Tauri also signs the sidecar programs in the `.app` folder.
- **Other targets.** CI builds no installer for Windows on Arm and for Linux on Arm. The pandoc project has no Windows Arm build of version 3.14. `sidecars.json` contains the Linux Arm archives, but no CI job uses them.
- **Installer sizes.** Each installer contains pandoc and Typst. Thus each installer is large. The bundle jobs write the measured sizes to the job summary.
- **Sidecar names in the Linux packages.** The `.deb` and `.rpm` packages put the sidecars in `/usr/bin/panelscribe-pandoc` and `/usr/bin/panelscribe-typst`. Before 2026-12-14, the names were `/usr/bin/pandoc` and `/usr/bin/typst`. Then dpkg refused the Panelscribe package on a system with the Debian `pandoc` package. We did not test the `.rpm` package on Fedora.
- **Sidecar licences.** The installers do not yet contain the pandoc source archive, the pandoc `COPYING` file and the Typst `NOTICE` file. `THIRD_PARTY_NOTICES.md` lists this task for M9. Until then, `release.yml` makes no release.
- **Tests of the scripts.** The tests of `scripts/` are in `packages/cli/test/scripts/`. They run with the CLI tests and use no network.
