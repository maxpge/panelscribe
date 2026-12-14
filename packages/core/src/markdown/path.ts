// Tree paths as linked lists (docs/M2-DESIGN.md Section 12.5).
//
// A walk of a deep tree must not copy the path array at each node. Else the time and the memory are
// quadratic in the depth. A link has the index and the link of the parent. A walk makes the array
// only when it records a problem.

/** A path from the root to a node: the last index and the path of the parent. Null is the root. */
export interface PathLink {
  readonly parent: PathLink | null;
  readonly index: number;
}

/** The path of the child at `index` of the node at `parent`. */
export function childPath(parent: PathLink | null, index: number): PathLink {
  return { parent, index };
}

/** The indexes of a path, from the root. */
export function pathArray(link: PathLink | null): number[] {
  const result: number[] = [];
  for (let at = link; at !== null; at = at.parent) result.push(at.index);
  return result.reverse();
}
