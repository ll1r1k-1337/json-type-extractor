# json-type-extractor

Stream a JSON file and emit a TypeScript declaration (`.d.ts`) describing its structure. Designed to handle files larger than 50 MB without loading the whole document into memory.

By default the output is wrapped in a `declare module "<filename>" { ... }` block with a default value export, so it can be picked up directly by TypeScript's module resolution when the JSON file is imported.

## Install

```bash
npm install -g json-type-extractor
```

Or use locally with `npx`:

```bash
npx json-type-extractor path/to/data.json
```

## CLI

```bash
json-type-extractor <input.json> [--out <output.d.ts>] [--root <RootName>]
                                 [--module <name>] [--no-module]
```

Arguments:

- `<input.json>` — path to the JSON file to inspect.
- `--out` (optional) — output path. Defaults to `<input>.d.ts` next to the input file.
- `--root` (optional) — name of the exported root type. Defaults to a PascalCase form of the input filename.
- `--module` (optional) — module name used in `declare module "<name>" { ... }`. Defaults to the input file's base name (e.g. `"test.json"`).
- `--no-module` — emit a plain `.d.ts` with no module wrapper.

## Output format

For an input file `test.json` containing:

```json
{ "id": 1, "environment": "prod", "debugMode": true, "features": ["a", "b"] }
```

the generated `test.json.d.ts` looks like:

```typescript
declare module "test.json" {
  export interface Test {
    id: number;
    environment: string;
    debugMode: boolean;
    features: string[];
  }

  const value: Test;
  export default value;
}
```

## Library

```ts
import { extractTypes } from "json-type-extractor";

await extractTypes({
  input: "users.json",
  output: "users.json.d.ts",   // optional
  rootName: "User",            // optional
  moduleName: "users.json",    // optional; pass null to disable wrapping
});
```

You can also call the lower-level pieces:

```ts
import { inferSchema, emitDeclaration } from "json-type-extractor";

const schema = await inferSchema("users.json");
const dts = emitDeclaration(schema, {
  rootName: "User",
  moduleName: "users.json",
});
```

## How it works

The package uses [`stream-json`](https://www.npmjs.com/package/stream-json) to consume the input as a SAX-style token stream. As tokens arrive, a `Schema` tree is built up incrementally:

- Primitive types observed at a given path are accumulated in a small set.
- Object shapes are grouped by their sorted property-name signature; values seen for each property are merged recursively.
- Arrays accumulate a single union-typed element schema.

Because nothing larger than the current branch of the JSON tree is held in memory at once, files of any size can be processed.

For arrays of heterogeneous objects, distinct shapes are emitted as a union of named interfaces. Element types of unions inside arrays are wrapped as `Array<A | B>` so they parse correctly.

## License

MIT
