---
title: 'Документировать JSON Schema в публичном npm-интерфейсе'
type: 'chore'
created: '2026-07-24'
status: 'done'
review_loop_iteration: 0
baseline_commit: '2cfabbc8fe9eef19aef90fb634058ef6a2666925'
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Пакет уже создаёт JSON Schema draft-07 через CLI и ESM API, но README и npm-описание представляют его только как генератор TypeScript-деклараций. Пользователь не видит `--format schema`, schema-specific output path и публичные API, а Limitations можно прочитать как отрицание функции.

**Approach:** Обновить только npm-facing `README.md` и `package.json`, чтобы они точно и кратко описывали оба формата, сохраняя `.d.ts` как default и не обещая валидацию будущих данных.

## Boundaries & Constraints

**Always:** Сохранить CLI-first позиционирование и существующий Quick Start для `.d.ts`; документировать `-f, --format <format>` со значениями `dts`/`schema`, default paths `<input>.d.ts` и `<input>.schema.json`, JSON Schema draft-07, string-literal `enum`, `oneOf` для union-типов и `additionalProperties: false` для объектов; показать high-level `extractTypes({ format: "schema" })` и lower-level `emitJsonSchema`; перечислить связанные публичные экспорты и поле `result.format`; явно отделить inference от проверки будущих данных.

**Ask First:** Любое изменение runtime/API, переименование `schema`/`dts`, смена JSON Schema draft, изменение default-формата или добавление нового документа вместо компактного README-раздела.

**Never:** Не менять исходный код, тесты, lockfile, версию, scripts, dependencies или release workflow; не заявлять поддержку stdin, URL, gzip, CommonJS, автоматического создания каталогов, `$defs`, OpenAPI/Ajv-валидации либо stack-safe JSON Schema emission; не исправлять в этой задаче внутренние specs, project context, historical plans, ELK snapshot или publishing guide.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Default CLI | `data.json` без `--format` | `data.json.d.ts`; поведение обратно совместимо | N/A |
| Schema CLI | `data.json --format schema` | `data.json.schema.json`, JSON Schema draft-07 | Документировать только `dts` и `schema` как допустимые значения |
| Custom schema output | `--format schema --out path` | Schema записывается по указанному пути | Родительский каталог должен существовать |
| Library pipeline | `extractTypes({ input, format: "schema" })` | `format === "schema"`, schema text в `declaration`, schema path в `outputPath` | N/A |
| Observed-data boundary | JSON Schema из одного файла | Схема описывает наблюдавшиеся значения и может применяться внешним validator | Не обещать корректность будущих данных |

</frozen-after-approval>

## Code Map

- `README.md` -- публичная npm landing page, CLI reference, output behavior, ESM API и limitations.
- `package.json` -- краткое описание пакета, отображаемое npm и registry clients.
- `src/cli.ts` -- источник истины для `--format`, допустимых значений, draft и CLI defaults.
- `src/index.ts` -- источник истины для `ExtractOptions`, `ExtractResult`, output paths и публичных экспортов.
- `src/emitter.ts` -- фактическая семантика JSON Schema: draft-07, `title`, `enum`, `oneOf`, object constraints.
- `test/json-schema.test.ts` -- проверяемые примеры текущего поведения; production tests не меняются.

## Tasks & Acceptance

**Execution:**
- [x] `README.md` -- расширить позиционирование, Features, CLI table/recipes, Output Behavior, Programmatic API и Limitations сведениями о JSON Schema, сохранив сканируемость и существующий `.d.ts` путь.
- [x] `package.json` -- заменить TypeScript-only description на краткое описание streaming inference с выводом TypeScript declarations или JSON Schema.

**Acceptance Criteria:**
- Given новый пользователь читает первый экран README, when он оценивает назначение пакета, then он понимает, что поддерживаются TypeScript declarations и JSON Schema, а базовая команда по-прежнему генерирует `.d.ts`.
- Given пользователь ищет CLI reference, when он читает option table и recipes, then он видит точный `-f, --format <format>`, `dts` default, `schema` draft-07 и оба default output paths.
- Given пользователь работает через ESM API, when он читает Programmatic API, then он получает runnable high-level и lower-level schema examples и точный список schema-related exports/result fields.
- Given пользователь читает ограничения, when он оценивает JSON Schema output, then документ говорит об inference из наблюдавшихся значений и не обещает валидность будущих данных.
- Given npm читает `package.json`, when description отображается в registry, then он упоминает оба формата без изменения package behavior или metadata contracts.

## Spec Change Log

## Design Notes

README остаётся одной landing page: schema usage добавляется рядом с существующими CLI/API контрактами, а не как второй параллельный tutorial. Формулировка ограничения должна различать два факта: формат является настоящим JSON Schema draft-07, но содержимое всё равно выведено из одного наблюдаемого документа и не гарантирует будущие данные.

## Verification

**Commands:**
- `npm install --ignore-scripts` -- expected: зависимости устанавливаются без изменения manifests.
- `npm test` -- expected: все существующие тесты проходят.
- `npm run build` -- expected: TypeScript package собирается.
- `node dist/cli.js --help` -- expected: README option names/defaults совпадают с фактической справкой.
- `node dist/cli.js test/fixtures/simple.json --format schema` -- expected: создаётся parseable `simple.json.schema.json` draft-07; временный результат удалить после проверки.
- `npm pack --dry-run --ignore-scripts --json` -- expected: обновлённые README и package description входят в npm artifact.
- `git diff --check` -- expected: нет whitespace errors.

## Suggested Review Order

**Public positioning and CLI discovery**

- Lead with both supported formats while preserving `.d.ts` as the default path.
  [`README.md:5`](../../../README.md#L5)

- Expose exact format names, defaults, and format-specific CLI options.
  [`README.md:85`](../../../README.md#L85)

- Provide copyable schema commands for default and custom destinations.
  [`README.md:108`](../../../README.md#L108)

**Output contract and API**

- Describe draft-07 keywords and strict inferred object behavior.
  [`README.md:184`](../../../README.md#L184)

- Show high-level schema generation and the generic result contract.
  [`README.md:216`](../../../README.md#L216)

- Document lower-level emission and schema-related public exports.
  [`README.md:249`](../../../README.md#L249)

**Boundaries and npm metadata**

- Keep inference distinct from guarantees about future data.
  [`README.md:286`](../../../README.md#L286)

- Make registry metadata discoverable for both output formats.
  [`package.json:4`](../../../package.json#L4)
