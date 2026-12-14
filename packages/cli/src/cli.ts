// The command dispatcher of the Panelscribe CLI.

import { parseCommandArgs, type FlagSpec } from './args.js';
import { runCheckText } from './commands/check-text.js';
import { runMarkdown } from './commands/markdown.js';
import { runValidate } from './commands/validate.js';
import { readCliVersion, runVersion } from './commands/version.js';
import { EXIT_OK, EXIT_UNEXPECTED, EXIT_USAGE, columns, type CliIo } from './io.js';
import { t } from './text.js';

interface Command {
  name: string;
  /** The catalog key prefix of the command, for example "cli.check_text". */
  textKey: string;
  /** The catalog key prefix of the command in the command list, for example "cli.command.check_text". */
  listKey: string;
  flags: FlagSpec;
  /** The maximum number of positional arguments. */
  maxPositionals: number;
  /** The exit codes that the help shows, with their catalog keys. */
  exitCodes: readonly (readonly [number, string])[];
  /** Extra description lines for the help. */
  extraHelpKeys?: readonly string[];
  run(positionals: string[], flags: Record<string, boolean>, io: CliIo): Promise<number>;
}

const JSON_FLAG: FlagSpec = { json: { type: 'boolean' } };

const COMMANDS: readonly Command[] = [
  {
    name: 'validate',
    textKey: 'cli.validate',
    listKey: 'cli.command.validate',
    flags: JSON_FLAG,
    maxPositionals: 1,
    exitCodes: [
      [0, 'cli.validate.exit.ok'],
      [1, 'cli.validate.exit.errors'],
      [2, 'cli.validate.exit.usage'],
      [3, 'cli.exit.unexpected'],
    ],
    async run(positionals, flags, io) {
      const projectDir = positionals[0];
      if (projectDir === undefined) {
        io.stderr(t('cli.error.missing_project'));
        return EXIT_USAGE;
      }
      return runValidate(projectDir, { json: flags.json === true }, io);
    },
  },
  {
    name: 'check-text',
    textKey: 'cli.check_text',
    listKey: 'cli.command.check_text',
    flags: JSON_FLAG,
    maxPositionals: Number.POSITIVE_INFINITY,
    exitCodes: [
      [0, 'cli.check_text.exit.ok'],
      [1, 'cli.check_text.exit.errors'],
      [2, 'cli.check_text.exit.usage'],
      [3, 'cli.exit.unexpected'],
    ],
    extraHelpKeys: ['cli.check_text.description_files'],
    run(positionals, flags, io) {
      return runCheckText(positionals, { json: flags.json === true }, io);
    },
  },
  {
    name: 'markdown',
    textKey: 'cli.markdown',
    listKey: 'cli.command.markdown',
    flags: { check: { type: 'boolean' }, ...JSON_FLAG },
    maxPositionals: 1,
    exitCodes: [
      [0, 'cli.markdown.exit.ok'],
      [1, 'cli.markdown.exit.not_canonical'],
      [2, 'cli.markdown.exit.usage'],
      [3, 'cli.exit.unexpected'],
    ],
    extraHelpKeys: ['cli.markdown.description_check'],
    async run(positionals, flags, io) {
      const file = positionals[0];
      if (file === undefined) {
        io.stderr(t('cli.error.missing_file'));
        return EXIT_USAGE;
      }
      return runMarkdown(file, { check: flags.check === true, json: flags.json === true }, io);
    },
  },
  {
    name: 'version',
    textKey: 'cli.version',
    listKey: 'cli.command.version',
    flags: {},
    maxPositionals: 0,
    exitCodes: [
      [0, 'cli.version.exit.ok'],
      [2, 'cli.version.exit.usage'],
      [3, 'cli.exit.unexpected'],
    ],
    run(_positionals, _flags, io) {
      return runVersion(io);
    },
  },
];

function findCommand(name: string): Command | undefined {
  return COMMANDS.find((command) => command.name === name);
}

async function printMainHelp(write: (line: string) => void): Promise<void> {
  write(t('cli.help.title', { version: await readCliVersion() }));
  write('');
  write(t('cli.help.usage'));
  write('');
  write(t('cli.help.commands'));
  const rows: [string, string][] = COMMANDS.map((command) => [
    t(`${command.listKey}.syntax`),
    t(`${command.listKey}.summary`),
  ]);
  rows.push([t('cli.command.help.syntax'), t('cli.command.help.summary')]);
  for (const line of columns(rows)) write(line);
  write('');
  write(t('cli.help.options'));
  for (const line of columns([['--help, -h', t('cli.option.help')]])) write(line);
  write('');
  write(t('cli.help.more'));
}

function printCommandHelp(command: Command, write: (line: string) => void): void {
  write(t(`${command.textKey}.usage`));
  write('');
  write(t(`${command.textKey}.description`));
  for (const key of command.extraHelpKeys ?? []) write(t(key));
  write('');
  write(t('cli.help.options'));
  const options: [string, string][] = [];
  if ('check' in command.flags) options.push(['--check', t('cli.option.check')]);
  if ('json' in command.flags) options.push(['--json', t('cli.option.json')]);
  options.push(['--help, -h', t('cli.option.help')]);
  for (const line of columns(options)) write(line);
  if (command.exitCodes.length > 0) {
    write('');
    write(t('cli.help.exit_codes'));
    for (const line of columns(command.exitCodes.map(([code, key]) => [String(code), t(key)]))) {
      write(line);
    }
  }
}

/** Run the CLI with the arguments after the program name. Return the exit code. */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const [first, ...rest] = argv;
  if (first === undefined) {
    io.stderr(t('cli.error.no_command'));
    return EXIT_USAGE;
  }
  if (first === '--help' || first === '-h') {
    await printMainHelp(io.stdout);
    return EXIT_OK;
  }
  if (first === '--version') return runVersion(io);
  if (first === 'help') {
    const [topic, ...extra] = rest;
    if (extra.length > 0) {
      io.stderr(t('cli.error.unexpected_argument', { command: 'help', argument: extra[0] ?? '' }));
      return EXIT_USAGE;
    }
    if (topic === undefined) {
      await printMainHelp(io.stdout);
      return EXIT_OK;
    }
    const command = findCommand(topic);
    if (command === undefined) {
      io.stderr(t('cli.error.unknown_command', { command: topic }));
      return EXIT_USAGE;
    }
    printCommandHelp(command, io.stdout);
    return EXIT_OK;
  }
  if (first.startsWith('-')) {
    io.stderr(t('cli.error.unknown_main_option', { option: first }));
    return EXIT_USAGE;
  }

  const command = findCommand(first);
  if (command === undefined) {
    io.stderr(t('cli.error.unknown_command', { command: first }));
    return EXIT_USAGE;
  }
  const parsed = parseCommandArgs(command.name, rest, command.flags);
  if (!parsed.ok) {
    io.stderr(t(parsed.error.messageKey, parsed.error.params));
    return EXIT_USAGE;
  }
  const { flags, positionals } = parsed.value;
  if (flags.help === true) {
    printCommandHelp(command, io.stdout);
    return EXIT_OK;
  }
  if (positionals.length > command.maxPositionals) {
    const argument = positionals[command.maxPositionals] ?? '';
    io.stderr(t('cli.error.unexpected_argument', { command: command.name, argument }));
    return EXIT_USAGE;
  }
  return command.run(positionals, flags, io);
}

/**
 * Run the CLI and catch an unexpected error. The function writes the error to the error output
 * and gives the exit code 3. The program "panelscribe" uses this function.
 */
export async function runCliAndReport(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    return await runCli(argv, io);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.stderr(t('cli.error.unexpected', { message }));
    return EXIT_UNEXPECTED;
  }
}
