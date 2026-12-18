/**
 * 03 · URL policy — what happens to a URL that came from outside.
 *
 * A URL attribute is the one place where an escaped value is still dangerous:
 * `href="javascript:alert(1)"` needs no angle bracket to run. So every URL slot goes
 * through a scheme allowlist before it is escaped.
 *
 * This example builds its own kit with `createHtml()` — one extra scheme, a custom
 * replacement for blocked URLs, and a hook that logs every block to the server console
 * (watch the terminal while the page renders). It then renders a table of sample URLs
 * next to what the policy made of each one, and adds your own via `?u=`.
 *
 *   node example/03-url-policy.ts
 *   node example/03-url-policy.ts --print
 */

import process from "node:process";
import { serve } from "@marianmeres/demino/node";
// In an app: import { createHtml, DEFAULT_URL_SCHEMES, ... } from "@marianmeres/safe-html";
import { createHtml, DEFAULT_URL_SCHEMES, join, type SafeHtml, styleText } from "../src/mod.ts";

/**
 * A kit is `html` + `attrs` + `url` + `srcset` bound to one URL policy. The default
 * exports are a kit with `DEFAULT_URL_SCHEMES` (http, https, mailto, tel) and
 * `about:invalid#blocked`; nothing stops an app from having several kits.
 */
const { html, url } = createHtml({
	urlSchemes: [...DEFAULT_URL_SCHEMES, "sms"],
	blockedUrl: "#blocked",
	// Called once per blocked URL. A real app logs it — a burst of these is somebody
	// probing you. It may throw, and the throw propagates; it never has to. `tag` and
	// `attribute` are filled in when the block happened at a slot in the markup; a bare
	// `url()` call has no markup around it, so they are undefined there.
	onBlockedUrl: ({ url, tag, attribute }) => {
		const where = tag ? `<${tag} ${attribute}>` : "url()";
		console.warn(`  ⚠ blocked at ${where}  ${JSON.stringify(url)}`);
	},
});

const SAMPLES = [
	"https://example.com/ok",
	"/relative/path",
	"?only-a-query",
	"#only-a-fragment",
	"mailto:hi@example.com",
	"tel:+421900000000",
	"sms:+421900000000",                        // allowed only because this kit added it
	"javascript:alert(1)",
	"jAvAsCrIpT:alert(1)",                      // the scheme is case-insensitive
	"java\tscript:alert(1)",                    // …and ignores embedded tabs/newlines
	"  \n javascript:alert(1)",                 // …and leading control characters
	"data:text/html,<script>alert(1)</script>",
	"vbscript:msgbox(1)",
	"//evil.example/takeover",                  // protocol-relative: RELATIVE, so allowed
];

/** A one-off opt-in: `schemes` *replaces* the kit's list for this single value. */
const DOT = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14'%3E%3Ccircle cx='7' cy='7' r='6' fill='%2316a34a'/%3E%3C/svg%3E";

const CSS = `
	body { font: 15px/1.5 ui-sans-serif, system-ui, sans-serif; max-width: 60rem;
		margin: 0 auto; padding: 2rem 1rem; color-scheme: light dark; }
	table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
	th, td { border-bottom: 1px solid #8884; padding: .4rem .5rem; text-align: left;
		vertical-align: top; font-size: .85rem; }
	code { font-size: .85em; word-break: break-all; }
	.blocked code { color: #b91c1c; }
	.own { background: #8881; }
`;

/**
 * One row. `url()` returns a vetted (not yet escaped) value: we show its string in one
 * cell and interpolate the value itself into the `href` of the next — vetting the URL
 * once, so `onBlockedUrl` also fires once.
 */
const Row = (raw: string, own = false) => {
	const vetted = url(raw);
	const blocked = String(vetted) === "#blocked";
	const cls = [own && "own", blocked && "blocked"].filter(Boolean).join(" ");
	return html`<tr class="${cls}">
		<td><code>${JSON.stringify(raw)}</code></td>
		<td><code>${String(vetted)}</code></td>
		<td><a href="${vetted}">link</a></td>
	</tr>`;
};

const page = (own: string) => html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>URL policy</title>
<style>${styleText(CSS)}</style>
</head>
<body>
	<h1>URL policy</h1>
	<p>This kit allows <code>${join([...DEFAULT_URL_SCHEMES, "sms"], ", ")}</code> and
		replaces anything else with <code>#blocked</code>. Every block is logged to the
		server's terminal — keep an eye on it.</p>

	<form>
		<label>Your URL: <input name="u" value="${own}" size="50" placeholder="try javascript:alert(1)"></label>
		<button>check</button>
	</form>

	<table>
		<thead><tr><th>as given</th><th>as rendered</th><th>live</th></tr></thead>
		<tbody>
			${own ? Row(own, true) : ""}
			${SAMPLES.map((u) => Row(u))}
		</tbody>
	</table>

	<h2>Opting a scheme in for one value</h2>
	<p>This bullet <img src="${url(DOT, { schemes: ["data"] })}" alt="" width="14" height="14">
		is a <code>data:</code> URI. The kit does not allow <code>data:</code>, but
		<code>url(value, { schemes: ["data"] })</code> replaces the list for that one call
		— an explicit, greppable exception rather than a hole in the policy.</p>

	<h2>What never reaches runtime</h2>
	<p>The positions below are rejected the first time their template renders, whatever
		the data. The server printed them on startup; see the terminal.</p>
</body>
</html>`;

/** Template-level rejections: they depend on the markup, never on the values. */
function showTemplateErrors() {
	console.log("Rejected at analysis time (no data involved):");
	const attempts: [string, () => SafeHtml][] = [
		["unquoted attribute", () => html`<a href=${"x"}>`],
		["event handler",      () => html`<button onclick="${"x"}">`],
		["static scheme",      () => html`<a href="javascript:go('${"x"}')">`],
		["two slots in a URL", () => html`<img src="${"a"}${"b"}">`],
		["slot in a comment",  () => html`<!-- ${"x"} -->`],
		["slot in a tag name", () => html`<${"div"}>`],
	];
	for (const [label, attempt] of attempts) {
		try {
			attempt();
			console.log(`  ✗ ${label}: NOT rejected (?!)`);
		} catch (e) {
			console.log(`  · ${label}: ${(e as Error).message.split("\n")[0]}`);
		}
	}
	console.log("");
}

showTemplateErrors();

if (process.argv.includes("--print")) {
	console.log(String(page("javascript:alert(1)")));
	process.exit(0);
}

await serve(
	(req) => {
		const own = new URL(req.url).searchParams.get("u") ?? "";
		console.log(`\n${req.method} ${new URL(req.url).pathname} — rendering`);
		return new Response(String(page(own)), {
			headers: { "content-type": "text/html; charset=utf-8" },
		});
	},
	{
		port: 8803,
		webSockets: false,
		onListen: ({ port }) => console.log(`03-url-policy  →  http://localhost:${port}/`),
	},
);
