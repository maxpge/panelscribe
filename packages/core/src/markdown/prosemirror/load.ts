// Load ProseMirror JSON with a schema, with no recursion (docs/M2B-DESIGN.md Section 11.2).
//
// `nodeFromJson` does the same as `Node.fromJSON` of prosemirror-model 1.25.13, and `checkNode` does the
// same as `Node.check()`. Both use an explicit stack. Thus deep nesting does not overflow the call stack
// in the mapper (open issue O8 of docs/M2-DESIGN.md). The mark check of `Node.check()` compares each
// mark of a node with each other mark of the node. `checkNode` uses a set of keys, thus the time is
// linear also for a text with many span marks.

import {
  Fragment,
  type AttributeSpec,
  type Attrs,
  type Mark,
  type MarkType,
  type Node as PmNode,
  type NodeType,
  type Schema,
} from 'prosemirror-model';

interface BuildFrame {
  json: Record<string, unknown>;
  marks: readonly Mark[] | undefined;
  children: readonly unknown[];
  built: PmNode[];
  index: number;
}

function marksOf(schema: Schema, json: Record<string, unknown>): readonly Mark[] | undefined {
  if (!json.marks) return undefined;
  if (!Array.isArray(json.marks)) throw new RangeError('Invalid mark data for Node.fromJSON');
  return json.marks.map((mark) => schema.markFromJSON(mark));
}

/**
 * Make a node from its JSON form, as `Node.fromJSON` does: the same checks, the same errors and the
 * same result (adjacent text nodes with the same marks become one node).
 */
export function nodeFromJson(schema: Schema, input: unknown): PmNode {
  let result: PmNode | undefined;
  const stack: BuildFrame[] = [];
  const finish = (node: PmNode): void => {
    const parent = stack[stack.length - 1];
    if (parent === undefined) result = node;
    else parent.built.push(node);
  };
  const open = (value: unknown): void => {
    if (!value || typeof value !== 'object')
      throw new RangeError('Invalid input for Node.fromJSON');
    const json = value as Record<string, unknown>;
    const marks = marksOf(schema, json);
    if (json.type === 'text') {
      if (typeof json.text !== 'string') throw new RangeError('Invalid text node in JSON');
      finish(schema.text(json.text, marks));
      return;
    }
    let children: readonly unknown[] = [];
    if (json.content) {
      if (!Array.isArray(json.content)) {
        throw new RangeError('Invalid input for Fragment.fromJSON');
      }
      children = json.content;
    }
    stack.push({ json, marks, children, built: [], index: 0 });
  };
  open(input);
  while (stack.length > 0) {
    const frame = stack[stack.length - 1] as BuildFrame;
    if (frame.index < frame.children.length) {
      const child = frame.children[frame.index];
      frame.index += 1;
      open(child);
      continue;
    }
    stack.pop();
    const name = frame.json.type as string;
    const type = (schema.nodes as Partial<Record<string, NodeType>>)[name];
    if (type === undefined) throw new RangeError(`Unknown node type: ${name}`);
    finish(type.create(frame.json.attrs as Attrs, Fragment.fromArray(frame.built), frame.marks));
  }
  return result as PmNode;
}

/** Check the attributes of a node or a mark, as prosemirror-model does in `Node.check()`. */
function checkAttrs(
  specs: Readonly<Record<string, AttributeSpec>> | undefined,
  values: Attrs,
  kind: 'node' | 'mark',
  name: string,
): void {
  const known = specs ?? {};
  for (const key in values) {
    if (!(key in known))
      throw new RangeError(`Unsupported attribute ${key} for ${kind} of type ${name}`);
  }
  for (const key in known) {
    const validate = known[key]?.validate;
    if (typeof validate === 'function') {
      validate(values[key]);
    } else if (typeof validate === 'string') {
      const value: unknown = values[key];
      const actual = value === null ? 'null' : typeof value;
      if (!validate.split('|').includes(actual)) {
        throw new RangeError(
          `Expected value of type ${validate} for attribute ${key} on type ${name}, got ${actual}`,
        );
      }
    }
  }
}

/** The rank of each mark type: its index in the mark order of the schema. */
const RANKS = new WeakMap<Schema, Map<MarkType, number>>();

function rankOf(type: MarkType): number {
  let ranks = RANKS.get(type.schema);
  if (ranks === undefined) {
    ranks = new Map(Object.values(type.schema.marks).map((markType, index) => [markType, index]));
    RANKS.set(type.schema, ranks);
  }
  return ranks.get(type) ?? -1;
}

/** A key of a mark: equal marks (`Mark.eq`) have equal keys. The object keys are in sorted order. */
function markKey(mark: Mark): string {
  return `${mark.type.name}\u0000${JSON.stringify(mark.attrs, (_key, value: unknown) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((name) => [name, record[name]]),
    );
  })}`;
}

/**
 * The mark check of `Node.check()`: the marks are a valid mark set. They are in rank order, no mark
 * excludes another mark of the set, and no two marks are equal. Different from prosemirror-model, the
 * time is linear in the number of marks.
 */
function checkMarkSet(node: PmNode): void {
  const marks = node.marks;
  if (marks.length < 2) return;
  const fail = (): never => {
    throw new RangeError(
      `Invalid collection of marks for node ${node.type.name}: ${marks.map((mark) => mark.type.name).join(',')}`,
    );
  };
  const types: MarkType[] = [];
  const seen = new Map<string, Mark[]>();
  let rank = -1;
  for (const mark of marks) {
    const markRank = rankOf(mark.type);
    if (markRank < rank) fail();
    if (markRank !== rank) types.push(mark.type);
    else if (mark.type.excludes(mark.type)) fail();
    rank = markRank;
    const key = markKey(mark);
    const equal = seen.get(key);
    if (equal === undefined) seen.set(key, [mark]);
    else if (equal.some((other) => other.eq(mark))) fail();
    else equal.push(mark);
  }
  for (let first = 0; first < types.length; first += 1) {
    for (let second = first + 1; second < types.length; second += 1) {
      const a = types[first] as MarkType;
      const b = types[second] as MarkType;
      if (a.excludes(b) || b.excludes(a)) fail();
    }
  }
}

/**
 * Check a node and all nodes in it, as `Node.check()` does: the content, the attributes and the marks
 * of each node. Throws a `RangeError` for the first problem.
 */
export function checkNode(root: PmNode): void {
  const stack: PmNode[] = [root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (!node.type.validContent(node.content)) {
      throw new RangeError(`Invalid content for node ${node.type.name}`);
    }
    checkAttrs(node.type.spec.attrs, node.attrs, 'node', node.type.name);
    for (const mark of node.marks)
      checkAttrs(mark.type.spec.attrs, mark.attrs, 'mark', mark.type.name);
    checkMarkSet(node);
    for (let index = node.childCount - 1; index >= 0; index -= 1) stack.push(node.child(index));
  }
}
