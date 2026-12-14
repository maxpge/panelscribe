// Make the precompiled schema validators in src/schemas/validators.generated.ts.
//
// The desktop application runs under a Content Security Policy with no 'unsafe-eval'.
// Thus Ajv cannot compile a schema at run time in the WebView.
// This script compiles all schemas at development time into one ES module.
// A unit test makes sure that the generated file agrees with the schemas.
//
// Run: npm run generate -w packages/core
//
// Note: ajv and ajv-formats are CommonJS packages. In an ES module, the default import is
// the full module object. Thus the code calls the property "default".

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import standalone from 'ajv/dist/standalone/index.js';
import formats from 'ajv-formats';
import { format, resolveConfig } from 'prettier';

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The schema names. Each name is also the file name "<name>.schema.json". */
export const SCHEMA_NAMES = [
  'project',
  'result',
  'figure',
  'table',
  'references-lock',
  'profile',
] as const;

/** The path of the generated file. */
export const GENERATED_FILE = join(packageDir, 'src', 'schemas', 'validators.generated.ts');

const HEADER = `/* eslint-disable */
// @ts-nocheck
// The script scripts/generate-validators.ts makes this file. Do not edit it.
// Run "npm run generate -w packages/core" after a change to a file in schemas/.
`;

/** Make an export name from a schema name, for example "references-lock" gives "referencesLock". */
export function exportName(schemaName: string): string {
  return schemaName.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

/** Read one schema file. */
export function readSchema(name: string): Record<string, unknown> {
  const text = readFileSync(join(packageDir, 'schemas', `${name}.schema.json`), 'utf8');
  return JSON.parse(text) as Record<string, unknown>;
}

/** Make the source text of the generated module. */
export async function generateValidatorsSource(): Promise<string> {
  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    allowUnionTypes: true,
    messages: false,
    unicodeRegExp: true,
    // Count string length in UTF-16 code units. This removes a run-time import from Ajv.
    unicode: false,
    code: { source: true, esm: true, lines: true },
    logger: {
      log: console.log,
      error: console.error,
      // Ajv shows a deprecation notice for the option "unicode". The option still has an effect.
      warn: (...args: unknown[]) => {
        if (!String(args[0]).includes('option unicode')) console.warn(...args);
      },
    },
  });
  // Use only formats that Ajv can write as a regular expression.
  // A format function would need a run-time import from ajv-formats.
  formats.default(ajv, ['email']);
  const refs: Record<string, string> = {};
  for (const name of SCHEMA_NAMES) {
    const schema = readSchema(name);
    ajv.addSchema(schema);
    refs[exportName(name)] = String(schema.$id);
  }
  const code = standalone.default(ajv, refs);
  if (/\brequire\(/.test(code)) {
    throw new Error(
      'The generated code contains require(). Use only formats that are regular expressions.',
    );
  }
  const config = (await resolveConfig(GENERATED_FILE)) ?? {};
  return format(HEADER + code, { ...config, parser: 'typescript' });
}

async function main(): Promise<void> {
  const source = await generateValidatorsSource();
  writeFileSync(GENERATED_FILE, source);
  console.log(`The script wrote ${GENERATED_FILE}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
