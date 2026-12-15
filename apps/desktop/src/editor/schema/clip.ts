// The internal clipboard (docs/M3-DESIGN.md Section 6.4, rule S17).
//
// At each copy and cut, the editor keeps the slice as ProseMirror JSON in memory with a random token.
// The text/html form gets the token in `data-ps-clip` on each raw node and anchor. A paste that has
// the token of the last copy uses the kept slice. The token is not a secret: it only connects a paste
// to the last copy of the same session.

interface KeptCopy {
  token: string;
  slice: unknown;
  /** The text/plain form of the copy, with LF line ends. */
  text: string | null;
}

let kept: KeptCopy | null = null;

function newToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Keep the JSON of a copied slice. Give the new token. */
export function keepCopy(slice: unknown, text: string | null = null): string {
  kept = { token: newToken(), slice, text: text === null ? null : text.replace(/\r\n?/g, '\n') };
  return kept.token;
}

/** The kept slice JSON if the text is the text/plain form of the last copy, else null. */
export function keptSliceForText(text: string): unknown {
  if (kept === null || kept.text === null || kept.text === '') return null;
  return text.replace(/\r\n?/g, '\n') === kept.text ? kept.slice : null;
}

/** The token of the last copy, or null. The render rules of raw nodes and anchors write it. */
export function copyToken(): string | null {
  return kept?.token ?? null;
}

/** True if the token is the token of the last copy. */
export function isKnownToken(token: string | null | undefined): boolean {
  return kept !== null && typeof token === 'string' && token === kept.token;
}

/** The kept slice JSON of the token, or null. */
export function keptSlice(token: string | null | undefined): unknown {
  return isKnownToken(token) && kept !== null ? kept.slice : null;
}

/** Forget the kept copy. Only for tests. */
export function forgetCopy(): void {
  kept = null;
}
