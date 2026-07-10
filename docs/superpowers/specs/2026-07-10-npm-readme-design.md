# npm README and publication metadata design

## Goal

Prepare `json-type-extractor` for a clear public npm launch. The package page
must explain the value quickly, lead with a zero-install `npx` workflow, and
document only behavior that the current CLI and ESM API actually support.

## Audience and positioning

The primary audience is TypeScript developers who need useful declarations for
large or unfamiliar JSON files without loading the entire source document into
memory. The README will be CLI-first because `npx` is the lowest-friction entry
point. The programmatic API remains a secondary but complete path for library
users.

The opening message should be concise and concrete: stream a JSON file, infer
its observed structure, and generate a deterministic TypeScript declaration.
It must not present the output as a validation schema.

## README information architecture

The README will be written entirely in English and use a polished but restrained
npm-page layout:

1. A centered title, one-sentence tagline, and a compact badge row for the npm
   version, supported Node.js version, and MIT license.
2. A short feature list covering zero-install CLI use, streaming input,
   literal-union inference, discriminant-based variant names, deterministic
   declarations, and safe emission of deeply nested schemas.
3. A Quick Start section whose first command is:

   ```bash
   npx json-type-extractor@latest ./data.json
   ```

   It will state that the default result is `data.json.d.ts` next to the input.
4. A compact JSON-to-TypeScript example demonstrating the default module
   wrapper and literal narrowing.
5. CLI documentation with the exact supported syntax and an option table for
   `-o`/`--out`, `-r`/`--root`, `-m`/`--module`, `--no-module`,
   `--no-string-literals`, `--string-literals-max`, and `-h`/`--help`.
6. Practical command examples for a custom output, a plain declaration, a
   custom module name, and disabled or expanded literal narrowing.
7. Focused explanations of module output, string literal narrowing, and
   discriminant-based variant naming.
8. A TypeScript ESM library example using `extractTypes`, followed by a brief
   lower-level example with `inferSchema` and `emitDeclaration`.
9. A concise "How it works" section that describes streaming parsing and the
   accumulated schema without claiming constant memory.
10. Requirements and limitations, followed by the MIT license notice.

The README will favor short paragraphs, tables, and runnable examples. It will
avoid a table of contents because the document is small enough to scan directly.

## Accuracy constraints

The public copy must stay within the current implementation's guarantees:

- Safe wording: the parser streams JSON without loading the complete source
  document into memory.
- Do not claim constant memory, "files of any size", or that only the current
  JSON branch is retained. Memory also depends on the complexity and number of
  inferred schema shapes.
- Describe types as inferred from observed values, not as a validator or a full
  JSON Schema replacement.
- Document file-path input only. Do not advertise stdin, URLs, gzip input, or
  directory creation for `--out`.
- State that the destination directory for `--out` must already exist.
- Use ESM `import` examples only; the package is ESM-only. Do not document
  CommonJS `require()` or unsupported deep imports.
- Do not imply that the default bare module name automatically types every
  relative JSON import. Explain that `--no-module` is available when a plain
  declaration is preferred.
- Do not document `--version`, which the current CLI does not implement.
- The remote `npx` examples become runnable after the package is published to
  npm. Until then they are launch documentation, not a claim that the package
  already exists in the registry.

## Package metadata

Update `package.json` with npm-page links derived from the existing `origin`:

```json
{
  "repository": {
    "type": "git",
    "url": "git+https://github.com/ll1r1k-1337/json-type-extractor.git"
  },
  "homepage": "https://github.com/ll1r1k-1337/json-type-extractor#readme",
  "bugs": {
    "url": "https://github.com/ll1r1k-1337/json-type-extractor/issues"
  }
}
```

Do not add unrelated metadata or change the package name, version, exports,
dependencies, or publication scripts. The existing `bin` mapping already makes
`json-type-extractor` available to npm and `npx` after publication.

## License artifact

Add the standard MIT license text as `LICENSE`, with the notice:

```text
Copyright (c) 2026 json-type-extractor contributors
```

npm includes recognized license files automatically, so no `files` entry is
needed.

## Verification

The finished change must pass all of the following:

1. `npm test`
2. `npm run build`
3. `npm pack --dry-run --ignore-scripts --json`, confirming that README,
   LICENSE, `package.json`, and built CLI/library files are included.
4. Install the generated tarball into a disposable directory, run its binary
   through `npx --no-install`, and generate a declaration from a small JSON
   fixture. This verifies the same package boundary users will receive.
5. Check the generated declaration and CLI exit status.
6. `git diff --check`

## Acceptance criteria

- A new user can identify the package's purpose and copy a valid `npx` command
  from the first screen of the npm page.
- Every documented CLI option and API property exists in the current source.
- The default output path and generated module behavior are demonstrated
  accurately.
- Performance language is useful but does not overstate memory guarantees.
- npm displays repository, homepage, issue tracker, and MIT license information.
- The packed artifact runs successfully through its installed npm binary.

## Non-goals

- Publishing the package or changing its version.
- Adding CLI behavior such as `--version`, stdin, URL, gzip, or automatic output
  directory creation.
- Adding CommonJS exports, deep-import contracts, a logo, screenshots, or a
  documentation site.
- Changing inference or emitter behavior.
