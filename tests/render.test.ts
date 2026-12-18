import assert from "node:assert/strict";
import { test } from "node:test";
import {
	attrs,
	html,
	jsonScript,
	type Renderable,
	scriptText,
	srcset,
	styleText,
	unsafeRaw,
	url,
} from "../src/mod.ts";
import { valueErr } from "./_util.ts";

type Ctx =
	| "text"
	| "rcdata"
	| "attr-list"
	| "attr-value"
	| "url"
	| "srcset"
	| "script"
	| "style";

// one template per context; returns what the slot rendered
const at: Record<Ctx, (v: Renderable) => string> = {
	text: (v) => String(html`<p>${v}</p>`).slice(3, -4),
	rcdata: (v) => String(html`<title>${v}</title>`).slice(7, -8),
	"attr-list": (v) => String(html`<p ${v}>`).slice(3, -1),
	"attr-value": (v) => String(html`<p title="${v}">`).slice(10, -2),
	url: (v) => String(html`<a href="${v}">`).slice(9, -2),
	srcset: (v) => String(html`<img srcset="${v}">`).slice(13, -2),
	script: (v) => String(html`<script>${v}</script>`).slice(8, -9),
	style: (v) => String(html`<style>${v}</style>`).slice(7, -8),
};
const ALL = Object.keys(at) as Ctx[];
const X = "✗";

function row(value: Renderable, expected: Partial<Record<Ctx, string>>) {
	for (const ctx of ALL) {
		const want = expected[ctx] ?? X;
		if (want === X) valueErr(() => at[ctx](value));
		else assert.deepStrictEqual(at[ctx](value), want, `${ctx}`);
	}
}

test("string", () => {
	row(`<a href="x">'&`, {
		text: "&lt;a href=&quot;x&quot;&gt;&#39;&amp;",
		rcdata: "&lt;a href=&quot;x&quot;&gt;&#39;&amp;",
		"attr-value": "&lt;a href=&quot;x&quot;&gt;&#39;&amp;",
		url: "&lt;a href=&quot;x&quot;&gt;&#39;&amp;",
	});
	row("javascript:x", {
		text: "javascript:x",
		rcdata: "javascript:x",
		"attr-value": "javascript:x",
		url: "about:invalid#blocked",
	});
});

test("number and bigint", () => {
	for (const [v, s] of [
		[42, "42"],
		[-0, "0"],
		[1.5, "1.5"],
		[NaN, "NaN"],
		[10n, "10"],
	] as const) {
		row(v, { text: s, rcdata: s, "attr-value": s, url: s });
	}
});

test("null, undefined, false, true render nothing everywhere", () => {
	const empty = Object.fromEntries(ALL.map((c) => [c, ""]));
	for (const v of [null, undefined, false, true]) row(v, empty);
});

test("arrays: text, rcdata and attr-list only", () => {
	row(["a", 1, null, ["<b>"]], { text: "a1&lt;b&gt;", rcdata: "a1&lt;b&gt;" });
	row([html`<i>x</i>`, "y"], { text: "<i>x</i>y" });
	row([attrs({ a: 1 }), attrs({ b: true })], { "attr-list": ' a="1" b' });
	row([], { text: "", rcdata: "", "attr-list": "" });
	// sparse arrays
	// biome-ignore lint/suspicious/noSparseArray: the hole is the case under test
	row([, "a"] as Renderable[], { text: "a", rcdata: "a" });
});

test("cyclic arrays fail on structure, not content", () => {
	const a: Renderable[] = [];
	a.push(a);
	valueErr(() => html`<p>${a}</p>`, "nested too deeply");
});

test("trusted kinds", () => {
	row(html`<b>x</b>`, { text: "<b>x</b>" });
	row(attrs({ id: "a" }), { "attr-list": ' id="a"' });
	row(url("/a&b"), {
		text: "/a&amp;b",
		rcdata: "/a&amp;b",
		"attr-value": "/a&amp;b",
		url: "/a&amp;b",
	});
	row(srcset([{ url: "/a.png", descriptor: "2x" }]), {
		srcset: "/a.png 2x",
		"attr-value": "/a.png 2x",
	});
	row(jsonScript({ a: 1 }), { script: '{"a":1}' });
	row(scriptText("go()"), { script: "go()" });
	row(styleText("a{}"), { style: "a{}" });
	const u = unsafeRaw("<!RAW>");
	row(u, Object.fromEntries(ALL.map((c) => [c, "<!RAW>"])));
});

test("objects, functions, symbols, dates, promises are refused everywhere", () => {
	const bad: unknown[] = [
		{},
		{ kind: "html", toString: () => "<x>", toJSON: () => "" },
		() => 1,
		Symbol("s"),
		new Date(0),
		new Map(),
		/re/,
		Promise.resolve(1),
		new String("s"),
	];
	for (const v of bad) row(v as Renderable, {});
	valueErr(() => html`<p>${Promise.resolve(1) as unknown as string}</p>`, "await");
	// biome-ignore lint/suspicious/noThenProperty: a thenable is the case under test
	valueErr(() => html`<p>${{ then() {} } as unknown as string}</p>`, "await");
	const e = valueErr(() => html`<p>${new Date(0) as unknown as string}</p>`);
	assert.deepStrictEqual(e.received, "Date");
	assert.deepStrictEqual(e.context, "text");
	assert.deepStrictEqual(e.slot, 0);
});

test("errors carry slot, context and kind, never the value", () => {
	const secret = "SECRET-VALUE";
	const e = valueErr(() => html`<p>${"a"}</p><script>${secret}</script>`);
	assert.deepStrictEqual(e.slot, 1);
	assert.deepStrictEqual(e.context, "script");
	assert.deepStrictEqual(e.received, "string");
	assert.deepStrictEqual(e.message.includes(secret), false);
	assert.deepStrictEqual(e.message.includes("jsonScript"), true);
	const k = valueErr(() => html`<p title="${html`<b>${secret}</b>`}">`);
	assert.deepStrictEqual(k.received, "Trusted<html>");
	assert.deepStrictEqual(k.message.includes(secret), false);
});

test("booleans as in JSX; numbers render (the 0 trap)", () => {
	const items: string[] = [];
	assert.deepStrictEqual(
		String(html`<p>${items.length > 0 && html`<b>n</b>`}</p>`),
		"<p></p>",
	);
	assert.deepStrictEqual(
		String(html`<p>${items.length && html`<b>n</b>`}</p>`),
		"<p>0</p>",
	);
});

test("nesting keeps fragments verbatim and whitespace exact", () => {
	const li = (s: string) => html`<li>${s}</li>`;
	const out = html`<ul>
	${["a<", "b"].map(li)}
</ul>`;
	assert.deepStrictEqual(String(out), "<ul>\n\t<li>a&lt;</li><li>b</li>\n</ul>");
	assert.deepStrictEqual(JSON.stringify({ out }), JSON.stringify({ out: String(out) }));
	// an untagged template makes a plain string: double-escaped, never injected
	const frag = html`<b>x</b>`;
	assert.deepStrictEqual(
		String(html`<p>${`<i>${frag}</i>`}</p>`),
		"<p>&lt;i&gt;&lt;b&gt;x&lt;/b&gt;&lt;/i&gt;</p>",
	);
});
