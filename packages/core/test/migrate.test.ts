// The migration frame (docs/M1-DESIGN.md, Section 11.5). The desktop tests also run runMigration() with the mock adapter.
import { describe, expect, it } from 'vitest';
import {
  FORMAT_VERSION,
  MIGRATIONS,
  MigrationError,
  planMigration,
  runMigration,
  type AdapterError,
  type MigrationStep,
  type PlatformAdapter,
  type SessionInfo,
  type WriteCondition,
} from '../src/index.js';

const SESSION: SessionInfo = {
  sessionId: 'c1f0a2b3d4e5f60718293a4b5c6d7e8f',
  root: '/p',
  projectId: '3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b',
  formatVersion: 1,
  supportedFormatVersion: 2,
  access: 'read_only',
  readOnlyReason: 'format_needs_migration',
  cloud: null,
  history: null,
  caseSensitive: true,
  recoveredEditCount: 0,
  interruptedChange: null,
  conflictCopies: [],
  projectIdSharedWith: null,
};

const SNAPSHOT = {
  snapshotId: '20261214-092000-000-12ab34cd',
  kind: 'before-migration' as const,
  name: null,
  createdAt: '2026-12-14T09:20:00.000Z',
  fileCount: 2,
  linkedFileCount: 0,
};

/** A test step from version 1 to version 2: it changes the format version and adds a file. */
const STEP_1_TO_2: MigrationStep = {
  from: 1,
  to: 2,
  async run(files) {
    const project = await files.readText('panelscribe.yaml');
    if (project === null) throw new Error('The test project has no panelscribe.yaml.');
    return [
      {
        path: 'panelscribe.yaml',
        text: project.text.replace('format_version: 1', 'format_version: 2'),
        baseHash: project.contentHash,
      },
      { path: 'notes.md', text: 'New file\n', baseHash: null },
    ];
  },
};

interface Call {
  method: string;
  args: unknown[];
}

/** A fake adapter with only the methods that runMigration() uses. It records each call. */
function fakeAdapter(options: { failWrite?: string } = {}) {
  const calls: Call[] = [];
  const files = new Map([['panelscribe.yaml', 'format_version: 1\nproject_id: x\n']]);
  const record = (method: string, ...args: unknown[]) => calls.push({ method, args });
  const adapter = {
    beginBulkChange: (sessionId: string, kind: string) => {
      record('beginBulkChange', sessionId, kind);
      return Promise.resolve({ kind, snapshot: SNAPSHOT });
    },
    endBulkChange: (sessionId: string) => {
      record('endBulkChange', sessionId);
      const done = files.get('panelscribe.yaml')?.includes('format_version: 2') ?? false;
      return Promise.resolve<SessionInfo>({
        ...SESSION,
        formatVersion: done ? 2 : 1,
        access: done ? 'read_write' : 'read_only',
        readOnlyReason: done ? null : 'format_needs_migration',
      });
    },
    readProjectText: (sessionId: string, path: string) => {
      record('readProjectText', sessionId, path);
      const text = files.get(path);
      if (text === undefined) {
        const error: AdapterError = {
          code: 'path.not_found',
          messageKey: 'error.path_not_found',
          params: { path },
        };
        return Promise.reject(error);
      }
      return Promise.resolve({ text, contentHash: `hash-of-${path}` });
    },
    writeProjectFile: (
      sessionId: string,
      path: string,
      text: string,
      condition: WriteCondition,
    ) => {
      record('writeProjectFile', sessionId, path, condition);
      if (path === options.failWrite) {
        const error: AdapterError = {
          code: 'file.conflict',
          messageKey: 'error.file_conflict',
          params: { path },
        };
        return Promise.reject(error);
      }
      files.set(path, text);
      return Promise.resolve({ contentHash: `hash-of-${path}` });
    },
  };
  return { adapter: adapter as unknown as PlatformAdapter, calls, files };
}

describe('planMigration', () => {
  it('has no real migration step in M1', () => {
    expect(MIGRATIONS).toEqual([]);
    expect(planMigration(FORMAT_VERSION)).toEqual([]);
  });

  it('finds the chain of steps to the current version', () => {
    expect(planMigration(1, 2, [STEP_1_TO_2])).toEqual([STEP_1_TO_2]);
    expect(planMigration(2, 2, [STEP_1_TO_2])).toEqual([]);
  });

  it('gives null if a step is missing or the version is not valid', () => {
    expect(planMigration(1, 3, [STEP_1_TO_2])).toBeNull();
    expect(planMigration(1, 2, [])).toBeNull();
    expect(planMigration(3, 2, [STEP_1_TO_2])).toBeNull();
    expect(planMigration(0, 2, [STEP_1_TO_2])).toBeNull();
    expect(planMigration(1.5, 2, [STEP_1_TO_2])).toBeNull();
  });
});

describe('runMigration', () => {
  it('starts the change, writes panelscribe.yaml last with a condition, and ends the change', async () => {
    const { adapter, calls, files } = fakeAdapter();
    const session = await runMigration(adapter, SESSION, [STEP_1_TO_2]);
    expect(session.access).toBe('read_write');
    expect(session.formatVersion).toBe(2);
    expect(files.get('notes.md')).toBe('New file\n');
    expect(calls.map((call) => [call.method, ...call.args.slice(1)])).toEqual([
      ['beginBulkChange', 'migration'],
      ['readProjectText', 'panelscribe.yaml'],
      ['writeProjectFile', 'notes.md', { kind: 'absent' }],
      ['writeProjectFile', 'panelscribe.yaml', { kind: 'hash', hash: 'hash-of-panelscribe.yaml' }],
      ['endBulkChange'],
    ]);
  });

  it('ends the change and gives the snapshot ID if a write fails', async () => {
    const { adapter, calls } = fakeAdapter({ failWrite: 'panelscribe.yaml' });
    let caught: unknown;
    try {
      await runMigration(adapter, SESSION, [STEP_1_TO_2]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MigrationError);
    const error = caught as MigrationError;
    expect(error.snapshotId).toBe(SNAPSHOT.snapshotId);
    expect(error.reason).toMatchObject({ code: 'file.conflict' });
    expect(calls.at(-1)?.method).toBe('endBulkChange');
  });

  it('ends the change if a step throws', async () => {
    const { adapter, calls } = fakeAdapter();
    const failing: MigrationStep = {
      from: 1,
      to: 2,
      run: () => Promise.reject(new Error('Test failure')),
    };
    await expect(runMigration(adapter, SESSION, [failing])).rejects.toBeInstanceOf(MigrationError);
    expect(calls.map((call) => call.method)).toEqual(['beginBulkChange', 'endBulkChange']);
  });

  it('gives null from readText for a file that does not exist', async () => {
    const { adapter } = fakeAdapter();
    const seen: (string | null)[] = [];
    const probe: MigrationStep = {
      from: 1,
      to: 2,
      async run(files) {
        seen.push((await files.readText('none.md'))?.text ?? null);
        seen.push(JSON.stringify(await files.listDir('')));
        return [];
      },
    };
    await runMigration(adapter, SESSION, [probe]);
    expect(seen).toEqual([null, 'null']);
  });
});
