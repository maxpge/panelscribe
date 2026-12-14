// The ProseMirror part of the Markdown mapper (milestone M2a, part B). docs/M2-DESIGN.md Section 11
// gives the rules.
//
// Part B owns this file and the other files in this folder. "../index.ts" exports this file.
// Thus part B adds its exports here, and does not change "../index.ts".

export { mdastToProseMirror } from './to-prosemirror.js';
export { proseMirrorToMdast } from './from-prosemirror.js';
export {
  PM_MARK_NAMES,
  PM_NODE_NAMES,
  createProseMirrorSchema,
  proseMirrorSchemaSpec,
} from './schema.js';
