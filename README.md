<div align="center">

# json-type-extractor

**Generate deterministic TypeScript declarations inferred from JSON.**

Stream JSON from disk, infer its observed structure, and write a ready-to-use
`.d.ts` file without loading the complete source document into memory.

[![npm version](https://img.shields.io/npm/v/json-type-extractor?color=cb3837&logo=npm)](https://www.npmjs.com/package/json-type-extractor)
[![Node.js](https://img.shields.io/node/v/json-type-extractor?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/ll1r1k-1337/json-type-extractor/blob/main/LICENSE)

</div>

## Features

- **Zero-install CLI** — generate declarations directly with `npx`.
- **Streaming input** — parse JSON from disk without loading the complete source document.
- **Literal unions** — preserve small observed string sets such as `"draft" | "published"`.
- **Discriminated variants** — name heterogeneous object shapes from fields such as `type` or `kind`.
- **Deterministic output** — sort properties and literal values for stable, reviewable declarations.
- **Deep-schema-safe emission** — emit deeply nested inferred schemas with an iterative traversal.
- **ESM library API** — use the same inference and emission pipeline from TypeScript or JavaScript.

## Quick Start

```bash
npx json-type-extractor@latest ./data.json
```

This writes `data.json.d.ts` next to the input file.

Given this `data.json`:

```json
{
  "id": 1,
  "environment": "prod",
  "debugMode": true,
  "features": ["search", "export"]
}
```

The generated file starts with a generated-file comment, followed by this module declaration:

```ts
declare module "data.json" {
  export interface Data {
    debugMode: boolean;
    environment: "prod";
    features: Array<"export" | "search">;
    id: number;
  }

  const value: Data;
  export default value;
}
```

The declaration reflects the values observed in the input; it is not a validation schema.

## CLI Reference

```text
npx json-type-extractor@latest <input.json> [options]
```

| Option | Description | Default |
| --- | --- | --- |
| `-o, --out <path>` | Write the declaration to a custom path. | `<input>.d.ts` |
| `-r, --root <name>` | Name the exported root type. | Input filename stem in PascalCase |
| `-m, --module <name>` | Set the `declare module "<name>"` specifier. | Bare input filename |
| `--no-module` | Emit a plain declaration without a module wrapper. | Module wrapper enabled |
| `--no-string-literals` | Disable literal narrowing and discriminant-based variant naming. | Literal narrowing enabled |
| `--string-literals-max <N>` | Set the maximum distinct string literals retained per field before falling back to `string`. | `8` |
| `-h, --help` | Show CLI help. | — |

If --out points into another directory, that destination directory must already exist.

Examples:

```bash
npx json-type-extractor@latest ./users.json --out ./types/users.d.ts --root Users
npx json-type-extractor@latest ./events.json --no-module
npx json-type-extractor@latest ./config.json --module "@app/config"
npx json-type-extractor@latest ./events.json --no-string-literals
npx json-type-extractor@latest ./events.json --string-literals-max 16
```

## Output Behavior

### Module declarations

By default, the declaration is wrapped in `declare module "<filename>"`, where the module name is the input's bare filename. For example, `./data/data.json` uses `"data.json"`. Use `--module <name>` to choose an explicit specifier or `--no-module` to emit a plain `.d.ts` file.

A bare module name does not automatically match every relative JSON import. Choose `--module` or `--no-module` to fit the imports and TypeScript configuration in your project.

### String literal narrowing

String values are narrowed to a literal or literal union while no more than `8` distinct values have been observed at that schema node. Once the cap is exceeded, that node falls back to `string`. Use `--string-literals-max <N>` to change the cap, or `--no-string-literals` to emit all observed strings as `string` and disable discriminant-based variant naming.

### Discriminated object variants

When heterogeneous objects have different key sets, the emitter looks for a shared single-literal string field with a distinct value in each variant. Candidate fields are tried in this exact order: `type`, `kind`, `_type`, `__typename`, then qualifying common fields in alphabetical order. Their literal values become interface names, producing unions such as:

```ts
export interface Leaf {
  type: "leaf";
  value: number;
}

export interface Branch {
  children: unknown[];
  type: "branch";
  value: number;
}

export interface Tree {
  nodes: Array<Leaf | Branch>;
}
```

Objects with identical key sets merge into one shape instead of separate variants. Their observed field values are merged too, so a shared discriminant can become a literal union.

## Programmatic API

Install the package in your project:

```bash
npm install json-type-extractor
```

The library API is ESM-only. Use package-root imports:

```ts
import { extractTypes } from "json-type-extractor";

const result = await extractTypes({
  input: "users.json",
  output: "users.json.d.ts",
  rootName: "Users",
  moduleName: "users.json",
  useStringLiterals: true,
  stringLiteralCap: 8,
});
```

`result` contains the written `outputPath`, inferred `schema`, and generated `declaration`.

For separate inference and emission:

```ts
import { emitDeclaration, inferSchema } from "json-type-extractor";

const schema = await inferSchema("users.json", {
  useStringLiterals: true,
  stringLiteralCap: 8,
});

const declaration = emitDeclaration(schema, {
  rootName: "Users",
  moduleName: "users.json",
  useStringLiterals: true,
});
```

The package also exports `Schema`, `defaultOutputPath`, `defaultRootName`, and `defaultModuleName` from its public entry point.

## How It Works

`json-type-extractor` feeds the file through a [`stream-json`](https://www.npmjs.com/package/stream-json) token stream. As tokens arrive, it accumulates observed primitive types, object key-set shapes, array element schemas, and bounded string-literal sets. Object shapes with the same structure are deduplicated, then an iterative deterministic emitter produces the declaration.

Parsing is streamed, but memory use still depends on the complexity of the inferred schema and the number of unique shapes and observed values retained within their configured bounds.

## Requirements

- Node.js 18 or newer.
- A regular JSON file path as input.
- ESM when using the library API.

## Limitations

- Output is inferred from observed data; it does not validate future values and is not JSON Schema.
- Input from stdin, URLs, and gzip files is not supported.
- Parent directories for an output path are not created automatically.
- The default bare module specifier may not match project imports; use `--module` or `--no-module` when needed.

## Maintainer documentation

See the [npm publishing guide](https://github.com/ll1r1k-1337/json-type-extractor/blob/main/docs/publishing.md)
for the release workflow, first-package bootstrap, and Trusted Publishing setup.

## License

Released under the repository's [MIT License](https://github.com/ll1r1k-1337/json-type-extractor/blob/main/LICENSE).
