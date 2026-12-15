// The connection between the save controller and the editor chunk (docs/M3-DESIGN.md Section 14.3).
//
// The sessions module has no static import of Tiptap. The editor chunk gives these functions when a
// file opens in a view. The editor state is opaque to the save controller.

/** A place in the document: the index of the top-level block and the text offset in the block. */
export interface BlockPlace {
  block: number;
  offset: number;
  /** FNV-1a of the start of the block text (FORMAT.md Section 13.6), or "" if not known. */
  blockHash: string;
}

export interface DocumentHost {
  /**
   * OP8 and OP9: load the document JSON with the core loader (`nodeFromJson` and `checkNode`) and make
   * a new editor state with the plugins of the editor. Put the cursor at the place. Throws if the JSON
   * does not agree with the schema.
   */
  createState(json: unknown, place: BlockPlace | null): unknown;
  /** The JSON of the document of a state (`doc.toJSON()`). */
  docJson(state: unknown): unknown;
  /** A plain text of the document: the text of each block, with a blank line between blocks. */
  plainText(state: unknown): string;
  /** The place of the cursor of a state. */
  place(state: unknown): BlockPlace | null;
}
