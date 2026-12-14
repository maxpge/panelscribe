// Access to the JSON Schemas and to the precompiled validators.
// The validators come from scripts/generate-validators.ts. They do not use eval.

import figureSchema from '../../schemas/figure.schema.json' with { type: 'json' };
import profileSchema from '../../schemas/profile.schema.json' with { type: 'json' };
import projectSchema from '../../schemas/project.schema.json' with { type: 'json' };
import referencesLockSchema from '../../schemas/references-lock.schema.json' with { type: 'json' };
import resultSchema from '../../schemas/result.schema.json' with { type: 'json' };
import tableSchema from '../../schemas/table.schema.json' with { type: 'json' };
import * as generated from './validators.generated.js';

/** The schema names. The file of each schema is schemas/<name>.schema.json. */
export const SCHEMA_NAMES = [
  'project',
  'result',
  'figure',
  'table',
  'references-lock',
  'profile',
] as const;

export type SchemaName = (typeof SCHEMA_NAMES)[number];

/** One error from a schema validator (a subset of the Ajv error object). */
export interface SchemaError {
  instancePath: string;
  schemaPath: string;
  keyword: string;
  params: Record<string, unknown>;
  /** Set for errors in "propertyNames": the property name that is not valid. */
  propertyName?: string;
}

type CompiledValidator = ((data: unknown) => boolean) & { errors?: SchemaError[] | null };

const VALIDATORS: Record<SchemaName, CompiledValidator> = {
  project: generated.project as unknown as CompiledValidator,
  result: generated.result as unknown as CompiledValidator,
  figure: generated.figure as unknown as CompiledValidator,
  table: generated.table as unknown as CompiledValidator,
  'references-lock': generated.referencesLock as unknown as CompiledValidator,
  profile: generated.profile as unknown as CompiledValidator,
};

/** The JSON Schemas, as objects. */
export const SCHEMAS: Readonly<Record<SchemaName, Readonly<Record<string, unknown>>>> = {
  project: projectSchema,
  result: resultSchema,
  figure: figureSchema,
  table: tableSchema,
  'references-lock': referencesLockSchema,
  profile: profileSchema,
};

/** Validate data with one schema. Return an empty list if the data is valid. */
export function runSchema(name: SchemaName, data: unknown): SchemaError[] {
  const validate = VALIDATORS[name];
  if (validate(data)) return [];
  return [...(validate.errors ?? [])];
}

/**
 * Return the top-level keys of a file type in the fixed order.
 * The order of "properties" in the schema is the order of the keys in the file.
 */
export function getKeyOrder(name: SchemaName): string[] {
  const properties = SCHEMAS[name].properties;
  return properties && typeof properties === 'object' ? Object.keys(properties) : [];
}
