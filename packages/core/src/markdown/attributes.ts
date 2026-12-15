// Attribute values of the tree (docs/M2B-DESIGN.md Sections 6, 8 and 10.1).

import type { MdAttributes } from './types.js';

/** A copy of the attributes, with new arrays. */
export function copyAttributes(attributes: MdAttributes): MdAttributes {
  return {
    id: attributes.id,
    classes: [...attributes.classes],
    keyValues: attributes.keyValues.map(([key, value]): [string, string] => [key, value]),
  };
}

/**
 * Step N14: the ID "" becomes null. Empty classes go away. Each CRLF, CR and LF in a value becomes
 * one space. The order of the classes and the pairs does not change. A value that is not a string
 * does not change: checkMarkdownTree gives the problem `attributes-invalid` for it.
 */
export function normalizeAttributes(attributes: MdAttributes): MdAttributes {
  return {
    id: attributes.id === '' ? null : attributes.id,
    classes: attributes.classes.filter((name) => name !== ''),
    keyValues: attributes.keyValues.map(([key, value]): [string, string] => [
      key,
      typeof value === 'string' ? value.replace(/\r\n|\r|\n/g, ' ') : value,
    ]),
  };
}

/** True for attributes with no ID, no class and no pair. */
export function isEmptyAttributes(attributes: MdAttributes): boolean {
  return (
    (attributes.id === null || attributes.id === '') &&
    attributes.classes.length === 0 &&
    attributes.keyValues.length === 0
  );
}

/** Rule N17: equal attributes have the same ID, the same classes in order and the same pairs in order. */
export function sameAttributes(a: MdAttributes, b: MdAttributes): boolean {
  if (a.id !== b.id) return false;
  if (a.classes.length !== b.classes.length || a.keyValues.length !== b.keyValues.length) {
    return false;
  }
  if (a.classes.some((name, index) => name !== b.classes[index])) return false;
  return a.keyValues.every(([key, value], index) => {
    const other = b.keyValues[index];
    return other !== undefined && other[0] === key && other[1] === value;
  });
}
