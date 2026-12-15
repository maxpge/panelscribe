// The label source of the atom chips (docs/M3-DESIGN.md Section 17.3, M5 and M6).
//
// M3 gives no labels: a chip shows the key. M3 marks a key that the project does not know.
// M5 and M6 set a label function ("Fig. 1a", "Smith 2020"). A change of the labels updates the DOM of
// the node views with no transaction.

type Kind = 'citation' | 'reference';

class AtomLabels {
  private labelFn: ((kind: Kind, key: string) => string | null) | null = null;
  private known: { citation: ReadonlySet<string>; reference: ReadonlySet<string> } | null = null;
  private readonly listeners = new Set<() => void>();

  /** The label of a key, or null. M3 gives null. */
  label(kind: Kind, key: string): string | null {
    return this.labelFn === null ? null : this.labelFn(kind, key);
  }

  /** True if the key is known, or if no list of known keys is set. */
  isKnown(kind: Kind, key: string): boolean {
    if (this.known === null) return true;
    return this.known[kind].has(key);
  }

  /** Set the label function (M5, M6). */
  setLabelFunction(fn: ((kind: Kind, key: string) => string | null) | null): void {
    this.labelFn = fn;
    this.notify();
  }

  /** Set the known keys. Null: all keys are known. */
  setKnownKeys(
    known: { citation: ReadonlySet<string>; reference: ReadonlySet<string> } | null,
  ): void {
    if (known !== null && this.known !== null && sameSets(known, this.known)) return;
    this.known = known;
    this.notify();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

function sameSets(
  a: { citation: ReadonlySet<string>; reference: ReadonlySet<string> },
  b: { citation: ReadonlySet<string>; reference: ReadonlySet<string> },
): boolean {
  return sameSet(a.citation, b.citation) && sameSet(a.reference, b.reference);
}

/** The one label source of the editor chunk. */
export const atomLabels = new AtomLabels();
