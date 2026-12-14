// The command "panelscribe validate <project-folder>".

import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { validateProjectFolder, type ValidationIssue } from '@panelscribe/core';
import { EXIT_ERRORS, EXIT_OK, EXIT_USAGE, type CliIo } from '../io.js';
import { createNodeReader } from '../node-reader.js';
import { t } from '../text.js';

/** The issue code for a folder with no panelscribe.yaml file. The CLI then gives exit code 2. */
const NO_PROJECT_CODE = 'project.file_missing';

export interface ValidateOptions {
  json: boolean;
}

function formatIssue(issue: ValidationIssue): string {
  return t('cli.issue', {
    severity: t(`cli.severity.${issue.severity}`),
    path: issue.path,
    message: t(issue.messageKey, issue.params),
    code: issue.code,
  });
}

/** Check a project folder. Return the exit code. */
export async function runValidate(
  projectDir: string,
  options: ValidateOptions,
  io: CliIo,
): Promise<number> {
  const root = resolve(io.cwd, projectDir);
  try {
    const info = await stat(root);
    if (!info.isDirectory()) {
      io.stderr(t('cli.error.not_a_folder', { path: projectDir }));
      return EXIT_USAGE;
    }
  } catch {
    io.stderr(t('cli.error.folder_not_found', { path: projectDir }));
    return EXIT_USAGE;
  }

  const report = await validateProjectFolder(await createNodeReader(root));
  const noProject = report.issues.some((issue) => issue.code === NO_PROJECT_CODE);
  const exitCode = noProject ? EXIT_USAGE : report.ok ? EXIT_OK : EXIT_ERRORS;

  if (options.json) {
    const output = {
      project: root,
      ok: report.ok,
      errorCount: report.errorCount,
      warningCount: report.warningCount,
      exitCode,
      issues: report.issues.map((issue) => ({
        ...issue,
        message: t(issue.messageKey, issue.params),
      })),
    };
    io.stdout(JSON.stringify(output, null, 2));
    return exitCode;
  }

  io.stdout(t('cli.validate.project', { path: root }));
  for (const issue of report.issues) io.stdout(formatIssue(issue));
  io.stdout(
    t('cli.validate.summary', { errors: report.errorCount, warnings: report.warningCount }),
  );
  if (noProject) io.stdout(t('cli.validate.result_no_project'));
  else io.stdout(t(report.ok ? 'cli.validate.result_ok' : 'cli.validate.result_errors'));
  return exitCode;
}
