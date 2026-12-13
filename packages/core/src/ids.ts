// ID (slug) rules. All parts of Panelscribe use these rules.
// See docs/FORMAT.md, section "IDs".

/** The regular expression for a valid ID. */
export const ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** The same regular expression as text, for JSON Schema and other languages. */
export const ID_PATTERN_SOURCE = '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$';

/** The maximum number of characters in an ID. */
export const ID_MAX_LENGTH = 64;

/** Names that Windows does not accept as file or folder names. An ID cannot be one of these names. */
export const WINDOWS_RESERVED_NAMES: readonly string[] = [
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
];

/** The prefixes for references to project items. A citation key must not start with one of these prefixes. */
export const RESERVED_PREFIXES = ['fig:', 'tab:', 'eq:', 'sec:', 'box:', 'note:', 'vid:'] as const;

export type ReservedPrefix = (typeof RESERVED_PREFIXES)[number];

/** The reason why an ID is not valid. */
export type IdProblem =
  | 'empty'
  | 'too_long'
  | 'contains_dot'
  | 'uppercase'
  | 'invalid_character'
  | 'must_start_with_letter'
  | 'hyphen_position'
  | 'reserved_name';

/** All values of IdProblem, in the order that explainInvalidId tests them. */
export const ID_PROBLEMS: readonly IdProblem[] = [
  'empty',
  'too_long',
  'contains_dot',
  'uppercase',
  'invalid_character',
  'must_start_with_letter',
  'hyphen_position',
  'reserved_name',
];

const RESERVED_SET = new Set(WINDOWS_RESERVED_NAMES);

/** Return true if the value is a valid ID. */
export function isValidId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length <= ID_MAX_LENGTH &&
    ID_PATTERN.test(id) &&
    !RESERVED_SET.has(id)
  );
}

/**
 * Return the reason why the ID is not valid, or null if the ID is valid.
 * The function tests the reasons in a fixed order and gives the first reason that applies.
 */
export function explainInvalidId(id: string): IdProblem | null {
  if (id.length === 0) return 'empty';
  if (id.length > ID_MAX_LENGTH) return 'too_long';
  if (id.includes('.')) return 'contains_dot';
  if (/[A-Z]/.test(id)) return 'uppercase';
  if (/[^a-z0-9-]/.test(id)) return 'invalid_character';
  if (!/^[a-z]/.test(id)) return 'must_start_with_letter';
  if (!ID_PATTERN.test(id)) return 'hyphen_position';
  if (RESERVED_SET.has(id)) return 'reserved_name';
  return null;
}

/** Return the reserved prefix at the start of the key, or null if the key has no reserved prefix. */
export function findReservedPrefix(key: string): ReservedPrefix | null {
  const lower = key.toLowerCase();
  for (const prefix of RESERVED_PREFIXES) {
    if (lower.startsWith(prefix)) return prefix;
  }
  return null;
}
