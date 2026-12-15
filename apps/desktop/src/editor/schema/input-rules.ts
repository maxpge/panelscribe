// Input rules: guard G1 and the inline math rule with guard G7 (docs/M3-DESIGN.md Section 6.7).

import { InputRule } from '@tiptap/core';
import type { EditorState } from '@tiptap/pm/state';
import type { NodeType } from '@tiptap/pm/model';

/**
 * True if the text at the position is code: a code span, a code block or a raw node. The core `code`
 * mark has no `code: true`, thus Tiptap does not stop the rules itself (guard G1).
 */
export function isCodeContext(state: EditorState, pos: number): boolean {
  const $pos = state.doc.resolve(Math.max(0, Math.min(pos, state.doc.content.size)));
  if ($pos.parent.type.spec.code) return true;
  const hasCode = (marks: readonly { type: { name: string } }[] | undefined): boolean =>
    marks?.some((mark) => mark.type.name === 'code') ?? false;
  if (hasCode($pos.nodeBefore?.marks) || hasCode($pos.nodeAfter?.marks)) return true;
  if (state.selection.from === pos && hasCode(state.storedMarks ?? undefined)) return true;
  return false;
}

/** Guard G1: each rule does nothing in code. The typed character then goes into the text. */
export function guardInputRules(rules: readonly InputRule[]): InputRule[] {
  return rules.map(
    (rule) =>
      new InputRule({
        find: rule.find,
        undoable: rule.undoable,
        handler: (props) => {
          if (isCodeContext(props.state, props.range.from)) return null;
          if (isCodeContext(props.state, props.range.to)) return null;
          return rule.handler(props);
        },
      }),
  );
}

/**
 * The inline math rule `$x$` with guard G7. The rule runs when the user types the character after the
 * closing `$`: a character that is not a space must come before the closing `$`, and no digit can
 * follow it (the Pandoc rule). The opening `$` must not follow a backslash or a `$`. An empty TeX text
 * gives no node (guard G6).
 */
export function inlineMathInputRule(type: NodeType): InputRule {
  return new InputRule({
    find: /(^|[^$\\])\$([^\s$](?:[^$\n]*[^\s$\\])?)\$([^\d$\n])$/,
    handler: ({ state, range, match }) => {
      const lead = match[1] ?? '';
      const latex = match[2] ?? '';
      const after = match[3] ?? '';
      if (latex === '') return null;
      if (isCodeContext(state, range.from) || isCodeContext(state, range.to)) return null;
      const start = range.from + lead.length;
      // Tiptap inserts the typed character before the rule runs. Thus the range can contain it.
      const text = state.doc.textBetween(range.from, range.to, undefined, '￼');
      const end =
        text.endsWith(after) && text.length === match[0].length
          ? range.to - after.length
          : range.to;
      if (end <= start) return null;
      state.tr.replaceWith(start, end, type.create({ latex }));
    },
  });
}
