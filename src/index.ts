/**
 * Public library API.
 *
 * High-level helper:
 *   await extractTypes({ input, output?, rootName?, moduleName? });
 *
 * Lower-level building blocks:
 *   const schema = await inferSchema(path);
 *   const dts = emitDeclaration(schema, { rootName, moduleName });
 */

import { writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { inferSchema } from "./inferrer.js";
import { emitDeclaration, type EmitOptions } from "./emitter.js";
import type { Schema } from "./schema.js";

export { inferSchema } from "./inferrer.js";
export { emitDeclaration } from "./emitter.js";
export { Schema } from "./schema.js";
export type { EmitOptions } from "./emitter.js";
export type { InferOptions } from "./inferrer.js";
export type { ObjectShape, PrimitiveType } from "./schema.js";

export interface ExtractOptions {
  /** Path to the input JSON file. */
  readonly input: string;
  /**
   * Path to write the .d.ts file to. Defaults to `<input>.d.ts` next to the
   * input.
   */
  readonly output?: string;
  /**
   * Name of the root type. Defaults to a PascalCase form of the input file's
   * base name.
   */
  readonly rootName?: string;
  /**
   * Module name used in `declare module "<moduleName>" { ... }`. Defaults to
   * the input file's base name (e.g. "test.json"). Pass `null` to disable
   * the module wrapper.
   */
  readonly moduleName?: string | null;
  /** See `InferOptions.useStringLiterals` / `EmitOptions.useStringLiterals`.
   *  Default true. */
  readonly useStringLiterals?: boolean;
  /** See `InferOptions.stringLiteralCap`. Default 8. */
  readonly stringLiteralCap?: number;
}

export interface ExtractResult {
  /** Path the declaration was written to. */
  readonly outputPath: string;
  /** The schema that was inferred from the input. */
  readonly schema: Schema;
  /** The .d.ts contents that were written. */
  readonly declaration: string;
}

export async function extractTypes(
  options: ExtractOptions,
): Promise<ExtractResult> {
  const { input } = options;
  const output = options.output ?? defaultOutputPath(input);
  const rootName = options.rootName ?? defaultRootName(input);
  const moduleName =
    options.moduleName === undefined ? defaultModuleName(input) : options.moduleName;
  const useStringLiterals = options.useStringLiterals ?? true;
  const stringLiteralCap = options.stringLiteralCap ?? 8;

  const schema = await inferSchema(input, { useStringLiterals, stringLiteralCap });
  const emitOpts: EmitOptions = { rootName, moduleName, useStringLiterals };
  const declaration = emitDeclaration(schema, emitOpts);
  await writeFile(output, declaration, "utf8");

  return { outputPath: output, schema, declaration };
}

export function defaultOutputPath(inputPath: string): string {
  const base = basename(inputPath);
  return join(dirname(inputPath), `${base}.d.ts`);
}

export function defaultRootName(inputPath: string): string {
  const base = basename(inputPath);
  // Drop trailing ".json", ".json.gz", etc.
  const stem = base.replace(/\.json(\..+)?$/i, "").replace(/\.[^.]+$/, "");
  const cleaned = (stem || "Root")
    .split(/[^A-Za-z0-9]+/)
    .filter((p) => p.length > 0)
    .map((p) => p[0]!.toUpperCase() + p.slice(1))
    .join("");
  if (cleaned.length === 0) return "Root";
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
}

/** Default module name is the bare file name (e.g. "test.json"). */
export function defaultModuleName(inputPath: string): string {
  return basename(inputPath);
}
