// Change schema errors into project issues with message keys.

import { explainInvalidId } from '../ids.js';
import type { SchemaError } from '../schemas/index.js';
import { makeIssue, type IssueParams, type ValidationIssue } from '../validate/issues.js';

/** Split a JSON pointer into its parts. */
function pointerParts(pointer: string): string[] {
  if (pointer === '') return [];
  return pointer
    .slice(1)
    .split('/')
    .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'));
}

/** Get the value at a JSON pointer. */
function valueAt(data: unknown, pointer: string): unknown {
  let value = data;
  for (const part of pointerParts(pointer)) {
    if (value === null || typeof value !== 'object') return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

/**
 * Make a readable field name from a JSON pointer, for example "/panels/2/id" gives "panels[3].id".
 * List items count from 1.
 */
export function fieldName(pointer: string, extra?: string): string {
  const parts = pointerParts(pointer);
  if (extra !== undefined) parts.push(extra);
  let name = '';
  for (const part of parts) {
    if (/^\d+$/.test(part)) name += `[${Number(part) + 1}]`;
    else name += name === '' ? part : `.${part}`;
  }
  return name;
}

function display(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return '';
  return JSON.stringify(value);
}

/**
 * The names of the JSON Schema types in user text. docs/FORMAT.md uses the same names.
 * Ajv gives the JSON Schema names, for example "string". The user does not know these names.
 */
const TYPE_NAMES: Record<string, string> = {
  string: 'text',
  array: 'list',
  boolean: 'true or false',
  object: 'group of fields',
};

/** Give the user names of one or more JSON Schema types, for example "text or null". */
export function typeNames(type: unknown): string {
  const types = Array.isArray(type) ? type : [type];
  return types.map((name) => TYPE_NAMES[String(name)] ?? String(name)).join(' or ');
}

const ID_DEFS = ['#/$defs/id/', '#/$defs/nullable_id/'];
const ID_KEYWORDS = new Set(['pattern', 'maxLength', 'minLength', 'not']);

/** Message keys for "pattern" errors on known fields. The key is the last part of the field name. */
const PATTERN_MESSAGES: Record<string, string> = {
  project_id: 'validate.project_id_pattern',
  orcid: 'validate.orcid_pattern',
  uri: 'validate.uri_pattern',
};

function idIssue(path: string, field: string, id: string): ValidationIssue | null {
  const reason = explainInvalidId(id);
  if (reason === null) return null;
  return makeIssue('id.invalid', 'error', path, `id.problem.${reason}`, { id, field, reason });
}

function convert(error: SchemaError, data: unknown, path: string): ValidationIssue | null {
  const field = fieldName(error.instancePath);
  const value = valueAt(data, error.instancePath);
  const params = error.params;
  const base: IssueParams = { field };

  // An error in "propertyNames": a key of an object is not valid.
  if (error.propertyName !== undefined) {
    const name = error.propertyName;
    if (error.schemaPath.includes('citation_key')) {
      return makeIssue('citation_key.invalid', 'error', path, 'validate.citation_key_invalid', {
        field,
        key: name,
      });
    }
    return idIssue(path, fieldName(error.instancePath, name), name);
  }
  if (
    ID_DEFS.some((prefix) => error.schemaPath.startsWith(prefix)) &&
    ID_KEYWORDS.has(error.keyword)
  ) {
    return typeof value === 'string' ? idIssue(path, field, value) : null;
  }

  switch (error.keyword) {
    case 'required':
      return makeIssue('schema.required', 'error', path, 'validate.field_missing', {
        field: fieldName(error.instancePath, String(params.missingProperty)),
      });
    case 'additionalProperties':
      return makeIssue('schema.unknown_field', 'warning', path, 'validate.field_unknown', {
        field: fieldName(error.instancePath, String(params.additionalProperty)),
      });
    case 'type': {
      if (error.instancePath === '') {
        return makeIssue('schema.not_mapping', 'error', path, 'validate.not_mapping');
      }
      const expected = typeNames(params.type);
      return makeIssue('schema.type', 'error', path, 'validate.field_type', { ...base, expected });
    }
    case 'enum': {
      const allowed = Array.isArray(params.allowedValues) ? params.allowedValues.map(display) : [];
      return makeIssue('schema.enum', 'error', path, 'validate.field_enum', {
        ...base,
        value: display(value),
        allowed: allowed.join(', '),
      });
    }
    case 'const':
      if (field === 'format_version') {
        return makeIssue('schema.format_version', 'error', path, 'validate.format_version', {
          ...base,
          value: display(value),
          supported: display(params.allowedValue),
        });
      }
      return makeIssue('schema.const', 'error', path, 'validate.field_const', {
        ...base,
        allowed: display(params.allowedValue),
      });
    case 'pattern': {
      const last = pointerParts(error.instancePath).at(-1) ?? '';
      const messageKey = PATTERN_MESSAGES[last] ?? 'validate.field_pattern';
      return makeIssue('schema.pattern', 'error', path, messageKey, {
        ...base,
        value: display(value),
      });
    }
    case 'format':
      return makeIssue(
        'schema.format',
        'error',
        path,
        params.format === 'email' ? 'validate.email_format' : 'validate.field_invalid',
        { ...base, value: display(value) },
      );
    case 'minLength':
      if (params.limit === 1) {
        return makeIssue('schema.empty', 'error', path, 'validate.field_empty', base);
      }
      return makeIssue('schema.too_short', 'error', path, 'validate.field_too_short', {
        ...base,
        limit: Number(params.limit),
      });
    case 'maxLength':
      return makeIssue('schema.too_long', 'error', path, 'validate.field_too_long', {
        ...base,
        limit: Number(params.limit),
      });
    case 'minimum':
    case 'exclusiveMinimum':
      return makeIssue('schema.range', 'error', path, 'validate.field_too_small', {
        ...base,
        limit: Number(params.limit),
      });
    case 'maximum':
    case 'exclusiveMaximum':
      return makeIssue('schema.range', 'error', path, 'validate.field_too_large', {
        ...base,
        limit: Number(params.limit),
      });
    case 'minItems':
      return makeIssue('schema.item_count', 'error', path, 'validate.field_too_few_items', {
        ...base,
        limit: Number(params.limit),
      });
    case 'maxItems':
      return makeIssue('schema.item_count', 'error', path, 'validate.field_too_many_items', {
        ...base,
        limit: Number(params.limit),
      });
    default:
      return makeIssue('schema.invalid', 'error', path, 'validate.field_invalid', base);
  }
}

/**
 * Change schema errors into issues. The function removes repeated issues:
 * it keeps one issue for each combination of code and field.
 */
export function schemaErrorsToIssues(
  errors: readonly SchemaError[],
  data: unknown,
  path: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  // A type error makes other errors at the same location unnecessary.
  const typeErrorAt = new Set(
    errors.filter((e) => e.keyword === 'type').map((e) => e.instancePath),
  );
  for (const error of errors) {
    // The "propertyNames" error repeats the errors for the key. Use only the errors for the key.
    if (error.keyword === 'propertyNames') continue;
    if (error.keyword !== 'type' && typeErrorAt.has(error.instancePath)) continue;
    const item = convert(error, data, path);
    if (item === null) continue;
    const key = `${item.code}|${String(item.params.field)}|${String(item.params.id ?? item.params.key ?? '')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push(item);
  }
  return issues;
}
