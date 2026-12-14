// Paths of child indexes for error messages. A path is a chain of links to the parent. Thus a new child
// path costs one object, and deep nesting stays linear. The mapper makes the array only for an error.

/** One child index and the path of the parent. */
export interface PathLink {
  readonly index: number;
  readonly parent: PathLink | null;
}

/** Make the path of a child. */
export function childPath(parent: PathLink | null, index: number): PathLink {
  return { index, parent };
}

/** Make the array of child indexes, from the root to the node. */
export function pathArray(link: PathLink | null): number[] {
  const out: number[] = [];
  for (let current = link; current !== null; current = current.parent) out.push(current.index);
  return out.reverse();
}
