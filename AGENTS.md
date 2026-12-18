# @marianmeres/safe-html — Agent Guide

## Quick Reference

- **What**: `html` tagged template with contextual escaping + helpers (`attrs`, `url`,
  `srcset`, `jsonScript`, `scriptText`, `styleText`, `join`, `unsafeRaw`, `createHtml`).
- **Stack**: TypeScript (erasable-only), Node LTS (`.node-version`), pnpm, `node:test`, Biome.
  Zero runtime deps.
- **Registries**: npm (built `dist/`, from `package.json`, the manifest of record and the
  version) and JSR (the `.ts` source, from `jsr.json`). JSR stays while a Deno consumer exists.
- **Gate**: `pnpm run ci` (typecheck + lint + test) | **Test**: `pnpm test` (Node) and
  `pnpm run test:deno` | **Types**: `pnpm run typecheck` | **Bench**: `pnpm run bench` |
  **Format**: `pnpm run format` | **npm build**: `pnpm run build` | **Release**: `pnpm run rp`
  / `rpm` (ci, bump, tag, npm + JSR publish, push)
- **Dev-only deps**: `parse5` (tests: parses rendered output as a browser would), `mitata`
  (bench), `@marianmeres/demino` (the example servers' Node adapter), `typescript`,
  `@types/node`, `@biomejs/biome`.
- **Status**: `0.x`; stay there until a real page has been ported onto it.

## Project Structure

```
src/mod.ts       public exports only
src/types.ts     public types (Trusted, Renderable, SlotContext, HtmlKit, …)
src/trusted.ts   TrustedValue (brand via Symbol.for keys, private fields), isTrusted
src/escape.ts    escapeHtml
src/url.ts       URL policy: urlScheme (URL-parser-accurate), vetUrl, createPolicy
src/scanner.ts   context analysis: tokenizer model, slot rules, neutrality, <noscript>,
                 <select>, cache
src/render.ts    value × context rules (renderValue)
src/helpers.ts   policy-free helpers: jsonScript, scriptText, styleText, unsafeRaw, join
src/kit.ts       createHtml (html, attrs, url, srcset bound to a policy) + default kit
tests/           golden scanner tests, render table, helpers, SVG/MathML, <noscript>, <select>,
                 parse5
                 invariance (parsed with scripting enabled and disabled); node:test
bench/           mitata bench vs hand-written concatenation
example/         runnable SSR servers on Node (01 hello, 02 blog, 03 URL policy,
                 04 SSR + @marianmeres/vanilla `enhance`); each takes --print
docs/design.md   normative rules (read before changing scanner or render behavior)
dist/            `pnpm run build` output (tsc); gitignored; what npm publishes
package.json     npm manifest of record (version, scripts, devDeps)
jsr.json         JSR config: export, Deno lib, parse5 mapping for test:deno, publish set
tsconfig.json    type gate over src, tests, bench, example (noEmit)
tsconfig.build.json  src -> dist (ESM + .d.ts)
biome.json       format + lint
.github/workflows/ci.yml  Node only: `pnpm run ci`
```

## Critical Conventions

1. **Safety invariants** (see [docs/design.md](./docs/design.md) §2): given templates that
   pass analysis and no `unsafeRaw()`, no string value may change document structure. Every
   change must keep `tests/invariance.test.ts` green.
2. **Errors depend on the template or the value's type/kind, never on string content.**
   Blocked URLs are replaced, `</script` is rewritten — never thrown.
3. **Error messages never contain interpolated values** (attribute names in `attrs()` too:
   refer to them by index). Template excerpts contain static text only.
4. **Strictness**: anything the scanner does not model is an `HtmlTemplateError`, never a
   guess. Relaxing a rule is a minor change; tightening one breaks users.
5. **Analysis is kit-independent** (one shared cache). Kit-dependent checks (static URL
   scheme) run at render from `SlotInfo.scheme`.
6. **`SlotInfo` objects always have the same shape** (create via `slotInfo()`); rendering is
   hot and relies on monomorphic property access.
7. **No `Object.freeze` on trusted values** (costs more than a small render); immutability
   comes from private fields.
8. **No formatter may touch the contents of `html` templates** (tests assert them byte for
   byte, the examples serve them). Biome leaves template literals alone: its embedded-snippet
   formatting covers CSS and GraphQL only and is off here. Keep it off, and don't run
   `deno fmt` over the repo: it rewrites `html`-tagged templates.
9. **No `console.*`** in `src/` (visibility goes through `onBlockedUrl`).
10. **U+2028 / U+2029 in source**: always write them as `\u` escapes. Some tools turn escapes
    into the literal characters, which are line terminators and break regex literals.

## Common Tasks

### Add a URL attribute

1. Add the lowercased name to `URL_ATTRIBUTES` in `src/scanner.ts` (also used by `attrs()`).
2. Add a golden case to `tests/scanner.test.ts` ("URL attributes") and to `URL_ATTRS` in
   `tests/invariance.test.ts`.
3. Update docs/design.md §3.4, API.md (`attrs`).

### Change a scanner rule

1. Read docs/design.md §3; locate the state in `Scanner.chunk()`, the slot rule in
   `Scanner.slot()` / `valueSlot()`, tag effects in `emitTag()` / `endTag()`.
2. Add golden tests (context or exact error substring), and a corpus template in
   `tests/invariance.test.ts` if a new context shape is involved. Check the fuzz alphabet
   (`PIECES`, `VECTORS` in `tests/_util.ts`) can spell the breakout, and that the vector is in
   the nesting test's sample: break the rule on purpose and see the suite fail.
3. Consider the neutrality scan (`new Scanner(strings, true)`): a rule that differs between
   HTML and foreign content must make the two scans disagree, not silently match. Consider
   `<noscript>` too: its content must be safe both as markup and as raw text up to the first
   `</noscript` (design §3.7). And tree-construction modes that ignore start tags (older
   `<select>` parsing, design §3.8): parse5 parses that way, newer browsers don't.
4. A fragment property that a nested fragment can break (neutral, noscript-safe, select-safe)
   is a flag on the trusted value, computed per template in `compute()` and propagated
   through `RenderState` in `kit.ts` and `join()`. A new flag gets a new `Symbol.for` key; a
   value from an older copy of the package must read as the refusing default.
5. Update docs/design.md (and §8 if it departs from earlier behavior).

### Change the value × context table

Edit `renderValue` / `renderTrusted` in `src/render.ts`, the table test in
`tests/render.test.ts`, and docs/design.md §4 plus the table in API.md.

## Before Making Changes

- [ ] Read docs/design.md for the rule you touch
- [ ] `pnpm run ci`: typecheck, Biome (`pnpm run format` first), and the suite on Node
      (includes parse5 invariance and round-trips)
- [ ] `pnpm run test:deno` too before a release (JSR ships the `.ts` source to Deno)
- [ ] `pnpm run bench` if touching `render.ts`, `kit.ts`, `trusted.ts`, `escape.ts`, `url.ts`
- [ ] Update README / API.md / docs/design.md for user-visible behavior

## Documentation Index

- [README.md](./README.md) — overview, safety lists, usage, porting from Svelte
- [API.md](./API.md) — full API reference
- [docs/design.md](./docs/design.md) — normative analysis and rendering rules, algorithms,
  changes from the original draft
- [example/README.md](./example/README.md) — the runnable examples and what each one shows
