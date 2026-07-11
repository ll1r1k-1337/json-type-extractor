# npm-ready README implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish a polished English npm landing page, complete the repository and license metadata, and prove that the packed CLI runs through `npx`.

**Architecture:** Keep runtime code and the public API unchanged. Treat `README.md`, `package.json`, and `LICENSE` as one npm-facing artifact boundary, then validate that boundary by installing the generated tarball in a disposable directory and invoking its npm binary.

**Tech Stack:** Markdown, npm metadata, Node.js 18+ ESM package, PowerShell, npm pack/install/npx.

## Global Constraints

- Write all public README copy in English.
- Keep package name `json-type-extractor`, version `0.1.0`, Node.js floor `>=18`, ESM-only behavior, dependencies, bin mapping, and scripts unchanged.
- Preserve every CLI option exactly: `-o`/`--out`, `-r`/`--root`, `-m`/`--module`, `--no-module`, `--no-string-literals`, `--string-literals-max <N>`, and `-h`/`--help`.
- Lead with `npx json-type-extractor@latest ./data.json`; remote execution works after npm publication.
- Say that parsing is streamed without loading the complete source document. Never claim constant memory, files of any size, or retention of only the current JSON branch.
- Describe declarations as inference from observed values, not validation or JSON Schema.
- Do not advertise stdin, URLs, gzip, CommonJS `require()`, deep imports, automatic output-directory creation, or `--version`.
- Do not modify inference, emitter, CLI, or other runtime behavior.

---

### Task 1: Complete npm metadata and MIT license

**Files:**
- Modify: `package.json`
- Create: `LICENSE`

**Interfaces:**
- Consumes: existing `bin.json-type-extractor = dist/cli.js` and repository `ll1r1k-1337/json-type-extractor`.
- Produces: npm-visible repository, homepage, issue tracker, and MIT license artifacts.

- [ ] **Step 1: Verify the current metadata check fails**

Run:

```powershell
node -e "const fs=require('node:fs');const p=JSON.parse(fs.readFileSync('package.json','utf8'));const ok=p.repository?.type==='git'&&p.repository?.url==='git+https://github.com/ll1r1k-1337/json-type-extractor.git'&&p.homepage==='https://github.com/ll1r1k-1337/json-type-extractor#readme'&&p.bugs?.url==='https://github.com/ll1r1k-1337/json-type-extractor/issues'&&fs.existsSync('LICENSE');if(!ok){console.error('npm publication metadata is incomplete');process.exit(1)}"
```

Expected: exit `1` with `npm publication metadata is incomplete`.

- [ ] **Step 2: Add exact npm links to `package.json`**

Insert after `description` without changing unrelated fields:

```json
"repository": {
  "type": "git",
  "url": "git+https://github.com/ll1r1k-1337/json-type-extractor.git"
},
"homepage": "https://github.com/ll1r1k-1337/json-type-extractor#readme",
"bugs": {
  "url": "https://github.com/ll1r1k-1337/json-type-extractor/issues"
},
```

Do not add `author`, `exports`, or `publishConfig`.

- [ ] **Step 3: Create `LICENSE` with the standard MIT text**

Use this exact notice and standard terms:

```text
MIT License

Copyright (c) 2026 json-type-extractor contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

- [ ] **Step 4: Verify metadata and packed contents**

Run the metadata check from Step 1 again, then:

```powershell
npm pack --dry-run --ignore-scripts --json
```

Expected: metadata check exits `0`; pack manifest includes `LICENSE`, `README.md`, `package.json`, and built `dist` files.

- [ ] **Step 5: Commit the metadata artifacts**

```powershell
git add -- package.json LICENSE
git diff --cached --check
git commit -m "chore: add npm publication metadata"
```

---

### Task 2: Rewrite README as a CLI-first npm landing page

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes: CLI syntax from `src/cli.ts`, ESM exports from `src/index.ts`, and Task 1 links.
- Produces: copy-pasteable `npx` commands and accurate CLI/library documentation.

- [ ] **Step 1: Verify the launch-page requirements fail before rewriting**

Run:

```powershell
$readme = Get-Content -Raw -LiteralPath 'README.md'
$required = @(
  '<div align="center">',
  'npx json-type-extractor@latest ./data.json',
  '## Quick Start',
  '## Features',
  '## CLI Reference',
  '## Programmatic API',
  '## Requirements',
  '## Limitations',
  'destination directory must already exist'
)
$missing = @($required | Where-Object { -not $readme.Contains($_) })
if ($missing.Count -gt 0) {
  Write-Error "Missing README requirements: $($missing -join ', ')"
  exit 1
}
Write-Output 'README requirements pass'
```

Expected: exit `1` listing missing launch-page elements.

- [ ] **Step 2: Replace the hero and Quick Start**

Start `README.md` with this centered block:

```markdown
<div align="center">

# json-type-extractor

**Generate deterministic TypeScript declarations inferred from JSON.**

Stream JSON from disk, infer its observed structure, and write a ready-to-use
`.d.ts` file without loading the complete source document into memory.

[![npm version](https://img.shields.io/npm/v/json-type-extractor?color=cb3837&logo=npm)](https://www.npmjs.com/package/json-type-extractor)
[![Node.js](https://img.shields.io/node/v/json-type-extractor?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/ll1r1k-1337/json-type-extractor/blob/main/LICENSE)

</div>
```

Follow with `## Features` covering zero-install CLI, streaming input, literal unions, discriminated variants, deterministic output, deep-schema-safe emission, and the ESM library API.

The first command under `## Quick Start` must be:

```bash
npx json-type-extractor@latest ./data.json
```

State that this writes `data.json.d.ts`. Show a small `data.json` object and its exact default `declare module "data.json"` output with root interface `Data`, sorted properties, and literal-union strings.

Use this input/output pair:

```json
{
  "id": 1,
  "environment": "prod",
  "debugMode": true,
  "features": ["search", "export"]
}
```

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

- [ ] **Step 3: Add the complete CLI reference**

Use the heading `## CLI Reference`, syntax `npx json-type-extractor@latest <input.json> [options]`, and a Markdown table containing every option from Global Constraints with its actual default.

Add examples for:

```bash
npx json-type-extractor@latest ./users.json --out ./types/users.d.ts --root Users
npx json-type-extractor@latest ./events.json --no-module
npx json-type-extractor@latest ./config.json --module "@app/config"
npx json-type-extractor@latest ./events.json --no-string-literals
npx json-type-extractor@latest ./events.json --string-literals-max 16
```

Immediately below the table, say: `If --out points into another directory, that destination directory must already exist.`

- [ ] **Step 4: Document output behavior accurately**

Under `## Output Behavior`, include:

- `### Module declarations`: default bare filename, `--module`, `--no-module`, and the warning that a bare module name does not automatically match every relative JSON import.
- `### String literal narrowing`: default cap `8`, fallback to `string`, and the two controlling flags.
- `### Discriminated object variants`: exact priority `type`, `kind`, `_type`, `__typename`, then alphabetical common field; show `Leaf | Branch`; explain that identical key sets merge.

- [ ] **Step 5: Document the ESM library API**

Under `## Programmatic API`, show `npm install json-type-extractor`, explicitly state ESM-only, and use this high-level signature:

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

Also show a lower-level `inferSchema` plus `emitDeclaration` example and list `Schema`, `defaultOutputPath`, `defaultRootName`, and `defaultModuleName` as exports. Do not show `require()` or deep imports.

- [ ] **Step 6: Add truthful internals, requirements, limitations, and license**

Use these headings and facts:

- `## How It Works`: `stream-json` token stream, accumulated primitives/object key-set shapes/array elements/bounded literals, structural deduplication, deterministic emitter; memory still depends on inferred schema complexity and unique shapes.
- `## Requirements`: Node.js 18+, regular JSON file path, ESM for library usage.
- `## Limitations`: observed data is not validation; no stdin/URL/gzip; output parents are not created; module specifier may require `--module` or `--no-module`.
- `## License`: link to the repository's MIT `LICENSE`.

- [ ] **Step 7: Run copy and interface checks**

Run the requirements command from Step 1, then:

```powershell
$readme = Get-Content -Raw -LiteralPath 'README.md'
if ($readme -match '(?i)constant memory|files of any size|only the current (?:JSON )?branch|require\s*\(') {
  Write-Error 'README contains a forbidden claim or CommonJS example'
  exit 1
}
Write-Output 'README accuracy check passed'
rg -n "вЂ|�" README.md
node dist/cli.js --help
rg -n "export (async function|function|class)|export \{" src/index.ts src/inferrer.ts src/emitter.ts src/schema.ts
```

Expected: README checks pass; placeholder scan has no output; help text contains every documented option. The current help command prints help but exits `2` without input, which is known and outside scope.

- [ ] **Step 8: Commit the README**

```powershell
git add -- README.md
git diff --cached --check
git commit -m "docs: rewrite README for npm"
```

---

### Task 3: Verify the installed tarball through npx

**Files:**
- Test fixture: `test/fixtures/simple.json`
- Verify: packed `README.md`, `LICENSE`, `package.json`, and `dist/*`

**Interfaces:**
- Consumes: npm-facing artifacts from Tasks 1 and 2 and the existing `dist/cli.js` bin mapping.
- Produces: fresh proof that a consumer can install the tarball and invoke `json-type-extractor` with `npx --no-install`.

- [ ] **Step 1: Run repository verification**

```powershell
npm test
npm run build
npm ls --depth=0
git diff --check
```

Expected: 48 tests pass; build and dependency validation exit `0`; diff check prints nothing.

- [ ] **Step 2: Pack into a verified disposable directory**

Run in one PowerShell session from the repository root:

```powershell
$repo = (Resolve-Path -LiteralPath '.').Path
$tempRoot = [System.IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
$temp = Join-Path $env:TEMP ("json-type-extractor-smoke-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $temp | Out-Null
$temp = (Resolve-Path -LiteralPath $temp).Path

if (-not $temp.StartsWith($tempRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Unsafe temporary path: $temp"
}

$packJson = npm pack --ignore-scripts --json --pack-destination $temp
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$pack = ($packJson | ConvertFrom-Json)[0]
$tarball = Join-Path $temp $pack.filename

$required = @('README.md', 'LICENSE', 'package.json', 'dist/cli.js', 'dist/index.js', 'dist/index.d.ts')
$packedFiles = @($pack.files.path)
$missing = @($required | Where-Object { $_ -notin $packedFiles })
if ($missing.Count -gt 0) { throw "Missing package files: $($missing -join ', ')" }

Copy-Item -LiteralPath (Join-Path $repo 'test\fixtures\simple.json') -Destination (Join-Path $temp 'simple.json')
```

Expected: tarball exists under a path inside `%TEMP%`, and the manifest contains every required artifact.

- [ ] **Step 3: Install and invoke the exact npm binary boundary**

Continue in the same PowerShell session:

```powershell
Push-Location $temp
try {
  npm init -y | Out-Null
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm install --ignore-scripts --no-audit --no-fund $tarball
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npx --no-install json-type-extractor .\simple.json --no-module
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  $declaration = Get-Content -Raw -LiteralPath (Join-Path $temp 'simple.json.d.ts')
  $requiredOutput = @('export interface Simple {', 'active: boolean;', 'age: number;', 'name: "Ada";', 'nickname: null;')
  $missingOutput = @($requiredOutput | Where-Object { -not $declaration.Contains($_) })
  if ($missingOutput.Count -gt 0) { throw "Generated declaration is missing: $($missingOutput -join ', ')" }
  Write-Output 'Packed npx smoke test passed'
} finally {
  Pop-Location
}
```

Expected: CLI exits `0`, creates `simple.json.d.ts`, and prints `Packed npx smoke test passed` after content checks.

- [ ] **Step 4: Safely clean up and inspect final repository state**

Continue in the same PowerShell session:

```powershell
$resolvedTemp = (Resolve-Path -LiteralPath $temp).Path
if (-not $resolvedTemp.StartsWith($tempRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Refusing to remove unsafe path: $resolvedTemp"
}
Remove-Item -Recurse -Force -LiteralPath $resolvedTemp

git status --short --branch
git log -4 --oneline --decorate
```

Expected: disposable directory is removed and the feature branch is clean.

- [ ] **Step 5: Review acceptance criteria against the spec**

Check `docs/superpowers/specs/2026-07-10-npm-readme-design.md` line by line:

- First screen communicates purpose, badges, and the `npx` command.
- Every CLI flag and ESM API name matches source.
- Streaming and inference language does not overstate guarantees.
- `package.json` contains only approved metadata additions.
- `LICENSE` contains standard MIT text and the approved notice.
- No publication, version change, or runtime behavior change occurred.

This verification-only task creates no commit.
