#!/usr/bin/env node
// Write a Markdown table with the sizes of the installer files.
//
// Usage:
//   node scripts/installer-sizes.mjs <file or folder>...
//   ARTIFACT_PATHS='["/path/a.dmg", ...]' node scripts/installer-sizes.mjs
//
// A folder that ends with ".app" counts as one item. For a different folder, the script
// finds the installer files in the folder and its subfolders. It ignores the Tauri "tools" folder.
// CI writes the output to $GITHUB_STEP_SUMMARY.

import { lstatSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

const INSTALLER = /\.(dmg|msi|exe|appimage|deb|rpm)$/i;
/** Folders in a Tauri bundle folder that contain tools or temporary files, not installers. */
const SKIP_FOLDER = /^(tools|.*\.AppDir)$/i;

/** @param {string} path @returns {number} */
function totalSize(path) {
  // lstat: a symbolic link in a .app folder counts as a link, not as its target.
  const info = lstatSync(path);
  if (!info.isDirectory()) return info.size;
  return readdirSync(path).reduce((sum, name) => sum + totalSize(join(path, name)), 0);
}

/**
 * Find the installer items in a path.
 * @param {string} path
 * @returns {string[]}
 */
function findInstallers(path) {
  const info = statSync(path, { throwIfNoEntry: false });
  if (!info) return [];
  if (!info.isDirectory() || path.toLowerCase().endsWith('.app')) return [path];
  return readdirSync(path)
    .sort()
    .flatMap((name) => {
      const child = join(path, name);
      const childInfo = statSync(child);
      if (childInfo.isDirectory() && !name.toLowerCase().endsWith('.app')) {
        return SKIP_FOLDER.test(name) ? [] : findInstallers(child);
      }
      if (childInfo.isDirectory()) return [child];
      return INSTALLER.test(name) ? [child] : [];
    });
}

/** @param {number} bytes */
const mib = (bytes) => (bytes / 1024 / 1024).toFixed(1);

const inputs = process.argv.slice(2);
if (inputs.length === 0 && process.env.ARTIFACT_PATHS) {
  inputs.push(...JSON.parse(process.env.ARTIFACT_PATHS));
}
const items = [...new Set(inputs.flatMap(findInstallers))];
const title = process.env.TARGET ? `Installer sizes: ${process.env.TARGET}` : 'Installer sizes';

console.log(`### ${title}`);
console.log('');
if (items.length === 0) {
  console.log('The script found no installer files.');
} else {
  console.log('| File | Size (MiB) | Size (bytes) |');
  console.log('|---|---:|---:|');
  for (const item of items) {
    const size = totalSize(item);
    console.log(`| ${basename(item)} | ${mib(size)} | ${size} |`);
  }
}
console.log('');
