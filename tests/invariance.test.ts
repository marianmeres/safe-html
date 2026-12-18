/**
 * The core property: given templates that pass analysis and no unsafeRaw(), no string value
 * changes the document's structure. Checked against parse5, a spec-compliant HTML parser.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse, parseFragment } from "parse5";
import {
	attrs,
	HtmlValueError,
	html,
	join,
	jsonScript,
	type Renderable,
	type SafeHtml,
	scriptText,
	srcset,
	styleText,
	unsafeRaw,
} from "../src/mod.ts";
import { DEFAULT_URL_SCHEMES, LEADING_C0_SPACE, urlScheme } from "../src/url.ts";
import { adversarial, prng, VECTORS } from "./_util.ts";

interface PNode {
	nodeName: string;
	tagName?: string;
	namespaceURI?: string;
	attrs?: { name: string; value: string; prefix?: string }[];
	childNodes?: PNode[];
	content?: PNode;
	value?: string;
}

const NS: Record<string, string> = {
	"http://www.w3.org/1999/xhtml": "",
	"http://www.w3.org/2000/svg": "svg:",
	"http://www.w3.org/1998/Math/MathML": "math:",
};

/** Elements, namespaces, attribute names and comments; text is ignored. */
function shape(node: PNode): string {
	if (node.nodeName === "#text") return "";
	if (node.nodeName === "#comment") return "#comment";
	if (node.nodeName === "#documentType") return "#doctype";
	const kids = [...(node.childNodes ?? []), ...(node.content?.childNodes ?? [])]
		.map(shape)
		.filter(Boolean)
		.join(",");
	if (!node.tagName) return `(${kids})`;
	const names = (node.attrs ?? [])
		.map((a) => (a.prefix ? a.prefix + ":" : "") + a.name)
		.sort();
	return `${NS[node.namespaceURI ?? ""] ?? "?"}${node.tagName}[${names}](${kids})`;
}

function* elements(node: PNode): Generator<PNode> {
	if (node.tagName) yield node;
	for (const c of [...(node.childNodes ?? []), ...(node.content?.childNodes ?? [])]) {
		yield* elements(c);
	}
}

const URL_ATTRS = new Set([
	"href",
	"src",
	"action",
	"formaction",
	"poster",
	"cite",
	"background",
	"longdesc",
	"manifest",
	"codebase",
	"icon",
]);

function urlAllowed(u: string): boolean {
	const scheme = urlScheme(u);
	return (
		scheme === null ||
		DEFAULT_URL_SCHEMES.includes(scheme) ||
		u.replace(LEADING_C0_SPACE, "").startsWith("about:invalid#blocked")
	);
}

/** URLs of a srcset value, per the HTML srcset parsing algorithm (descriptors skipped). */
function srcsetUrls(v: string): string[] {
	const out: string[] = [];
	let i = 0;
	while (i < v.length) {
		while (i < v.length && /[\t\n\f\r ,]/.test(v[i])) i++;
		if (i >= v.length) break;
		let j = i;
		while (j < v.length && !/[\t\n\f\r ]/.test(v[j])) j++;
		let u = v.slice(i, j);
		i = j;
		if (u.endsWith(",")) u = u.replace(/,+$/, "");
		else {
			let depth = 0;
			while (i < v.length && !(v[i] === "," && depth === 0)) {
				if (v[i] === "(") depth++;
				if (v[i] === ")") depth = Math.max(0, depth - 1);
				i++;
			}
		}
		out.push(u);
	}
	return out;
}

function violations(root: PNode): string[] {
	const out: string[] = [];
	for (const el of elements(root)) {
		for (const a of el.attrs ?? []) {
			if (/^on/i.test(a.name))
				out.push(`event handler ${a.name} on <${el.tagName}>`);
			if (URL_ATTRS.has(a.name) && !urlAllowed(a.value)) {
				out.push(`URL ${a.name} on <${el.tagName}>`);
			}
			if (a.name === "srcset" || a.name === "imagesrcset") {
				for (const u of srcsetUrls(a.value)) {
					if (!urlAllowed(u)) out.push(`srcset URL on <${el.tagName}>`);
				}
			}
		}
	}
	return out;
}

interface Tpl {
	name: string;
	doc?: boolean;
	render(s: string, inner?: Renderable): SafeHtml;
}

const li = (v: string) => html`<li title="${v}">${v}</li>`;

const CORPUS: Tpl[] = [
	{ name: "text", render: (s, i = "") => html`<p class="c">${s}</p><div>${i}</div>` },
	{
		name: "attr-value",
		render: (s, i = "") =>
			html`<p title="${s}" data-x='${s}' class="a ${s} b">${i}</p>`,
	},
	{
		name: "url",
		render: (s, i = "") =>
			html`<a href="${s}">x</a><img src="${s}"><a href="/p/${s}?q=${s}#${s}">y</a><a href="${s}/x">z</a><form action=" ${s} "></form>${i}`,
	},
	{
		name: "url-prefix",
		render: (s, i = "") =>
			html`<a href="mailto:${s}">m</a><a href="https://x.test/${s}">h</a><a href="?q=${s}">q</a>${i}`,
	},
	{
		name: "rcdata",
		render: (s, i = "") => html`<title>t${s}</title><textarea>a${s}</textarea>${i}`,
	},
	{
		name: "script-json",
		render: (s, i = "") =>
			html`<script type="application/json">${jsonScript(s)}</script><script>var a = ${jsonScript({ s })};</script>${i}`,
	},
	{
		name: "script-text",
		render: (s, i = "") =>
			html`<script>${scriptText(s)}</script><script>x ${scriptText(s)}/script>--></script>${i}`,
	},
	{
		name: "style",
		render: (s, i = "") =>
			html`<style>a{}${styleText(s)}</style><style>${styleText(s)}/style></style>${i}`,
	},
	{
		name: "attrs",
		render: (s, i = "") =>
			html`<div ${attrs({ title: s, href: s, "data-x": s, class: s, hidden: true })}>${i}</div>`,
	},
	{
		name: "srcset",
		render: (s, i = "") =>
			html`<img srcset="${srcset([{ url: s, descriptor: "2x" }, { url: "/b.png" }])}"><img srcset=" ${srcset([{ url: s }])} ">${i}`,
	},
	{
		name: "svg",
		render: (s, i = "") =>
			html`<svg viewBox="0 0 ${s} 1"><title>${s}</title><text>${s}</text><a href="${s}"><path d="${s}"/></a>${i}</svg>`,
	},
	{
		name: "math",
		render: (s, i = "") =>
			html`<math><mi>${s}</mi><mtext title="${s}">${i}</mtext></math>`,
	},
	{
		// with scripting enabled <noscript> is raw text, with it disabled markup: both readings
		// are checked (see SCRIPTING)
		name: "noscript",
		render: (s, i = "") =>
			html`<noscript><button type="submit" class="${s}" ${attrs({ title: s })}>${s}</button><a href="${s}">${s}</a><a href="/i/${s}?l=${s}">${s}</a><textarea>${s}</textarea>${i}</noscript><p>${s}</p>`,
	},
	{
		// parse5 parses <select> as older browsers do: most start tags inside it are ignored
		name: "select",
		render: (s, i = "") =>
			html`<select name="${s}" ${attrs({ title: s })}><option value="${s}" ${attrs({ selected: true })}>${s}</option><optgroup label="${s}"><option>${s}</option></optgroup>${i}</select><p>${s}</p>`,
	},
	{ name: "nested", render: (s, i = "") => html`<ul>${[s, s].map(li)}</ul>${i}` },
	{
		name: "join",
		render: (s, i = "") => html`<p>${join([s, html`<b>${s}</b>`, i], s)}</p>`,
	},
	{
		name: "document",
		doc: true,
		render: (s, i = "") =>
			html`<!doctype html>
<html lang="${s}">
<head>
	<meta charset="utf-8">
	<title>${s}</title>
	<script type="application/ld+json">${jsonScript({ s })}</script>
	<style>${styleText(s)}</style>
	<noscript><link rel="stylesheet" href="/css/${s}.css"><style>.js{display:none}</style></noscript>
</head>
<body>
	<h1 class="${s}">${s}</h1>
	<a href="${s}">${s}</a>
	<noscript><p class="${s}">${s}</p></noscript>
	${i}
</body>
</html>`,
	},
];

/** Both parser readings: `<noscript>` is raw text with scripting enabled, markup without. */
const SCRIPTING = [true, false];

function tree(t: Tpl, out: SafeHtml, scriptingEnabled = true): PNode {
	const o = { scriptingEnabled };
	return (t.doc
		? parse(String(out), o)
		: parseFragment(String(out), o)) as unknown as PNode;
}

function check(t: Tpl, s: string, inner?: [Renderable, Renderable]) {
	const refOut = t.render("x", inner?.[0]);
	const advOut = t.render(s, inner?.[1]);
	for (const scripting of SCRIPTING) {
		const ref = tree(t, refOut, scripting);
		const adv = tree(t, advOut, scripting);
		const label = `${t.name} with ${JSON.stringify(s)} (scripting ${scripting ? "on" : "off"})`;
		assert.deepStrictEqual(shape(adv), shape(ref), label);
		assert.deepStrictEqual(violations(adv), [], label);
	}
}

const rnd = prng(0x5afe);
const FUZZ = Array.from({ length: 150 }, () => adversarial(rnd));

test("invariance: every corpus template, fixed vectors and fuzz", () => {
	for (const t of CORPUS) {
		for (const scripting of SCRIPTING) {
			assert.deepStrictEqual(
				violations(tree(t, t.render("x"), scripting)),
				[],
				t.name,
			);
		}
		for (const s of [...VECTORS, ...FUZZ]) check(t, s);
	}
});

test("neutrality: fragments nested into every other template's text slot", () => {
	const sample = [...VECTORS.slice(0, 22), ...FUZZ.slice(0, 20)];
	let nested = 0;
	let refused = 0;
	for (const outer of CORPUS) {
		for (const inner of CORPUS) {
			if (inner.doc) continue;
			let ok = true;
			try {
				outer.render("x", inner.render("x"));
			} catch (e) {
				// refused because of the fragment's markup, never because of data
				assert.ok(e instanceof HtmlValueError, `${outer.name} ← ${inner.name}`);
				ok = false;
				refused++;
			}
			for (const s of sample) {
				if (!ok) {
					assert.throws(() => outer.render(s, inner.render(s)), HtmlValueError);
					continue;
				}
				check(outer, s, [inner.render("x"), inner.render(s)]);
				nested++;
			}
		}
	}
	assert.ok(nested > 0 && refused > 0);
});

// ---- round-trips: the parsed content is exactly the value ------------------------------

const lf = (s: string) => s.replace(/\r\n?/g, "\n");
const nulToFffd = (s: string) => s.replace(/\0/g, "\uFFFD");

function only(f: PNode, tag: string): PNode {
	const el = [...elements(f)].find((e) => e.tagName === tag);
	assert.ok(el, tag);
	return el;
}
const textOf = (el: PNode) => (el.childNodes ?? []).map((n) => n.value ?? "").join("");

test("round-trip: text, attribute value, RCDATA, raw text", () => {
	for (const s of [...VECTORS, ...FUZZ]) {
		const label = JSON.stringify(s);
		const f = parseFragment(
			String(
				html`<p title="${s}">${s}</p><textarea>a${s}</textarea><title>${s}</title>`,
			),
		) as unknown as PNode;
		// NUL in body text is dropped by the parser; elsewhere it becomes U+FFFD
		assert.deepStrictEqual(textOf(only(f, "p")), lf(s).replace(/\0/g, ""), label);
		assert.deepStrictEqual(only(f, "p").attrs?.[0].value, nulToFffd(lf(s)), label);
		assert.deepStrictEqual(
			textOf(only(f, "textarea")),
			"a" + nulToFffd(lf(s)),
			label,
		);
		assert.deepStrictEqual(textOf(only(f, "title")), nulToFffd(lf(s)), label);

		const j = parseFragment(
			String(html`<script type="application/json">${jsonScript({ s })}</script>`),
		) as unknown as PNode;
		assert.deepStrictEqual(JSON.parse(textOf(only(j, "script"))), { s }, label);

		const js = String(scriptText(s));
		const k = parseFragment(
			String(
				html`<script>${scriptText(s)}</script><script>x ${scriptText(s)}/script>--></script>`,
			),
		) as unknown as PNode;
		const scripts = [...elements(k)].filter((e) => e.tagName === "script");
		assert.deepStrictEqual(scripts.length, 2, label);
		assert.deepStrictEqual(textOf(scripts[0]), nulToFffd(lf(js)), label);
		assert.deepStrictEqual(
			textOf(scripts[1]),
			nulToFffd(lf(`x ${js}/script>-->`)),
			label,
		);

		const css = String(styleText(s));
		const st = parseFragment(
			String(
				html`<style>${styleText(s)}</style><style>${styleText(s)}/style></style>`,
			),
		) as unknown as PNode;
		const styles = [...elements(st)].filter((e) => e.tagName === "style");
		assert.deepStrictEqual(styles.length, 2, label);
		assert.deepStrictEqual(textOf(styles[0]), nulToFffd(lf(css)), label);
		assert.deepStrictEqual(textOf(styles[1]), nulToFffd(lf(css + "/style>")), label);
	}
});

test("round-trip: jsonScript over random JSON values", () => {
	const r = prng(42);
	const val = (d: number): unknown => {
		const k = Math.floor(r() * (d > 3 ? 4 : 6));
		if (k === 0) return adversarial(r);
		if (k === 1) return Math.floor(r() * 1e6) / 100;
		if (k === 2) return r() < 0.5;
		if (k === 3) return null;
		if (k === 4) return Array.from({ length: Math.floor(r() * 4) }, () => val(d + 1));
		return Object.fromEntries(
			Array.from({ length: Math.floor(r() * 4) }, () => [
				adversarial(r, 3),
				val(d + 1),
			]),
		);
	};
	for (let i = 0; i < 300; i++) {
		const v = val(0);
		const f = parseFragment(
			String(
				html`<script type="application/ld+json">${jsonScript(v)}</script><p>${"after"}</p>`,
			),
		) as unknown as PNode;
		assert.deepStrictEqual(
			JSON.parse(textOf(only(f, "script"))),
			JSON.parse(JSON.stringify(v)),
		);
		assert.deepStrictEqual(textOf(only(f, "p")), "after");
	}
});

test("negative controls: the checker does detect breakouts", () => {
	const t = (render: (s: string) => SafeHtml): Tpl => ({ name: "control", render });
	const bad = "<img src=x onerror=alert(1)>";
	const differs = (tpl: Tpl, s: string) => {
		const ref = tree(tpl, tpl.render("x"));
		const adv = tree(tpl, tpl.render(s));
		return shape(adv) !== shape(ref) || violations(adv).length > 0;
	};
	// unsafeRaw is unchecked, so these must be caught by the checker
	assert.ok(
		differs(
			t((s) => html`<p>${unsafeRaw(s)}</p>`),
			bad,
		),
	);
	assert.ok(
		differs(
			t((s) => html`<a href="${unsafeRaw(s)}">x</a>`),
			"javascript:alert(1)",
		),
	);
	assert.ok(
		differs(
			t((s) => html`<script>${unsafeRaw(s)}</script>`),
			`</script>${bad}`,
		),
	);
	assert.ok(
		differs(
			t((s) => html`<p title="${unsafeRaw(s)}">`),
			`" onmouseover="x`,
		),
	);
	// why SVG needs its own rules: <style> inside <svg> is not raw text...
	assert.ok(
		violations(parseFragment(`<svg><style>${bad}</style></svg>`) as unknown as PNode)
			.length > 0,
	);
	assert.ok(
		violations(parseFragment(`<style>${bad}</style>`) as unknown as PNode).length ===
			0,
	);
	// ...and <title> inside <svg> is not RCDATA
	const svgTitle = parseFragment(
		`<svg><title><a href="javascript:x">x</a></title></svg>`,
	);
	assert.ok(violations(svgTitle as unknown as PNode).length > 0);
	// why <noscript> must be checked in both readings, and why script slots are refused there:
	// with scripting enabled the first </noscript ends it, even inside a script string
	const ns = `<noscript><script>'</noscript>${bad}'</script></noscript>`;
	assert.ok(violations(parseFragment(ns) as unknown as PNode).length > 0);
	assert.ok(
		violations(parseFragment(ns, { scriptingEnabled: false }) as unknown as PNode)
			.length === 0,
	);
	assert.ok(
		differs(
			t((s) => html`<noscript>${unsafeRaw(s)}</noscript>`),
			`</noscript>${bad}`,
		),
	);
	// why <select> needs its own rules: older parsers ignore <title>/<style> there, so their
	// content is markup, and <script> inside it runs
	for (const tag of ["title", "style"]) {
		const sel = parseFragment(
			`<select><${tag}><script>alert(1)</script></${tag}></select>`,
		);
		assert.ok(shape(sel as unknown as PNode).includes("script"), tag);
	}
	// ...and with scripting disabled its content is markup
	const nsOff = (s: string) => ({
		name: "control",
		render: () => html`<noscript>${unsafeRaw(s)}</noscript>`,
	});
	const off = (tpl: Tpl) => shape(tree(tpl, tpl.render(""), false));
	assert.ok(off(nsOff(bad)) !== off(nsOff("x")));
});
