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
import { emitDeclaration, emitJsonSchema, type EmitOptions, type JsonSchemaOptions } from "./emitter.js";
import type { Schema } from "./schema.js";

export { inferSchema } from "./inferrer.js";
export { emitDeclaration, emitJsonSchema } from "./emitter.js";
export { Schema } from "./schema.js";
export type { EmitOptions, JsonSchemaOptions } from "./emitter.js";
export type { InferOptions } from "./inferrer.js";
export type { ObjectShape, PrimitiveType } from "./schema.js";

export type OutputFormat = "dts" | "schema";

export interface ExtractOptions {
  /** Path to the input JSON file. */
  readonly input: string;
  /**
   * Path to write the output file to. Defaults to `<input>.d.ts` for dts
   * format or `<input>.schema.json` for schema format.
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
   * the module wrapper. Only applies to dts format.
   */
  readonly moduleName?: string | null;
  /** See `InferOptions.useStringLiterals` / `EmitOptions.useStringLiterals`.
   *  Default true. */
  readonly useStringLiterals?: boolean;
  /** See `InferOptions.stringLiteralCap`. Default 8. */
  readonly stringLiteralCap?: number;
  /** Output format: "dts" (default) or "schema" (JSON Schema). */
  readonly format?: OutputFormat;
}

export interface ExtractResult {
  /** Path the output was written to. */
  readonly outputPath: string;
  /** The schema that was inferred from the input. */
  readonly schema: Schema;
  /** The output contents that were written (.d.ts or JSON Schema). */
  readonly declaration: string;
  /** The output format used. */
  readonly format: OutputFormat;
}

export async function extractTypes(
  options: ExtractOptions,
): Promise<ExtractResult> {
  const { input } = options;
  const format = options.format ?? "dts";
  const rootName = options.rootName ?? defaultRootName(input);
  const useStringLiterals = options.useStringLiterals ?? true;
  const stringLiteralCap = options.stringLiteralCap ?? 8;

  const schema = await inferSchema(input, { useStringLiterals, stringLiteralCap });

  let output = options.output;
  let declaration: string;

  if (format === "schema") {
    output = output ?? defaultSchemaOutputPath(input);
    const jsonSchemaOpts: JsonSchemaOptions = { rootName, useStringLiterals };
    declaration = emitJsonSchema(schema, jsonSchemaOpts);
  } else {
    const moduleName =
      options.moduleName === undefined ? defaultModuleName(input) : options.moduleName;
    output = output ?? defaultOutputPath(input);
    const emitOpts: EmitOptions = { rootName, moduleName, useStringLiterals };
    declaration = emitDeclaration(schema, emitOpts);
  }

  await writeFile(output, declaration, "utf8");

  return { outputPath: output, schema, declaration, format };
}

export function defaultOutputPath(inputPath: string): string {
  const base = basename(inputPath);
  return join(dirname(inputPath), `${base}.d.ts`);
}

export function defaultSchemaOutputPath(inputPath: string): string {
  const base = basename(inputPath);
  return join(dirname(inputPath), `${base}.schema.json`);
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
