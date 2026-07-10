# Emitter Performance Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove recursive and quadratic emitter bottlenecks while preserving every public API and generated declaration byte-for-byte.

**Architecture:** Build canonical structural IDs with an iterative post-order index, then replace recursive type/interface emission with an explicit frame machine. Keep current traversal semantics and add a per-base suffix cursor so naming probes are amortized linear.

**Tech Stack:** TypeScript 5.9, Node.js `node:test`, ESM, PowerShell, no new dependencies.

## Global Constraints

- Work only in branch `codex/emitter-performance-fixes` and its isolated worktree.
- Keep `emitDeclaration(schema, options)` and `EmitOptions` unchanged.
- Preserve all fixture `.d.ts` output byte-for-byte and preserve generated public `dist/*.d.ts` files.
- Preserve root reservation, first-name-wins, discriminant priority, interface post-order, property order, union order, literal order, indentation, and trailing newlines.
- Do not change `src/schema.ts`, `src/inferrer.ts`, `src/index.ts`, or `src/cli.ts`.
- Do not add runtime or development dependencies.
- Do not add shape-count limits, literal-byte limits, streaming output, CLI statistics, or CI workflows.
- Write each regression test first and observe the expected RED result before production changes.
- Use `git diff --check` before every commit.

## File Structure

- Create `benchmark/emitter.mjs`: reproducible non-gating depth and variant benchmark against built `dist` modules.
- Create `test/emitter-performance.test.ts`: deterministic depth, cycle, and naming-complexity regression tests.
- Modify `package.json`: add only the `benchmark:emitter` script.
- Modify `src/emitter.ts`: iterative structural index, iterative emitter frames, and suffix cursor.
- Do not commit benchmark output or fixture-baseline artifacts; keep them under the system temp directory.

---

### Task 1: Reproducible benchmark and compatibility baseline

**Files:**
- Create: `benchmark/emitter.mjs`
- Modify: `package.json:16-20`
- Verify: `test/fixtures/*.json`, generated `dist/*.d.ts`

**Interfaces:**
- Consumes: existing `dist/schema.js` and `dist/emitter.js` after `npm run build`.
- Produces: `npm run benchmark:emitter`, printing one JSON object per line with `kind`, `size`, `elapsedMs`, `heapDeltaBytes`, `outputBytes`, and `error`.

- [ ] **Step 1: Add the benchmark harness**

Create `benchmark/emitter.mjs` exactly as follows:

```js
import { performance } from "node:perf_hooks";

import { emitDeclaration } from "../dist/emitter.js";
import { Schema } from "../dist/schema.js";

function collectHeap() {
  global.gc?.();
  return process.memoryUsage().heapUsed;
}

function makeVariantSchema(count) {
  const root = new Schema();
  const element = root.observeArray();
  for (let i = 0; i < count; i++) {
    const uniqueKey = `k${i}`;
    const shape = element.observeObjectShape(["shared", uniqueKey]);
    shape.properties.get("shared").observePrimitive("number");
    shape.properties.get(uniqueKey).observePrimitive("number");
  }
  return root;
}

function makeDeepSchema(depth) {
  const root = new Schema();
  let cursor = root;
  for (let i = 0; i < depth; i++) {
    const shape = cursor.observeObjectShape(["x"]);
    cursor = shape.properties.get("x");
  }
  cursor.observePrimitive("number");
  return root;
}

function runCase(kind, size, buildSchema) {
  let schema = buildSchema(size);
  const beforeHeap = collectHeap();
  const startedAt = performance.now();
  let declaration = null;
  let error = null;
  try {
    declaration = emitDeclaration(schema, {
      rootName: "Root",
      moduleName: null,
      useStringLiterals: false,
    });
  } catch (caught) {
    error = caught instanceof Error
      ? `${caught.name}: ${caught.message}`
      : String(caught);
  }
  const elapsedMs = performance.now() - startedAt;
  const afterHeap = process.memoryUsage().heapUsed;
  process.stdout.write(`${JSON.stringify({
    node: process.version,
    kind,
    size,
    elapsedMs: +elapsedMs.toFixed(3),
    heapDeltaBytes: afterHeap - beforeHeap,
    outputBytes: declaration === null ? null : Buffer.byteLength(declaration),
    error,
  })}\n`);
  schema = null;
  declaration = null;
  collectHeap();
}

for (const size of [500, 1000, 2000, 4000, 8000]) {
  runCase("variants", size, makeVariantSchema);
}
for (const size of [400, 800, 1200, 1600, 2000]) {
  runCase("depth", size, makeDeepSchema);
}
```

- [ ] **Step 2: Add the package script**

Make the `scripts` object in `package.json` exactly:

```json
"scripts": {
  "build": "tsc -p tsconfig.json",
  "prepublishOnly": "npm run build",
  "test": "tsc -p tsconfig.test.json && node --test \"dist-test/test/*.test.js\"",
  "benchmark:emitter": "npm run build && node --expose-gc benchmark/emitter.mjs",
  "extract": "node dist/cli.js"
}
```

- [ ] **Step 3: Capture all fixture declarations and public declarations before production changes**

Run `npm run build`, then execute this PowerShell block from the worktree root:

```powershell
$baselineRoot = Join-Path ([System.IO.Path]::GetTempPath()) 'json-type-extractor-emitter-hardening-baseline'
$fixtureOutput = Join-Path $baselineRoot 'fixtures'
$distOutput = Join-Path $baselineRoot 'dist'
New-Item -ItemType Directory -Force -Path $fixtureOutput, $distOutput | Out-Null

@'
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { emitDeclaration } from "./dist/emitter.js";
import { inferSchema } from "./dist/inferrer.js";

const outputDir = process.argv[2];
const fixtures = (await readdir("test/fixtures"))
  .filter((name) => name.endsWith(".json"))
  .sort();
for (const name of fixtures) {
  const schema = await inferSchema(join("test/fixtures", name));
  const declaration = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: name,
  });
  await writeFile(join(outputDir, `${name}.d.ts`), declaration, "utf8");
}
process.stdout.write(`${fixtures.length} fixture declarations captured\n`);
'@ | node --input-type=module - $fixtureOutput

Copy-Item -LiteralPath (Get-ChildItem dist -Filter '*.d.ts').FullName -Destination $distOutput -Force
```

Expected: `20 fixture declarations captured`; `$baselineRoot\fixtures` contains 20 files and `$baselineRoot\dist` contains the five public declaration files.

- [ ] **Step 4: Capture the benchmark baseline**

Run:

```powershell
$baselineRoot = Join-Path ([System.IO.Path]::GetTempPath()) 'json-type-extractor-emitter-hardening-baseline'
npm run build
[string[]]$benchmarkLines = @(node --expose-gc benchmark/emitter.mjs)
if ($LASTEXITCODE -ne 0) {
  throw "benchmark/emitter.mjs failed with exit code $LASTEXITCODE"
}
[System.IO.File]::WriteAllLines(
  (Join-Path $baselineRoot 'benchmark.ndjson'),
  $benchmarkLines,
  [System.Text.UTF8Encoding]::new($false)
)
$benchmarkLines | Write-Output
```

Expected on the current implementation: all variant cases produce output, the 8000-variant case is roughly 1.5 seconds on the review machine, and at least depth 1600 or 2000 reports `RangeError: Maximum call stack size exceeded`.

- [ ] **Step 5: Verify the benchmark-only change does not affect tests or package contents**

Run:

```powershell
npm test
npm pack --dry-run --ignore-scripts --json
git diff --check
```

Expected: 41 tests pass; pack dry-run succeeds; the benchmark directory is excluded by the existing `files` whitelist; `git diff --check` is silent.

- [ ] **Step 6: Commit the benchmark harness**

```powershell
git add benchmark/emitter.mjs package.json
git commit -m "test: add emitter performance benchmark"
```

---

### Task 2: Iterative structural index

**Files:**
- Create: `test/emitter-performance.test.ts`
- Modify: `src/emitter.ts:42-309`

**Interfaces:**
- Consumes: `Schema`, `ObjectShape`, `orderedPrimitives()`, and current literal-emission semantics.
- Produces: private `buildStructuralIndex(root, useStringLiterals): StructuralIndex` and `EmitContext.shapeId(shape): number`.

- [ ] **Step 1: Write the failing cyclic-schema test**

Create `test/emitter-performance.test.ts`:

```ts
import test from "node:test";
import assert from "node:assert/strict";

import { emitDeclaration } from "../src/emitter.js";
import { Schema } from "../src/schema.js";

test("emitter rejects a cyclic Schema graph deterministically", () => {
  const schema = new Schema();
  schema.arrayElement = schema;

  assert.throws(
    () => emitDeclaration(schema, { rootName: "Root", moduleName: null }),
    { message: "emitDeclaration: cyclic Schema graph" },
  );
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
.\node_modules\.bin\tsc.cmd -p tsconfig.test.json --pretty false
node --test --test-name-pattern "cyclic Schema" dist-test/test/emitter-performance.test.js
```

Expected: the test fails because the current implementation throws `RangeError: Maximum call stack size exceeded`, not the expected deterministic message.

- [ ] **Step 3: Add the iterative structural-index implementation**

Insert the following before `EmitContextOptions` in `src/emitter.ts`:

```ts
interface StructuralIndex {
  readonly schemaIds: WeakMap<Schema, number>;
  readonly shapeIds: WeakMap<ObjectShape, number>;
}

type StructuralFrame =
  | { readonly kind: "schema"; readonly node: Schema; readonly exiting: boolean }
  | { readonly kind: "shape"; readonly node: ObjectShape; readonly exiting: boolean };

function sortedLiteralValues(
  schema: Schema,
  useStringLiterals: boolean,
): string[] | null {
  if (!useStringLiterals) return null;
  if (schema.stringLiterals === null) return null;
  if (schema.stringLiteralsOverflowed) return null;
  if (schema.stringLiterals.size === 0) return null;
  return [...schema.stringLiterals].sort();
}

function buildStructuralIndex(
  root: Schema,
  useStringLiterals: boolean,
): StructuralIndex {
  const schemaIds = new WeakMap<Schema, number>();
  const shapeIds = new WeakMap<ObjectShape, number>();
  const activeSchemas = new WeakSet<Schema>();
  const activeShapes = new WeakSet<ObjectShape>();
  const schemaKeyIds = new Map<string, number>();
  const shapeKeyIds = new Map<string, number>();
  let nextSchemaId = 1;
  let nextShapeId = 1;
  const frames: StructuralFrame[] = [
    { kind: "schema", node: root, exiting: false },
  ];

  while (frames.length > 0) {
    const frame = frames.pop()!;
    if (frame.kind === "schema") {
      const schema = frame.node;
      if (!frame.exiting) {
        if (schemaIds.has(schema)) continue;
        if (activeSchemas.has(schema)) {
          throw new Error("emitDeclaration: cyclic Schema graph");
        }
        activeSchemas.add(schema);
        frames.push({ kind: "schema", node: schema, exiting: true });
        const shapes = [...schema.objectShapes.values()];
        for (let i = shapes.length - 1; i >= 0; i--) {
          frames.push({ kind: "shape", node: shapes[i]!, exiting: false });
        }
        if (schema.arrayElement !== null) {
          frames.push({
            kind: "schema",
            node: schema.arrayElement,
            exiting: false,
          });
        }
        continue;
      }

      const arrayId = schema.arrayElement === null
        ? null
        : schemaIds.get(schema.arrayElement);
      if (schema.arrayElement !== null && arrayId === undefined) {
        throw new Error("emitDeclaration: incomplete structural index");
      }
      const objectIds = [...schema.objectShapes.values()].map((shape) => {
        const id = shapeIds.get(shape);
        if (id === undefined) {
          throw new Error("emitDeclaration: incomplete structural index");
        }
        return id;
      }).sort((a, b) => a - b);
      const primitiveVariants = orderedPrimitives(schema.primitives).map((p) => {
        const literals = p === "string"
          ? sortedLiteralValues(schema, useStringLiterals)
          : null;
        return literals === null
          ? ["primitive", p]
          : ["literals", literals];
      });
      const key = JSON.stringify([primitiveVariants, arrayId, objectIds]);
      let id = schemaKeyIds.get(key);
      if (id === undefined) {
        id = nextSchemaId++;
        schemaKeyIds.set(key, id);
      }
      schemaIds.set(schema, id);
      activeSchemas.delete(schema);
      continue;
    }

    const shape = frame.node;
    if (!frame.exiting) {
      if (shapeIds.has(shape)) continue;
      if (activeShapes.has(shape)) {
        throw new Error("emitDeclaration: cyclic Schema graph");
      }
      activeShapes.add(shape);
      frames.push({ kind: "shape", node: shape, exiting: true });
      for (let i = shape.keys.length - 1; i >= 0; i--) {
        const child = shape.properties.get(shape.keys[i]!);
        if (child === undefined) {
          throw new Error("emitDeclaration: incomplete structural index");
        }
        frames.push({ kind: "schema", node: child, exiting: false });
      }
      continue;
    }

    const fields = shape.keys.map((key) => {
      const child = shape.properties.get(key);
      if (child === undefined) {
        throw new Error("emitDeclaration: incomplete structural index");
      }
      const childId = schemaIds.get(child);
      if (childId === undefined) {
        throw new Error("emitDeclaration: incomplete structural index");
      }
      return [key, childId] as const;
    });
    const key = JSON.stringify(fields);
    let id = shapeKeyIds.get(key);
    if (id === undefined) {
      id = nextShapeId++;
      shapeKeyIds.set(key, id);
    }
    shapeIds.set(shape, id);
    activeShapes.delete(shape);
  }

  return { schemaIds, shapeIds };
}
```

Change `emitDeclaration()` to construct the context with the root schema:

```ts
const ctx = new EmitContext(schema, {
  useStringLiterals: options.useStringLiterals ?? true,
});
```

Replace the structural fields, constructor, literal helper, registration, and shape-cache lookup inside `EmitContext` with:

```ts
private readonly shapeCache = new Map<number, string>();
private readonly options: EmitContextOptions;
private readonly structuralIndex: StructuralIndex;

constructor(rootSchema: Schema, options: EmitContextOptions) {
  this.options = options;
  this.structuralIndex = buildStructuralIndex(
    rootSchema,
    options.useStringLiterals,
  );
}

private shapeId(shape: ObjectShape): number {
  const id = this.structuralIndex.shapeIds.get(shape);
  if (id === undefined) {
    throw new Error("emitDeclaration: incomplete structural index");
  }
  return id;
}

registerShape(shape: ObjectShape, name: string): void {
  this.shapeCache.set(this.shapeId(shape), name);
}

private renderedStringLiterals(schema: Schema): string[] | null {
  const values = sortedLiteralValues(
    schema,
    this.options.useStringLiterals,
  );
  return values === null ? null : values.map((s) => JSON.stringify(s));
}
```

Delete the now-unused `shouldEmitLiterals()`, `signatureOfSchema()`, and
`signatureOfShape()` methods. In the existing recursive `typeOf()` shape loop,
replace the signature lookup with this exact block:

```ts
const shapeId = this.shapeId(shape);
const cached = this.shapeCache.get(shapeId);
if (cached !== undefined) {
  variants.push(cached);
  continue;
}
const variantHint =
  discriminant !== null
    ? this.discriminantHintFor(shape, discriminant, hint)
    : hint;
const name = this.uniqueName(variantHint);
this.shapeCache.set(shapeId, name);
this.emitInterface(name, shape);
variants.push(name);
```

- [ ] **Step 4: Run the focused test and verify GREEN**

```powershell
.\node_modules\.bin\tsc.cmd -p tsconfig.test.json --pretty false
node --test --test-name-pattern "cyclic Schema" dist-test/test/emitter-performance.test.js
```

Expected: one test passes and no `RangeError` is printed.

- [ ] **Step 5: Run the full suite and compatibility checks**

```powershell
npm test
npm run build
git diff --check
```

Expected: 42 tests pass; build passes; `git diff --check` is silent.

- [ ] **Step 6: Commit the structural index**

```powershell
git add src/emitter.ts test/emitter-performance.test.ts
git commit -m "perf(emitter): index structures iteratively"
```

---

### Task 3: Iterative type and interface emission

**Files:**
- Modify: `test/emitter-performance.test.ts`
- Modify: `src/emitter.ts:86-278`

**Interfaces:**
- Consumes: `EmitContext.shapeId()`, current discriminant helpers, formatting helpers, and structural `shapeCache`.
- Produces: private `run(initial: EmitFrame): string | undefined`, with `typeOf()` and `emitInterface()` as non-recursive entry wrappers.

- [ ] **Step 1: Add the depth-2000 regression test**

Append this helper and test to `test/emitter-performance.test.ts`:

```ts
function makeDeepSchema(depth: number): Schema {
  const root = new Schema();
  let cursor = root;
  for (let i = 0; i < depth; i++) {
    const shape = cursor.observeObjectShape(["x"]);
    cursor = shape.properties.get("x")!;
  }
  cursor.observePrimitive("number");
  return root;
}

test("emitter handles depth 2000 without recursive stack failure", () => {
  const declaration = emitDeclaration(makeDeepSchema(2000), {
    rootName: "Root",
    moduleName: null,
    useStringLiterals: false,
  });

  assert.equal(
    (declaration.match(/^export interface /gm) ?? []).length,
    2000,
  );
  assert.match(declaration, /^export interface Root \{$/m);
});
```

- [ ] **Step 2: Run the focused test and verify RED**

```powershell
.\node_modules\.bin\tsc.cmd -p tsconfig.test.json --pretty false
node --test --test-name-pattern "depth 2000" dist-test/test/emitter-performance.test.js
```

Expected: the test fails with `RangeError: Maximum call stack size exceeded` from recursive `typeOf()` / `emitInterface()` traversal.

- [ ] **Step 3: Add emitter frame types and constructors**

Insert these definitions immediately before `EmitContext`:

```ts
interface TypeFrame {
  readonly kind: "type";
  readonly schema: Schema;
  readonly hint: string;
  stage: "start" | "afterArray" | "shapes" | "afterInterface";
  readonly variants: string[];
  shapes: ObjectShape[];
  shapeIndex: number;
  discriminant: string | null;
  pendingShapeName: string | null;
}

interface InterfaceFrame {
  readonly kind: "interface";
  readonly name: string;
  readonly shape: ObjectShape;
  stage: "properties" | "afterProperty";
  propertyIndex: number;
  readonly lines: string[];
  pendingPropertyName: string | null;
}

type EmitFrame = TypeFrame | InterfaceFrame;

function createTypeFrame(schema: Schema, hint: string): TypeFrame {
  return {
    kind: "type",
    schema,
    hint,
    stage: "start",
    variants: [],
    shapes: [],
    shapeIndex: 0,
    discriminant: null,
    pendingShapeName: null,
  };
}

function createInterfaceFrame(
  name: string,
  shape: ObjectShape,
): InterfaceFrame {
  return {
    kind: "interface",
    name,
    shape,
    stage: "properties",
    propertyIndex: 0,
    lines: [`export interface ${name} {`],
    pendingPropertyName: null,
  };
}
```

- [ ] **Step 4: Replace recursive emission methods with the frame machine**

Replace the existing `emitInterface()` and `typeOf()` methods with the following
methods. Keep `findDiscriminant()`, `qualifiesAsDiscriminant()`, and
`discriminantHintFor()` unchanged.

```ts
emitInterface(name: string, shape: ObjectShape): void {
  const result = this.run(createInterfaceFrame(name, shape));
  if (result !== undefined) {
    throw new Error("emitDeclaration: emitter frame invariant");
  }
}

typeOf(schema: Schema, hint: string): string {
  const result = this.run(createTypeFrame(schema, hint));
  if (result === undefined) {
    throw new Error("emitDeclaration: emitter frame invariant");
  }
  return result;
}

private prepareShapes(frame: TypeFrame): void {
  frame.shapes = [...frame.schema.objectShapes.values()];
  const namedShapes = frame.shapes.filter((shape) => shape.keys.length > 0);
  frame.discriminant = namedShapes.length >= 2
    ? this.findDiscriminant(namedShapes)
    : null;
  frame.stage = "shapes";
}

private run(initial: EmitFrame): string | undefined {
  const stack: EmitFrame[] = [initial];
  let returned: string | undefined;
  let didReturn = false;

  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.kind === "type") {
      if (frame.stage === "start") {
        if (frame.schema.isEmpty()) {
          stack.pop();
          returned = "unknown";
          didReturn = true;
          continue;
        }
        for (const primitive of orderedPrimitives(frame.schema.primitives)) {
          const literals = primitive === "string"
            ? this.renderedStringLiterals(frame.schema)
            : null;
          if (literals === null) {
            frame.variants.push(primitive);
          } else {
            frame.variants.push(...literals);
          }
        }
        const arrayElement = frame.schema.arrayElement;
        if (arrayElement !== null) {
          frame.stage = "afterArray";
          stack.push(createTypeFrame(
            arrayElement,
            `${sanitizeTypeName(frame.hint)}Item`,
          ));
          continue;
        }
        this.prepareShapes(frame);
        continue;
      }

      if (frame.stage === "afterArray") {
        if (!didReturn || returned === undefined) {
          throw new Error("emitDeclaration: emitter frame invariant");
        }
        frame.variants.push(
          returned.includes(" | ") ? `Array<${returned}>` : `${returned}[]`,
        );
        returned = undefined;
        didReturn = false;
        this.prepareShapes(frame);
        continue;
      }

      if (frame.stage === "afterInterface") {
        if (!didReturn || returned !== undefined) {
          throw new Error("emitDeclaration: emitter frame invariant");
        }
        const name = frame.pendingShapeName;
        if (name === null) {
          throw new Error("emitDeclaration: emitter frame invariant");
        }
        frame.variants.push(name);
        frame.pendingShapeName = null;
        frame.shapeIndex++;
        frame.stage = "shapes";
        didReturn = false;
        continue;
      }

      if (frame.shapeIndex >= frame.shapes.length) {
        const result = frame.variants.length === 1
          ? frame.variants[0]!
          : frame.variants.join(" | ");
        stack.pop();
        returned = result;
        didReturn = true;
        continue;
      }

      const shape = frame.shapes[frame.shapeIndex]!;
      if (shape.keys.length === 0) {
        frame.variants.push("Record<string, never>");
        frame.shapeIndex++;
        continue;
      }
      const shapeId = this.shapeId(shape);
      const cached = this.shapeCache.get(shapeId);
      if (cached !== undefined) {
        frame.variants.push(cached);
        frame.shapeIndex++;
        continue;
      }
      const variantHint = frame.discriminant !== null
        ? this.discriminantHintFor(
            shape,
            frame.discriminant,
            frame.hint,
          )
        : frame.hint;
      const name = this.uniqueName(variantHint);
      this.shapeCache.set(shapeId, name);
      frame.pendingShapeName = name;
      frame.stage = "afterInterface";
      stack.push(createInterfaceFrame(name, shape));
      continue;
    }

    if (frame.stage === "afterProperty") {
      if (!didReturn || returned === undefined) {
        throw new Error("emitDeclaration: emitter frame invariant");
      }
      const propertyName = frame.pendingPropertyName;
      if (propertyName === null) {
        throw new Error("emitDeclaration: emitter frame invariant");
      }
      frame.lines.push(`  ${propertyName}: ${returned};`);
      frame.pendingPropertyName = null;
      frame.propertyIndex++;
      frame.stage = "properties";
      returned = undefined;
      didReturn = false;
      continue;
    }

    if (frame.propertyIndex >= frame.shape.keys.length) {
      frame.lines.push("}");
      this.interfaces.push(frame.lines.join("\n"));
      stack.pop();
      returned = undefined;
      didReturn = true;
      continue;
    }

    const key = frame.shape.keys[frame.propertyIndex]!;
    const propertySchema = frame.shape.properties.get(key);
    if (propertySchema === undefined) {
      frame.propertyIndex++;
      continue;
    }
    frame.pendingPropertyName = formatPropertyName(key);
    frame.stage = "afterProperty";
    stack.push(createTypeFrame(
      propertySchema,
      propertyHintFor(frame.name, key),
    ));
  }

  if (!didReturn) {
    throw new Error("emitDeclaration: emitter frame invariant");
  }
  return returned;
}
```

- [ ] **Step 5: Run the focused test and verify GREEN**

```powershell
.\node_modules\.bin\tsc.cmd -p tsconfig.test.json --pretty false
node --test --test-name-pattern "depth 2000" dist-test/test/emitter-performance.test.js
```

Expected: the depth-2000 test passes and reports no `RangeError`.

- [ ] **Step 6: Run the full suite and commit**

```powershell
npm test
npm run build
git diff --check
git add src/emitter.ts test/emitter-performance.test.ts
git commit -m "perf(emitter): emit schemas iteratively"
```

Expected: 43 tests pass before the commit; build and diff checks pass.

---

### Task 4: Amortized-linear name allocation

**Files:**
- Modify: `test/emitter-performance.test.ts`
- Modify: `src/emitter.ts:90-122`

**Interfaces:**
- Consumes: real `emitDeclaration()` traversal and the existing `used` name set.
- Produces: private `nextSuffixByBase: Map<string, number>`; public output remains unchanged.

- [ ] **Step 1: Add the deterministic naming-complexity test**

Append to `test/emitter-performance.test.ts`:

```ts
function makeVariantSchema(count: number): Schema {
  const root = new Schema();
  const element = root.observeArray();
  for (let i = 0; i < count; i++) {
    const uniqueKey = `k${i}`;
    const shape = element.observeObjectShape(["shared", uniqueKey]);
    shape.properties.get("shared")!.observePrimitive("number");
    shape.properties.get(uniqueKey)!.observePrimitive("number");
  }
  return root;
}

test("name allocation uses a linear number of Set.has probes", () => {
  const originalHas = Set.prototype.has;
  let hasCalls = 0;
  let declaration = "";
  Set.prototype.has = function countedHas(
    this: Set<unknown>,
    value: unknown,
  ): boolean {
    hasCalls++;
    return originalHas.call(this, value);
  } as typeof Set.prototype.has;

  try {
    declaration = emitDeclaration(makeVariantSchema(2000), {
      rootName: "Root",
      moduleName: null,
      useStringLiterals: false,
    });
  } finally {
    Set.prototype.has = originalHas;
  }

  assert.equal(
    (declaration.match(/^export interface /gm) ?? []).length,
    2000,
  );
  assert.ok(
    hasCalls < 100_000,
    `expected fewer than 100000 Set.has calls, observed ${hasCalls}`,
  );
});
```

- [ ] **Step 2: Run the focused test and verify RED**

```powershell
.\node_modules\.bin\tsc.cmd -p tsconfig.test.json --pretty false
node --test --test-name-pattern "linear number" dist-test/test/emitter-performance.test.js
```

Expected: the interface-count assertion passes, then the operation budget fails with more than 100,000 `Set.has()` calls.

- [ ] **Step 3: Implement the suffix cursor**

Add this field next to `used` in `EmitContext`:

```ts
private readonly nextSuffixByBase = new Map<string, number>();
```

Replace `uniqueName()` exactly with:

```ts
uniqueName(hint: string): string {
  const base = sanitizeTypeName(hint);
  if (!this.used.has(base)) {
    this.used.add(base);
    this.nextSuffixByBase.set(base, 2);
    return base;
  }
  let suffix = this.nextSuffixByBase.get(base) ?? 2;
  while (this.used.has(`${base}${suffix}`)) suffix++;
  const name = `${base}${suffix}`;
  this.nextSuffixByBase.set(base, suffix + 1);
  this.used.add(name);
  return name;
}
```

- [ ] **Step 4: Run the focused test and verify GREEN**

```powershell
.\node_modules\.bin\tsc.cmd -p tsconfig.test.json --pretty false
node --test --test-name-pattern "linear number" dist-test/test/emitter-performance.test.js
```

Expected: the test passes with fewer than 100,000 calls.

- [ ] **Step 5: Run all tests and commit**

```powershell
npm test
npm run build
git diff --check
git add src/emitter.ts test/emitter-performance.test.ts
git commit -m "perf(emitter): allocate name suffixes incrementally"
```

Expected: 44 tests pass; build and diff checks pass.

---

### Task 5: Byte compatibility, benchmark improvement, and release verification

**Files:**
- Verify: `src/emitter.ts`
- Verify: `test/emitter-performance.test.ts`
- Verify: `benchmark/emitter.mjs`
- Verify: `package.json`
- Verify: generated artifacts under `dist/` and the system temp directory

**Interfaces:**
- Consumes: baseline directory `json-type-extractor-emitter-hardening-baseline` created in Task 1.
- Produces: verified byte identity, measured before/after results, clean package dry-run, and a clean branch.

- [ ] **Step 1: Regenerate fixture declarations and public declarations after the fixes**

Run:

```powershell
$afterRoot = Join-Path ([System.IO.Path]::GetTempPath()) 'json-type-extractor-emitter-hardening-after'
$fixtureOutput = Join-Path $afterRoot 'fixtures'
$distOutput = Join-Path $afterRoot 'dist'
New-Item -ItemType Directory -Force -Path $fixtureOutput, $distOutput | Out-Null
npm run build

@'
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { emitDeclaration } from "./dist/emitter.js";
import { inferSchema } from "./dist/inferrer.js";

const outputDir = process.argv[2];
const fixtures = (await readdir("test/fixtures"))
  .filter((name) => name.endsWith(".json"))
  .sort();
for (const name of fixtures) {
  const schema = await inferSchema(join("test/fixtures", name));
  const declaration = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: name,
  });
  await writeFile(join(outputDir, `${name}.d.ts`), declaration, "utf8");
}
process.stdout.write(`${fixtures.length} fixture declarations captured\n`);
'@ | node --input-type=module - $fixtureOutput

Copy-Item -LiteralPath (Get-ChildItem dist -Filter '*.d.ts').FullName -Destination $distOutput -Force
```

Expected: 20 fixture declarations and five public declaration files are generated.

- [ ] **Step 2: Compare baseline and after directories byte-for-byte**

Run this block twice, once for fixtures and once for public declarations:

```powershell
$baselineRoot = Join-Path ([System.IO.Path]::GetTempPath()) 'json-type-extractor-emitter-hardening-baseline'
$afterRoot = Join-Path ([System.IO.Path]::GetTempPath()) 'json-type-extractor-emitter-hardening-after'

@'
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const [beforeDir, afterDir] = process.argv.slice(2);
const beforeNames = (await readdir(beforeDir)).sort();
const afterNames = (await readdir(afterDir)).sort();
if (JSON.stringify(beforeNames) !== JSON.stringify(afterNames)) {
  throw new Error(`file lists differ: ${beforeNames} vs ${afterNames}`);
}
for (const name of beforeNames) {
  const before = await readFile(join(beforeDir, name));
  const after = await readFile(join(afterDir, name));
  if (!before.equals(after)) {
    throw new Error(`byte mismatch: ${name}`);
  }
}
process.stdout.write(`${beforeNames.length} files are byte-identical\n`);
'@ | node --input-type=module - (Join-Path $baselineRoot 'fixtures') (Join-Path $afterRoot 'fixtures')

@'
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const [beforeDir, afterDir] = process.argv.slice(2);
const beforeNames = (await readdir(beforeDir)).sort();
const afterNames = (await readdir(afterDir)).sort();
if (JSON.stringify(beforeNames) !== JSON.stringify(afterNames)) {
  throw new Error(`file lists differ: ${beforeNames} vs ${afterNames}`);
}
for (const name of beforeNames) {
  const before = await readFile(join(beforeDir, name));
  const after = await readFile(join(afterDir, name));
  if (!before.equals(after)) {
    throw new Error(`byte mismatch: ${name}`);
  }
}
process.stdout.write(`${beforeNames.length} files are byte-identical\n`);
'@ | node --input-type=module - (Join-Path $baselineRoot 'dist') (Join-Path $afterRoot 'dist')
```

Expected: `20 files are byte-identical` and `5 files are byte-identical`.

- [ ] **Step 3: Capture the after benchmark and enforce the approved targets**

```powershell
$baselineRoot = Join-Path ([System.IO.Path]::GetTempPath()) 'json-type-extractor-emitter-hardening-baseline'
$afterRoot = Join-Path ([System.IO.Path]::GetTempPath()) 'json-type-extractor-emitter-hardening-after'
[string[]]$benchmarkLines = @(node --expose-gc benchmark/emitter.mjs)
if ($LASTEXITCODE -ne 0) {
  throw "benchmark/emitter.mjs failed with exit code $LASTEXITCODE"
}
[System.IO.File]::WriteAllLines(
  (Join-Path $afterRoot 'benchmark.ndjson'),
  $benchmarkLines,
  [System.Text.UTF8Encoding]::new($false)
)
$benchmarkLines | Write-Output

@'
import { readFile } from "node:fs/promises";

const [beforePath, afterPath] = process.argv.slice(2);
const parse = async (path) => (await readFile(path, "utf8"))
  .trim()
  .split(/\r?\n/)
  .map((line) => JSON.parse(line));
const before = await parse(beforePath);
const after = await parse(afterPath);
const beforeVariants = before.find((row) => row.kind === "variants" && row.size === 8000);
const afterVariants = after.find((row) => row.kind === "variants" && row.size === 8000);
if (!beforeVariants || !afterVariants || afterVariants.error !== null) {
  throw new Error("missing successful 8000-variant benchmark rows");
}
const speedup = beforeVariants.elapsedMs / afterVariants.elapsedMs;
if (speedup < 5) {
  throw new Error(`8000-variant speedup ${speedup.toFixed(2)}x is below 5x`);
}
for (const depth of [1600, 2000]) {
  const row = after.find((entry) => entry.kind === "depth" && entry.size === depth);
  if (!row || row.error !== null) {
    throw new Error(`depth ${depth} did not emit successfully`);
  }
}
process.stdout.write(`8000-variant speedup: ${speedup.toFixed(2)}x; depth 2000 passes\n`);
'@ | node --input-type=module - (Join-Path $baselineRoot 'benchmark.ndjson') (Join-Path $afterRoot 'benchmark.ndjson')
```

Expected: speedup is at least 5x and depth 1600/2000 both have `error: null`.

- [ ] **Step 4: Run final verification gates**

```powershell
npm test
npm run build
npm pack --dry-run --ignore-scripts --json
npm ls --depth=0
git diff acce6a8 -- package-lock.json
git diff --check
git status --short --branch
```

Expected:

- 44 tests pass with zero failures.
- Build and pack dry-run succeed.
- `npm ls` reports no missing or extraneous dependency.
- `package-lock.json` has no diff from the approved-spec commit.
- `git diff --check` is silent.
- Branch status is clean after the three implementation commits.

- [ ] **Step 5: Review commit history and hand off**

```powershell
git log --oneline --decorate -7
git status --short --branch
```

Expected history, newest first:

```text
perf(emitter): allocate name suffixes incrementally
perf(emitter): emit schemas iteratively
perf(emitter): index structures iteratively
test: add emitter performance benchmark
docs: plan emitter performance hardening
docs: design emitter performance hardening
chore: ignore local worktrees
```

Do not merge, push, or open a pull request unless the user explicitly requests it.
