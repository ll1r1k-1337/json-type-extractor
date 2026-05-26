# Structural Deduplication of Emitted Interfaces

**Date:** 2026-05-26
**Scope:** `src/emitter.ts`
**Status:** Design approved, ready for implementation plan.

## Problem

The emitter produces a separate `export interface` for every `ObjectShape` it encounters while walking the `Schema` tree. Because each property in the schema tree owns its own `Schema` node, structurally identical objects that appear at different JSON paths are emitted as distinct interfaces.

Concrete example from `data/elk_with_sizes.result.json.d.ts`:

- `Position`, `Position2`, `Position3` — all `{ x: number; y: number }`, appearing under `label.position`, `port.position`, and `node.position` respectively.
- `Size`, `Size2` — both `{ height: number; width: number }`, appearing under `port.size` and `node.size`.

These should collapse into a single `Position` and a single `Size`.

Note that `Metadata` / `Metadata2` and `LayoutOptions` / `LayoutOptions2` look superficially similar but are NOT duplicates: `LayoutOptions` (port) and `LayoutOptions2` (node) have different sets of keys, so the wrappers `Metadata` and `Metadata2` reference different inner types.

## Goal

Emit a single interface for every distinct *structural* shape, where structural identity is recursive: two object shapes are identical iff they have the same set of keys AND each key maps to the same resolved type (with the same rule applied recursively).

## Non-Goals

- No changes to `src/inferrer.ts` or `src/schema.ts`.
- No interning at the `Schema` level.
- No attempt to merge shapes that *only differ by an extra/missing key* (those remain separate types — only exact structural equality collapses).
- No semantic naming improvements (a duplicate that arrives under a different JSON key reuses the first-chosen name; we accept that as predictable behavior).

## Approach

Single-pass structural interning inside `EmitContext` in `src/emitter.ts`.

### Data structures

Inside `EmitContext`, add a cache:

```ts
private readonly shapeCache = new Map<string, string>(); // signature -> emitted name
```

### Signature construction

The signature is a normalized string that uniquely identifies a structural shape. It is **not** the same string as what we emit — it is purely an internal key.

Rules (recursive):

- **Primitive union**: the set of primitives, in the fixed canonical order already used by `orderedPrimitives` (`string`, `number`, `boolean`, `null`), joined with `|`. Single primitive is just its name.
- **Array**: `Array<elementSig>` regardless of whether the element type is a union or not. (The emitted form may use `T[]` vs `Array<T>` depending on unions — we normalize that away in the signature only.)
- **Object**: `{` + sorted `${JSON.stringify(key)}:${fieldSig}` joined by `;` + `}`. Keys are taken from `ObjectShape.keys` (already sorted). `JSON.stringify` on the key handles non-identifier keys safely.
- **Empty schema**: literal `unknown` (matches what `typeOf` already returns).
- **Empty object** (`Record<string, never>`): literal `Record<string,never>`.
- **Whole-schema union**: when a single `Schema` node has more than one variant (any mix of: one or more primitives, an array, one or more object shapes), compute the signature of each variant independently, sort the resulting strings lexicographically, and join with `|`. A node with exactly one variant is NOT a union — emit its variant signature directly.

### Emission flow

Modify `EmitContext.typeOf` and the `lone` shape branch in `emitDeclaration`:

1. For each `ObjectShape` encountered, before allocating a name via `uniqueName`:
   1. Recursively resolve field types (this naturally produces signatures for sub-shapes first, because we walk depth-first; nested duplicates collapse along the way).
   2. Build the object signature from the resolved field signatures.
   3. Look up the signature in `shapeCache`. If present, reuse the cached name — do NOT call `emitInterface`, do NOT consume a new name via `uniqueName`.
   4. Otherwise, allocate a name via `uniqueName(hint)`, emit the interface, and store `signature -> name` in the cache.

2. Special handling for the root interface (the `lone` branch in `emitDeclaration`):
   - The root name is user-controlled and reserved. We must NOT replace it with some earlier match.
   - Compute the root's signature, emit the interface under `rootName`, then register `signature -> rootName` in the cache so nested duplicates of the root shape (unlikely but possible) reuse the root name.

3. `emitInterface` itself stays largely as-is. The dedup logic lives in the caller (the place that decides whether to call `emitInterface` at all).

### Two-pass-ish detail

Field types must be resolved before the parent's signature can be computed. The existing `typeOf` is already depth-first, so this falls out naturally: child shapes are interned before the parent looks at its own signature. The parent's `typeOf` returns a *type string* — we additionally need that child shape's *signature* to build the parent's signature.

Implementation choice: change `typeOf` to return a small struct `{ rendered: string, signature: string }` internally, while keeping the public-facing string return where it's currently consumed. Or thread the signature via a parallel helper. The plan step will pick the cleaner of the two.

## Edge Cases

- **Identical leaf shapes at different paths**: covered by the cache (the central case — `Position` triplicate).
- **Identical wrappers around identical inner shapes**: also covered. Once the inner shape collapses, the wrappers' signatures match and they collapse too.
- **Wrappers around DIFFERENT inner shapes (`Metadata` / `Metadata2`)**: signatures differ at the inner level → wrappers' signatures differ → no collapse. Correct.
- **Empty objects (`Record<string, never>`)**: not emitted as interfaces, no change.
- **Cycles**: JSON cannot express cycles, so the tree is finite. No cycle handling needed.
- **First-name-wins**: if `point: {x,y}` is reached before `coord: {x,y}`, both surface as `Point`. Documented as expected behavior.
- **Root name reservation**: explicitly handled — never substituted.

## Testing

Add tests under `test/` (mirroring existing test layout — confirm structure during planning):

1. **Basic dedup**: two object properties with identical `{x: number; y: number}` shapes at different paths → exactly one `Position` interface in output.
2. **Negative**: two object properties with the same key sets but differing field types → two distinct interfaces.
3. **Recursive dedup**: outer wrappers `{ inner: {x,y} }` at two different paths → one outer interface AND one inner interface.
4. **Recursive non-dedup (Metadata-style)**: outer wrappers identical at the outer key-set level but differing in nested shape → two outer interfaces.
5. **Root not substituted**: a nested shape structurally identical to the root keeps the root's user-given name and reuses it for the nested occurrence (rather than allocating a new name).
6. **Regression / snapshot**: run the emitter on `data/elk_with_sizes.result.json` (or a trimmed fixture derived from it) and assert that `Position2`, `Position3`, `Size2` do not appear in the output.

## Acceptance Criteria

- Running the extractor on `data/elk_with_sizes.result.json` produces a `.d.ts` where:
  - There is exactly one `Position` interface (`{ x: number; y: number }`).
  - There is exactly one `Size` interface (`{ height: number; width: number }`).
  - `Metadata` / `Metadata2` and `LayoutOptions` / `LayoutOptions2` remain as two distinct interfaces each (they are not structurally identical).
- All new and existing tests pass.
- `src/inferrer.ts` and `src/schema.ts` are unchanged.
