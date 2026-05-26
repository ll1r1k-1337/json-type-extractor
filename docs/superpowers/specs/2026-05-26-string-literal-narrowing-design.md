# String Literal Narrowing and Discriminant-Based Variant Naming

**Date:** 2026-05-26
**Scope:** `src/schema.ts`, `src/inferrer.ts`, `src/emitter.ts`, `src/index.ts`, `src/cli.ts`
**Status:** Design approved, ready for implementation plan.

## Problem

Two related shortcomings in current output quality:

1. **String fields with a small bounded set of observed values emit as `string`.** A field that is always one of `"active" | "inactive" | "pending"` loses that information at emission time. TypeScript users get no narrowing.

2. **Object variants in unions get name-by-position (`ItemN`).** For input like ELK with `children: [{type:"node",...}, {type:"label",...}, {type:"port",...}]` the emitter produces `Array<ChildrenItem | ChildrenItem2 | ChildrenItem3>`. The natural names — `Node`, `Label`, `Port` — are recoverable from the discriminating field's literal value, but the emitter has no access to that information.

These are coupled: discriminant-based naming relies on knowing the literal values of fields, which is exactly what feature 1 collects.

## Goal

- Emit a `Schema` node observed to hold a bounded number of distinct string literals (≤ cap, default 8) as a union of literal types instead of `string`.
- When a `Schema` node has multiple object shapes (a variant union), and the variants share a "discriminant" field — a string field that, in every variant, is narrowed to exactly one literal, and where each variant's literal is distinct — name each emitted interface after that literal.
- Both behaviors are governed by a single feature toggle (`useStringLiterals`, default on) and a configurable cap (`stringLiteralCap`, default 8).

## Non-Goals

- No literal narrowing for `number` or `boolean` values. (Boolean has at most two values; number cardinality is usually high. Out of scope this round.)
- No optional-property inference (merging shapes that differ only by present/absent keys). Different concern.
- No user-supplied discriminant name override. The auto-priority list (`type`, `kind`, `_type`, `__typename`, then alphabetic first match) is the only mechanism.
- No JSON Schema or Zod output; emitter stays TypeScript-only.

## Architectural Constraint: Schema Layer Interns by Key-Set

`Schema.observeObjectShape` groups observations by their sorted-key list. Two objects with the same key-set become one `ObjectShape` whose per-key `Schema` nodes accumulate the union of observed values — including string literals.

Consequence for this feature: **discriminant naming can only differentiate variants whose key-sets differ.** When `{type:"login", user, at}` and `{type:"logout", user, at}` share the same key-set, they merge at observation time into a single shape whose `type` field has `stringLiterals = {"login","logout"}`. The emitter sees one shape with `type: "login" | "logout"`, not two shapes to name. This is correct and desirable — it preserves streaming-friendly bounded memory. To get separate `Login` / `Logout` interfaces, the variants must carry at least one distinguishing key (a field present in one variant and absent in the other).

The signature change (Section: Emitter, signature variant) still has a real effect: it differentiates two `ObjectShape`s that arrive at *different JSON paths* (so they are separate `Schema` instances) when their literal-narrowed fields differ. Without the signature update, the structural dedup cache would collapse them into one interface, losing the literal distinction. Test #9 below targets this cross-path scenario.

## Approach

### Data model (`src/schema.ts`)

`Schema` gains two fields:

```ts
class Schema {
  // existing fields...
  /** Distinct string literal values observed at this node. Null until the
   *  first string is seen, or after overflow. */
  stringLiterals: Set<string> | null = null;
  /** Sticky: true once string values have been observed past the cap. */
  stringLiteralsOverflowed = false;
}
```

A new method on `Schema`:

```ts
observeStringValue(value: string, cap: number): void {
  this.primitives.add("string");
  this.observations++;
  if (this.stringLiteralsOverflowed) return;
  if (!this.stringLiterals) this.stringLiterals = new Set();
  this.stringLiterals.add(value);
  if (this.stringLiterals.size > cap) {
    this.stringLiteralsOverflowed = true;
    this.stringLiterals = null;
  }
}
```

`observePrimitive("string")` is retained as the path used when `useStringLiterals === false` (no literal allocation, no value tracking) and remains available for callers that observe strings without a value in hand.

`absorb` updated to merge literal sets:

```ts
absorb(other: Schema): void {
  // ...existing...
  if (other.stringLiteralsOverflowed) {
    this.stringLiteralsOverflowed = true;
    this.stringLiterals = null;
  } else if (other.stringLiterals) {
    if (this.stringLiteralsOverflowed) {
      // nothing to merge — already lost
    } else {
      if (!this.stringLiterals) this.stringLiterals = new Set();
      for (const v of other.stringLiterals) this.stringLiterals.add(v);
      // cap re-check happens against the merge cap; absorb is called from
      // emitter/index where we know the active cap. The cap is threaded
      // through absorb as a parameter.
    }
  }
}
```

Open implementation detail: `absorb`'s cap parameter. Either thread it through (`absorb(other, cap)`) or store the cap on the Schema constructor. The plan step picks the cleaner option; the spec accepts either as long as overflow semantics are preserved.

### Inferrer (`src/inferrer.ts`)

Two changes:

1. `InferOptions` gains `useStringLiterals?: boolean` (default `true`) and `stringLiteralCap?: number` (default `8`).
2. The `stringValue` token handler calls `observeStringValue(token.value as string, cap)` when literals are enabled; otherwise falls back to the legacy `observePrimitive("string")` (no literal tracking, no allocation).

### Emitter (`src/emitter.ts`)

`EmitOptions` gains `useStringLiterals?: boolean` (default `true`).

**Literal emission in `typeOf`.** When iterating primitives, the `string` slot is replaced by the literal union when applicable:

```ts
for (const p of orderedPrimitives(schema.primitives)) {
  if (p !== "string") { variants.push(p); continue; }
  if (this.options.useStringLiterals
      && schema.stringLiterals
      && !schema.stringLiteralsOverflowed
      && schema.stringLiterals.size > 0) {
    for (const s of [...schema.stringLiterals].sort()) {
      variants.push(JSON.stringify(s));
    }
  } else {
    variants.push("string");
  }
}
```

Literals join the existing variant list flatly; the final `" | "`-join produces the correct union. Sorting guarantees determinism.

**Structural signature.** `signatureOfSchema` must distinguish `string` from a literal union, otherwise dedup would incorrectly collapse `{type:"login"}` and `{type:"logout"}` into one interface. The same conditional pushes either `JSON.stringify`-sorted literals (joined with `|`) or `string` into `variantSigs`.

**Discriminant-based variant naming in `typeOf`.** When `schema.objectShapes.size >= 2`:

```ts
const variantList = [...schema.objectShapes.values()];
const discriminant = findDiscriminant(variantList);  // see below
for (const shape of variantList) {
  const variantHint =
    discriminant !== null
      ? sanitizeTypeName(discriminantValueOf(shape, discriminant))
        || hint   // sanitize collapse → fallback to parent hint
      : hint;
  // ... existing path: signature cache lookup, uniqueName(variantHint),
  //     emitInterface(name, shape)
}
```

`findDiscriminant(variants)` returns a field name or null. Algorithm:

1. **Priority names.** For each name in `["type", "kind", "_type", "__typename"]`, if `qualifies(name, variants)` returns true, return it.
2. **Common fields.** Compute the intersection of `variants[i].keys`, sort alphabetically, return the first name for which `qualifies(name, variants)` is true.
3. Otherwise return null.

`qualifies(name, variants)` returns true iff, for every variant:

- `variant.properties.has(name)` is true,
- the field's `Schema` satisfies all of: `primitives` is exactly the set `{"string"}`, `arrayElement === null`, `objectShapes.size === 0`,
- `field.stringLiterals` is non-null, not overflowed, and `size === 1`,

AND the set of those single-literal values across variants has `size === variants.length` (no duplicates → each variant gets a unique name).

When `discriminant === null`, naming stays as today (single `hint` for all variants, with `uniqueName` adding `2`, `3`, …).

When `useStringLiterals` is `false`, discriminant lookup is skipped entirely (the field's `stringLiterals` would be null anyway, so `qualifies` could never succeed — explicit short-circuit for clarity).

### Public API (`src/index.ts`)

`ExtractOptions` gains:

```ts
useStringLiterals?: boolean;   // default true
stringLiteralCap?: number;     // default 8
```

`extractTypes` threads them to `inferSchema` and `emitDeclaration`.

### CLI (`src/cli.ts`)

Two new flags:

- `--no-string-literals` — sets `useStringLiterals: false`.
- `--string-literals-max <N>` — sets `stringLiteralCap: N`. Validates positive integer; rejects otherwise with exit code 2.

`HELP` text is updated to list both, with the cap default visible.

## Edge Cases

- **String not observed at all.** `stringLiterals` stays null. Emit path is unchanged (no `string` in `primitives`).
- **Overflow during single document.** Field exceeds cap → `stringLiteralsOverflowed = true`, emission falls back to `string`. Discriminant search at higher levels naturally fails for this field (no single literal).
- **Mixed primitives + literals.** A field observed as both literal strings and `null` produces `"a" | "b" | null` — literals slot into the primitive variant list alongside other primitive members.
- **Literals + array + objects on the same node.** Each contributes variants to the union; literals do not suppress siblings.
- **`absorb` between overflowed and non-overflowed.** Overflow wins; result is overflowed.
- **Identifier-unsafe literal in discriminant.** `sanitizeTypeName(literal)` may return `"T"` (its empty-input fallback). We treat that as no name and fall back to the parent hint. Acceptable because the input is degenerate.
- **Two variants with identical single-literal in priority field.** `qualifies` returns false (uniqueness check). Falls through to the next candidate, then to no-discriminant naming. Correct.
- **Discriminant interaction with dedup cache.** If two arrays in different parts of the document each yield `{type:"label",...}` with the same structure, the second occurrence hits the shape cache and reuses the first variant's name (already correct via existing dedup; no special case needed).
- **`useStringLiterals: false` regression parity.** Inferrer skips literal accumulation entirely → memory and output identical to pre-feature, modulo the new fields existing as default null/false.

## Backwards Compatibility

The default-on choice changes existing output deterministically. Affected fixtures already in the repo:

- `test/fixtures/heterogeneous.json` — `type: "login"/"logout"/"purchase"` is now a discriminant. New output: `Array<Login | Logout | Purchase>` with literal-typed `type` fields. Existing assertions in `test/inferrer.test.ts:48-58` must be updated.
- `test/fixtures/mixed-primitives.json` — string members of the array become literals (under cap). Either update the assertion or change the fixture to push the string count past 8 to keep the existing assertion meaningful.
- `data/elk_with_sizes.result.json.d.ts` — snapshot regenerated as a follow-up chore commit. Expected: `ChildrenItem*` collapsed into `Node | Label | Port`, plus literal types on `type`. See "Acceptance Criteria" below.

`dedup-*` fixtures use generic string values (`"a"`, `"b"`) that may or may not trigger literal emission; each test's regexes are re-checked during implementation and adjusted if a new literal in the output changes a match.

## Testing

New file `test/string-literals.test.ts` with the following fixtures and cases. Each test runs the full `inferSchema` → `emitDeclaration` pipeline so behavior is exercised end-to-end.

1. **Small enum.** `literal-small-enum.json` with `status` ∈ {"active","inactive","pending"}. Assert `status: "active" | "inactive" | "pending";` exactly (sorted).
2. **Overflow.** `literal-overflow.json` with 9 distinct `id` values, default cap. Assert `id: string;`. Second run with `stringLiteralCap: 16` → assert literal union with 9 entries.
3. **Mixed primitives.** `literal-mixed.json` field observed as `"a"`, `"b"`, and `null`. Assert `field: "a" | "b" | null;`.
4. **Discriminant via `type`.** `discriminant-type.json` with two variants `{type:"login",...}` / `{type:"logout",...}`. Assert `Array<Login | Logout>` and the literal type in each interface body.
5. **Discriminant via `kind`.** `discriminant-kind.json` mirrors test 4 with `kind`, verifying priority order.
6. **Discriminant blocked by duplicate literal.** `discriminant-not-applicable.json` where two variants share `type: "x"`. Assert fallback to `ItemsItem` / `ItemsItem2`.
7. **ELK regression.** Either regenerate from `dedup-elk-sample.json` or add `dedup-elk-discriminated.json`. Assert `Node`, `Label`, `Port` interfaces; assert no `ChildrenItem` substring.
8. **Feature off.** Run test 4 with `useStringLiterals: false`. Assert legacy output (no literals, no discriminant naming).
9. **Dedup-aware signature.** Two arrays of object variants where the variants share key-set but differ in `type` literal. Assert distinct interface counts (no incorrect collapse).
10. **Determinism.** Two consecutive runs of test 1 produce byte-identical output.

Existing tests in `test/inferrer.test.ts` and `test/dedup.test.ts` are reviewed during implementation; assertions are updated where the new default-on behavior changes the textual output.

## Acceptance Criteria

- All new tests pass.
- All existing tests pass (with assertion updates as described above).
- Running the CLI on `data/elk_with_sizes.result.json` produces:
  - A single `Position` and single `Size` interface (already true post-dedup; unchanged).
  - `children` array typed as `Array<Node | Label | Port>` (or a deterministic permutation given by sort order); no `ChildrenItem` names.
  - Each variant's `type` field typed as the single literal (`"node"`, `"label"`, `"port"`).
- Running with `--no-string-literals` reproduces the pre-feature output byte-for-byte (modulo header/whitespace not changed by this design).
- `--string-literals-max 0` is rejected with exit code 2 ("must be a positive integer").
- `README.md` gains a short "String literal narrowing" section documenting the behavior and the two flags.

## Out of Scope (revisit later)

- Number literal narrowing.
- Optional-property inference (shape-merging with `?`).
- User-supplied discriminant field name (`--discriminant kind`).
- Discriminant naming based on multi-literal fields (e.g., union literal as hint).
