// The frame for format migrations (docs/M1-DESIGN.md, Section 11.5).
// A migration step changes the files of a project from one format version to the next version.
// The steps are in TypeScript, because a YAML change must keep the comments (the Document API of "yaml").
// M1 has no real step. The tests use a test step.

import { PROJECT_FILE } from '../model/paths.js';
import { FORMAT_VERSION } from '../model/types.js';
import {
  isAdapterError,
  type ContentHash,
  type PlatformAdapter,
  type SessionInfo,
  type TextFile,
} from '../platform/adapter.js';

/** Read access to the project files for a migration step. All paths are relative to the project root. */
export interface MigrationFiles {
  /** Read a UTF-8 text file and its hash. Return null if the file does not exist. */
  readText(path: string): Promise<TextFile | null>;
  /** List the names in a folder. Use "" for the root. Return null if the path is not a folder. */
  listDir(path: string): Promise<string[] | null>;
}

/**
 * One file that a migration step writes.
 * docs/M1-DESIGN.md calls this type "FileChange". adapter.ts already has a different FileChange (a watcher change).
 */
export interface MigrationFileChange {
  path: string;
  text: string;
  /** The hash of the file before the change, or null for a new file. The write uses it as its condition. */
  baseHash: ContentHash | null;
}

/** One migration step from one format version to the next version. */
export interface MigrationStep {
  /** The format version before the step. */
  from: number;
  /** The format version after the step: from + 1. */
  to: number;
  /** Give the new text of each changed file. panelscribe.yaml must be the last change. */
  run(files: MigrationFiles): Promise<MigrationFileChange[]>;
}

/** The migration steps of this version of the application. M1 has no step. */
export const MIGRATIONS: readonly MigrationStep[] = [];

/**
 * Find the steps from the format version "found" to the version "current".
 * Return [] if the versions are equal. Return null if a step is missing, or if "found" is not a valid version
 * or is newer than "current".
 */
export function planMigration(
  found: number,
  current: number = FORMAT_VERSION,
  steps: readonly MigrationStep[] = MIGRATIONS,
): MigrationStep[] | null {
  if (!Number.isInteger(found) || !Number.isInteger(current)) return null;
  if (found < 1 || found > current) return null;
  const plan: MigrationStep[] = [];
  for (let version = found; version < current; version += 1) {
    const step = steps.find((item) => item.from === version && item.to === version + 1);
    if (step === undefined) return null;
    plan.push(step);
  }
  return plan;
}

/** A migration that did not complete. The snapshot has the state before the migration. */
export class MigrationError extends Error {
  /** The snapshot from before the migration. Restore it to undo the part of the change that the application wrote. */
  readonly snapshotId: string;
  /** The error of the step or of the write. */
  readonly reason: unknown;

  constructor(snapshotId: string, reason: unknown) {
    super('The format change did not complete. Restore the snapshot from before the change.');
    this.name = 'MigrationError';
    this.snapshotId = snapshotId;
    this.reason = reason;
  }
}

/** Put panelscribe.yaml at the end. The order of the other changes stays the same. */
function projectFileLast(changes: readonly MigrationFileChange[]): MigrationFileChange[] {
  return [
    ...changes.filter((change) => change.path !== PROJECT_FILE),
    ...changes.filter((change) => change.path === PROJECT_FILE),
  ];
}

/** Make the file access of a migration step through the adapter. */
export function migrationFiles(adapter: PlatformAdapter, session: SessionInfo): MigrationFiles {
  return {
    async readText(path) {
      try {
        return await adapter.readProjectText(session.sessionId, path);
      } catch (error) {
        if (isAdapterError(error) && error.code === 'path.not_found') return null;
        throw error;
      }
    },
    async listDir(path) {
      if (adapter.listProjectDir === undefined) return null;
      return adapter.listProjectDir(session.root, path);
    },
  };
}

/**
 * Run the migration steps. The backend makes a snapshot of the kind "before-migration" first.
 * Each write has the condition "hash" (or "absent" for a new file). Thus a change from a different program stops
 * the migration. If a step or a write fails, the function ends the change and throws a MigrationError with the
 * ID of the snapshot. Return the new session data.
 */
export async function runMigration(
  adapter: PlatformAdapter,
  session: SessionInfo,
  steps: readonly MigrationStep[],
): Promise<SessionInfo> {
  const bulk = await adapter.beginBulkChange(session.sessionId, 'migration');
  const files = migrationFiles(adapter, session);
  try {
    for (const step of steps) {
      for (const change of projectFileLast(await step.run(files))) {
        await adapter.writeProjectFile(
          session.sessionId,
          change.path,
          change.text,
          change.baseHash === null ? { kind: 'absent' } : { kind: 'hash', hash: change.baseHash },
        );
      }
    }
  } catch (error) {
    try {
      await adapter.endBulkChange(session.sessionId);
    } catch {
      // Keep the first error. The marker file stays, and the next open shows the interrupted change.
    }
    throw new MigrationError(bulk.snapshot.snapshotId, error);
  }
  return adapter.endBulkChange(session.sessionId);
}
