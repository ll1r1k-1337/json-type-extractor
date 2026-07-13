#!/usr/bin/env node
/**
 * Command-line entry point.
 *
 * Usage:
 *   json-type-extractor <input.json> [--out <output.d.ts>]
 *                                    [--root <Name>] [--module <name>]
 *                                    [--no-module] [--no-string-literals]
 *                                    [--string-literals-max <N>]
 */

import {
  extractTypes,
  defaultOutputPath,
  defaultRootName,
  defaultModuleName,
  type OutputFormat,
} from "./index.js";

interface ParsedArgs {
  input?: string;
  output?: string;
  rootName?: string;
  moduleName?: string | null; // null = explicit --no-module
  useStringLiterals?: boolean;
  stringLiteralCap?: number;
  format?: OutputFormat;
  showHelp: boolean;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const args: ParsedArgs = { showHelp: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      args.showHelp = true;
    } else if (a === "--out" || a === "-o") {
      const val = argv[++i];
      if (val === undefined) throw new Error("--out requires a value");
      args.output = val;
    } else if (a === "--root" || a === "-r") {
      const val = argv[++i];
      if (val === undefined) throw new Error("--root requires a value");
      args.rootName = val;
    } else if (a === "--module" || a === "-m") {
      const val = argv[++i];
      if (val === undefined) throw new Error("--module requires a value");
      args.moduleName = val;
    } else if (a === "--no-module") {
      args.moduleName = null;
    } else if (a === "--format" || a === "-f") {
      const val = argv[++i];
      if (val === undefined) throw new Error("--format requires a value");
      if (val !== "dts" && val !== "schema") {
        throw new Error(`--format must be "dts" or "schema" (got: ${val})`);
      }
      args.format = val;
    } else if (a && a.startsWith("--out=")) {
      args.output = a.slice("--out=".length);
    } else if (a && a.startsWith("--root=")) {
      args.rootName = a.slice("--root=".length);
    } else if (a && a.startsWith("--module=")) {
      args.moduleName = a.slice("--module=".length);
    } else if (a && a.startsWith("--format=")) {
      const val = a.slice("--format=".length);
      if (val !== "dts" && val !== "schema") {
        throw new Error(`--format must be "dts" or "schema" (got: ${val})`);
      }
      args.format = val;
    } else if (a === "--no-string-literals") {
      args.useStringLiterals = false;
    } else if (a === "--string-literals-max") {
      const raw = argv[++i];
      if (raw === undefined) throw new Error("--string-literals-max requires a value");
      const n = Number(raw);
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error(`--string-literals-max must be a positive integer (got: ${raw})`);
      }
      args.stringLiteralCap = n;
    } else if (a && a.startsWith("--string-literals-max=")) {
      const raw = a.slice("--string-literals-max=".length);
      const n = Number(raw);
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error(`--string-literals-max must be a positive integer (got: ${raw})`);
      }
      args.stringLiteralCap = n;
    } else if (a && !a.startsWith("-")) {
      if (args.input === undefined) args.input = a;
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return args;
}

const HELP = `json-type-extractor — emit TypeScript types or JSON Schema from a JSON file

Usage:
  json-type-extractor <input.json> [options]

Options:
  -o, --out <path>              Output path. Defaults to <input>.d.ts or
                                <input>.schema.json depending on format.
  -r, --root <name>             Name of the root type. Defaults to the input
                                file's base name in PascalCase.
  -m, --module <name>           Module name used in \`declare module "<name>" { ... }\`.
                                Defaults to the input file's base name.
  -f, --format <format>         Output format: "dts" (default) or "schema"
                                (JSON Schema draft-07).
      --no-module               Emit a plain .d.ts with no module wrapper.
      --no-string-literals      Disable literal narrowing and discriminant-based
                                variant naming. Strings emit as \`string\`.
      --string-literals-max <N> Max distinct literal values per field before
                                falling back to \`string\`. Default: 8.
  -h, --help                    Show this help.

Examples:
  json-type-extractor users.json
  json-type-extractor data.json --out types/data.d.ts --root Data
  json-type-extractor config.json --module "@app/config"
  json-type-extractor events.json --no-string-literals
  json-type-extractor api.json --string-literals-max 16
  json-type-extractor data.json --format schema
  json-type-extractor data.json -f schema --root DataSchema
`;

async function main(): Promise<void> {
  let args: ParsedArgs;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${(err as Error).message}\n\n${HELP}`);
    process.exit(2);
  }

  if (args.showHelp || !args.input) {
    process.stdout.write(HELP);
    process.exit(args.input ? 0 : 2);
  }

  const input = args.input;
  const rootName = args.rootName ?? defaultRootName(input);

  const startedAt = Date.now();
  try {
    await extractTypes({
      input,
      output: args.output,
      rootName,
      moduleName: args.moduleName,
      useStringLiterals: args.useStringLiterals,
      stringLiteralCap: args.stringLiteralCap,
      format: args.format,
    });
  } catch (err) {
    process.stderr.write(`Error: ${(err as Error).message}\n`);
    process.exit(1);
  }
  const elapsedMs = Date.now() - startedAt;
  const formatNote = args.format === "schema" ? ", format: schema" : "";
  const moduleNote = args.moduleName ? `, module: "${args.moduleName}"` : "";
  process.stderr.write(
    `Wrote ${args.output ?? "(default)"} (root: ${rootName}${moduleNote}${formatNote}) in ${(elapsedMs / 1000).toFixed(2)}s\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`Unhandled error: ${(err as Error).stack ?? err}\n`);
  process.exit(1);
});
