# Structural Deduplication of Emitted Interfaces — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Collapse structurally identical interfaces (e.g., `Position`, `Position2`, `Position3`) into a single emitted type, so the generated `.d.ts` reflects the document's type *shapes* rather than its *paths*.

**Architecture:** Inside `EmitContext` (in `src/emitter.ts`), add a signature-keyed cache. Before allocating a fresh interface name for an object shape, compute a recursive structural signature; if it's already in the cache, reuse the cached name. The signature is a normalized string distinct from the rendered TypeScript type. Changes are confined to `src/emitter.ts`. `inferrer.ts` and `schema.ts` are unchanged.

**Tech Stack:** TypeScript 5, Node 18+, `node:test`, `node:assert/strict`, `stream-json`.

**Spec:** `docs/superpowers/specs/2026-05-26-structural-dedup-emitter-design.md`

---

## File Structure

- `src/emitter.ts` (modify) — add `shapeCache`, add `signatureOfSchema`/`signatureOfShape` methods, modify `typeOf`'s object-shape branch and the root-emission branch of `emitDeclaration`.
- `test/dedup.test.ts` (create) — all new tests covering structural dedup behavior.
- `test/fixtures/dedup-basic.json` (create) — two identical leaf shapes at different paths.
- `test/fixtures/dedup-distinct-types.json` (create) — same keys, different value types (negative case).
- `test/fixtures/dedup-nested-distinct.json` (create) — wrappers around different inner shapes (Metadata-style negative).
- `test/fixtures/dedup-nested-identical.json` (create) — wrappers around identical inner shapes (positive recursive).
- `test/fixtures/dedup-root-shape.json` (create) — root is itself a simple shape (verifies root name preservation under the new registration logic).
- `test/fixtures/dedup-elk-sample.json` (create) — trimmed sample mirroring `data/elk_with_sizes.result.json` structure.

No other files touched.

---

## Task 1: Basic Structural Dedup (Position-like)

**Files:**
- Create: `test/fixtures/dedup-basic.json`
- Create: `test/dedup.test.ts`
- Modify: `src/emitter.ts` (add cache + signature methods, modify `typeOf` object branch, modify root emission)

- [ ] **Step 1: Create the fixture**

Write file `test/fixtures/dedup-basic.json` with contents:

```json
{
  "label": { "position": { "x": 0, "y": 0 }, "text": "hi" },
  "port":  { "position": { "x": 10, "y": 20 }, "side": "WEST" }
}
```

Two different wrapper shapes (`label`, `port`), but both contain a `position` field whose value has the identical `{x:number, y:number}` shape.

- [ ] **Step 2: Create the failing test**

Write file `test/dedup.test.ts`:

```ts
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { inferSchema } from "../src/inferrer.js";
import { emitDeclaration } from "../src/emitter.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) =>
  join(__dirname, "..", "..", "test", "fixtures", name);

function countMatches(haystack: string, re: RegExp): number {
  const flags = re.flags.includes("g") ? re.flags : re.flags + "g";
  return (haystack.match(new RegExp(re.source, flags)) ?? []).length;
}

test("dedup: identical leaf shapes at different paths collapse into one interface", async () => {
  const schema = await inferSchema(fixture("dedup-basic.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "dedup-basic.json",
  });

  // Exactly one Position interface.
  assert.equal(countMatches(dts, /^\s*export interface Position \{/m), 1);
  // No suffixed duplicates.
  assert.doesNotMatch(dts, /export interface Position2 \b/);
  assert.doesNotMatch(dts, /export interface Position3 \b/);

  // Both wrapper interfaces still exist (different shapes).
  assert.match(dts, /export interface Label \{/);
  assert.match(dts, /export interface Port \{/);

  // Both wrappers reference the SAME Position type.
  assert.match(dts, /^\s*position: Position;$/m);
});
```

- [ ] **Step 3: Run the new test to verify it fails**

Run: `npm test`

Expected: the new test fails. Likely output: `countMatches` returns `2` (one `Position`, one `Position2`) — assertion `expected 1, got 2`. The other tests should still pass.

- [ ] **Step 4: Implement signature + cache in `EmitContext`**

Replace the body of `src/emitter.ts` with the following. This adds `shapeCache`, two signature methods, modifies the object branch of `typeOf`, modifies the root path in `emitDeclaration`, and leaves all other behavior identical.

```ts
/**
 * TypeScript declaration emitter.
 *
 * Walks an inferred Schema tree and produces a `.d.ts` file body. By default
 * the output is wrapped in a `declare module "<filename>" { ... }` block
 * with a default value export, so it can be picked up by TypeScript's module
 * resolution as the type of a JSON import.
 *
 * Structurally identical object shapes that appear at different JSON paths
 * collapse to a single emitted interface via signature-keyed interning.
 */

import type { ObjectShape, PrimitiveType } from "./schema.js";
import { Schema } from "./schema.js";

export interface EmitOptions {
  readonly rootName?: string;
  readonly moduleName?: string | null;
}

const VALID_IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RESERVED = new Set([
  "break", "case", "catch", "class", "const", "continue", "debugger",
  "default", "delete", "do", "else", "enum", "export", "extends", "false",
  "finally", "for", "function", "if", "import", "in", "instanceof", "new",
  "null", "return", "super", "switch", "this", "throw", "true", "try",
  "typeof", "var", "void", "while", "with",
]);

const HEADER = "// Generated by json-type-extractor. Do not edit by hand.";

export function emitDeclaration(
  schema: Schema,
  options: EmitOptions = {},
): string {
  const rootName = sanitizeTypeName(options.rootName ?? "Root");
  const moduleName = options.moduleName;
  const ctx = new EmitContext();

  const lone = onlyObjectShape(schema);
  if (lone !== null) {
    ctx.reserveName(rootName);
    // Register the root's structural signature BEFORE emission so that any
    // nested shape with the same structure reuses the user-given root name.
    ctx.registerShape(lone, rootName);
    ctx.emitInterface(rootName, lone);
  } else {
    const rootType = ctx.typeOf(schema, rootName);
    ctx.appendAlias(`export type ${rootName} = ${rootType};`);
  }

  if (moduleName !== undefined && moduleName !== null && moduleName !== "") {
    return ctx.renderAsModule(moduleName, rootName);
  }
  return ctx.renderFlat();
}

function onlyObjectShape(schema: Schema): ObjectShape | null {
  if (schema.primitives.size > 0) return null;
  if (schema.arrayElement !== null) return null;
  if (schema.objectShapes.size !== 1) return null;
  const [shape] = schema.objectShapes.values();
  return shape ?? null;
}

class EmitContext {
  private readonly used = new Set<string>();
  private readonly interfaces: string[] = [];
  private alias: string | null = null;
  /** Map from structural signature -> emitted interface name. */
  private readonly shapeCache = new Map<string, string>();

  reserveName(name: string): void {
    this.used.add(name);
  }

  /** Pre-bind a structural signature to an existing name (used for root). */
  registerShape(shape: ObjectShape, name: string): void {
    this.shapeCache.set(this.signatureOfShape(shape), name);
  }

  uniqueName(hint: string): string {
    const base = sanitizeTypeName(hint);
    if (!this.used.has(base)) {
      this.used.add(base);
      return base;
    }
    let n = 2;
    while (this.used.has(`${base}${n}`)) n++;
    const name = `${base}${n}`;
    this.used.add(name);
    return name;
  }

  appendAlias(line: string): void {
    this.alias = line;
  }

  emitInterface(name: string, shape: ObjectShape): void {
    const lines: string[] = [];
    lines.push(`export interface ${name} {`);
    for (const key of shape.keys) {
      const sub = shape.properties.get(key);
      if (!sub) continue;
      const propType = this.typeOf(sub, propertyHintFor(name, key));
      const propName = formatPropertyName(key);
      lines.push(`  ${propName}: ${propType};`);
    }
    lines.push("}");
    this.interfaces.push(lines.join("\n"));
  }

  typeOf(schema: Schema, hint: string): string {
    if (schema.isEmpty()) return "unknown";

    const variants: string[] = [];

    for (const p of orderedPrimitives(schema.primitives)) {
      variants.push(p);
    }

    if (schema.arrayElement) {
      const elementHint = `${sanitizeTypeName(hint)}Item`;
      const elementType = this.typeOf(schema.arrayElement, elementHint);
      variants.push(
        elementType.includes(" | ")
          ? `Array<${elementType}>`
          : `${elementType}[]`,
      );
    }

    for (const shape of schema.objectShapes.values()) {
      if (shape.keys.length === 0) {
        variants.push("Record<string, never>");
        continue;
      }
      const sig = this.signatureOfShape(shape);
      const cached = this.shapeCache.get(sig);
      if (cached !== undefined) {
        variants.push(cached);
        continue;
      }
      const name = this.uniqueName(hint);
      // Register BEFORE emitting so that any structurally identical nested
      // shape encountered while walking this shape's fields reuses this name.
      this.shapeCache.set(sig, name);
      this.emitInterface(name, shape);
      variants.push(name);
    }

    if (variants.length === 1) return variants[0]!;
    return variants.join(" | ");
  }

  /** Pure structural signature for a Schema. No side effects. */
  signatureOfSchema(schema: Schema): string {
    if (schema.isEmpty()) return "unknown";
    const variantSigs: string[] = [];
    for (const p of orderedPrimitives(schema.primitives)) variantSigs.push(p);
    if (schema.arrayElement) {
      variantSigs.push(`Array<${this.signatureOfSchema(schema.arrayElement)}>`);
    }
    for (const shape of schema.objectShapes.values()) {
      if (shape.keys.length === 0) {
        variantSigs.push("Record<string,never>");
      } else {
        variantSigs.push(this.signatureOfShape(shape));
      }
    }
    if (variantSigs.length === 1) return variantSigs[0]!;
    return [...variantSigs].sort().join("|");
  }

  /** Pure structural signature for an ObjectShape. No side effects. */
  signatureOfShape(shape: ObjectShape): string {
    const parts = shape.keys.map((k) => {
      const sub = shape.properties.get(k)!;
      return `${JSON.stringify(k)}:${this.signatureOfSchema(sub)}`;
    });
    return `{${parts.join(";")}}`;
  }

  renderFlat(): string {
    const parts: string[] = [HEADER, ""];
    if (this.interfaces.length > 0) {
      parts.push(this.interfaces.join("\n\n"));
    }
    if (this.alias !== null) {
      if (this.interfaces.length > 0) parts.push("");
      parts.push(this.alias);
    }
    return parts.join("\n") + "\n";
  }

  renderAsModule(moduleName: string, rootName: string): string {
    const innerBlocks: string[] = [];
    if (this.interfaces.length > 0) {
      innerBlocks.push(this.interfaces.join("\n\n"));
    }
    if (this.alias !== null) innerBlocks.push(this.alias);
    innerBlocks.push(`const value: ${rootName};`);
    innerBlocks.push(`export default value;`);

    const indented = innerBlocks
      .join("\n\n")
      .split("\n")
      .map((line) => (line.length === 0 ? "" : `  ${line}`))
      .join("\n");

    const moduleNameLiteral = JSON.stringify(moduleName);
    return [
      HEADER,
      "",
      `declare module ${moduleNameLiteral} {`,
      indented,
      `}`,
      "",
    ].join("\n");
  }
}

function orderedPrimitives(set: ReadonlySet<PrimitiveType>): PrimitiveType[] {
  const order: PrimitiveType[] = ["string", "number", "boolean", "null"];
  return order.filter((p) => set.has(p));
}

function formatPropertyName(key: string): string {
  if (VALID_IDENT.test(key) && !RESERVED.has(key)) return key;
  return JSON.stringify(key);
}

function propertyHintFor(parentName: string, key: string): string {
  const candidate = sanitizeTypeName(key);
  if (candidate.length > 0) return candidate;
  return `${parentName}Member`;
}

function sanitizeTypeName(input: string): string {
  const parts = input.split(/[^A-Za-z0-9_$]+/).filter((p) => p.length > 0);
  if (parts.length === 0) return "T";
  const pascal = parts.map(capitalize).join("");
  return /^[0-9]/.test(pascal) ? `_${pascal}` : pascal;
}

function capitalize(s: string): string {
  if (s.length === 0) return s;
  return s[0]!.toUpperCase() + s.slice(1);
}
```

- [ ] **Step 5: Run the new test to verify it passes**

Run: `npm test`

Expected: the new dedup test PASSES. All existing tests in `test/inferrer.test.ts` also PASS (the refactor preserves all existing behavior).

If existing tests fail, do NOT proceed — diagnose the regression first. Most likely culprit: the union-rendering condition (`elementType.includes(" | ")`) — verify it's unchanged.

- [ ] **Step 6: Commit**

```
git add src/emitter.ts test/dedup.test.ts test/fixtures/dedup-basic.json
git commit -m "feat(emitter): collapse structurally identical interfaces via signature cache"
```

---

## Task 2: Distinct Field Types Must NOT Collapse

**Files:**
- Create: `test/fixtures/dedup-distinct-types.json`
- Modify: `test/dedup.test.ts`

This verifies the signature distinguishes shapes by recursive type, not just by key set.

- [ ] **Step 1: Create the fixture**

Write file `test/fixtures/dedup-distinct-types.json`:

```json
{
  "numeric": { "x": 1, "y": 2 },
  "textual": { "x": "left", "y": "top" }
}
```

Same key set `{x, y}`, but different value types (number vs string).

- [ ] **Step 2: Add the test**

Append to `test/dedup.test.ts`:

```ts
test("dedup: same keys with different value types stay as distinct interfaces", async () => {
  const schema = await inferSchema(fixture("dedup-distinct-types.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "dedup-distinct-types.json",
  });

  // Two distinct interfaces, because field types differ.
  assert.equal(countMatches(dts, /^\s*export interface Numeric \{/m), 1);
  assert.equal(countMatches(dts, /^\s*export interface Textual \{/m), 1);

  // Their renderings reflect the type difference.
  assert.match(dts, /^\s*export interface Numeric \{[\s\S]*?x: number;[\s\S]*?y: number;[\s\S]*?\}/m);
  assert.match(dts, /^\s*export interface Textual \{[\s\S]*?x: string;[\s\S]*?y: string;[\s\S]*?\}/m);
});
```

- [ ] **Step 3: Run the test**

Run: `npm test`

Expected: PASS. The signature includes recursive field types, so `{x:number,y:number}` and `{x:string,y:string}` produce different cache keys.

- [ ] **Step 4: Commit**

```
git add test/dedup.test.ts test/fixtures/dedup-distinct-types.json
git commit -m "test(emitter): different field types prevent dedup"
```

---

## Task 3: Wrappers Around Different Inner Shapes Stay Distinct (Metadata-style)

**Files:**
- Create: `test/fixtures/dedup-nested-distinct.json`
- Modify: `test/dedup.test.ts`

This is the `Metadata` / `Metadata2` case from the source bug: two outer wrappers with the same outer key set, but their nested inner shapes differ.

- [ ] **Step 1: Create the fixture**

Write file `test/fixtures/dedup-nested-distinct.json`:

```json
{
  "alpha": {
    "metadata": {
      "options": { "side": "WEST", "offset": "1" }
    }
  },
  "beta": {
    "metadata": {
      "options": { "padding": "10", "spacing": "2.0", "minSize": "(50,30)" }
    }
  }
}
```

Both `alpha` and `beta` have the same outer key set `{metadata}` with inner key set `{options}`. But `options` has different key sets in each branch, so the chain `Metadata` and the chain `Options` should each be distinct.

- [ ] **Step 2: Add the test**

Append to `test/dedup.test.ts`:

```ts
test("dedup: wrappers around different inner shapes stay distinct", async () => {
  const schema = await inferSchema(fixture("dedup-nested-distinct.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "dedup-nested-distinct.json",
  });

  // Two distinct Metadata interfaces because their inner Options shapes differ.
  assert.equal(countMatches(dts, /^\s*export interface Metadata \{/m), 1);
  assert.equal(countMatches(dts, /^\s*export interface Metadata2 \{/m), 1);

  // Two distinct Options interfaces (different key sets).
  assert.equal(countMatches(dts, /^\s*export interface Options \{/m), 1);
  assert.equal(countMatches(dts, /^\s*export interface Options2 \{/m), 1);
});
```

- [ ] **Step 3: Run the test**

Run: `npm test`

Expected: PASS. The two `Options` shapes have different keys then different signatures then different interfaces. The two `Metadata` shapes reference different `Options` types then their signatures differ then different interfaces.

- [ ] **Step 4: Commit**

```
git add test/dedup.test.ts test/fixtures/dedup-nested-distinct.json
git commit -m "test(emitter): wrappers around different inner shapes stay distinct"
```

---

## Task 4: Recursive Dedup — Wrappers Around Identical Inner Shapes Collapse

**Files:**
- Create: `test/fixtures/dedup-nested-identical.json`
- Modify: `test/dedup.test.ts`

The structurally-recursive case: when the inner shape collapses, the outer wrapper should also collapse.

- [ ] **Step 1: Create the fixture**

Write file `test/fixtures/dedup-nested-identical.json`:

```json
{
  "origin": { "point": { "x": 0, "y": 0 } },
  "destination": { "point": { "x": 100, "y": 200 } }
}
```

Both `origin` and `destination` wrap a `point` with the same `{x:number,y:number}` shape. The wrapper's own key set is `{point}` in both — so once the inner collapses, the wrappers also collapse.

- [ ] **Step 2: Add the test**

Append to `test/dedup.test.ts`:

```ts
test("dedup: wrappers around identical inner shapes collapse recursively", async () => {
  const schema = await inferSchema(fixture("dedup-nested-identical.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "dedup-nested-identical.json",
  });

  // Exactly one Point interface AND exactly one wrapper interface.
  assert.equal(countMatches(dts, /^\s*export interface Point \{/m), 1);
  assert.equal(countMatches(dts, /^\s*export interface Origin \{/m), 1);
  assert.doesNotMatch(dts, /export interface Destination \b/);
  assert.doesNotMatch(dts, /export interface Origin2 \b/);
  assert.doesNotMatch(dts, /export interface Point2 \b/);

  // Both root fields reference the same wrapper type.
  assert.match(dts, /^\s*origin: Origin;$/m);
  assert.match(dts, /^\s*destination: Origin;$/m);
});
```

- [ ] **Step 3: Run the test**

Run: `npm test`

Expected: PASS. Inner `point` shapes share signature, get cached as `Point`. Then both `origin` and `destination` shapes have signature `{"point":{...Point sig...}}` (identical), so the second one reuses `Origin`.

- [ ] **Step 4: Commit**

```
git add test/dedup.test.ts test/fixtures/dedup-nested-identical.json
git commit -m "test(emitter): recursive dedup collapses wrapped duplicates"
```

---

## Task 5: User-Given Root Name Is Preserved Under Shape Registration

**Files:**
- Create: `test/fixtures/dedup-root-shape.json`
- Modify: `test/dedup.test.ts`

Verifies that the new `reserveName` + `registerShape` flow for the root does not collide with itself, does not re-emit the root, and honors the user's chosen name. This is the safety check on the spec rule that the root name must NOT be substituted.

Note: a scenario where a nested shape is *structurally identical to the root* is exercised indirectly — by Tasks 3 and 4, where shapes at every depth use the cache uniformly. We do not need a separate JSON fixture for that; constructing one in pure JSON without a cycle is not naturally expressible, and the registration path is the same code regardless of where in the tree a duplicate appears.

- [ ] **Step 1: Create the fixture**

Write file `test/fixtures/dedup-root-shape.json` with exactly:

```json
{
  "x": 0,
  "y": 0
}
```

- [ ] **Step 2: Add the test**

Append to `test/dedup.test.ts`:

```ts
test("dedup: user-given root name is preserved when root is a lone object shape", async () => {
  const schema = await inferSchema(fixture("dedup-root-shape.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Vec2",
    moduleName: "dedup-root-shape.json",
  });

  // Exactly one interface, named exactly as the user requested.
  assert.equal(countMatches(dts, /^\s*export interface Vec2 \{/m), 1);
  // No accidental suffixed duplicate caused by re-emission.
  assert.doesNotMatch(dts, /export interface Vec22 \b/);
  // No fallback hint-derived name leaked in.
  assert.doesNotMatch(dts, /export interface Position \b/);

  // Body is rendered correctly.
  assert.match(dts, /^\s*x: number;$/m);
  assert.match(dts, /^\s*y: number;$/m);
});
```

- [ ] **Step 3: Run the test**

Run: `npm test`

Expected: PASS. The `lone` branch in `emitDeclaration` calls `reserveName(rootName)` then `registerShape(lone, rootName)` then `emitInterface(rootName, lone)`. The test asserts that this sequence produces a single interface named `Vec2` and nothing else.

- [ ] **Step 4: Commit**

```
git add test/dedup.test.ts test/fixtures/dedup-root-shape.json
git commit -m "test(emitter): user-given root name preserved with shape registration"
```

---

## Task 6: Real-World Regression Test (ELK-like Sample)

**Files:**
- Create: `test/fixtures/dedup-elk-sample.json`
- Modify: `test/dedup.test.ts`

This is the end-to-end check: take a representative slice of `data/elk_with_sizes.result.json` and assert that the bug is gone (no `Position2`, no `Position3`, no `Size2`) while the recursive non-dedup cases (`Metadata`/`Metadata2`, `LayoutOptions`/`LayoutOptions2`) remain intact.

- [ ] **Step 1: Create the fixture**

Write file `test/fixtures/dedup-elk-sample.json` (a trimmed-down version of the real data, just enough to exercise the duplicate patterns):

```json
{
  "type": "graph",
  "id": "root",
  "children": [
    {
      "type": "node",
      "id": "tensor-1",
      "position": { "x": 100, "y": 200 },
      "size": { "width": 50, "height": 30 },
      "children": [
        {
          "type": "label",
          "id": "tensor-1-label",
          "text": "tensor-1",
          "position": { "x": 0, "y": 0 }
        },
        {
          "type": "port",
          "id": "tensor-1-in",
          "position": { "x": 0, "y": 10 },
          "size": { "width": 8, "height": 8 },
          "cssClasses": ["input_port"],
          "metadata": {
            "layoutOptions": {
              "org.eclipse.elk.port.borderOffset": "1",
              "org.eclipse.elk.port.side": "WEST"
            }
          }
        }
      ],
      "cssClasses": ["operation"],
      "metadata": {
        "layoutOptions": {
          "org.eclipse.elk.nodeLabels.placement": "INSIDE",
          "org.eclipse.elk.nodeSize.minimum": "(50,30)",
          "org.eclipse.elk.padding": "[top=10]",
          "org.eclipse.elk.portConstraints": "FIXED_SIDE",
          "org.eclipse.elk.spacing.labelLabel": "2.0",
          "org.eclipse.elk.spacing.labelNode": "3.0"
        }
      }
    }
  ]
}
```

This mirrors the structure of the source bug: three different parent kinds (graph/node/label/port) all containing `position: {x, y}`; two different parent kinds (node, port) containing `size: {width, height}`; two distinct `LayoutOptions` shapes (port-side has 2 keys, node-side has 6 keys); two distinct `Metadata` wrappers (because their `LayoutOptions` differ).

- [ ] **Step 2: Add the test**

Append to `test/dedup.test.ts`:

```ts
test("dedup: ELK-like fixture matches expected interface set", async () => {
  const schema = await inferSchema(fixture("dedup-elk-sample.json"));
  const dts = emitDeclaration(schema, {
    rootName: "ElkSample",
    moduleName: "dedup-elk-sample.json",
  });

  // Position collapses to one interface across label/port/node uses.
  assert.equal(countMatches(dts, /^\s*export interface Position \{/m), 1);
  assert.doesNotMatch(dts, /export interface Position2 \b/);
  assert.doesNotMatch(dts, /export interface Position3 \b/);

  // Size collapses across port/node uses.
  assert.equal(countMatches(dts, /^\s*export interface Size \{/m), 1);
  assert.doesNotMatch(dts, /export interface Size2 \b/);

  // LayoutOptions has TWO distinct shapes (port vs node) and must NOT collapse.
  assert.equal(countMatches(dts, /^\s*export interface LayoutOptions \{/m), 1);
  assert.equal(countMatches(dts, /^\s*export interface LayoutOptions2 \{/m), 1);

  // Metadata has TWO distinct shapes (each wrapping a different LayoutOptions).
  assert.equal(countMatches(dts, /^\s*export interface Metadata \{/m), 1);
  assert.equal(countMatches(dts, /^\s*export interface Metadata2 \{/m), 1);
});
```

- [ ] **Step 3: Run the test**

Run: `npm test`

Expected: PASS. This is the regression-protection test.

If any of the `LayoutOptions`/`LayoutOptions2`/`Metadata`/`Metadata2` assertions fail, the signature is over-collapsing — check that `signatureOfShape` includes every key (it iterates `shape.keys` which is sorted).

If any of the `Position`/`Size` assertions fail, the signature is under-collapsing — check that `signatureOfSchema` for primitives returns the bare primitive name (`"number"`), so two `{x:number, y:number}` shapes produce identical strings.

- [ ] **Step 4: Run the entire suite once more, verify nothing regressed**

Run: `npm test`

Expected: every test in both `inferrer.test.ts` and `dedup.test.ts` passes.

- [ ] **Step 5: Commit**

```
git add test/dedup.test.ts test/fixtures/dedup-elk-sample.json
git commit -m "test(emitter): regression test for ELK-like duplicate-shape scenario"
```

---

## Task 7: Final Verification on Real Data

**Files:** None (verification only).

- [ ] **Step 1: Regenerate the real fixture's `.d.ts` and inspect it**

Build the project, then run the extractor on the real ELK file:

```
npm run build
node dist/cli.js data/elk_with_sizes.result.json
```

This overwrites `data/elk_with_sizes.result.json.d.ts`.

- [ ] **Step 2: Visually verify the regenerated file**

Open `data/elk_with_sizes.result.json.d.ts` and confirm:

- Exactly one `export interface Position { ... }`.
- Exactly one `export interface Size { ... }`.
- Both `LayoutOptions` and `LayoutOptions2` exist (still two distinct shapes).
- Both `Metadata` and `Metadata2` exist (still two distinct shapes).
- No `Position2`, `Position3`, or `Size2` anywhere.

- [ ] **Step 3: Commit the regenerated artifact**

```
git add data/elk_with_sizes.result.json.d.ts
git commit -m "chore: regenerate elk_with_sizes type declarations after dedup fix"
```

---

## Completion Criteria

- All tests pass (`npm test`).
- `data/elk_with_sizes.result.json.d.ts` shows a single `Position` and a single `Size`, with `Metadata`/`Metadata2` and `LayoutOptions`/`LayoutOptions2` intact.
- `src/inferrer.ts` and `src/schema.ts` are unchanged from `main`.
- Each task in this plan produced its own commit.
