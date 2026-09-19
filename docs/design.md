# Design

How `@marianmeres/safe-html` decides what is safe. This is the normative description of the
implemented behavior; [API.md](../API.md) documents the functions.

## 1. Model

An `html` tagged template returns a trusted `SafeHtml`. Every interpolated value (a _slot_) is
escaped for the place it appears. The place (the slot's _context_) is worked out from the
template's **static strings only**, once per call site, and cached by template object. Slot
positions that can never be made safe are rejected the first time the template renders,
whatever the data.

Two phases:

1. **Analysis** (`src/scanner.ts`): a small model of the HTML tokenizer runs over the static
   text and classifies every slot, or throws `HtmlTemplateError`. Depends on the template
   only.
2. **Rendering** (`src/render.ts`, `src/kit.ts`): each value is rendered under its slot's
   context (§4), or `HtmlValueError` is thrown. Depends on the value's _type or trusted kind_,
   never on the content of a string.

## 2. Trust model

- The static parts of a template are trusted: only code writes them, and `html` refuses
  anything that is not a genuine (frozen) template object.
- Interpolated values are untrusted unless they carry the package's brand: values made by
  `html`, `join`, `attrs`, `url`, `srcset`, `jsonScript`, `scriptText`, `styleText` or
  `unsafeRaw`.
- The brand is a `Symbol.for(…)` key. JSON and database rows can't carry symbols, so parsed
  or stored data can't pass as trusted. Code can forge a value, but code can call
  `unsafeRaw()` anyway. `Symbol.for` keeps values recognized across duplicate copies of the
  package in one process.
- Trusted values are immutable: state lives in private class fields behind getters.

**Guaranteed.** Given templates that pass analysis and no `unsafeRaw()`, no string value can:

- create an element, attribute, comment or declaration;
- close an element or attribute value that the template opened;
- inject script through an event-handler attribute (those slots are rejected);
- put a URL with a scheme outside the allowlist into a URL attribute (default: `http`,
  `https`, `mailto`, `tel`), including through `srcset` or `attrs()`;
- break out of `<script>`, `<style>`, `<title>`, `<textarea>` or `<noscript>` content;
- change how SVG/MathML content parses.

**Not guaranteed:**

- CSS injection inside `style="…"` or `styleText()`. A value can't break out, but it can
  restyle the page or load a `url(…)`. Build style values from validated tokens.
- Semantic misuse: `<meta http-equiv="refresh" content="${x}">`, `<base href>` pointing at a
  hostile `https:` host, open redirects, and `//host` protocol-relative URLs (relative, so
  allowed).
- Attributes that other code later treats as URLs or code: `data-src`, `data-href`, and
  client-side frameworks that evaluate attributes or text (Alpine `x-*`, htmx `hx-on*`,
  Vue/Angular template syntax in server-rendered markup). Don't interpolate data there.
- DOM clobbering through data-controlled `id` or `name` values.
- A slot inside a JavaScript string literal in a `<script>`. The scanner does not parse
  JavaScript; `jsonScript()` output must be used as a whole JS expression.
- URL component encoding: `href="/search?q=${q}"` is HTML-escaped, not
  `encodeURIComponent`-ed. That is the caller's job.
- Anything passed through `unsafeRaw()`.
- Character encoding. Serve `content-type: text/html; charset=utf-8` and emit
  `<meta charset="utf-8">`.

## 3. Analysis

The scan starts in text. A slot takes the context of the scanner state at that boundary; the
scan then continues from the same state, because §4 guarantees no value can change it.

### 3.1 States → contexts

| Scanner state at the slot                                   | Example                                | Context              |
| ----------------------------------------------------------- | -------------------------------------- | -------------------- |
| Text content                                                | `<p>${…}</p>`                          | `text`               |
| `<title>`, `<textarea>` content (RCDATA)                    | `<title>${…}</title>`                  | `rcdata`             |
| In a start tag where an attribute may begin                 | `<div ${…}>`, `<a href="x"${…}>`       | `attr-list`          |
| Just after `<` or `</`, or in a tag name                    | `<${…}>`, `<h${…}>`                    | error                |
| In an attribute name, or right after one with no whitespace | `<div data-${…}="1">`, `<input a${…}>` | error                |
| After `=`, or in an unquoted value                          | `<a href=${…}>`, `<a href=x${…}>`      | error                |
| In a `"…"` or `'…'` value                                   | `<p title="${…}">`                     | per attribute (§3.3) |
| `<script>` raw text                                         | `<script>${…}</script>`                | `script`             |
| `<style>` raw text                                          | `<style>${…}</style>`                  | `style`              |
| `<noscript>` content                                        | `<noscript>${…}</noscript>`            | as outside (§3.7)    |
| `iframe`, `noembed`, `noframes`, `xmp`, `plaintext` content | `<iframe>${…}</iframe>`                | error                |
| Comment, doctype, `<!…>`, `<?…>`, `</ …>`                   | `<!-- ${…} -->`                        | error                |
| Inside an end tag                                           | `</div ${…}>`                          | error                |
| Right after `/` in a tag                                    | `<br/${…}>`                            | error                |

Tokenizer details:

- Tag and attribute names match case-insensitively and are stored lowercased.
- `<script>`, `<style>`, `<title>`, `<textarea>` and the unsupported raw-text elements are
  scanned to their end tag (`</name` followed by whitespace, `/` or `>`, case-insensitive),
  including after `<script/>` (the self-closing flag is ignored on non-void elements).
  `<noscript>` content is scanned as markup (§3.7). Inside `<select>`, some start tags are
  refused (§3.8).
- A comment runs from `<!--` to `-->` or `--!>`; `<!-->` and `<!--->` are complete comments.
  `<!doctype …>`, other `<!…>`, `<?…>` and `</` + non-letter run to the next `>`.
- `<![CDATA[` anywhere is an error.
- A `<` followed by anything but a letter, `/`, `!` or `?` is text.
- After an `attr-list` slot, the next static chunk must be empty (another slot follows) or
  start with whitespace, `>` or `/`, and its first non-whitespace character must not be `=`.
  Otherwise whether the static text binds to a preceding attribute would depend on what the
  slot rendered.
- `attr-list` slots are refused on SVG `<animate>` and `<set>` (see §3.6).

### 3.2 Raw text boundaries

A value inserted into raw text must not be able to complete `</script`, `</style`,
`</title`, `</textarea` or `<!--` together with the static text around it:

- **Before a slot**: the static text in a raw-text or RCDATA element must not end with a
  non-empty prefix of the element's closing sequence (`<`, `</`, `</s`, … `</script`) or, in
  `<script>`, of `<!--` (`<`, `<!`, `<!-`). Error: "add a space". So `if (a <${x})` is refused,
  `if (a < ${x})` is fine.
- **After a slot**: `scriptText()` and `styleText()` output never ends with such a prefix
  (§5.3, §5.4); `jsonScript()` output contains no `<`; RCDATA values are escaped.
- **Static `<!--` inside `<script>` is an error.** It enters the tokenizer's script-data
  escaped states, where `<script>` inside can make the real end tag not end the element. The
  scanner does not model those states.

### 3.3 Quoted attribute values

By lowercased tag and attribute name:

1. `on*` (event handlers): error. Write handlers literally, or use `scriptText()` in a
   `<script>`.
2. `srcdoc`: error (HTML inside an attribute).
3. `ping`: error (a URL list; not modeled).
4. `to`, `from`, `by`, `values`, `attributename` on SVG `<animate>` / `<set>`: error (§3.6).
5. `srcset`, `imagesrcset`: context `srcset`. The slot must be the whole value (whitespace
   around it only).
6. URL attributes: §3.4.
7. Everything else, `style` included: `attr-value`.

### 3.4 URL attributes

`href`, `src`, `action`, `formaction`, `poster`, `cite`, `background`, `longdesc`,
`manifest`, `codebase`, `icon`, `xlink:href`, and `data` on `<object>`.

Only the **first** slot in a URL value decides; later slots in the same value are
`attr-value`, because the first one settled the scheme. For the first slot, let **P** be the
static text of the value before it, with tab/LF/CR removed and leading C0 controls and space
stripped (what the URL parser ignores).

- **P is empty** → context `url` (the value goes through the policy). The static text after
  the slot (tab/LF/CR removed), up to the closing quote or the next slot, must be either
  whitespace to the closing quote, or start with `/`, `?` or `#`. So `href="${u}"`,
  `src="${cdn}/img/${name}.png"` and `href="${base}?q=${q}"` work, while `href="${a}${b}"`,
  `href="${a}:x"` and `href="${a}x"` are errors: in those, each piece could pass the policy
  while the joined value is `javascript:…`. After a vetted value, a `/`, `?` or `#` can't
  change its scheme.
- **P settles the scheme** → context `attr-value` (escaping only). Let Q be P up to its
  first `&` (a character reference could decode to scheme characters). P settles the scheme
  when Q's first character is not an ASCII letter (relative: `/`, `./`, `#`, `?`, `//`), or Q
  contains a character outside `[A-Za-z0-9+.-]`. If that character is `:`, Q wrote a
  **static scheme**, which must be in the kit's allowlist: checked at render, an
  `HtmlTemplateError` otherwise. So `href="mailto:${a}"` works, while
  `href="javascript:go('${id}')"` and (with the default kit) `src="data:image/png;base64,${b}"`
  are errors. For the latter, build the whole URL and pass `url(value, { schemes: ["data"] })`.
- **Otherwise** (Q is empty or could still grow into a scheme: `href="java${x}"`,
  `href="http${s}://x"`, `href="&#x6a;ava${x}"`) → error: ambiguous scheme.

### 3.5 End of template

After the last static chunk the scanner must be back in text: outside any tag, comment,
declaration, raw text, RCDATA, `<noscript>`, `<select>`, and outside `<svg>`/`<math>`.
Unclosed normal elements are fine. A stray `</svg>` or `</math>` is an error.

This makes a `SafeHtml` fragment safe to drop into another template's `text` slot: it starts
and ends in text and every value inside was rendered for its own context.

### 3.6 SVG and MathML (foreign content)

Inside `<svg>` and `<math>` the HTML parser does not switch the tokenizer for `<script>`,
`<style>`, `<title>` or `<textarea>`: their content is markup. Treating them as raw text, as
in HTML, would let `styleText("<img src=x onerror=…>")` inside an SVG `<style>` create an
element, and would classify `<svg><title><a href="${u}">` as text (no URL policy). So:

- The scanner tracks open `<svg>`/`<math>` elements (a stack; an end tag pops to the nearest
  element of that name). `<svg/>` has no content.
- In foreign content no tag switches the tokenizer. A slot in the content of `<script>` or
  `<style>` there is an error; their static content is scanned as markup.
- HTML elements that end foreign content (`<p>`, `<div>`, `<img>`, `<b>`, `<br>`, `<table>`,
  `<font>`, … and `</p>`, `</br>`) are errors: close the `<svg>`/`<math>` first.
- Integration points (SVG `foreignObject`, `desc`, `title`; MathML `mi`, `mo`, `mn`, `ms`,
  `mtext`, `annotation-xml`) may contain text, comments and slots only; a start tag inside is
  an error. Slots in SVG integration points are HTML text; in MathML ones they are foreign
  text.
- SVG `<animate>`/`<set>` can set another attribute (such as `href`) to any value, so slots
  in their `to`, `from`, `by`, `values`, `attributeName` and `attr-list` slots are errors.
- `text` slots in foreign content (outside SVG integration points) accept an `html`
  fragment only if it is **neutral**.

**Neutrality.** Every template is scanned twice: once starting in HTML, once starting inside
a generic foreign element (no integration points, a stray `</svg>` is an error). The
template is neutral if both scans succeed and agree on every slot (same context, tag,
attribute and static scheme; `rcdata` in HTML may be `text` in foreign content, since
`rcdata` accepts a subset of `text` and renders it identically). A rendered fragment is
neutral if its template is and every fragment rendered into its text slots is. `<circle
r="${r}"/>`, `<g>…</g>`, `<title>${t}</title>` and static `<style>` are neutral; `<p>`,
`<style>${styleText(…)}</style>` and `<textarea><a href="${u}"></textarea>` are not.

### 3.7 `<noscript>`

`<noscript>` parses two ways. With scripting enabled (every browser, by default) its content
is raw text up to the first `</noscript` (followed by whitespace, `/` or `>`,
case-insensitive). With scripting disabled it is ordinary markup. A template must be safe
under both, so:

- The content is scanned as markup, and slots get the contexts they would get outside.
- The first `</noscript` after the start tag must be the element's end tag in the markup
  reading too: reached in text, outside any tag, comment, raw text or RCDATA, and outside
  `<svg>`/`<math>`. A `</noscript` in an attribute value, comment, `<textarea>` or static
  script is an error, with or without slots.
- `script` and `style` slots are errors: `scriptText()` and `styleText()` may emit
  `</noscript`, which would end the element in the raw-text reading.
- Static text before a slot must not end with a non-empty prefix of `</noscript` (§3.2):
  `title="a <${x}"` is refused inside it.
- `<noscript>` inside `<noscript>` is an error. Inside SVG/MathML, `<noscript>` is an ordinary
  foreign element and none of this applies.

Every other value renders without a `<`, so in the raw-text reading everything up to the real
end tag stays text, and in the markup reading the usual rules hold.

**Fragments.** An `html` fragment in a `text` slot inside `<noscript>` must be
**noscript-safe**: its template has no `script` or `style` slot, contains no `</noscript`, and
has no chunk ending with a prefix of it before a slot; and every fragment rendered into its text
slots is noscript-safe (as for neutrality, §3.6). `join()` propagates the property. A fragment
can't end with such a prefix, since it ends in text (§3.5).

The two readings also build different trees: with scripting enabled, `<noscript>` holds one
text node. That is the template's static choice, not something a value can change.

### 3.8 `<select>`

Older parsers (and parse5) parse `<select>` content in the "in select" insertion mode, which
ignores most start tags. An ignored `<title>` or `<style>` does not switch the tokenizer, so
its content is markup there: `<select><title><script>${x}</script></title></select>` runs
`x`, and `styleText()` inside `<select><style>` can create elements. Newer parsers switch the
tokenizer as usual. A template must be safe under both, so inside `<select>` (HTML mode,
until the first `</select>`) these start tags are errors: `title`, `style`, `xmp`, `iframe`,
`noembed`, `noframes`, `noscript`, `plaintext`, `svg`, `math`, and `template` (processed
there, but a `</select>` inside it is ignored, so the scanner would leave the `<select>` too
early). `<script>`, `<textarea>`, `<option>`, `<optgroup>` and other elements parse the same
in both.

**Fragments.** An `html` fragment in a `text` slot inside `<select>` must be **select-safe**:
its template has none of these start tags (anywhere, in HTML mode), and every fragment
rendered into its text slots is select-safe. `join()` propagates the property.

### 3.9 Strictness

Anything the scanner does not model is an error, never a guess. Analysis errors depend on the
template only, so a test that renders every template once surfaces them all. Relaxing a rule
later is a minor release; tightening one breaks templates.

### 3.10 Excerpts

`HtmlTemplateError.excerpt` is the static text with slots shown as `${…}`, the failing slot
as `${⟨here⟩}` (or `⟨here⟩` at an offset for errors in static text), whitespace collapsed,
trimmed to about 90 characters. It never contains a value.

## 4. Rendering: value × context

✗ = `HtmlValueError` (slot index, context and received type/kind; never the value). E =
§5.1 escape. P = §5.2 policy.

| Value                                   | text      | rcdata   | attr-list | attr-value | url      | srcset   | script   | style    |
| --------------------------------------- | --------- | -------- | --------- | ---------- | -------- | -------- | -------- | -------- |
| `string`                                | E         | E        | ✗         | E          | P, E     | ✗        | ✗        | ✗        |
| `number`, `bigint`                      | `String`  | same     | ✗         | `String`   | P, E     | ✗        | ✗        | ✗        |
| `null`, `undefined`, `false`, `true`    | `""`      | `""`     | `""`      | `""`       | `""`     | `""`     | `""`     | `""`     |
| array                                   | items     | items    | items     | ✗          | ✗        | ✗        | ✗        | ✗        |
| `html` (`html`, `join`)                 | verbatim¹ | ✗        | ✗         | ✗          | ✗        | ✗        | ✗        | ✗        |
| `attrs`                                 | ✗         | ✗        | verbatim  | ✗          | ✗        | ✗        | ✗        | ✗        |
| `url`                                   | E         | E        | ✗         | E          | E (no P) | ✗        | ✗        | ✗        |
| `srcset`                                | ✗         | ✗        | ✗         | E          | ✗        | E        | ✗        | ✗        |
| `json`, `js`                            | ✗         | ✗        | ✗         | ✗          | ✗        | ✗        | verbatim | ✗        |
| `css`                                   | ✗         | ✗        | ✗         | ✗          | ✗        | ✗        | ✗        | verbatim |
| `unsafe`                                | verbatim  | verbatim | verbatim  | verbatim   | verbatim | verbatim | verbatim | verbatim |
| object, function, symbol, date, promise | ✗         | ✗        | ✗         | ✗          | ✗        | ✗        | ✗        | ✗        |

¹ In SVG/MathML text slots only neutral fragments (§3.6); in `<noscript>` text slots only
noscript-safe ones (§3.7); in `<select>` text slots only select-safe ones (§3.8).

- **Booleans render nothing, `true` included** (as in JSX), so ``${cond && html`…`}`` works.
  Numbers render, so ``${count && html`…`}`` prints `0` when the count is zero: write
  `count > 0 && …`.
- **`script` and `style` accept only their serializers**, not even numbers: data goes into a
  script through `jsonScript`.
- **An `html` fragment in an attribute value is an error**, not escaped: escaping would
  silently change what trusted markup means.
- **`html` in `rcdata` is an error**: `<title>` and `<textarea>` hold text, and trusted
  markup containing `</title>` would end the element.
- **`url` and `srcset` values are vetted, not escaped**: they are escaped wherever rendered
  (`srcset` is also accepted in plain attribute values, e.g. a lazy loader's
  `data-srcset`).
- **Arrays** render item by item under the slot's rules; nesting deeper than 100 is an error
  (a cycle).
- **Promises and thenables** get a dedicated message: await before rendering.

## 5. Algorithms

### 5.1 HTML escaping

`&` → `&amp;`, `<` → `&lt;`, `>` → `&gt;`, `"` → `&quot;`, `'` → `&#39;`. Correct in text,
RCDATA and both quoted attribute forms (not in unquoted values, which are analysis errors).
Strings with none of these are returned unchanged.

Quotes are escaped in text and RCDATA too, where only `&` and `<` are needed. It costs a few
bytes (and differs from Svelte's output) but is a second line of defense: should a parser ever
read a text slot as part of a quoted attribute value, in disagreement with the scanner's model,
the value still can't close it.

### 5.2 URL policy

1. Detect the scheme as the URL parser would: skip leading C0 controls and space, ignore
   tab/LF/CR anywhere, then `[A-Za-z][A-Za-z0-9+.-]*` followed by `:`. Anything else ends the
   scheme: the URL is relative.
2. Relative, or a lowercased scheme in the allowlist → allowed: the **original** string.
3. Otherwise → blocked: `onBlockedUrl({ url, tag?, attribute? })` is called, and the kit's
   `blockedUrl` (default `about:invalid#blocked`) is used instead (a blocked `srcset`
   candidate is dropped).

Values are escaped after the policy, so entity tricks (`jav&#x09;ascript:`) reach the
browser as literal `&`, `#`, `x`, which is not a scheme.

### 5.3 `jsonScript(value, space?)`

`JSON.stringify(value, null, space)`, then `<` → `\u003c`, `>` → `\u003e`,
`&` → `\u0026`, U+2028 → `\u2028`, U+2029 → `\u2029`. Valid JSON decoding to
the same value, and a valid JS expression; contains no `<`, so no `</script` or `<!--`. `HtmlValueError` if there is no JSON
representation; `JSON.stringify`'s own errors (cycles, BigInt) propagate.

### 5.4 `scriptText(source)`

Every case-insensitive `</script` → `<\/script`; every `<!--` → `\x3C!--` (not `<\!--`: `\!`
is a SyntaxError in a `u`/`v` regex); and a `<` that ends the source, alone or followed by a
proper prefix of `/script` or `!--`, → `\x3C`. The first two keep the meaning inside JS
strings, template literals and regexes (and `</script` is invalid elsewhere). The third only
affects sources that end mid-token, which a whole script never does.

### 5.5 `styleText(source)`

Every case-insensitive `</style` → `<\/style`, and a `<` that ends the source, alone or
followed by a proper prefix of `/style`, → `\00003C`. Other `<` are kept (media-query ranges
use them). Prevents breakout, not CSS injection.

### 5.6 `srcset(candidates)`

Each URL goes through the policy unless it is a `SafeUrl`; blocked and empty candidates are
dropped. ASCII whitespace in a URL and leading/trailing commas are percent-encoded (the only
things that break `srcset` parsing). Descriptors must match `/^\d+(\.\d+)?x$|^\d+w$/`, else
`HtmlValueError` (checked even when the URL is blocked). Output: `url descriptor, …`,
unescaped; escaped where rendered.

## 6. Errors: "data can't make a render throw"

| Error               | When                                                                            | Depends on                          |
| ------------------- | ------------------------------------------------------------------------------- | ----------------------------------- |
| `HtmlTemplateError` | not a template object, invalid escape, any §3 error, a disallowed static scheme | the template (and kit config)       |
| `HtmlValueError`    | ✗ cells in §4, `jsonScript` of `undefined`, nested arrays > 100                 | the value's type, kind or structure |
| `HtmlValueError`    | invalid attribute **name** in `attrs()`, invalid `srcset` **descriptor**        | content expected to come from code  |
| (none)              | blocked URLs, `</script` in `scriptText`, odd characters anywhere               | content: handled, never thrown      |

`onBlockedUrl` may throw; that propagates (it is the caller's choice).

## 7. Performance

Analysis is O(static text), twice per call site (HTML and foreign scans), cached in a
`WeakMap` keyed by the template object; a cache hit is one lookup. Rendering is one pass
with string concatenation (ropes, so nesting does not copy quadratically). See
`bench/render.bench.ts` and the README for numbers.

## 8. Changes from the original draft

The first draft of this design was revised during implementation:

1. **SVG/MathML are modeled** (§3.6). The draft scanned them as HTML and called that
   "stricter than necessary for `<script>`/`<style>` inside SVG". It is the opposite: their
   content is markup there, so `styleText()` could create elements, and SVG `<title>` was
   misread as RCDATA.
2. **Raw-text boundaries** (§3.2). The draft's `scriptText` only rewrote `</script` inside
   its own output, so `a <${scriptText("/script>…")}` or a value ending in `</scr` followed
   by static `ipt>` could close the element. Static `<!--` in scripts is now refused.
3. **Static schemes are checked** (§3.4). `href="javascript:go('${id}')"` was accepted as
   "prefix settles the scheme". Character references in the prefix are now handled
   (`href="&#x6a;ava${x}"` was accepted).
4. **URL slots may continue with `/`, `?`, `#`** (§3.4), which is provably safe and makes
   `src="${cdn}/x.png"` work. The draft required the slot to be the whole value.
5. **`rcdata` is its own context** that refuses `html` fragments (§4).
6. **`attr-list` can't be followed by `=`** (§3.1), and `ping` is refused in `attrs()` as in
   templates. `data` is URL-checked in `attrs()` (it can't know the tag).
7. **SVG animation attributes** are refused (§3.3).
8. **`SafeSrcset` stores the unescaped value** (like `SafeUrl`) and is escaped where
   rendered; it is also accepted in plain attribute values.
9. **`join()` skips `null`, `undefined` and booleans**, so conditional items leave no stray
   separator.
10. **Immutability without `Object.freeze`** (private fields): freezing cost more than the
    rest of a small render.
11. **Tests** use a seeded generator instead of `fast-check` (one dev dependency, `parse5`,
    and deterministic runs), plus value round-trips through `parse5`.

Changes after the first release:

12. **`<noscript>` content is modeled** (§3.7), after a port hit it with a localized
    fallback button. It was an unsupported raw-text element: no slots, content scanned as raw
    text only. That also accepted a static `</noscript` in an attribute value or comment inside
    it, where the two readings disagree; that is now an error. The invariance tests parse
    every template with scripting enabled and disabled.
13. **`<select>` is modeled** (§3.8). Earlier versions accepted `<title>`, `<style>` and
    `<svg>` inside it, where older parsers ignore the tag and parse its content as markup:
    `<select><title><script>${x}</script></title></select>` ran `x`. Those tags are now
    errors inside `<select>`, and a template must close its `<select>`.
