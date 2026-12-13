// Run the compiled package (dist/) in Node with the fixture projects.
// This makes sure that the tsc output and the JSON imports work in Node.
// Run: npm run build -w packages/core && npm run check:dist -w packages/core

import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from '../dist/index.js';

const fixtures = fileURLToPath(new URL('../../../fixtures/projects', import.meta.url));
const expected = JSON.parse(await readFile(join(fixtures, 'expected.json'), 'utf8'));

function reader(root) {
  return {
    readText: (path) => readFile(join(root, path), 'utf8').catch(() => null),
    listDir: (path) => readdir(join(root, path)).catch(() => null),
  };
}

const translate = core.createTranslator(core.loadCatalog());
let failures = 0;
for (const [name, entry] of Object.entries(expected)) {
  const report = await core.validateProjectFolder(reader(join(fixtures, name)));
  const code = report.issues[0]?.code ?? 'none';
  const good =
    report.errorCount === entry.errors &&
    report.warningCount === entry.warnings &&
    (entry.issue === undefined || code === entry.issue.code);
  if (!good) failures += 1;
  const message = report.issues[0]
    ? translate(report.issues[0].messageKey, report.issues[0].params)
    : '';
  console.log(
    `${good ? 'PASS' : 'FAIL'} ${name}: errors ${report.errorCount}, warnings ${report.warningCount}. ${message}`,
  );
}
const textErrors = core
  .checkText(Object.entries(core.loadCatalog().messages).map(([id, text]) => ({ id, text })))
  .filter((item) => item.severity === 'error');
if (textErrors.length > 0) failures += 1;
console.log(`Text check of the catalog: ${textErrors.length} errors.`);
if (failures > 0) {
  console.log(`${failures} checks did not pass.`);
  process.exitCode = 1;
}
