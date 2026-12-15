// LD1: the editor schema is equal to the core schema (docs/M3-DESIGN.md Section 6.5).

import { afterAll, describe, expect, it } from 'vitest';
import {
  DOMParser,
  DOMSerializer,
  type MarkType,
  type NodeType,
  type Schema,
} from '@tiptap/pm/model';
import { getAttributesFromExtensions } from '@tiptap/core';
import {
  checkNode,
  createProseMirrorSchema,
  mdastToProseMirror,
  nodeFromJson,
  proseMirrorToMdast,
  readMarkdownFile,
  writeMarkdownFile,
} from '@panelscribe/core';
import { schemaExtensions } from '../../src/editor/schema/extensions';
import { fixtureEntries, fixtureInput, schemaEditor } from './helpers';

/** The time limit of a test that reads all fixtures (measured: 3.9 s alone, 7.1 s in parallel). */
const FIXTURE_TEST_TIME_MS = 30_000;

const editor = schemaEditor();
const core = createProseMirrorSchema();
const local: Schema = editor.schema;

afterAll(() => editor.destroy());

const NODE_FIELDS = [
  'content',
  'marks',
  'group',
  'inline',
  'atom',
  'selectable',
  'draggable',
  'code',
  'whitespace',
  'definingAsContext',
  'definingForContent',
  'defining',
  'isolating',
  'linebreakReplacement',
  'tableRole',
  'leafText',
] as const;

const MARK_FIELDS = ['inclusive', 'spanning', 'code', 'group', 'excludes'] as const;

/** Give one message for each difference between the two schemas. */
function schemaDifferences(a: Schema, b: Schema): string[] {
  const out: string[] = [];
  const aNodes = Object.keys(a.nodes);
  const bNodes = Object.keys(b.nodes);
  if (aNodes.join(',') !== bNodes.join(','))
    out.push(`node order: ${aNodes.join(',')} != ${bNodes.join(',')}`);
  const aMarks = Object.keys(a.marks);
  const bMarks = Object.keys(b.marks);
  if (aMarks.join(',') !== bMarks.join(','))
    out.push(`mark order: ${aMarks.join(',')} != ${bMarks.join(',')}`);

  for (const name of bNodes) {
    const x = a.nodes[name] as NodeType | undefined;
    const y = b.nodes[name] as NodeType;
    if (x === undefined) {
      out.push(`node ${name}: missing`);
      continue;
    }
    for (const field of NODE_FIELDS) {
      const xv: unknown = (x.spec as Record<string, unknown>)[field];
      const yv: unknown = (y.spec as Record<string, unknown>)[field];
      if (xv !== yv) out.push(`node ${name}: field ${field}: ${String(xv)} != ${String(yv)}`);
    }
    for (const flag of ['isInline', 'isLeaf', 'isTextblock', 'isAtom', 'isBlock'] as const) {
      if (x[flag] !== y[flag]) out.push(`node ${name}: ${flag}`);
    }
    if ((x.contentMatch.defaultType?.name ?? null) !== (y.contentMatch.defaultType?.name ?? null))
      out.push(`node ${name}: default content type`);
    if (x.markSet?.map((m) => m.name).join(',') !== y.markSet?.map((m) => m.name).join(','))
      out.push(`node ${name}: allowed marks`);
    out.push(...attrDifferences(`node ${name}`, x.spec.attrs ?? {}, y.spec.attrs ?? {}));
  }

  for (const name of bMarks) {
    const x = a.marks[name] as MarkType | undefined;
    const y = b.marks[name] as MarkType;
    if (x === undefined) {
      out.push(`mark ${name}: missing`);
      continue;
    }
    // `rank` is a field of MarkType at run time. The types of ProseMirror do not declare it.
    const xRank = (x as unknown as { rank: number }).rank;
    const yRank = (y as unknown as { rank: number }).rank;
    if (xRank !== yRank) out.push(`mark ${name}: rank ${xRank} != ${yRank}`);
    for (const field of MARK_FIELDS) {
      const xv: unknown = (x.spec as Record<string, unknown>)[field];
      const yv: unknown = (y.spec as Record<string, unknown>)[field];
      if (xv !== yv) out.push(`mark ${name}: field ${field}: ${String(xv)} != ${String(yv)}`);
    }
    out.push(...attrDifferences(`mark ${name}`, x.spec.attrs ?? {}, y.spec.attrs ?? {}));
    for (const other of bMarks) {
      const xo = a.marks[other] as MarkType;
      const yo = b.marks[other] as MarkType;
      if (x.excludes(xo) !== y.excludes(yo)) out.push(`mark ${name}: excludes ${other}`);
    }
  }
  return out;
}

function attrDifferences(
  where: string,
  a: Record<string, { default?: unknown; validate?: unknown }>,
  b: Record<string, { default?: unknown; validate?: unknown }>,
): string[] {
  const out: string[] = [];
  const an = Object.keys(a);
  const bn = Object.keys(b);
  if (an.join(',') !== bn.join(',')) out.push(`${where}: attribute names ${an} != ${bn}`);
  for (const name of bn) {
    const x = a[name];
    const y = b[name];
    if (x === undefined || y === undefined) continue;
    if ('default' in x !== 'default' in y) out.push(`${where}: attribute ${name}: has default`);
    if (x.default !== y.default) out.push(`${where}: attribute ${name}: default`);
    if (x.validate !== y.validate) out.push(`${where}: attribute ${name}: validate function`);
  }
  return out;
}

describe('the editor schema and the core schema', () => {
  it('have no difference in names, order, fields, attributes, ranks and excludes', () => {
    expect(schemaDifferences(local, core)).toEqual([]);
  });

  it('finds a difference in a changed schema (the test can fail)', () => {
    const changed = createProseMirrorSchema();
    (changed.marks.code.spec as Record<string, unknown>).inclusive = false;
    expect(schemaDifferences(local, changed)).toContain(
      'mark code: field inclusive: undefined != false',
    );
  });

  it('declares each core attribute in its local extension with rendered: false', () => {
    const declared = getAttributesFromExtensions(schemaExtensions());
    const problems: string[] = [];
    for (const [kind, types] of [
      ['node', core.nodes],
      ['mark', core.marks],
    ] as const) {
      for (const [name, type] of Object.entries(types)) {
        if (name === 'text') continue;
        const coreNames = Object.keys(type.spec.attrs ?? {}).sort();
        const mine = declared.filter((item) => item.type === name);
        const localNames = mine.map((item) => item.name).sort();
        if (coreNames.join(',') !== localNames.join(','))
          problems.push(`${kind} ${name}: ${localNames} != ${coreNames}`);
        for (const item of mine) {
          if (item.attribute.rendered !== false)
            problems.push(`${kind} ${name}.${item.name}: rendered`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('has a render rule for each node type and each mark type', () => {
    for (const type of Object.values(local.nodes)) {
      // The top node and text nodes have no render rule in ProseMirror.
      if (type.name === 'text' || type.name === 'doc') continue;
      expect(typeof type.spec.toDOM, type.name).toBe('function');
    }
    for (const type of Object.values(local.marks)) {
      expect(typeof type.spec.toDOM, type.name).toBe('function');
    }
  });
});

describe('the Markdown fixtures in the editor schema (A2)', () => {
  const entries = fixtureEntries();

  it('has the fixtures of M2', () => {
    expect(entries.length).toBeGreaterThanOrEqual(644);
  });

  it(
    'loads each fixture with the core loader and gives the same JSON and text',
    () => {
      const failures: string[] = [];
      const serializer = DOMSerializer.fromSchema(local);
      const parser = DOMParser.fromSchema(local);
      for (const entry of entries) {
        try {
          const file = readMarkdownFile(fixtureInput(entry));
          const json = mdastToProseMirror(file.tree);
          const mine = nodeFromJson(local, json);
          checkNode(mine);
          const theirs = nodeFromJson(core, json);
          checkNode(theirs);
          if (JSON.stringify(mine.toJSON()) !== JSON.stringify(theirs.toJSON())) {
            failures.push(`${entry.group}/${entry.name}: JSON`);
            continue;
          }
          const a = writeMarkdownFile({
            frontMatter: file.frontMatter,
            tree: proseMirrorToMdast(mine.toJSON() as never),
          });
          const b = writeMarkdownFile({
            frontMatter: file.frontMatter,
            tree: proseMirrorToMdast(theirs.toJSON() as never),
          });
          if (a !== b) failures.push(`${entry.group}/${entry.name}: text`);
          // A render of the document with the render rules gives no error (review R3).
          const fragment = serializer.serializeFragment(mine.content);
          parser.parse(fragment as unknown as HTMLElement);
        } catch (error) {
          failures.push(`${entry.group}/${entry.name}: ${String(error)}`);
        }
      }
      expect(failures).toEqual([]);
    },
    FIXTURE_TEST_TIME_MS,
  );
});
