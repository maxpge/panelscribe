// The command "panelscribe version".

import { readFile } from 'node:fs/promises';
import { EXIT_OK, type CliIo } from '../io.js';
import { t } from '../text.js';

/** The package.json of the CLI. The path is the same from src/commands/ and from dist/commands/. */
const PACKAGE_FILE = new URL('../../package.json', import.meta.url);
/** The sidecar manifest at the repository root. */
export const SIDECARS_FILE = new URL('../../../../sidecars.json', import.meta.url);

export interface PinnedSidecar {
  name: string;
  version: string;
}

/** Read the version of the CLI from its package.json. */
export async function readCliVersion(): Promise<string> {
  const data: unknown = JSON.parse(await readFile(PACKAGE_FILE, 'utf8'));
  const version = (data as { version?: unknown }).version;
  return typeof version === 'string' ? version : '0.0.0';
}

/** Read the pinned sidecar versions from sidecars.json. Return null if the function cannot read the file. */
export async function readPinnedSidecars(
  file: URL = SIDECARS_FILE,
): Promise<PinnedSidecar[] | null> {
  let data: unknown;
  try {
    data = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
  if (data === null || typeof data !== 'object') return null;
  const sidecars: PinnedSidecar[] = [];
  for (const [name, entry] of Object.entries(data as Record<string, unknown>)) {
    if (name.startsWith('$') || entry === null || typeof entry !== 'object') continue;
    const version = (entry as { version?: unknown }).version;
    if (typeof version === 'string') sidecars.push({ name, version });
  }
  return sidecars;
}

/** Show the CLI version and the pinned sidecar versions. Return the exit code. */
export async function runVersion(io: CliIo, sidecarsFile: URL = SIDECARS_FILE): Promise<number> {
  io.stdout(t('cli.version.tool', { version: await readCliVersion() }));
  const sidecars = await readPinnedSidecars(sidecarsFile);
  if (sidecars === null) {
    io.stdout(t('cli.version.no_manifest'));
    return EXIT_OK;
  }
  io.stdout(t('cli.version.sidecars'));
  for (const sidecar of sidecars) io.stdout(`  ${t('cli.version.sidecar', { ...sidecar })}`);
  return EXIT_OK;
}
