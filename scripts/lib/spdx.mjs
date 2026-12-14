// Parse and check SPDX licence expressions, for example "MIT OR Apache-2.0".
// The check finds if an expression gives a licence that agrees with AGPL-3.0-or-later.

/**
 * Licences that agree with AGPL-3.0-or-later. The comparison ignores the case of letters.
 * This is a project decision, not legal advice.
 */
export const ALLOWED_LICENCES = [
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'Zlib',
  'Unicode-3.0',
  'Unicode-DFS-2016',
  'MPL-2.0',
  'CC0-1.0',
  'BSL-1.0',
  'LGPL-3.0',
  'LGPL-3.0-only',
  'LGPL-3.0-or-later',
  'GPL-3.0',
  'GPL-3.0-only',
  'GPL-3.0-or-later',
  'AGPL-3.0',
  'AGPL-3.0-only',
  'AGPL-3.0-or-later',
];

/** Licence exceptions that only add permissions. */
export const ALLOWED_EXCEPTIONS = ['LLVM-exception'];

const allowedIds = new Set(ALLOWED_LICENCES.map((id) => id.toLowerCase()));
const allowedExceptions = new Set(ALLOWED_EXCEPTIONS.map((id) => id.toLowerCase()));

/**
 * @typedef {{ type: 'licence', id: string }
 *   | { type: 'with', licence: string, exception: string }
 *   | { type: 'and' | 'or', items: SpdxNode[] }} SpdxNode
 */

/**
 * Change old forms into SPDX forms:
 * - "MIT/Apache-2.0" (old Cargo form) becomes "MIT OR Apache-2.0".
 * - "GPL-3.0+" becomes "GPL-3.0-or-later".
 * @param {string} expression
 */
export function normalizeExpression(expression) {
  return expression
    .trim()
    .replace(/\s*\/\s*/g, ' OR ')
    .replace(/\b((?:A|L)?GPL-\d\.\d)\+/g, '$1-or-later');
}

/**
 * Parse an SPDX expression. The operator order is WITH, then AND, then OR.
 * @param {string} expression
 * @returns {SpdxNode}
 */
export function parseExpression(expression) {
  const tokens = normalizeExpression(expression).match(/\(|\)|[^\s()]+/g) ?? [];
  let position = 0;
  const peek = () => tokens[position];
  const isOperator = (/** @type {string | undefined} */ token, /** @type {string} */ name) =>
    token !== undefined && token.toUpperCase() === name;

  /** @returns {SpdxNode} */
  function parseOr() {
    const items = [parseAnd()];
    while (isOperator(peek(), 'OR')) {
      position += 1;
      items.push(parseAnd());
    }
    return items.length === 1 && items[0] ? items[0] : { type: 'or', items };
  }

  /** @returns {SpdxNode} */
  function parseAnd() {
    const items = [parseWith()];
    while (isOperator(peek(), 'AND')) {
      position += 1;
      items.push(parseWith());
    }
    return items.length === 1 && items[0] ? items[0] : { type: 'and', items };
  }

  /** @returns {SpdxNode} */
  function parseWith() {
    const token = peek();
    if (token === undefined) throw new Error(`The expression "${expression}" ends too early.`);
    if (token === '(') {
      position += 1;
      const inner = parseOr();
      if (peek() !== ')') throw new Error(`The expression "${expression}" has no closing bracket.`);
      position += 1;
      return inner;
    }
    if (token === ')' || ['AND', 'OR', 'WITH'].includes(token.toUpperCase())) {
      throw new Error(`The expression "${expression}" has "${token}" at an incorrect position.`);
    }
    position += 1;
    if (isOperator(peek(), 'WITH')) {
      position += 1;
      const exception = peek();
      if (exception === undefined || exception === '(' || exception === ')') {
        throw new Error(`The expression "${expression}" has no exception after WITH.`);
      }
      position += 1;
      return { type: 'with', licence: token, exception };
    }
    return { type: 'licence', id: token };
  }

  const tree = parseOr();
  if (position !== tokens.length) {
    throw new Error(
      `The expression "${expression}" has extra text: "${tokens.slice(position).join(' ')}".`,
    );
  }
  return tree;
}

/**
 * Find if a parsed expression gives a licence on the allowlist.
 * - OR: one part on the allowlist is sufficient.
 * - AND: all parts must be on the allowlist.
 * - WITH: the licence and the exception must be on the allowlist.
 * @param {SpdxNode} node
 * @returns {boolean}
 */
export function isAllowedNode(node) {
  switch (node.type) {
    case 'licence':
      return allowedIds.has(node.id.toLowerCase());
    case 'with':
      return (
        allowedIds.has(node.licence.toLowerCase()) &&
        allowedExceptions.has(node.exception.toLowerCase())
      );
    case 'or':
      return node.items.some(isAllowedNode);
    case 'and':
      return node.items.every(isAllowedNode);
    default:
      return false;
  }
}

/**
 * Check one licence expression.
 * @param {string} expression
 * @returns {{ allowed: boolean, error: string | null }}
 */
export function checkExpression(expression) {
  try {
    return { allowed: isAllowedNode(parseExpression(expression)), error: null };
  } catch (error) {
    return { allowed: false, error: error instanceof Error ? error.message : String(error) };
  }
}
