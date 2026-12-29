# Examples

Four runnable servers, each a single file (plus one client file), meant to be **read** as
much as run. They go from the smallest possible round trip to a server-rendered app that a
browser enhances in place.

Every one of them renders hostile data on purpose. Open View Source — or use `--print`,
which renders one page to stdout and exits — and compare the payload with the structure
around it.

They run on Node (24.12 or newer runs the `.ts` files as they are) and serve through
[demino](https://github.com/marianmeres/demino)'s Node adapter, a dev dependency, so run
`pnpm install` once first.

```sh
node example/01-hello.ts             # serve
node example/02-blog.ts --print      # just the bytes
PORT=8080 node example/01-hello.ts   # each has its own port (21300–21303); PORT overrides it
```

### [01-hello.ts](./01-hello.ts) · <http://localhost:21300/>

The whole round trip in one file. A single `?q=` value lands in four different slots —
element text, `<title>`, a quoted attribute and an `href` — and each is escaped for where
it sits. Start here.

```sh
node example/01-hello.ts
```

### [02-blog.ts](./02-blog.ts) · <http://localhost:21301/>

Composition, and a tour of the helpers. A layout function, small component functions,
`.map()` for lists, `? :` and `&&` for conditionals, two routes and a 404 — plus `attrs`,
`join`, `srcset`, `jsonScript` (JSON-LD) and `styleText`. One of the three posts is hostile
in every field it has.

```sh
node example/02-blog.ts
```

### [03-url-policy.ts](./03-url-policy.ts) · <http://localhost:21302/>

URLs that came from outside. Builds its own kit with `createHtml()` — one extra scheme, a
custom replacement for blocked URLs, and an `onBlockedUrl` hook that logs every block to
the terminal (watch it while the page renders). Renders a table of sample URLs next to what
the policy made of each, takes your own via `?u=`, and shows the one-off
`url(value, { schemes: [...] })` opt-in. On startup it also prints the template positions
that are rejected before any data exists at all.

```sh
node example/03-url-policy.ts
```

### [04-vanilla-enhance.ts](./04-vanilla-enhance.ts) · <http://localhost:21303/>

SSR **and** progressive enhancement, in two files:

```
04-vanilla-enhance.ts            04-vanilla-enhance.client.js
─────────────────────            ────────────────────────────
owns the data                    owns the interactions
renders every byte of the        adopts #app with vanilla's enhance()
  initial page with safe-html    never rebuilds the list — shows/hides and
answers plain <form> posts         mutates individual nodes
  (the no-JS path)               mints new rows from the one <template>,
serves a JSON API                  filling them with textContent
  (the enhanced path)            keeps the URL at what the server would render
```

[`@marianmeres/vanilla`](https://github.com/marianmeres/vanilla)'s
[`enhance()`](https://github.com/marianmeres/vanilla/blob/master/API.md#enhancetarget-mountfn) adopts an element that is
already in the document and wires behaviour onto it, rather than building a tree of its
own — which is exactly what a safe-html page hands it.

```sh
node example/04-vanilla-enhance.ts
```

Run it, then turn JavaScript off and reload: the same page still adds, toggles, removes and
filters, through form posts and links. Turn it back on and that same markup becomes an app
without a single node being re-created.

## Reading notes

- **The import.** The examples import from `../src/mod.ts` so they always exercise this
  working copy. In an application you would write
  `import { html } from "@marianmeres/safe-html";`.
- **Formatters.** `deno fmt` reformats the contents of `html`-tagged templates — which
  changes the bytes you serve — so in a project formatted with it, files whose markup matters
  start with `// deno-fmt-ignore-file`. Biome, which formats this repo, leaves template
  contents alone. See the [Notes](../README.md#notes) in the main README.
- **No event handlers in the markup.** `onclick="${…}"` is rejected by design; 04 shows the
  alternative: the server writes `data-on="click:toggle"`, which is data, and the client
  decides what `toggle` means.
- **Escaping is not sanitising.** Nothing here strips or rewrites your data. The hostile
  todo, title and tag arrive in the browser byte for byte — as text.
