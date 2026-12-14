// Parse the options of one command with node:util parseArgs.
// The function gives the errors as catalog keys. Thus all output text comes from the catalog.

import { parseArgs } from 'node:util';

/** The options of a command. All options in M0 are boolean flags. */
export type FlagSpec = Record<string, { type: 'boolean'; short?: string }>;

export interface ParsedArgs {
  flags: Record<string, boolean>;
  positionals: string[];
}

export interface ArgsError {
  messageKey: string;
  params: Record<string, string>;
}

export type ArgsResult = { ok: true; value: ParsedArgs } | { ok: false; error: ArgsError };

/** Parse the arguments of the command "command". The option --help (-h) is always available. */
export function parseCommandArgs(
  command: string,
  args: readonly string[],
  spec: FlagSpec,
): ArgsResult {
  const options: FlagSpec = { help: { type: 'boolean', short: 'h' }, ...spec };
  const { tokens, positionals } = parseArgs({
    args: [...args],
    options,
    allowPositionals: true,
    strict: false,
    tokens: true,
  });
  const flags: Record<string, boolean> = {};
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (!Object.hasOwn(options, token.name)) {
      return {
        ok: false,
        error: {
          messageKey: 'cli.error.unknown_option',
          params: { option: token.rawName, command },
        },
      };
    }
    if (token.value !== undefined) {
      return {
        ok: false,
        error: { messageKey: 'cli.error.option_value', params: { option: token.rawName } },
      };
    }
    flags[token.name] = true;
  }
  return { ok: true, value: { flags, positionals } };
}
