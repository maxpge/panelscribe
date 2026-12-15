// Tests of the save controller (docs/M3-DESIGN.md Sections 7.2 to 7.8) with a fake adapter, fake
// workers and fake timers.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getEditorSessions,
  setDocumentHost,
  SAVE_TIMING,
  type ProjectSessions,
} from '../../src/editor/sessions';
import type { FileSession } from '../../src/editor/sessions/save/file-session';
import type { EditorFileRef } from '../../src/editor/types';
import { handleRequest } from '../../src/editor/worker/handlers';
import { docFor, fakeHost, FakeProject, WorkerControl, type FakeState } from './fakes';

const PATH = 'sections/methods.md';
const CANONICAL = 'We stained the cells.\n';

let project: FakeProject;
let control: WorkerControl;
let sessions: ProjectSessions;

function ref(path = PATH, kind: 'section' | 'result' = 'section'): EditorFileRef {
  return { sessionId: project.sessionId, relativePath: path, kind };
}

async function settle(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

async function openFile(text: string, path = PATH, kind: 'section' | 'result' = 'section') {
  project.files.set(path, text);
  const session = sessions.acquire(ref(path, kind), true, null);
  await settle(0);
  await session.settled();
  return session;
}

/** The user changes the text of the editor to the given Markdown. */
function type(
  session: FileSession,
  markdown: string,
  kind: 'section' | 'result' = 'section',
): void {
  const state: FakeState = { json: docFor(markdown, kind), place: null };
  session.noteState(state, true);
}

beforeEach(() => {
  vi.useFakeTimers();
  setDocumentHost(fakeHost);
  project = new FakeProject();
  control = new WorkerControl();
  sessions = getEditorSessions(project.adapter(), project.sessionId, null, {
    workerFactory: control.factory,
    timeLimitMs: 2000,
    noWindowEvents: true,
  });
});

afterEach(() => {
  sessions.dispose(project.sessionId);
  vi.useRealTimers();
});

describe('open', () => {
  it('opens a canonical file as clean with no write', async () => {
    const session = await openFile(CANONICAL);
    expect(session.status).toEqual({ kind: 'clean' });
    expect(session.canonical).toBe(true);
    expect(session.facts?.words.text).toBe(4);
    expect(project.writes).toHaveLength(0);
  });

  it('opens a missing file with the state missing', async () => {
    const session = sessions.acquire(ref('sections/none.md'), true, null);
    await settle(0);
    await session.settled();
    expect(session.status).toEqual({ kind: 'missing' });
    expect(session.problems.map((p) => p.code)).toEqual(['editor.missing']);
  });

  it('opens a file read-only if the read of the disk fails', async () => {
    project.files.set(PATH, CANONICAL);
    project.failNext('readProjectText');
    const session = sessions.acquire(ref(), true, null);
    await settle(0);
    await session.settled();
    expect(session.status).toMatchObject({ kind: 'readOnly', reason: 'readFailed' });
  });

  it('opens a file read-only if the session is read-only', async () => {
    project.files.set(PATH, CANONICAL);
    const session = sessions.acquire(ref(), false, null);
    await settle(0);
    await session.settled();
    expect(session.status).toMatchObject({ kind: 'readOnly', reason: 'session' });
    expect(session.editable).toBe(false);
  });

  it('opens a file read-only with the reason timeLimit if the worker does not answer', async () => {
    project.files.set(PATH, CANONICAL);
    control.setNext('hang', 'open');
    const session = sessions.acquire(ref(), true, null);
    await settle(2100);
    await session.settled();
    expect(session.status).toMatchObject({ kind: 'readOnly', reason: 'timeLimit' });
    expect(session.plainText).toBe(CANONICAL);
  });

  it('opens a file read-only with the reason worker if the worker stops', async () => {
    project.files.set(PATH, CANONICAL);
    control.setNext('crash', 'open');
    const session = sessions.acquire(ref(), true, null);
    await settle(0);
    await session.settled();
    expect(session.status).toMatchObject({ kind: 'readOnly', reason: 'worker' });
  });
});

describe('save (SV1 to SV5)', () => {
  it('saves 1 s after the last change with the hash of the base as the condition', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'We stained the cells again.\n');
    expect(session.status.kind).toBe('dirty');
    await settle(SAVE_TIMING.debounce - 10);
    expect(project.writes).toHaveLength(0);
    await settle(20);
    await session.settled();
    expect(project.writes).toHaveLength(1);
    expect(project.writes[0]?.condition).toEqual({ kind: 'hash', hash: expect.any(String) });
    expect(project.files.get(PATH)).toBe('We stained the cells again.\n');
    expect(session.status).toEqual({ kind: 'clean' });
  });

  it('saves at most 10 s after the first unsaved change during continuous typing', async () => {
    const session = await openFile(CANONICAL);
    for (let step = 1; step <= 24; step += 1) {
      type(session, `Text ${step}.\n`);
      await settle(500);
    }
    // The first change was at 0 ms. The save came at 10 s, not 1 s after the last change.
    expect(project.writes.length).toBeGreaterThanOrEqual(1);
    expect(project.writes[0]?.text).toMatch(/^Text (19|20|21)\.\n$/);
  });

  it('does not write if the text is the saved text (SV5)', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'Different text.\n');
    type(session, CANONICAL);
    await settle(1100);
    await session.settled();
    expect(project.writes).toHaveLength(0);
    expect(session.status).toEqual({ kind: 'clean' });
  });

  it('saves again if the user types during a save', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'First change.\n');
    const hold = project.hold('writeProjectFile');
    await settle(1000);
    type(session, 'Second change.\n');
    hold.release();
    await settle(0);
    expect(session.status.kind).toBe('dirty');
    await settle(1100);
    await session.settled();
    expect(project.files.get(PATH)).toBe('Second change.\n');
    expect(session.status).toEqual({ kind: 'clean' });
  });

  it('shows "Saving" only after 500 ms', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'Changed.\n');
    const hold = project.hold('writeProjectFile');
    const states: string[] = [];
    session.subscribe(() => states.push(session.status.kind));
    await settle(1000 + 400);
    expect(states).not.toContain('saving');
    await settle(200);
    expect(session.status.kind).toBe('saving');
    hold.release();
    await settle(0);
    await session.settled();
    expect(session.status.kind).toBe('clean');
  });

  it('retries a failed write after 2 s, 5 s and 10 s', async () => {
    const session = await openFile(CANONICAL);
    project.failNext('writeProjectFile', 3);
    type(session, 'Changed.\n');
    await settle(1000);
    await settle(0);
    expect(session.status).toMatchObject({ kind: 'cannotSave', cause: 'write' });
    await settle(2000);
    await settle(5000);
    expect(project.files.get(PATH)).toBe(CANONICAL);
    await settle(10_000);
    await session.settled();
    expect(project.files.get(PATH)).toBe('Changed.\n');
    expect(session.status).toEqual({ kind: 'clean' });
  });

  it('runs one adapter call at a time for a file (SV8b)', async () => {
    const session = await openFile(CANONICAL);
    for (let step = 0; step < 30; step += 1) {
      type(session, `Step ${step}.\n`);
      await settle(170);
    }
    await settle(2000);
    await session.settled();
    expect(project.maxParallel).toBe(1);
    expect(project.files.get(PATH)).toBe('Step 29.\n');
  });
});

describe('recovery log (Section 7.3)', () => {
  it('records the text of the user at most 500 ms after a change', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'Recorded text.\n');
    await settle(10);
    expect(project.lastRecord(PATH)).toBe('Recorded text.\n');
    expect(project.records[0]?.baseHash).not.toBeNull();
  });

  it('records at most one time in 500 ms', async () => {
    const session = await openFile(CANONICAL);
    for (let step = 0; step < 10; step += 1) {
      type(session, `Step ${step}.\n`);
      await settle(100);
    }
    const count = project.records.length;
    expect(count).toBeGreaterThanOrEqual(2);
    expect(count).toBeLessThanOrEqual(3);
    await settle(500);
    expect(project.lastRecord(PATH)).toBe('Step 9.\n');
  });

  it('records at most one time in 500 ms during continuous typing for 10 s', async () => {
    const session = await openFile(CANONICAL);
    for (let step = 0; step < 200; step += 1) {
      type(session, `Typing ${step}.\n`);
      await settle(50);
    }
    const times = project.records.map((record) => record.at);
    for (let index = 1; index < times.length; index += 1) {
      expect((times[index] ?? 0) - (times[index - 1] ?? 0)).toBeGreaterThanOrEqual(500);
    }
    // 10 s of typing gives approximately one record in each 500 ms.
    expect(times.length).toBeGreaterThanOrEqual(15);
    await settle(500);
    expect(project.lastRecord(PATH)).toBe('Typing 199.\n');
  });

  it('makes no record after a save with no new change', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'Saved text.\n');
    await settle(SAVE_TIMING.debounce + 100);
    await session.settled();
    expect(project.files.get(PATH)).toBe('Saved text.\n');
    const count = project.records.length;
    await settle(5000);
    expect(project.records.length).toBe(count);
  });

  it('records the unchecked text if the check of the save fails', async () => {
    const session = await openFile(CANONICAL);
    control.setNext('crash', 'serialize', 10);
    type(session, 'Unchecked text.\n');
    await settle(10);
    expect(project.lastRecord(PATH)).toBe('Unchecked text.\n');
    expect(control.requests).toContain('serializeUnchecked');
  });

  it('records the plain text if the worker fails for each request', async () => {
    const session = await openFile(CANONICAL);
    control.setNext('crash', null, 20);
    type(session, 'Lost by the worker.\n');
    await settle(10);
    expect(project.lastRecord(PATH)).toBe('plain text');
    await settle(1100);
    expect(session.status).toMatchObject({ kind: 'cannotSave', cause: 'worker' });
    expect(session.hasUnsavedChanges).toBe(true);
  });
});

describe('first save of a file that is not canonical (Section 7.6)', () => {
  const NOT_CANONICAL = 'We stained  the cells.\n\n\n';

  it('takes a snapshot of the disk text before the first save', async () => {
    const session = await openFile(NOT_CANONICAL);
    expect(session.canonical).toBe(false);
    type(session, 'We stained the cells today.\n');
    await settle(1100);
    await session.settled();
    expect(project.snapshots).toEqual([{ path: PATH, text: NOT_CANONICAL, kind: 'before-save' }]);
    expect(project.calls.indexOf(`takeSnapshotWithText ${PATH}`)).toBeLessThan(
      project.calls.indexOf(`writeProjectFile ${PATH}`),
    );
    expect(session.canonical).toBe(true);
  });

  it('does not save if the snapshot fails, and "Save without a snapshot" saves', async () => {
    const session = await openFile(NOT_CANONICAL);
    project.failNext('takeSnapshotWithText');
    type(session, 'We stained the cells today.\n');
    await settle(1100);
    await session.settled();
    expect(session.status).toMatchObject({ kind: 'cannotSave', cause: 'snapshot' });
    expect(project.files.get(PATH)).toBe(NOT_CANONICAL);
    await session.saveWithoutSnapshot();
    await settle(0);
    await session.settled();
    expect(project.files.get(PATH)).toBe('We stained the cells today.\n');
  });
});

describe('changes from a different program (Section 7.4)', () => {
  it('loads the new version of a clean file', async () => {
    const session = await openFile(CANONICAL);
    project.externalWrite(PATH, 'New text from a different program.\n');
    await settle(0);
    await session.settled();
    expect(session.status).toEqual({ kind: 'clean' });
    expect((session.state as FakeState).json).toEqual(
      docFor('New text from a different program.\n'),
    );
  });

  it('ignores an event with the hash of the base', async () => {
    const session = await openFile(CANONICAL);
    const before = session.state;
    project.externalWrite(PATH, CANONICAL);
    await settle(0);
    await session.settled();
    expect(session.state).toBe(before);
  });

  it('gives a conflict for a dirty file and keeps the text of the user', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'My text.\n');
    project.externalWrite(PATH, 'Their text.\n');
    await settle(0);
    await session.settled();
    expect(session.status).toEqual({ kind: 'conflict', removed: false });
    await settle(1100);
    expect(project.files.get(PATH)).toBe('Their text.\n');
    expect(project.lastRecord(PATH)).toBe('My text.\n');
  });

  it('becomes clean if the disk has the text of the user', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'Same text.\n');
    project.externalWrite(PATH, 'Same text.\n');
    await settle(0);
    await session.settled();
    expect(session.status).toEqual({ kind: 'clean' });
    expect(session.hasUnsavedChanges).toBe(false);
  });

  it('gives the state missing for a removed clean file and a conflict for a removed dirty file', async () => {
    const clean = await openFile(CANONICAL);
    project.externalRemove(PATH);
    await settle(0);
    await clean.settled();
    expect(clean.status).toEqual({ kind: 'missing' });

    const other = 'sections/results.md';
    const dirty = await openFile(CANONICAL, other);
    type(dirty, 'My text.\n');
    project.externalRemove(other);
    await settle(0);
    await dirty.settled();
    expect(dirty.status).toEqual({ kind: 'conflict', removed: true });
  });

  it('gives a conflict if the user types during the read of a new version', async () => {
    const session = await openFile(CANONICAL);
    // One read for the label index and one read for the file session.
    const holds = [project.hold('readProjectText'), project.hold('readProjectText')];
    project.externalWrite(PATH, 'Their text.\n');
    await settle(0);
    type(session, 'My text.\n');
    for (const hold of holds) hold.release();
    await settle(0);
    await session.settled();
    expect(session.status.kind).toBe('conflict');
    expect((session.state as FakeState).json).toEqual(docFor('My text.\n'));
  });

  it('gives a conflict if the write finds a different hash with no event', async () => {
    const session = await openFile(CANONICAL);
    project.externalWrite(PATH, 'Their text.\n', false);
    type(session, 'My text.\n');
    await settle(1100);
    await session.settled();
    expect(session.status).toEqual({ kind: 'conflict', removed: false });
    expect(project.files.get(PATH)).toBe('Their text.\n');
  });

  it('adopts a new front matter of a Result if only the front matter changed', async () => {
    const path = 'results/growth.md';
    const text = '---\ntitle: Growth\n---\n\nThe cells grew.\n';
    const session = await openFile(text, path, 'result');
    type(session, '---\ntitle: Growth\n---\n\nThe cells grew fast.\n', 'result');
    project.externalWrite(path, '---\ntitle: Tumour growth\n---\n\nThe cells grew.\n');
    await settle(0);
    await session.settled();
    await settle(1100);
    await session.settled();
    expect(session.status).toEqual({ kind: 'clean' });
    expect(project.files.get(path)).toBe(
      '---\ntitle: Tumour growth\n---\n\nThe cells grew fast.\n',
    );
  });

  it('applies Section 7.4 after recheck() for a change with no event', async () => {
    const session = await openFile(CANONICAL);
    project.externalWrite(PATH, 'Restored text.\n', false);
    await sessions.recheck([PATH]);
    expect((session.state as FakeState).json).toEqual(docFor('Restored text.\n'));
  });
});

describe('conflict actions (Section 7.5)', () => {
  async function conflict(): Promise<FileSession> {
    const session = await openFile(CANONICAL);
    type(session, 'My text.\n');
    project.externalWrite(PATH, 'Their text.\n');
    await settle(0);
    await session.settled();
    expect(session.status.kind).toBe('conflict');
    return session;
  }

  it('"Keep my version" keeps the disk text in a snapshot, then writes the text of the user', async () => {
    const session = await conflict();
    expect(await session.keepMyVersion()).toBe(true);
    expect(project.snapshots).toEqual([{ path: PATH, text: 'Their text.\n', kind: 'before-save' }]);
    expect(project.files.get(PATH)).toBe('My text.\n');
    expect(session.status).toEqual({ kind: 'clean' });
  });

  it('"Load the new version" keeps the text of the user in a snapshot, then loads the disk text', async () => {
    const session = await conflict();
    expect(await session.loadNewVersion()).toBe(true);
    expect(project.snapshots).toEqual([{ path: PATH, text: 'My text.\n', kind: 'before-load' }]);
    expect((session.state as FakeState).json).toEqual(docFor('Their text.\n'));
    expect(session.status).toEqual({ kind: 'clean' });
  });

  it('keeps the conflict if the snapshot of "Load the new version" fails', async () => {
    const session = await conflict();
    project.failNext('takeSnapshotWithText');
    expect(await session.loadNewVersion()).toBe(false);
    expect(session.status.kind).toBe('conflict');
    expect(session.actionError).not.toBeNull();
    expect((session.state as FakeState).json).toEqual(docFor('My text.\n'));
  });

  it('"Keep my version" writes with the condition absent for a removed file', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'My text.\n');
    project.externalRemove(PATH);
    await settle(0);
    await session.settled();
    expect(await session.keepMyVersion()).toBe(true);
    expect(project.writes.at(-1)?.condition).toEqual({ kind: 'absent' });
    expect(project.files.get(PATH)).toBe('My text.\n');
  });

  it('a removed file that a different program makes again gives a conflict with the new text', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'My text.\n');
    project.externalRemove(PATH);
    await settle(0);
    await session.settled();
    expect(session.status).toEqual({ kind: 'conflict', removed: true });
    project.externalWrite(PATH, 'Their text.\n');
    await settle(0);
    await session.settled();
    expect(session.status).toEqual({ kind: 'conflict', removed: false });
    expect(await session.loadNewVersion()).toBe(true);
    expect(project.snapshots).toEqual([{ path: PATH, text: 'My text.\n', kind: 'before-load' }]);
    expect((session.state as FakeState).json).toEqual(docFor('Their text.\n'));
    expect(session.status).toEqual({ kind: 'clean' });
  });

  it('a removed file that a different program makes again with the text of the user becomes clean', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'My text.\n');
    project.externalRemove(PATH);
    await settle(0);
    await session.settled();
    project.externalWrite(PATH, 'My text.\n');
    await settle(0);
    await session.settled();
    expect(session.status).toEqual({ kind: 'clean' });
    expect(session.hasUnsavedChanges).toBe(false);
  });

  it('"Close the file" keeps the text of the user in the history and gives the state missing', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'My text.\n');
    project.externalRemove(PATH);
    await settle(0);
    await session.settled();
    expect(await session.closeRemovedFile()).toBe(true);
    expect(project.snapshots).toEqual([{ path: PATH, text: 'My text.\n', kind: 'before-load' }]);
    expect(session.status).toEqual({ kind: 'missing' });
    expect(session.hasUnsavedChanges).toBe(false);
    expect(project.files.has(PATH)).toBe(false);
  });

  it('"Compare" gives the blocks of the two texts', async () => {
    const session = await conflict();
    const result = await session.compare();
    expect(result).toMatchObject({ type: 'compare' });
  });
});

describe('flushAll and the close (Section 7.7)', () => {
  it('saves each dirty file and gives no unsaved paths', async () => {
    const one = await openFile(CANONICAL);
    const two = await openFile(CANONICAL, 'sections/discussion.md');
    type(one, 'One.\n');
    type(two, 'Two.\n');
    const result = await sessions.flushAll(5000);
    expect(result).toEqual({ unsaved: [] });
    expect(project.files.get(PATH)).toBe('One.\n');
    expect(project.files.get('sections/discussion.md')).toBe('Two.\n');
  });

  it('gives the unsaved paths after the time limit', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'Slow.\n');
    project.hold('writeProjectFile');
    const flush = sessions.flushAll(3000);
    await settle(3000);
    expect(await flush).toEqual({ unsaved: [PATH] });
    expect(sessions.hasUnsaved()).toBe(true);
  });

  it('saves a dirty file when the view releases it', async () => {
    const session = await openFile(CANONICAL);
    type(session, 'Released.\n');
    sessions.release(PATH);
    await settle(0);
    await session.settled();
    expect(project.files.get(PATH)).toBe('Released.\n');
  });

  it('keeps at most 5 clean states and never removes a dirty state', async () => {
    const dirty = await openFile(CANONICAL, 'sections/dirty.md');
    project.hold('writeProjectFile');
    type(dirty, 'Dirty.\n');
    sessions.release('sections/dirty.md');
    for (let index = 0; index < 8; index += 1) {
      const path = `sections/s${index}.md`;
      await openFile(CANONICAL, path);
      sessions.release(path);
    }
    const kept = [...sessions.saveStateByPath().keys()];
    expect(kept).toContain('sections/dirty.md');
    expect(kept.filter((path) => path !== 'sections/dirty.md')).toHaveLength(5);
  });

  it('gives the word count of each open file', async () => {
    await openFile(CANONICAL);
    expect(sessions.wordsByPath().get(PATH)?.text).toBe(4);
  });
});

describe('no path loses text', () => {
  // A random walk over the actions. After each quiet time, the text of the user is on the disk or in
  // the last recovery record. Each disk text that a write replaced was in the editor (the user saw it
  // or wrote it) or is in a snapshot.
  function random(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
  }

  it.each(Array.from({ length: 40 }, (_, index) => index + 1))('walk %i', async (seed) => {
    const next = random(seed);
    const session = await openFile(CANONICAL);
    const userTexts = new Set<string>([CANONICAL]);
    // True after a write of a different program with no event, until the next read of the disk.
    let unseen = false;
    for (let step = 0; step < 25; step += 1) {
      const choice = next();
      if (choice < 0.4) {
        const typed = `User text ${seed}-${step}.\n`;
        userTexts.add(typed);
        if (session.editable) type(session, typed);
      } else if (choice < 0.5) {
        const notify = next() < 0.7;
        project.externalWrite(PATH, `Other text ${seed}-${step}.\n`, notify);
        unseen ||= !notify;
      } else if (choice < 0.55) {
        project.failNext('writeProjectFile');
      } else if (choice < 0.6) {
        project.failNext('recordEdit');
      } else if (choice < 0.65) {
        control.setNext('crash', 'serialize');
      } else if (choice < 0.75 && session.status.kind === 'conflict') {
        if (next() < 0.5) await session.keepMyVersion();
        else await session.loadNewVersion();
      } else if (choice < 0.8) {
        await sessions.recheck([PATH]);
        unseen = false;
      }
      await settle(Math.floor(next() * 1500));
      await session.settled();
      await settle(600);
      const userText = userTextOf(session);
      // The user saw this text in the editor. A later save of an edit can replace it.
      userTexts.add(userText);
      const onDisk = project.files.get(PATH);
      if (session.hasUnsavedChanges) {
        expect(onDisk === userText || project.lastRecord(PATH) === userText).toBe(true);
      } else if (session.status.kind === 'clean' && !unseen) {
        expect(onDisk).toBe(userText);
      }
    }
    for (const replaced of project.replaced) {
      const kept =
        userTexts.has(replaced.text) ||
        project.writes.some((write) => write.text === replaced.text) ||
        project.snapshots.some((snapshot) => snapshot.text === replaced.text);
      expect(kept).toBe(true);
    }
  });

  function userTextOf(session: FileSession): string {
    return savedTextFromJson((session.state as FakeState).json);
  }
});

/** The written text of a document JSON: the worker handler of the save. */
function savedTextFromJson(json: unknown): string {
  const result = handleRequest({
    id: 0,
    type: 'serialize',
    path: PATH,
    doc: json,
    frontMatter: null,
  });
  if (result.type !== 'serialize') throw new Error('The document does not serialize.');
  return result.text;
}
