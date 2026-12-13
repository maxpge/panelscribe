// Parse YAML and JSON text into plain data, with issues for syntax errors.

import { parseDocument } from 'yaml';
import { makeIssue, type ValidationIssue } from '../validate/issues.js';

export interface TextParseResult {
  /** The parsed value, or undefined if the text has a syntax error. */
  value: unknown;
  issues: ValidationIssue[];
}

/**
 * Parse YAML 1.2 text (core schema).
 * The line numbers in the issues start at 1. Use lineOffset if the YAML text starts later in the file.
 */
export function parseYamlText(text: string, path: string, lineOffset = 0): TextParseResult {
  const doc = parseDocument(text, { prettyErrors: true, uniqueKeys: true });
  const issues: ValidationIssue[] = [];
  for (const error of doc.errors) {
    const position = error.linePos?.[0];
    const line = (position?.line ?? 1) + lineOffset;
    const column = position?.col ?? 1;
    if (error.code === 'DUPLICATE_KEY') {
      issues.push(
        makeIssue('yaml.duplicate_key', 'error', path, 'validate.yaml_duplicate_key', {
          line,
          column,
        }),
      );
    } else {
      issues.push(
        makeIssue('yaml.syntax', 'error', path, 'validate.yaml_syntax', { line, column }),
      );
    }
  }
  for (const warning of doc.warnings) {
    const position = warning.linePos?.[0];
    issues.push(
      makeIssue('yaml.warning', 'warning', path, 'validate.yaml_warning', {
        line: (position?.line ?? 1) + lineOffset,
        column: position?.col ?? 1,
      }),
    );
  }
  if (doc.errors.length > 0) return { value: undefined, issues };
  return { value: doc.toJS({ maxAliasCount: 100 }), issues };
}

/** Find the line and the column of a character offset. Both start at 1. */
function lineAndColumn(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const lines = before.split('\n');
  return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
}

/** Parse JSON text. */
export function parseJsonText(text: string, path: string): TextParseResult {
  try {
    return { value: JSON.parse(text.replace(/^\uFEFF/, '')) as unknown, issues: [] };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const match = /position (\d+)/.exec(message);
    if (match) {
      const { line, column } = lineAndColumn(text, Number(match[1]));
      return {
        value: undefined,
        issues: [makeIssue('json.syntax', 'error', path, 'validate.json_syntax', { line, column })],
      };
    }
    if (/end of (?:JSON )?input/i.test(message)) {
      const { line, column } = lineAndColumn(text, text.length);
      return {
        value: undefined,
        issues: [makeIssue('json.syntax', 'error', path, 'validate.json_syntax', { line, column })],
      };
    }
    return {
      value: undefined,
      issues: [makeIssue('json.syntax', 'error', path, 'validate.json_syntax_no_position')],
    };
  }
}
