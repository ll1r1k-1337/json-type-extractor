# String Literal Narrowing — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Track observed string literal values per Schema node (capped) and emit them as TypeScript literal unions; use single-literal "discriminant" fields to name variants in object unions (Label/Port/Node instead of ItemN).

**Architecture:** Three-layer pipeline change — Schema gains literal-tracking fields; Inferrer routes `stringValue` tokens through a new `observeStringValue(value, cap)` path; Emitter consumes literal sets to render `"a" | "b" | "c"` instead of `string` AND uses them in the structural signature so dedup respects literal differences, AND uses them as per-variant naming hints. Two new options thread through `ExtractOptions`/`InferOptions`/`EmitOptions` and the CLI: `useStringLiterals` (default true) and `stringLiteralCap` (default 8).

**Tech Stack:** TypeScript (ES2022, NodeNext modules), `stream-json` parser, `node:test`.

**Spec:** `docs/superpowers/specs/2026-05-26-string-literal-narrowing-design.md`

---

## File Map

| File | Action | Responsibility |
|------|--------|---------------|
| `src/schema.ts` | Modify | Add `stringLiterals`, `stringLiteralsOverflowed`; new `observeStringValue` method; update `absorb` to merge literal state. |
| `src/inferrer.ts` | Modify | Extend `InferOptions` with `useStringLiterals` and `stringLiteralCap`; route `stringValue` token through `observeStringValue`; pass cap into `absorb`. |
| `src/emitter.ts` | Modify | Add `EmitOptions.useStringLiterals`; emit literal unions in `typeOf`; teach `signatureOfSchema` about literals; add `findDiscriminant` + per-variant hint logic in `typeOf`. |
| `src/index.ts` | Modify | Add `useStringLiterals` / `stringLiteralCap` to `ExtractOptions`; thread to inferrer and emitter. |
| `src/cli.ts` | Modify | Parse `--no-string-literals` and `--string-literals-max <N>`; update `HELP`. |
| `test/fixtures/literal-small-enum.json` | Create | Object with `status` ∈ {"active","inactive","pending"}. |
| `test/fixtures/literal-overflow.json` | Create | Array of 9 objects, each with a unique `id` string. |
| `test/fixtures/literal-mixed.json` | Create | Array where `value` is "a"/"b"/null. |
| `test/fixtures/discriminant-type.json` | Create | Array of `{type:"login",...}` / `{type:"logout",...}`. |
| `test/fixtures/discriminant-kind.json` | Create | Same as above but field is `kind`. |
| `test/fixtures/discriminant-not-applicable.json` | Create | Two variants with same `type` literal — discriminant must fail. |
| `test/string-literals.test.ts` | Create | All literal-narrowing + discriminant assertions. |
| `test/inferrer.test.ts` | Modify | Update `heterogeneous` and `mixed-primitives` assertions for new default-on output. |
| `test/dedup.test.ts` | Modify (if needed) | Re-check after implementation; only edit if existing regexes accidentally match new literal types. |
| `README.md` | Modify | Add "String literal narrowing" section. |

---

## Task 1: Schema literal tracking + `observeStringValue`

**Files:**
- Modify: `src/schema.ts`
- Test: `test/string-literals.test.ts` (created in this task; unit tests for Schema methods live here)

- [ ] **Step 1: Create the test file with a failing Schema-level unit test.**

Create `test/string-literals.test.ts`:

```ts
import test from "node:test";
import assert from "node:assert/strict";
import { Schema } from "../src/schema.js";

test("Schema.observeStringValue records distinct values up to cap", () => {
  const s = new Schema();
  s.observeStringValue("a", 8);
  s.observeStringValue("b", 8);
  s.observeStringValue("a", 8);
  assert.equal(s.primitives.has("string"), true);
  assert.equal(s.stringLiteralsOverflowed, false);
  assert.deepEqual([...(s.stringLiterals ?? [])].sort(), ["a", "b"]);
  assert.equal(s.observations, 3);
});

test("Schema.observeStringValue marks overflow once cap is exceeded", () => {
  const s = new Schema();
  for (const c of ["a", "b", "c", "d"]) s.observeStringValue(c, 3);
  assert.equal(s.stringLiteralsOverflowed, true);
  assert.equal(s.stringLiterals, null);
  // Subsequent observations stay overflowed and do not re-allocate the set.
  s.observeStringValue("e", 3);
  assert.equal(s.stringLiteralsOverflowed, true);
  assert.equal(s.stringLiterals, null);
});
```

- [ ] **Step 2: Run the test to confirm it fails.**

```powershell
npm test
```

Expected: compilation error / runtime error — `observeStringValue` and `stringLiterals` do not exist yet.

- [ ] **Step 3: Add fields and method to `Schema`.**

In `src/schema.ts`, add the two fields and the new method inside the `Schema` class (placed after `observePrimitive`):

```ts
  /** Distinct string values seen at this node. Null until the first string
   *  is observed, or after overflow. */
  stringLiterals: Set<string> | null = null;
  /** Sticky: true once observed distinct string values exceeded the cap. */
  stringLiteralsOverflowed = false;

  /**
   * Observe a string value while keeping the set of distinct values bounded
   * by `cap`. Once the set would exceed the cap, switch to a "overflowed"
   * sticky state and drop the set to release memory.
   */
  observeStringValue(value: string, cap: number): void {
    this.primitives.add("string");
    this.observations++;
    if (this.stringLiteralsOverflowed) return;
    if (!this.stringLiterals) this.stringLiterals = new Set<string>();
    this.stringLiterals.add(value);
    if (this.stringLiterals.size > cap) {
      this.stringLiteralsOverflowed = true;
      this.stringLiterals = null;
    }
  }
```

- [ ] **Step 4: Run the test to confirm it passes.**

```powershell
npm test
```

Expected: the two new tests pass; all existing tests still pass.

- [ ] **Step 5: Commit.**

```powershell
git add src/schema.ts test/string-literals.test.ts
git commit -m "feat(schema): track bounded set of observed string literal values"
```

---

## Task 2: `Schema.absorb` merges literal state

**Files:**
- Modify: `src/schema.ts`
- Test: `test/string-literals.test.ts`

- [ ] **Step 1: Add failing unit tests for absorb behavior.**

Append to `test/string-literals.test.ts`:

```ts
test("Schema.absorb merges string literal sets", () => {
  const a = new Schema();
  const b = new Schema();
  a.observeStringValue("x", 8);
  a.observeStringValue("y", 8);
  b.observeStringValue("y", 8);
  b.observeStringValue("z", 8);
  a.absorb(b, 8);
  assert.equal(a.stringLiteralsOverflowed, false);
  assert.deepEqual([...(a.stringLiterals ?? [])].sort(), ["x", "y", "z"]);
});

test("Schema.absorb inherits overflow from either side", () => {
  const a = new Schema();
  const b = new Schema();
  a.observeStringValue("x", 8);
  for (const c of ["1", "2", "3", "4", "5"]) b.observeStringValue(c, 3);
  assert.equal(b.stringLiteralsOverflowed, true);
  a.absorb(b, 8);
  assert.equal(a.stringLiteralsOverflowed, true);
  assert.equal(a.stringLiterals, null);
});

test("Schema.absorb re-checks cap after merging", () => {
  const a = new Schema();
  const b = new Schema();
  a.observeStringValue("x", 8);
  a.observeStringValue("y", 8);
  b.observeStringValue("z", 8);
  b.observeStringValue("w", 8);
  // Cap=3 means the union {x,y,z,w} overflows on merge.
  a.absorb(b, 3);
  assert.equal(a.stringLiteralsOverflowed, true);
  assert.equal(a.stringLiterals, null);
});
```

- [ ] **Step 2: Run to confirm failure.**

```powershell
npm test
```

Expected: the new tests fail or behave incorrectly because `absorb` currently doesn't take a cap and doesn't touch literal state.

- [ ] **Step 3: Update `absorb` in `src/schema.ts`.**

Replace the existing `absorb` with:

```ts
  /**
   * Merge another schema into this one (union of forms).
   *
   * `cap` bounds the size of the merged string-literal set. Pass the same
   * value used at observation time; defaults to `Infinity` for call sites
   * that don't track literals (e.g. tests, manual merges).
   */
  absorb(other: Schema, cap: number = Infinity): void {
    for (const p of other.primitives) this.primitives.add(p);

    if (other.stringLiteralsOverflowed) {
      this.stringLiteralsOverflowed = true;
      this.stringLiterals = null;
    } else if (other.stringLiterals && !this.stringLiteralsOverflowed) {
      if (!this.stringLiterals) this.stringLiterals = new Set<string>();
      for (const v of other.stringLiterals) this.stringLiterals.add(v);
      if (this.stringLiterals.size > cap) {
        this.stringLiteralsOverflowed = true;
        this.stringLiterals = null;
      }
    }

    if (other.arrayElement) {
      if (!this.arrayElement) this.arrayElement = new Schema();
      this.arrayElement.absorb(other.arrayElement, cap);
    }
    for (const [sig, otherShape] of other.objectShapes) {
      const existing = this.objectShapes.get(sig);
      if (!existing) {
        this.objectShapes.set(sig, otherShape);
      } else {
        existing.occurrences += otherShape.occurrences;
        for (const [k, sub] of otherShape.properties) {
          const into = existing.properties.get(k);
          if (into) into.absorb(sub, cap);
          else existing.properties.set(k, sub);
        }
      }
    }
    this.observations += other.observations;
  }
```

- [ ] **Step 4: Run tests.**

```powershell
npm test
```

Expected: new absorb tests pass; the existing `test("schema absorb merges primitives, arrays, and shapes", ...)` in `test/inferrer.test.ts` still passes (the new optional `cap` parameter is backwards-compatible).

- [ ] **Step 5: Commit.**

```powershell
git add src/schema.ts test/string-literals.test.ts
git commit -m "feat(schema): absorb merges and re-caps string literal sets"
```

---

## Task 3: Inferrer routes `stringValue` through `observeStringValue`

**Files:**
- Modify: `src/inferrer.ts`
- Test: `test/string-literals.test.ts`

- [ ] **Step 1: Create the small-enum fixture.**

Create `test/fixtures/literal-small-enum.json`:

```json
{
  "entries": [
    { "id": 1, "status": "active" },
    { "id": 2, "status": "inactive" },
    { "id": 3, "status": "pending" },
    { "id": 4, "status": "active" }
  ]
}
```

- [ ] **Step 2: Add a failing inferrer-level test.**

Append to `test/string-literals.test.ts`:

```ts
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { inferSchema } from "../src/inferrer.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) =>
  join(__dirname, "..", "..", "test", "fixtures", name);

test("inferrer collects string literals when useStringLiterals=true (default)", async () => {
  const schema = await inferSchema(fixture("literal-small-enum.json"));
  const entries = [...schema.objectShapes.values()][0]!;
  const entriesItem = entries.properties.get("entries")!.arrayElement!;
  const itemShape = [...entriesItem.objectShapes.values()][0]!;
  const status = itemShape.properties.get("status")!;
  assert.equal(status.stringLiteralsOverflowed, false);
  assert.deepEqual(
    [...(status.stringLiterals ?? [])].sort(),
    ["active", "inactive", "pending"],
  );
});

test("inferrer skips literal collection when useStringLiterals=false", async () => {
  const schema = await inferSchema(fixture("literal-small-enum.json"), {
    useStringLiterals: false,
  });
  const entries = [...schema.objectShapes.values()][0]!;
  const entriesItem = entries.properties.get("entries")!.arrayElement!;
  const itemShape = [...entriesItem.objectShapes.values()][0]!;
  const status = itemShape.properties.get("status")!;
  assert.equal(status.stringLiterals, null);
  assert.equal(status.stringLiteralsOverflowed, false);
  assert.equal(status.primitives.has("string"), true);
});
```

- [ ] **Step 3: Run to confirm failure.**

```powershell
npm test
```

Expected: tests fail — `InferOptions` doesn't have `useStringLiterals`, and `stringValue` token handler doesn't populate `stringLiterals`.

- [ ] **Step 4: Update `src/inferrer.ts`.**

Extend `InferOptions`:

```ts
export interface InferOptions {
  readonly maxBytes?: number;
  /** Enable per-Schema-node string literal tracking. Default true. */
  readonly useStringLiterals?: boolean;
  /** Maximum distinct string values to retain per node before falling back
   *  to plain `string`. Default 8. */
  readonly stringLiteralCap?: number;
}
```

Inside `inferSchema`, after `const root = new Schema();`, capture the options into locals:

```ts
  const useStringLiterals = options.useStringLiterals ?? true;
  const cap = options.stringLiteralCap ?? 8;
```

Replace the `stringValue` case:

```ts
        case "stringValue":
          if (useStringLiterals) {
            targetForValue().observeStringValue(String(token.value), cap);
          } else {
            targetForValue().observePrimitive("string");
          }
          break;
```

And the `endObject` absorb call to thread the cap:

```ts
          for (const [k, pendingSub] of top.pending) {
            const canonical = shape.properties.get(k);
            if (canonical) canonical.absorb(pendingSub, cap);
          }
```

- [ ] **Step 5: Run tests.**

```powershell
npm test
```

Expected: the two new inferrer tests pass. All previously passing tests still pass (literal accumulation is invisible to existing assertions; emitter has not yet started consuming literals).

- [ ] **Step 6: Commit.**

```powershell
git add src/inferrer.ts test/fixtures/literal-small-enum.json test/string-literals.test.ts
git commit -m "feat(inferrer): collect bounded string literal sets per node"
```

---

## Task 4: Emitter renders literal unions and bakes them into signatures

**Files:**
- Modify: `src/emitter.ts`
- Test: `test/string-literals.test.ts`

- [ ] **Step 1: Add failing end-to-end emit tests.**

Append to `test/string-literals.test.ts`:

```ts
import { emitDeclaration } from "../src/emitter.js";

test("emitter renders small-enum field as sorted literal union", async () => {
  const schema = await inferSchema(fixture("literal-small-enum.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "literal-small-enum.json",
  });
  // Sorted alphabetically.
  assert.match(dts, /status: "active" \| "inactive" \| "pending";/);
});

test("emitter falls back to string when useStringLiterals=false", async () => {
  const schema = await inferSchema(fixture("literal-small-enum.json"), {
    useStringLiterals: false,
  });
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "literal-small-enum.json",
    useStringLiterals: false,
  });
  assert.match(dts, /status: string;/);
  assert.doesNotMatch(dts, /"active"/);
});

test("emitter is deterministic for literal unions", async () => {
  const a = await inferSchema(fixture("literal-small-enum.json"));
  const b = await inferSchema(fixture("literal-small-enum.json"));
  const dtsA = emitDeclaration(a, { rootName: "Root", moduleName: "x.json" });
  const dtsB = emitDeclaration(b, { rootName: "Root", moduleName: "x.json" });
  assert.equal(dtsA, dtsB);
});
```

Also add a fixture and test for signature-aware dedup. Create `test/fixtures/literal-dedup-distinguishes.json`:

```json
{
  "events": [
    { "type": "login",  "user": "a" },
    { "type": "logout", "user": "b" }
  ]
}
```

```ts
test("structural signature distinguishes shapes by literal value", async () => {
  const schema = await inferSchema(fixture("literal-dedup-distinguishes.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "literal-dedup-distinguishes.json",
  });
  // Two distinct variants survive — they differ only by the literal in `type`.
  const interfaceCount = (dts.match(/export interface /g) ?? []).length;
  // Root + two event variants.
  assert.equal(interfaceCount, 3);
});
```

- [ ] **Step 2: Run to confirm failure.**

```powershell
npm test
```

Expected: emit tests fail — current emitter emits `status: string` and would collapse the two event variants on identical key-sets and field-types.

- [ ] **Step 3: Add `useStringLiterals` to `EmitOptions` and thread into `EmitContext`.**

In `src/emitter.ts`, extend the options interface:

```ts
export interface EmitOptions {
  readonly rootName?: string;
  readonly moduleName?: string | null;
  /** Render `Schema`s with bounded literal sets as literal unions
   *  (`"a" | "b"`) and use literals as structural-signature components.
   *  Default true. */
  readonly useStringLiterals?: boolean;
}
```

Add private context options and a constructor:

```ts
interface EmitContextOptions {
  readonly useStringLiterals: boolean;
}

class EmitContext {
  private readonly used = new Set<string>();
  private readonly interfaces: string[] = [];
  private alias: string | null = null;
  private readonly shapeCache = new Map<string, string>();
  private readonly options: EmitContextOptions;

  constructor(options: EmitContextOptions) {
    this.options = options;
  }
  // ...rest unchanged
}
```

Update `emitDeclaration` to construct the context with options:

```ts
  const ctx = new EmitContext({
    useStringLiterals: options.useStringLiterals ?? true,
  });
```

- [ ] **Step 4: Teach `typeOf` to emit literal unions.**

Replace the primitives loop inside `typeOf`:

```ts
    for (const p of orderedPrimitives(schema.primitives)) {
      if (p === "string" && this.shouldEmitLiterals(schema)) {
        for (const s of [...schema.stringLiterals!].sort()) {
          variants.push(JSON.stringify(s));
        }
      } else {
        variants.push(p);
      }
    }
```

Add a private helper on `EmitContext`:

```ts
  private shouldEmitLiterals(schema: Schema): boolean {
    return (
      this.options.useStringLiterals &&
      schema.stringLiterals !== null &&
      !schema.stringLiteralsOverflowed &&
      schema.stringLiterals.size > 0
    );
  }
```

- [ ] **Step 5: Teach `signatureOfSchema` about literals.**

Replace `signatureOfSchema` with:

```ts
  private signatureOfSchema(schema: Schema): string {
    if (schema.isEmpty()) return "unknown";
    const variantSigs: string[] = [];
    for (const p of orderedPrimitives(schema.primitives)) {
      if (p === "string" && this.shouldEmitLiterals(schema)) {
        const lits = [...schema.stringLiterals!]
          .sort()
          .map((s) => JSON.stringify(s))
          .join("|");
        variantSigs.push(lits);
      } else {
        variantSigs.push(p);
      }
    }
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
```

- [ ] **Step 6: Run tests.**

```powershell
npm test
```

Expected: the four new emit tests pass. Existing `dedup-*` tests still pass (no dedup behavior regression, signatures only got *more* discriminating). `heterogeneous` and `mixed-primitives` tests in `test/inferrer.test.ts` will START FAILING here — that is expected; Task 7 updates them.

If failures happen outside heterogeneous/mixed-primitives, debug.

- [ ] **Step 7: Commit.**

```powershell
git add src/emitter.ts test/fixtures/literal-dedup-distinguishes.json test/string-literals.test.ts
git commit -m "feat(emitter): render bounded string literal unions; signatures honor literals"
```

---

## Task 5: Overflow + mixed-primitive emit behavior

**Files:**
- Create: `test/fixtures/literal-overflow.json`
- Create: `test/fixtures/literal-mixed.json`
- Test: `test/string-literals.test.ts`

- [ ] **Step 1: Create overflow fixture.**

Create `test/fixtures/literal-overflow.json` (9 distinct `id` values — one above the default cap of 8):

```json
{
  "rows": [
    { "id": "a1" },
    { "id": "a2" },
    { "id": "a3" },
    { "id": "a4" },
    { "id": "a5" },
    { "id": "a6" },
    { "id": "a7" },
    { "id": "a8" },
    { "id": "a9" }
  ]
}
```

- [ ] **Step 2: Create mixed-primitives fixture.**

Create `test/fixtures/literal-mixed.json`:

```json
{
  "items": [
    { "value": "a" },
    { "value": "b" },
    { "value": null }
  ]
}
```

- [ ] **Step 3: Add failing tests.**

Append to `test/string-literals.test.ts`:

```ts
test("overflow at default cap falls back to string", async () => {
  const schema = await inferSchema(fixture("literal-overflow.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "literal-overflow.json",
  });
  assert.match(dts, /id: string;/);
  assert.doesNotMatch(dts, /"a1"/);
});

test("custom cap allows larger literal sets", async () => {
  const schema = await inferSchema(fixture("literal-overflow.json"), {
    stringLiteralCap: 16,
  });
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "literal-overflow.json",
  });
  // All 9 literals appear in the union.
  assert.match(dts, /"a1"/);
  assert.match(dts, /"a9"/);
  assert.doesNotMatch(dts, /id: string;/);
});

test("literals coexist with other primitives", async () => {
  const schema = await inferSchema(fixture("literal-mixed.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "literal-mixed.json",
  });
  // String literals from "a" and "b" plus null — same line, all variants.
  assert.match(dts, /value: "a" \| "b" \| null;/);
});
```

- [ ] **Step 4: Run tests.**

```powershell
npm test
```

Expected: all three new tests pass. The implementation from Task 4 already covers overflow (the `shouldEmitLiterals` guard requires `!stringLiteralsOverflowed`) and mixed-primitive ordering (literals slot in where `string` would have slotted, before `null` via `orderedPrimitives`).

If a test fails, the most likely cause is variant ordering — recheck that `orderedPrimitives` returns `string, number, boolean, null` in that order, and that the literal-replacement loop preserves that position.

- [ ] **Step 5: Commit.**

```powershell
git add test/fixtures/literal-overflow.json test/fixtures/literal-mixed.json test/string-literals.test.ts
git commit -m "test(emitter): overflow and mixed-primitive literal narrowing"
```

---

## Task 6: Discriminant-based variant naming

**Files:**
- Modify: `src/emitter.ts`
- Create: `test/fixtures/discriminant-type.json`
- Create: `test/fixtures/discriminant-kind.json`
- Create: `test/fixtures/discriminant-not-applicable.json`
- Test: `test/string-literals.test.ts`

- [ ] **Step 1: Create the three discriminant fixtures.**

`test/fixtures/discriminant-type.json`:

```json
{
  "events": [
    { "type": "login",  "user": "ada", "at": 1 },
    { "type": "logout", "user": "ada", "at": 2 }
  ]
}
```

`test/fixtures/discriminant-kind.json`:

```json
{
  "nodes": [
    { "kind": "leaf",   "value": 1 },
    { "kind": "branch", "value": 2 }
  ]
}
```

`test/fixtures/discriminant-not-applicable.json`:

```json
{
  "items": [
    { "type": "x", "a": 1 },
    { "type": "x", "b": 2 }
  ]
}
```

Note: the third fixture intentionally gives the two variants *different key-sets* (`a` vs `b`), so they are distinct shapes; both happen to have `type: "x"`. The `qualifies` uniqueness check must fail and naming must fall back to `ItemsItem` / `ItemsItem2`.

- [ ] **Step 2: Add failing discriminant tests.**

Append to `test/string-literals.test.ts`:

```ts
test("discriminant by `type` names variants after literal values", async () => {
  const schema = await inferSchema(fixture("discriminant-type.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "discriminant-type.json",
  });
  assert.match(dts, /export interface Login \{/);
  assert.match(dts, /export interface Logout \{/);
  assert.match(dts, /events: Array<Login \| Logout>;/);
  // The discriminant field itself is also a single-literal.
  assert.match(dts, /export interface Login \{[^}]*type: "login";[^}]*\}/);
  assert.match(dts, /export interface Logout \{[^}]*type: "logout";[^}]*\}/);
  // No legacy ItemN names leaked in.
  assert.doesNotMatch(dts, /EventsItem/);
});

test("discriminant priority: `kind` is recognized", async () => {
  const schema = await inferSchema(fixture("discriminant-kind.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "discriminant-kind.json",
  });
  assert.match(dts, /export interface Leaf \{/);
  assert.match(dts, /export interface Branch \{/);
  assert.match(dts, /nodes: Array<Branch \| Leaf>;/);
});

test("duplicate literal in candidate discriminant disqualifies it; falls back", async () => {
  const schema = await inferSchema(fixture("discriminant-not-applicable.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "discriminant-not-applicable.json",
  });
  assert.match(dts, /export interface ItemsItem \{/);
  assert.match(dts, /export interface ItemsItem2 \{/);
  assert.doesNotMatch(dts, /export interface X(?![A-Za-z0-9_$])/);
});

test("useStringLiterals=false disables discriminant naming", async () => {
  const schema = await inferSchema(fixture("discriminant-type.json"), {
    useStringLiterals: false,
  });
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "discriminant-type.json",
    useStringLiterals: false,
  });
  assert.doesNotMatch(dts, /export interface Login/);
  assert.doesNotMatch(dts, /export interface Logout/);
  assert.match(dts, /EventsItem/);
});
```

- [ ] **Step 3: Run to confirm failure.**

```powershell
npm test
```

Expected: tests fail — current emitter still produces `EventsItem` / `EventsItem2`.

- [ ] **Step 4: Add the discriminant helpers to `EmitContext`.**

In `src/emitter.ts`, add these constants and methods to `EmitContext`:

```ts
const DISCRIMINANT_PRIORITY = ["type", "kind", "_type", "__typename"] as const;

  /**
   * Pick a discriminating field name to use as a per-variant naming hint, or
   * null if no suitable field exists. A field qualifies if, in every variant,
   * it is a pure string schema narrowed to exactly one literal, and the
   * collected literal values are all distinct.
   */
  private findDiscriminant(variants: readonly ObjectShape[]): string | null {
    if (variants.length < 2) return null;
    for (const name of DISCRIMINANT_PRIORITY) {
      if (this.qualifiesAsDiscriminant(name, variants)) return name;
    }
    // Fall back: intersection of keys, alphabetical order.
    let common: Set<string> | null = null;
    for (const v of variants) {
      const keys = new Set(v.keys);
      common = common === null ? keys : intersect(common, keys);
      if (common.size === 0) return null;
    }
    const sorted = [...(common ?? new Set<string>())].sort();
    for (const name of sorted) {
      if (DISCRIMINANT_PRIORITY.includes(name as (typeof DISCRIMINANT_PRIORITY)[number])) {
        continue; // already checked above; skip duplicate work
      }
      if (this.qualifiesAsDiscriminant(name, variants)) return name;
    }
    return null;
  }

  private qualifiesAsDiscriminant(
    name: string,
    variants: readonly ObjectShape[],
  ): boolean {
    if (!this.options.useStringLiterals) return false;
    const literals: string[] = [];
    for (const v of variants) {
      const field = v.properties.get(name);
      if (!field) return false;
      // Pure string with no other forms.
      if (field.arrayElement !== null) return false;
      if (field.objectShapes.size !== 0) return false;
      if (field.primitives.size !== 1) return false;
      if (!field.primitives.has("string")) return false;
      if (!field.stringLiterals || field.stringLiteralsOverflowed) return false;
      if (field.stringLiterals.size !== 1) return false;
      const [only] = field.stringLiterals;
      literals.push(only!);
    }
    return new Set(literals).size === literals.length;
  }

  private discriminantHintFor(
    shape: ObjectShape,
    discriminantName: string,
    fallback: string,
  ): string {
    const field = shape.properties.get(discriminantName);
    if (!field || !field.stringLiterals || field.stringLiteralsOverflowed) {
      return fallback;
    }
    const [literal] = field.stringLiterals;
    if (literal === undefined) return fallback;
    const sanitized = sanitizeTypeName(literal);
    // sanitizeTypeName returns "T" for fully-empty input — treat that as no
    // useful hint and fall back to the parent hint.
    return sanitized === "T" ? fallback : sanitized;
  }
```

Add a small helper at the bottom of the file (outside the class):

```ts
function intersect<T>(a: Set<T>, b: Set<T>): Set<T> {
  const out = new Set<T>();
  for (const x of a) if (b.has(x)) out.add(x);
  return out;
}
```

- [ ] **Step 5: Use the discriminant inside `typeOf`.**

Replace the object-shapes loop in `typeOf` with:

```ts
    const shapes = [...schema.objectShapes.values()];
    const discriminant =
      shapes.length >= 2 ? this.findDiscriminant(shapes) : null;
    for (const shape of shapes) {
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
      const variantHint =
        discriminant !== null
          ? this.discriminantHintFor(shape, discriminant, hint)
          : hint;
      const name = this.uniqueName(variantHint);
      this.shapeCache.set(sig, name);
      this.emitInterface(name, shape);
      variants.push(name);
    }
```

- [ ] **Step 6: Run tests.**

```powershell
npm test
```

Expected: all four new discriminant tests pass. `test/inferrer.test.ts` heterogeneous and mixed-primitives tests still fail — Task 7 fixes those.

- [ ] **Step 7: Commit.**

```powershell
git add src/emitter.ts test/fixtures/discriminant-type.json test/fixtures/discriminant-kind.json test/fixtures/discriminant-not-applicable.json test/string-literals.test.ts
git commit -m "feat(emitter): discriminant-based naming for object variant unions"
```

---

## Task 7: Update existing inferrer tests for new default-on behavior

**Files:**
- Modify: `test/inferrer.test.ts`
- Modify: `test/fixtures/mixed-primitives.json` (only if necessary to keep the test's intent)

- [ ] **Step 1: Inspect what currently fails.**

```powershell
npm test
```

Note the failing assertions in `test/inferrer.test.ts`. Two are expected to fail:
- `"heterogeneous arrays emit a union of distinct shapes"` — matchers expect `EventsItem` / `EventsItem2`.
- `"primitive-mixed arrays produce a union element type"` — matcher expects `Array<string | number | boolean | null>` but small string set will be narrowed.

- [ ] **Step 2: Update the heterogeneous test to reflect literal naming.**

In `test/inferrer.test.ts`, replace the `heterogeneous arrays emit a union of distinct shapes` test body with:

```ts
test("heterogeneous arrays emit a union of distinct shapes (literal-named)", async () => {
  const schema = await inferSchema(fixture("heterogeneous.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Log",
    moduleName: "heterogeneous.json",
  });
  // Three variants distinguished by literal `type` — alphabetical order.
  assert.match(dts, /events: Array<Login \| Logout \| Purchase>;/);
  assert.match(dts, /export interface Login \{/);
  assert.match(dts, /export interface Logout \{/);
  assert.match(dts, /export interface Purchase \{/);
  // The discriminant field itself is now a literal.
  assert.match(dts, /export interface Purchase \{[^}]*type: "purchase";[^}]*\}/);
  assert.match(dts, /amount: number;/);
});
```

- [ ] **Step 3: Update the mixed-primitives test.**

The fixture `mixed-primitives.json` currently looks like (assuming a small set of distinct strings):

Check first:

```powershell
type test\fixtures\mixed-primitives.json
```

Two options:

**Option A (preferred):** keep the fixture and accept that strings become literals. Update the assertion:

```ts
test("primitive-mixed arrays produce a union element type", async () => {
  const schema = await inferSchema(fixture("mixed-primitives.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Mix",
    moduleName: "mixed-primitives.json",
  });
  // Literals appear in place of `string`; the `Array<>` wrapper is preserved
  // because the element type is a union.
  assert.match(dts, /values: Array<[^>]*number[^>]*boolean[^>]*null[^>]*>;/);
  assert.match(dts, /values: Array<[^>]*"/);
});
```

This asserts the structural intent (it is still a union including number/boolean/null and at least one literal) without pinning the exact literal text.

**Option B:** push the fixture past cap so the test exercises the overflow path it implicitly meant. Replace `test/fixtures/mixed-primitives.json` so the array contains 9+ distinct strings; the assertion can stay as `Array<string | number | boolean | null>`.

Pick **Option A** unless Step 1's diagnostic suggests the fixture content meaningfully needs preserving as-is for some unrelated reason.

- [ ] **Step 4: Run all tests.**

```powershell
npm test
```

Expected: all `test/inferrer.test.ts` cases now pass. All `test/dedup.test.ts` cases pass (no edits expected). All `test/string-literals.test.ts` cases pass.

If a `test/dedup.test.ts` case fails because a fixture happens to produce a literal that matches/breaks an existing regex, narrow the regex (use anchors) or change the fixture value — but **only** if necessary. Document the change in the commit.

- [ ] **Step 5: Commit.**

```powershell
git add test/inferrer.test.ts
git commit -m "test(inferrer): adopt new literal-narrowed default output"
```

If you also edited a dedup fixture or test, include it in the same commit and mention in the message body.

---

## Task 8: Thread options through the public API and CLI

**Files:**
- Modify: `src/index.ts`
- Modify: `src/cli.ts`
- Test: `test/string-literals.test.ts`

- [ ] **Step 1: Add a failing CLI integration test.**

Append to `test/string-literals.test.ts`:

```ts
import { extractTypes } from "../src/index.js";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, rm } from "node:fs/promises";

test("extractTypes threads useStringLiterals to inferrer and emitter", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jte-"));
  try {
    const out = join(dir, "out.d.ts");
    await extractTypes({
      input: fixture("discriminant-type.json"),
      output: out,
      rootName: "Root",
      moduleName: "discriminant-type.json",
      useStringLiterals: false,
    });
    const text = await readFile(out, "utf8");
    assert.doesNotMatch(text, /export interface Login/);
    assert.match(text, /EventsItem/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("extractTypes honors stringLiteralCap", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jte-"));
  try {
    const out = join(dir, "out.d.ts");
    await extractTypes({
      input: fixture("literal-overflow.json"),
      output: out,
      rootName: "Root",
      moduleName: "literal-overflow.json",
      stringLiteralCap: 16,
    });
    const text = await readFile(out, "utf8");
    assert.match(text, /"a1"/);
    assert.match(text, /"a9"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run to confirm failure.**

```powershell
npm test
```

Expected: compile error (the new option fields don't exist on `ExtractOptions`) or behavior failures.

- [ ] **Step 3: Extend `ExtractOptions` and `extractTypes` in `src/index.ts`.**

```ts
export interface ExtractOptions {
  readonly input: string;
  readonly output?: string;
  readonly rootName?: string;
  readonly moduleName?: string | null;
  /** See `InferOptions.useStringLiterals` / `EmitOptions.useStringLiterals`. */
  readonly useStringLiterals?: boolean;
  /** See `InferOptions.stringLiteralCap`. Defaults to 8. */
  readonly stringLiteralCap?: number;
}
```

Update `extractTypes`:

```ts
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
```

- [ ] **Step 4: Extend CLI parsing in `src/cli.ts`.**

Update `ParsedArgs`:

```ts
interface ParsedArgs {
  input?: string;
  output?: string;
  rootName?: string;
  moduleName?: string | null;
  useStringLiterals?: boolean;
  stringLiteralCap?: number;
  showHelp: boolean;
}
```

Add the two new arg branches inside `parseArgs`'s loop (placed alongside the existing branches; keep the trailing "unknown argument" else):

```ts
    } else if (a === "--no-string-literals") {
      args.useStringLiterals = false;
    } else if (a === "--string-literals-max" || a === "--string-literals-max=") {
      const raw = a.includes("=") ? a.slice(a.indexOf("=") + 1) : argv[++i];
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
```

Note: the second `else if` covers `--string-literals-max=N`. Remove the redundant case in the first branch (the `|| a === "--string-literals-max="` is leftover; only the `===` exact match path remains there).

Cleaner final version — three branches:

```ts
    } else if (a === "--no-string-literals") {
      args.useStringLiterals = false;
    } else if (a === "--string-literals-max") {
      const raw = argv[++i];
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
```

Thread the parsed values into the `extractTypes` call in `main`:

```ts
  try {
    await extractTypes({
      input,
      output,
      rootName,
      moduleName,
      useStringLiterals: args.useStringLiterals,
      stringLiteralCap: args.stringLiteralCap,
    });
  } catch (err) {
```

Update the `HELP` constant to document both flags:

```ts
const HELP = `json-type-extractor — emit a TypeScript .d.ts from a JSON file

Usage:
  json-type-extractor <input.json> [options]

Options:
  -o, --out <path>             Output path. Defaults to <input>.d.ts.
  -r, --root <name>            Name of the root type. Defaults to the input
                               file's base name in PascalCase.
  -m, --module <name>          Module name used in \`declare module "<name>" { ... }\`.
                               Defaults to the input file's base name.
      --no-module              Emit a plain .d.ts with no module wrapper.
      --no-string-literals     Disable literal narrowing and discriminant-based
                               variant naming. Strings emit as \`string\`.
      --string-literals-max <N> Max distinct literal values per field before
                               falling back to \`string\`. Default: 8.
  -h, --help                   Show this help.

Examples:
  json-type-extractor users.json
  json-type-extractor data.json --out types/data.d.ts --root Data
  json-type-extractor config.json --module "@app/config"
  json-type-extractor events.json --no-string-literals
  json-type-extractor api.json --string-literals-max 16
`;
```

- [ ] **Step 5: Run tests.**

```powershell
npm test
```

Expected: the two new integration tests pass; all existing tests pass.

- [ ] **Step 6: Smoke-test the CLI.**

```powershell
npm run build
node dist/cli.js test/fixtures/discriminant-type.json --out dist/discriminant-type.d.ts
type dist\discriminant-type.d.ts
```

Expected output contains `export interface Login` and `export interface Logout` and `events: Array<Login | Logout>;`.

```powershell
node dist/cli.js test/fixtures/discriminant-type.json --out dist/discriminant-type-off.d.ts --no-string-literals
type dist\discriminant-type-off.d.ts
```

Expected output uses legacy `EventsItem` names.

```powershell
node dist/cli.js test/fixtures/literal-overflow.json --out dist/overflow.d.ts --string-literals-max 16
type dist\overflow.d.ts
```

Expected output contains 9 literal entries for `id`.

```powershell
node dist/cli.js test/fixtures/literal-overflow.json --out dist/overflow-bad.d.ts --string-literals-max not-a-number
```

Expected exit code 2 and error: `--string-literals-max must be a positive integer (got: not-a-number)`.

- [ ] **Step 7: Commit.**

```powershell
git add src/index.ts src/cli.ts test/string-literals.test.ts
git commit -m "feat: expose --no-string-literals and --string-literals-max in CLI/API"
```

---

## Task 9: README documentation

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Add the new section.**

Insert after the existing "Output format" section (before "Library") in `README.md`:

```markdown
## String literal narrowing

If a string field is observed to hold a small bounded set of distinct values
(default: 8 or fewer), it is emitted as a literal union instead of `string`:

```json
[
  { "status": "active" },
  { "status": "inactive" },
  { "status": "pending" }
]
```

```typescript
export interface Item {
  status: "active" | "inactive" | "pending";
}
```

In an array of object variants, if every variant shares a string field that
holds exactly one literal value (and the literals differ between variants),
that field becomes the variant's name. Names are preferred from the
discriminant priority list `type`, `kind`, `_type`, `__typename`, otherwise
the first common single-literal string field alphabetically.

```json
[
  { "type": "login",    "user": "ada" },
  { "type": "logout",   "user": "ada" },
  { "type": "purchase", "user": "ada", "amount": 42 }
]
```

```typescript
export interface Login   { type: "login";    user: string; }
export interface Logout  { type: "logout";   user: string; }
export interface Purchase { type: "purchase"; user: string; amount: number; }
export type Events = Array<Login | Logout | Purchase>;
```

Disable with `--no-string-literals`. Adjust the cap with
`--string-literals-max <N>` (programmatic: `stringLiteralCap`).
```

- [ ] **Step 2: Sanity-check by re-reading the rendered README locally.**

No automated check; just read it for clarity and to make sure no other section now contradicts the new text. (E.g., if "How it works" mentions union of named interfaces by position, append a note that named-by-discriminant naming applies when available.) Make the minimum edit needed.

- [ ] **Step 3: Commit.**

```powershell
git add README.md
git commit -m "docs: document string literal narrowing and discriminant naming"
```

---

## Task 10: ELK regression test (in-repo fixture)

**Files:**
- Test: `test/string-literals.test.ts`

- [ ] **Step 1: Add a regression test using the existing in-repo ELK fixture.**

The in-repo fixture `test/fixtures/dedup-elk-sample.json` already contains the shape that demonstrates the value of discriminant naming (its `children` array has variants with `type: "node"`, `type: "label"`, `type: "port"`).

Append to `test/string-literals.test.ts`:

```ts
test("ELK fixture: discriminant promotes Label/Port/Node names", async () => {
  const schema = await inferSchema(fixture("dedup-elk-sample.json"));
  const dts = emitDeclaration(schema, {
    rootName: "ElkSample",
    moduleName: "dedup-elk-sample.json",
  });
  assert.match(dts, /export interface Node \{/);
  assert.match(dts, /export interface Label \{/);
  assert.match(dts, /export interface Port \{/);
  assert.doesNotMatch(dts, /export interface ChildrenItem(?![A-Za-z0-9_$])/);
});
```

- [ ] **Step 2: Run tests.**

```powershell
npm test
```

Expected: all tests pass.

If `dedup.test.ts` test `"dedup: ELK-like fixture matches expected interface set"` now fails because the names changed (e.g., it asserted `LayoutOptions` / `LayoutOptions2`), update its assertions to the new names produced by the feature — or, if the existing assertions still describe valid invariants (count of distinct interfaces), leave them alone.

- [ ] **Step 3: Commit.**

```powershell
git add test/string-literals.test.ts
# Include any test/dedup.test.ts edits in the same commit if you made them.
git commit -m "test: discriminant naming promotes Label/Port/Node in ELK fixture"
```

- [ ] **Step 4 (optional, manual): Regenerate `data/elk_with_sizes.result.json.d.ts`.**

The original JSON (`data/elk_with_sizes.result.json`) is not tracked in the repo — it's gitignored or simply absent. If you have the file locally:

```powershell
node dist/cli.js path/to/elk_with_sizes.result.json --out data/elk_with_sizes.result.json.d.ts
git add data/elk_with_sizes.result.json.d.ts
git commit -m "chore: regenerate elk_with_sizes snapshot after literal narrowing"
```

If you do not have the file, skip this step. The committed snapshot is illustrative and not asserted against by tests; the in-repo regression test in Step 1 carries the same intent against a fixture.

---

## Self-Review

**Spec coverage:**
- Schema model changes (Task 1, 2) ✓
- Inferrer literal observation + InferOptions (Task 3) ✓
- Emitter literal emission (Task 4) ✓
- Emitter signature update (Task 4) ✓
- Emitter discriminant detection + variant naming (Task 6) ✓
- Public API (`ExtractOptions`) (Task 8) ✓
- CLI flags (`--no-string-literals`, `--string-literals-max`) (Task 8) ✓
- Edge cases — overflow, mixed primitives, duplicate-literal disqualification, identifier-unsafe literal (Tasks 5, 6) ✓
- Backwards-compat updates to existing tests (Task 7) ✓
- README docs (Task 9) ✓
- ELK regression (Task 10) ✓

All 10 numbered spec tests are exercised:
- (1) small enum → Task 4
- (2) overflow → Task 5
- (3) mixed primitives → Task 5
- (4) discriminant via `type` → Task 6
- (5) discriminant via `kind` → Task 6
- (6) discriminant blocked → Task 6
- (7) ELK regression → Task 10
- (8) feature off → Task 6 (the `useStringLiterals=false` case) and Task 8 (CLI/API path)
- (9) signature distinguishes by literal → Task 4
- (10) determinism → Task 4

**Placeholders:** None. All steps include either runnable code or concrete commands.

**Type consistency:** `observeStringValue(value: string, cap: number): void` used everywhere; `absorb(other: Schema, cap?: number)` used everywhere with default `Infinity`; `shouldEmitLiterals(schema)`, `findDiscriminant(variants)`, `qualifiesAsDiscriminant(name, variants)`, `discriminantHintFor(shape, name, fallback)` consistent across Tasks 4 and 6; `EmitContextOptions` and the `useStringLiterals` field consistent across Tasks 4, 6, 8.
