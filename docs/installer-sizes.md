# Installer sizes

This document gives the sizes of the unsigned installers of milestone M0.
1 MiB is 1,048,576 bytes.

## 1. Linux (measured)

We built the Linux installers in the build container on 2026-12-13.
The command was `npx tauri build --bundles deb,rpm,appimage` in `apps/desktop`, with the release profile.

### 1.1 Versions

| Item | Version |
|---|---|
| Panelscribe | 0.0.0 |
| Tauri | 2.13.1 (`tauri` crate and `@tauri-apps/cli`) |
| Rust | 1.97.0 |
| Node.js | 22.23.5 |
| pandoc sidecar | 3.14 |
| Typst sidecar | 0.15.1 |
| Build system | Ubuntu 24.04.5 LTS, WebKitGTK 2.52.6 |
| Target triple | x86_64-unknown-linux-gnu |

### 1.2 Installers

| File | Size (MiB) | Size (bytes) |
|---|---:|---:|
| `Panelscribe_0.0.0_amd64.deb` | 62.5 | 65,496,872 |
| `Panelscribe-0.0.0-1.x86_64.rpm` | 62.5 | 65,505,928 |
| `Panelscribe_0.0.0_amd64.AppImage` | 129.8 | 136,096,248 |

### 1.3 Parts of the installers

| Part | Size (MiB) | Size (bytes) |
|---|---:|---:|
| Application program `panelscribe` | 7.5 | 7,844,568 |
| Sidecar `panelscribe-pandoc` | 162.0 | 169,845,072 |
| Sidecar `panelscribe-typst` | 53.2 | 55,739,488 |

- The `.deb` package uses 222.9 MiB on the disk after installation (`Installed-Size: 228217` KiB).
- pandoc and Typst are approximately 97 percent of the installed size.
- The AppImage also contains the WebKitGTK and GTK libraries. Its unpacked folder (`Panelscribe.AppDir`) is 467.3 MiB.

### 1.4 How to measure the sizes again

1. Get the sidecars: `npm run fetch-sidecars`.
2. Build the installers: `npm run tauri -w apps/desktop -- build --bundles deb,rpm,appimage`.
3. Show the sizes: `node scripts/installer-sizes.mjs target/release/bundle`.
4. Show the size of the program: `ls -l target/release/panelscribe`.

## 2. macOS and Windows (not measured yet)

The container cannot build installers for macOS and Windows.
The "bundle" jobs of the CI workflow (`.github/workflows/ci.yml`) build these installers.
Each job writes the installer sizes to the job summary.

| Target triple | Installers | Size |
|---|---|---|
| aarch64-apple-darwin | `.dmg`, `.app` | From CI. Not measured yet. |
| x86_64-apple-darwin | `.dmg`, `.app` | From CI. Not measured yet. |
| x86_64-pc-windows-msvc | `.msi`, NSIS `.exe` | From CI. Not measured yet. |

Add the sizes to this table after the first CI run.
