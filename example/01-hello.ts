// deno-fmt-ignore-file
/**
 * 01 · Hello — the whole round trip in one file.
 *
 * One attacker-controlled value (`?q=`) lands in four different places: element text,
 * the `<title>`, a quoted attribute and an `href`. The template is analysed once, at
 * the first render, and each slot is escaped for the place it sits in.
 *
 * Nothing is sanitised and nothing is stripped — the value survives intact, it just
 * cannot change the structure of the document.
 *
 *   deno run --allow-net example/01-hello.ts
 *   deno run             example/01-hello.ts --print   # print the HTML, don't serve
 */

// In an app this is: import { html } from "@marianmeres/safe-html";
import { html } from "../src/mod.ts";

/** A payload that would be an XSS in a naive string-concatenating renderer. */
const PAYLOAD = `<img src=x onerror=alert(1)>`;

/**
 * A page is a plain function returning `html`. There is no component framework here:
 * composition is function calls, conditionals are `? :`, lists are `.map()`.
 *
 * Note where the slots sit — the same `${q}` is escaped differently in each:
 *
 *   <title>…</title>   RCDATA   — `&` and `<` escaped, no markup can open
 *   <h1>…</h1>         text     — escaped
 *   title="…"          attribute— escaped, quotes included
 *   href="…"           URL      — scheme-checked first, then escaped
 */
const page = (q: string) => html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hello, ${q}</title>
</head>
<body>
	<h1>Hello, ${q}</h1>

	<p>The same value is in this paragraph's <code>title</code> attribute
		<span title="${q}">(hover me)</span>, and in the link below.</p>

	<p><a href="${q}">A link whose href is the value</a> — a relative URL, so it is
		allowed; had it been <code>javascript:…</code> it would render as
		<code>about:invalid#blocked</code> (see 03-url-policy.ts).</p>

	<form>
		<label>Try your own: <input name="q" value="${q}" size="40"></label>
		<button>render</button>
	</form>

	<p><a href="/?q=${encodeURIComponent(PAYLOAD)}">Render the classic payload</a> —
		note the <code>encodeURIComponent</code>: escaping is contextual, but
		<em>URL component</em> encoding is still your job.</p>
</body>
</html>`;

// `String(…)` (or `.toString()`) turns the trusted value into the document.
if (Deno.args.includes("--print")) {
	console.log(String(page(PAYLOAD)));
	Deno.exit(0);
}

Deno.serve(
	{
		port: 8801,
		onListen: ({ port }) =>
			console.log(`01-hello  →  http://localhost:${port}/?q=${encodeURIComponent(PAYLOAD)}`),
	},
	(req) => {
		const q = new URL(req.url).searchParams.get("q") ?? "world";
		return new Response(String(page(q)), {
			// safe-html escapes for HTML, not for a guessed encoding: always say utf-8.
			headers: { "content-type": "text/html; charset=utf-8" },
		});
	},
);
