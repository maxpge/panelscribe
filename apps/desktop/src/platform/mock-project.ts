// The files of the example project for the mock adapter.
// Vite reads fixtures/projects/minimal at build time. Text files become strings.
// Other files (for example PNG images) become URLs. The mock adapter does not read them as text.

/** One file of the example project. */
export type MockFile = { kind: 'text'; text: string } | { kind: 'binary'; url: string };

const FIXTURE_PREFIX = '../../../../fixtures/projects/minimal/';

const textFiles = import.meta.glob<string>(
  '../../../../fixtures/projects/minimal/**/*.{yaml,yml,md,json,csv,txt}',
  { query: '?raw', import: 'default', eager: true },
);

const binaryFiles = import.meta.glob<string>(
  [
    '../../../../fixtures/projects/minimal/**/*',
    '!../../../../fixtures/projects/minimal/**/*.{yaml,yml,md,json,csv,txt}',
  ],
  { query: '?url', import: 'default', eager: true },
);

function relativePath(globKey: string): string {
  if (!globKey.startsWith(FIXTURE_PREFIX))
    throw new Error(`The path ${globKey} is not in the fixture folder.`);
  return globKey.slice(FIXTURE_PREFIX.length);
}

function collect(): ReadonlyMap<string, MockFile> {
  const files = new Map<string, MockFile>();
  for (const [key, text] of Object.entries(textFiles)) {
    files.set(relativePath(key), { kind: 'text', text });
  }
  for (const [key, url] of Object.entries(binaryFiles)) {
    files.set(relativePath(key), { kind: 'binary', url });
  }
  return files;
}

/** The files of fixtures/projects/minimal. Each key is a path relative to the project root. */
export const MOCK_PROJECT_FILES: ReadonlyMap<string, MockFile> = collect();
