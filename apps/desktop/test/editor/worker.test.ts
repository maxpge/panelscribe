// Tests of the Markdown worker: the handlers, the client, the time limit and the restart
// (docs/M3-DESIGN.md Sections 7.1 and 7.9).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkerClient, WorkerRequestError, type WorkerLike } from '../../src/editor/worker/client';
import { compareTexts, handleRequest } from '../../src/editor/worker/handlers';
import type { WorkerRequest, WorkerResponse } from '../../src/editor/worker/protocol';
import { WorkerControl } from './fakes';
import { fixtureEntries, fixtureInput } from './helpers';
import { makeDocument } from '../../../../packages/core/test/helpers/markdown-document';

/** The time limit of a test that reads all fixtures (measured: 3.9 s alone, 7.1 s in parallel). */
const FIXTURE_TEST_TIME_MS = 30_000;

/** The depth of ProseMirror JSON: the number of nested `content` levels. */
function pmDepth(root: unknown): number {
  let max = 0;
  const stack: { node: unknown; depth: number }[] = [{ node: root, depth: 0 }];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    max = Math.max(max, item.depth);
    const content = (item.node as { content?: unknown } | null)?.content;
    if (Array.isArray(content)) {
      for (const child of content) stack.push({ node: child, depth: item.depth + 1 });
    }
  }
  return max;
}

function open(text: string, kind: 'section' | 'result' = 'section') {
  return handleRequest({ id: 1, type: 'open', path: 'sections/a.md', text, kind });
}

describe('worker handlers', () => {
  it('opens a canonical file with its facts (OP5 to OP7)', () => {
    const result = open('# Methods {#sec:methods}\n\nWe cite [@smith2020] and @fig:growth.\n');
    expect(result.type).toBe('open');
    if (result.type !== 'open') return;
    expect(result.canonical).toBe(true);
    expect(result.exportChanges).toEqual([]);
    expect(result.facts.labels.map((label) => label.label)).toEqual(['sec:methods']);
    expect(result.facts.citations.map((citation) => citation.key)).toEqual([
      'smith2020',
      'fig:growth',
    ]);
    expect(result.facts.words.text).toBeGreaterThan(0);
  });

  it('opens a file that is not canonical with canonical false and its saved text', () => {
    const result = open('* one\n* two\n');
    expect(result).toMatchObject({ type: 'open', canonical: false, exportChanges: [] });
    if (result.type === 'open') expect(result.savedText).toBe('- one\n- two\n');
  });

  it('gives the places of an export change (Section 5.6)', () => {
    const result = open('[a](http://example.org (title))\n');
    expect(result.type).toBe('open');
    if (result.type === 'open') {
      expect(result.exportChanges.map((place) => place.rule)).toEqual(['link-title-parentheses']);
    }
  });

  it('opens a file read-only with the reason tooDeep (OP4)', () => {
    const result = open(`${'>'.repeat(120)} deep\n`);
    expect(result).toMatchObject({ type: 'openReadOnly', reason: 'tooDeep' });
  });

  it('opens a Result with no closing line of the front matter read-only (OP3)', () => {
    const result = open('---\ntitle: Growth\n\nText.\n', 'result');
    expect(result).toMatchObject({ type: 'openReadOnly', reason: 'frontMatter' });
  });

  it('keeps the front matter of a Result and edits only the body (SV6)', () => {
    const text = '---\ntitle: Growth\n---\n\nThe cells grew.\n';
    const result = open(text, 'result');
    expect(result.type).toBe('open');
    if (result.type !== 'open') return;
    expect(result.frontMatter).toBe('---\ntitle: Growth\n---\n');
    const saved = handleRequest({
      id: 2,
      type: 'serialize',
      path: 'results/growth.md',
      doc: result.doc,
      frontMatter: result.frontMatter,
    });
    expect(saved).toMatchObject({ type: 'serialize', text });
  });

  it('gives serializeFailed for a document that the check refuses (SV10)', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'citation',
              attrs: {
                mode: 'bracketed',
                items: [{ key: 'bad key', prefix: '', suffix: '', suppressAuthor: false }],
              },
            },
          ],
        },
      ],
    };
    const result = handleRequest({
      id: 3,
      type: 'serialize',
      path: 'a.md',
      doc,
      frontMatter: null,
    });
    expect(result.type).toBe('serializeFailed');
  });

  it('gives an unchecked text for the recovery log', () => {
    const opened = open('Some text.\n');
    if (opened.type !== 'open') throw new Error('open failed');
    const result = handleRequest({
      id: 4,
      type: 'serializeUnchecked',
      path: 'a.md',
      doc: opened.doc,
      frontMatter: null,
    });
    expect(result).toMatchObject({
      type: 'serializeUnchecked',
      text: 'Some text.\n',
      checked: false,
    });
  });

  it('gives the labels and the words of a file for the label index', () => {
    const result = handleRequest({
      id: 5,
      type: 'labels',
      path: 'sections/a.md',
      text: '# Imaging {#sec:imaging}\n\nOne two three.\n',
    });
    expect(result).toMatchObject({ type: 'labels' });
    if (result.type === 'labels') {
      expect(result.labels.map((label) => label.label)).toEqual(['sec:imaging']);
      expect(result.words.text).toBe(4);
    }
  });

  it('parses pasted Markdown to a slice', () => {
    const result = handleRequest({ id: 6, type: 'pasteMarkdown', text: '**bold** and *it*' });
    expect(result.type).toBe('pasteMarkdown');
  });

  it('compares two texts by paragraph', () => {
    const blocks = compareTexts('One.\n\nTwo.\n\nThree.\n', 'One.\n\nTwo changed.\n\nThree.\n');
    expect(blocks.map((block) => block.kind)).toEqual(['same', 'mine', 'theirs', 'same']);
  });

  it(
    'opens each Markdown fixture, and the editor form gives the saved text again (OP7b)',
    () => {
      let opened = 0;
      let readOnly = 0;
      for (const entry of fixtureEntries()) {
        const text = fixtureInput(entry);
        const result = open(text);
        if (result.type === 'openReadOnly') {
          readOnly += 1;
          expect(result.mappingChange).toBe(false);
          continue;
        }
        expect(result.type).toBe('open');
        if (result.type !== 'open') continue;
        opened += 1;
        const saved = handleRequest({
          id: 7,
          type: 'serialize',
          path: 'a.md',
          doc: result.doc,
          frontMatter: result.frontMatter,
        });
        expect(saved.type).toBe('serialize');
        if (saved.type === 'serialize') expect(saved.text).toBe(result.savedText);
        expect(pmDepth(result.doc)).toBeLessThanOrEqual(100);
      }
      expect(opened).toBeGreaterThan(500);
      expect(readOnly).toBeLessThan(opened);
    },
    FIXTURE_TEST_TIME_MS,
  );

  it('opens the speed document within the time limit', () => {
    const text = makeDocument();
    open(text);
    const start = performance.now();
    const result = open(text);
    const ms = performance.now() - start;
    expect(result.type).toBe('open');
    expect(ms).toBeLessThan(2000);
  });
});

describe('worker client', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives the result of a request', async () => {
    const control = new WorkerControl();
    const client = new WorkerClient(control.factory, 2000);
    const result = await client.request({ type: 'compare', mine: 'a\n', theirs: 'a\n' });
    expect(result.type).toBe('compare');
    expect(client.started).toBe(1);
  });

  it('stops the worker after the time limit and makes a new worker for the next request', async () => {
    vi.useFakeTimers();
    const control = new WorkerControl();
    control.setNext('hang', 'open');
    const client = new WorkerClient(control.factory, 2000);
    const slow = client.request({ type: 'open', path: 'a.md', text: 'A.\n', kind: 'section' });
    const failure = expect(slow).rejects.toMatchObject({ kind: 'timeLimit' });
    await vi.advanceTimersByTimeAsync(2001);
    await failure;
    expect(control.workers[0]?.terminated).toBe(true);
    const next = await client.request({ type: 'compare', mine: 'a\n', theirs: 'b\n' });
    expect(next.type).toBe('compare');
    expect(client.started).toBe(2);
  });

  it('gives the error kind worker if the worker stops, and continues with a new worker', async () => {
    const control = new WorkerControl();
    control.setNext('crash', 'open');
    const client = new WorkerClient(control.factory, 2000);
    await expect(
      client.request({ type: 'open', path: 'a.md', text: 'A.\n', kind: 'section' }),
    ).rejects.toMatchObject({ kind: 'worker' });
    const next = await client.request({
      type: 'open',
      path: 'a.md',
      text: 'A.\n',
      kind: 'section',
    });
    expect(next.type).toBe('open');
  });

  it('runs one request at a time in the order of the requests', async () => {
    const control = new WorkerControl();
    const client = new WorkerClient(control.factory, 2000);
    const results = await Promise.all([
      client.request({ type: 'compare', mine: '1\n', theirs: '1\n' }),
      client.request({ type: 'labels', path: 'a.md', text: 'A.\n' }),
      client.request({ type: 'compare', mine: '2\n', theirs: '2\n' }),
    ]);
    expect(results.map((result) => result.type)).toEqual(['compare', 'labels', 'compare']);
    expect(control.requests).toEqual(['compare', 'labels', 'compare']);
  });

  it('ignores an answer with a different ID or a result type of a different request (S10)', async () => {
    vi.useFakeTimers();
    let worker: WorkerLike | null = null;
    const factory = (): WorkerLike => {
      worker = {
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        postMessage: () => undefined,
        terminate: () => undefined,
      };
      return worker;
    };
    const client = new WorkerClient(factory, 2000);
    const pending = client.request({ type: 'compare', mine: 'a', theirs: 'b' });
    const failure = expect(pending).rejects.toMatchObject({ kind: 'timeLimit' });
    const send = (data: unknown) =>
      (worker as WorkerLike | null)?.onmessage?.({ data } as MessageEvent);
    send({ id: 99, ok: true, result: { type: 'compare', blocks: [] }, ms: 1 });
    send({ id: 1, ok: true, result: { type: 'open', doc: {} }, ms: 1 });
    send('text');
    await vi.advanceTimersByTimeAsync(2001);
    await failure;
  });

  it('gives the error kind exception for an error message of the worker', async () => {
    let worker: WorkerLike | null = null;
    const factory = (): WorkerLike => {
      const fake: WorkerLike = {
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        postMessage: (message: WorkerRequest) => {
          const response: WorkerResponse = {
            id: message.id,
            ok: false,
            error: { kind: 'exception', message: 'Bad input.' },
          };
          void Promise.resolve().then(() => fake.onmessage?.({ data: response } as MessageEvent));
        },
        terminate: () => undefined,
      };
      worker = fake;
      return fake;
    };
    const client = new WorkerClient(factory, 2000);
    const error = await client
      .request({ type: 'compare', mine: 'a', theirs: 'b' })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WorkerRequestError);
    expect(error).toMatchObject({ kind: 'exception', message: 'Bad input.' });
    expect(worker).not.toBeNull();
  });

  it('rejects each waiting request after dispose()', async () => {
    const control = new WorkerControl();
    control.setNext('hang');
    const client = new WorkerClient(control.factory, 2000);
    const one = client.request({ type: 'compare', mine: 'a', theirs: 'b' });
    const two = client.request({ type: 'compare', mine: 'a', theirs: 'b' });
    client.dispose();
    await expect(one).rejects.toMatchObject({ kind: 'disposed' });
    await expect(two).rejects.toMatchObject({ kind: 'disposed' });
    await expect(client.request({ type: 'compare', mine: 'a', theirs: 'b' })).rejects.toMatchObject(
      { kind: 'disposed' },
    );
  });
});
