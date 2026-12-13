// Split a Markdown file into YAML front matter and body text.

export type FrontMatterSplit =
  | {
      kind: 'ok';
      /** The YAML text between the two delimiter lines. */
      yaml: string;
      /** The Markdown text after the closing delimiter line. */
      body: string;
      /** The line number of the first YAML line in the file. Line numbers start at 1. */
      yamlStartLine: number;
    }
  | { kind: 'missing' }
  | { kind: 'unclosed' };

/**
 * Split front matter from Markdown text.
 * The first line must be "---". The front matter ends at the next line that is "---" or "...".
 * The function accepts a byte order mark and CRLF line ends.
 */
export function splitFrontMatter(text: string): FrontMatterSplit {
  const source = text.replace(/^\uFEFF/, '');
  const lines = source.split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') return { kind: 'missing' };
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]?.trimEnd();
    if (line === '---' || line === '...') {
      const yaml = lines.slice(1, index).join('\n');
      // Find the start of the body in the original text, so that the body keeps its line ends.
      let offset = 0;
      for (let count = 0; count <= index; count += 1) {
        const end = source.indexOf('\n', offset);
        offset = end === -1 ? source.length : end + 1;
      }
      return { kind: 'ok', yaml, body: source.slice(offset), yamlStartLine: 2 };
    }
  }
  return { kind: 'unclosed' };
}
