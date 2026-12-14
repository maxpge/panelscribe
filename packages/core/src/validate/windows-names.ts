// The Windows name rules (docs/M1-DESIGN.md, Section 10).
// The Rust backend (crates/backend/src/names.rs) uses the same rules. Both test suites read the shared file
// crates/backend/tests/data/windows-name-cases.json.

/** The maximum length of one name, in UTF-16 code units. */
export const MAX_NAME_UTF16 = 255;
/** The maximum length of a relative path, in UTF-16 code units. */
export const MAX_RELATIVE_PATH_UTF16 = 200;

/** The problem of one name. */
export type WindowsNameProblem =
  'windows_reserved' | 'invalid_character' | 'trailing_dot_or_space' | 'name_too_long';

/** The problem of a relative path: a problem of one part, or a path that is too long. */
export type WindowsPathProblem = WindowsNameProblem | 'path_too_long';

export interface WindowsNameCheck {
  problem: WindowsNameProblem;
  /** The first character that Windows does not accept. Only for "invalid_character". */
  character?: string;
}

export interface WindowsPathCheck {
  problem: WindowsPathProblem;
  /** The part of the path with the problem. Not for "path_too_long". */
  name?: string;
  /** The first character that Windows does not accept. Only for "invalid_character". */
  character?: string;
}

/** The device names of Windows. Windows keeps these names with and without an extension. */
const DEVICE_NAMES: ReadonlySet<string> = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  ...['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '¹', '²', '³'].flatMap((suffix) => [
    `COM${suffix}`,
    `LPT${suffix}`,
  ]),
  'CONIN$',
  'CONOUT$',
]);

/** The characters that Windows does not accept in a name. Windows also does not accept the control characters U+0000 to U+001F. */
const INVALID_CHARACTERS = '<>:"/\\|?*';

function isInvalidCharacter(character: string): boolean {
  const code = character.charCodeAt(0);
  return code <= 0x1f || INVALID_CHARACTERS.includes(character);
}

/** Check one name (one part of a path) against the Windows rules. Return null if Windows accepts the name. */
export function checkWindowsName(name: string): WindowsNameCheck | null {
  // 1. A device name, with or without an extension. The part before the first dot is the device name.
  const dot = name.indexOf('.');
  const base = dot === -1 ? name : name.slice(0, dot);
  if (DEVICE_NAMES.has(base.toUpperCase())) return { problem: 'windows_reserved' };
  // 2. A character that Windows does not accept.
  for (const character of name) {
    if (isInvalidCharacter(character)) return { problem: 'invalid_character', character };
  }
  // 3. A dot or a space at the end.
  if (name.endsWith('.') || name.endsWith(' ')) return { problem: 'trailing_dot_or_space' };
  // 4. The length in UTF-16 code units. A JavaScript string length counts UTF-16 code units.
  if (name.length > MAX_NAME_UTF16) return { problem: 'name_too_long' };
  return null;
}

/** Check each part of a relative path, then the length of the full path. Both "/" and "\" are separators. */
export function checkWindowsPath(relativePath: string): WindowsPathCheck | null {
  const parts = relativePath.split(/[/\\]/).filter((part) => part !== '');
  for (const part of parts) {
    const check = checkWindowsName(part);
    if (check !== null) return { ...check, name: part };
  }
  if (parts.join('/').length > MAX_RELATIVE_PATH_UTF16) return { problem: 'path_too_long' };
  return null;
}

/**
 * Names that the snapshots and the watcher ignore and that do not start with a dot (docs/FORMAT.md, Section 12.4).
 * The operating system or a different program makes these files. Thus the name check does not report them.
 */
export function isSystemFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    name === 'Icon\r' ||
    lower === 'thumbs.db' ||
    lower === 'desktop.ini' ||
    lower === '$recycle.bin' ||
    lower === 'system volume information' ||
    name.startsWith('~$')
  );
}

/** Show a control character as "U+0001". Show other characters with no change. */
export function displayCharacter(character: string): string {
  const code = character.codePointAt(0) ?? 0;
  if (code > 0x1f) return character;
  return `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
}
