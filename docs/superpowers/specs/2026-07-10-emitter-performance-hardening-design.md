# Emitter Performance Hardening Design

**Date:** 2026-07-10
**Scope:** `src/emitter.ts`, emitter regression tests, and a reproducible local benchmark
**Status:** Approved for implementation planning

## Problem

The emitter has two measured scalability failures:

1. Structural signatures recursively embed complete descendant signatures. A
   deep object chain therefore repeats the same suffixes at every level,
   producing superlinear CPU and memory use. On Node 24.18.0, depth 1200 took
   about 307 ms and depth 1600 failed with `RangeError: Maximum call stack size
   exceeded`.
2. `uniqueName()` restarts suffix probing at `2` for every collision. Variant
   unions without a discriminant therefore perform quadratic `Set.has()`
   probes. A controlled 8000-variant schema took about 1.47 seconds to emit.

Both failures are internal implementation details. Fixing them must not change
the public API or any generated declaration.

## Goals

- Make structural indexing iterative and proportional to the reachable schema
  graph plus the immediate keys and literals encoded at each node.
- Make interface-name allocation amortized O(1) while preserving every current
  name, including cross-base suffix collisions.
- Emit a valid depth-2000 schema without using the JavaScript call stack for
  schema or interface traversal.
- Preserve generated `.d.ts` output byte-for-byte for all existing fixtures.
- Preserve exported TypeScript declarations and package dependencies.
- Add deterministic regression tests and a reproducible, non-gating benchmark.

## Non-Goals

- No object-shape count limit or widening policy.
- No per-literal or total literal-byte budget.
- No parser, inferrer, schema-model, CLI, or public-option changes.
- No streaming declaration writer or module-rendering rewrite.
- No new runtime or development dependency.
- No CI workflow in this package.

## Compatibility Invariants

The implementation must preserve all of the following:

- `emitDeclaration(schema, options)` and `EmitOptions` remain unchanged.
- Root-name reservation remains authoritative for a lone root object.
- Structural deduplication remains recursive and order-independent for unions.
- The first traversal occurrence still chooses the interface name.
- Discriminant priority remains `type`, `kind`, `_type`, `__typename`, then the
  first qualifying common field alphabetically.
- A new shape is registered before its fields are traversed.
- Child interfaces are appended before their parent interface, preserving the
  current post-order output.
- Property order, object-shape iteration order, union-member order, literal
  sorting, array syntax, module indentation, and trailing newlines remain
  unchanged.
- Empty schemas still emit `unknown`. Empty-object variants routed through
  `typeOf()` still emit `Record<string, never>`, while a lone top-level empty
  object preserves the existing `export interface Root {}` form.

## Considered Approaches

### Recursive signature memoization

Memoizing `signatureOfSchema()` and `signatureOfShape()` in `WeakMap`s is the
smallest diff and removes repeated computation for ordinary trees. It does not
remove recursive traversal, the depth failure, or the quadratic total size of
stored suffix-signature strings. Rejected because it does not satisfy the depth
goal.

### Separate naming and rendering passes

A pre-order pass can assign names and a later post-order pass can render all
interfaces. This cleanly separates responsibilities, but it duplicates traversal
rules and creates a larger risk of changing first-name-wins behavior or output
order. Rejected for this compatibility-sensitive package.

### Iterative structural index and emitter machine

Build compact structural IDs in one iterative post-order traversal, then run an
explicit emitter state machine that mirrors the current recursive call order.
This removes both recursion and descendant-signature duplication while keeping
the existing traversal semantics in one place. Selected.

## Structural Index

`EmitContext` will construct a private structural index before it emits names or
interfaces:

```ts
interface StructuralIndex {
  readonly schemaIds: WeakMap<Schema, number>;
  readonly shapeIds: WeakMap<ObjectShape, number>;
}
```

The builder uses explicit enter/exit frames and computes IDs in post-order.
Completed nodes are skipped through their `WeakMap`; active nodes are tracked
separately so a programmatically created cyclic `Schema` graph throws
`Error("emitDeclaration: cyclic Schema graph")` instead of looping or exhausting
the call stack. JSON-derived schemas are acyclic.

### Shape structural key

A shape key is the JSON encoding of its ordered immediate fields:

```ts
JSON.stringify(shape.keys.map((key) => [key, schemaIds.get(propertySchema)]))
```

It contains child IDs rather than complete child signatures. A private
`Map<string, number>` interns equal keys to the same canonical shape ID.

### Schema structural key

A schema key is the JSON encoding of:

- primitives in the existing fixed order;
- the sorted raw string literals when literal emission is active at that node,
  otherwise the primitive `string` marker;
- the array-element schema ID or `null`;
- the canonical object-shape IDs sorted numerically so union equality is
  independent of observation order.

A second private `Map<string, number>` interns equal schema keys. These keys are
proportional to immediate node degree and do not embed descendant key strings.
Raw names and literals are JSON-encoded, avoiding delimiter collisions.

## Iterative Emitter Machine

The current mutually recursive `typeOf()` and `emitInterface()` paths will be
replaced internally by one loop over two frame types.

### Type frame

A type frame holds the schema, naming hint, accumulated variants, current stage,
object-shape list, discriminant, and current shape index. Its stages:

1. append primitive or literal variants;
2. push a child type frame for an array element and consume its returned type;
3. process object shapes in their existing `Map` order;
4. join variants and return the completed type string to the parent frame.

For a non-empty object shape, the frame reads its canonical shape ID. If the ID
is already in `shapeCache`, the cached name is appended immediately. Otherwise,
the frame chooses the same discriminant-derived or fallback hint as today,
allocates and caches the name, then pushes an interface frame. Caching occurs
before field traversal, matching current recursion.

### Interface frame

An interface frame holds the name, shape, current property index, and output
lines. It pushes a type frame for each property in key order. After the last
property, it appends the completed block to `interfaces` and returns control to
the parent type frame. Consequently nested interfaces remain before their
parents in output.

The machine uses a single returned-value slot between frames; it does not call
itself recursively.

## Name Allocation

`EmitContext` keeps the existing `used` set and adds:

```ts
private readonly nextSuffixByBase = new Map<string, number>();
```

When a base name is first used, its next suffix becomes `2`. On collision,
allocation resumes from the stored suffix instead of restarting. The existing
`used.has(candidate)` loop remains to preserve cross-base collisions such as a
previously allocated literal base `Item2`; the stored cursor advances past each
collision. A suffix candidate is never rescanned for the same base, making the
total work amortized linear while preserving exact names.

## Error Handling

- Valid acyclic schemas gain no new error path or limit.
- A cyclic programmatic schema receives the deterministic error
  `emitDeclaration: cyclic Schema graph`.
- Missing child IDs during the post-order exit phase are internal invariant
  violations and throw an `emitDeclaration: incomplete structural index` error.
- The public function remains synchronous.

## Testing Strategy

### Characterization baseline

Before changing production code, generate declarations for every tracked JSON
fixture using the current emitter and save them outside the repository. After
the change, regenerate with identical options and compare every output
byte-for-byte. Build `dist/*.d.ts` before and after and compare public
declarations as well.

### Failing regression tests first

Add `test/emitter-performance.test.ts` with real `Schema` and
`emitDeclaration()` calls:

1. Build a depth-2000 object chain. The current implementation fails with a
   `RangeError`; the fixed implementation must complete and emit the expected
   number of interfaces.
2. Build 2000 distinct two-field variants with one shared fallback hint. Wrap
   the real emission in a temporary `Set.prototype.has` counter restored in a
   `finally` block. The current quadratic allocator exceeds 100,000 calls; the
   fixed path must remain below that deterministic operation budget.
3. Build a cyclic programmatic schema and assert the exact deterministic error.

No wall-clock assertion is added to `npm test`.

### Reproducible benchmark

Add `benchmark/emitter.mjs`, importing built modules from `dist`, plus a package
script that builds and runs it with `--expose-gc`. It prints newline-delimited
JSON for:

- variants: 500, 1000, 2000, 4000, 8000;
- depth: 400, 800, 1200, 1600, 2000;
- elapsed milliseconds, output bytes, and heap delta where available.

The benchmark is diagnostic, not part of the default test suite. Before/after
runs use fresh processes on the same machine.

## Acceptance Criteria

- The new depth and operation-count tests fail for the expected reasons before
  production changes.
- `npm test` passes all existing and new tests after the implementation.
- `npm run build` passes.
- All 20 fixture declarations are byte-identical before and after.
- Generated public `dist/*.d.ts` declarations are byte-identical before and
  after.
- Depth 2000 emits successfully without `RangeError`.
- The 2000-variant operation-count test stays below 100,000 `Set.has()` calls.
- The controlled 8000-variant benchmark improves by at least 5x from the
  measured baseline on the same machine.
- `npm pack --dry-run --ignore-scripts --json` succeeds and introduces no new
  runtime dependency.
- `git diff --check` succeeds.

## Rollout and Follow-Up

This is an internal, backward-compatible optimization and requires no migration.
Shape-count limits, literal-byte budgets, parser packing, streaming declaration
output, CLI phase statistics, and CI performance budgets remain separate design
and implementation packages.
