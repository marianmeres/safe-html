import assert from "node:assert/strict";
import { test } from "node:test";
import {
	attrs,
	HtmlValueError,
	html,
	isTrusted,
	join,
	jsonScript,
	scriptText,
	srcset,
	styleText,
	unsafeRaw,
	url,
} from "../src/mod.ts";
import { valueErr } from "./_util.ts";

test("attrs: output, booleans, order", () => {
	const a = attrs({
		type: "submit",
		disabled: true,
		hidden: false,
		title: null,
		id: undefined,
		n: 0,
		"data-x": `"<'&>`,
	});
	assert.deepStrictEqual(
		String(a),
		' type="submit" disabled n="0" data-x="&quot;&lt;&#39;&amp;&gt;"',
	);
	assert.deepStrictEqual(isTrusted(a, "attrs"), true);
	assert.deepStrictEqual(
		String(html`<button ${a}>x</button>`),
		'<button  type="submit" disabled n="0" data-x="&quot;&lt;&#39;&amp;&gt;">x</button>',
	);
	assert.deepStrictEqual(String(attrs({})), "");
	assert.deepStrictEqual(
		String(attrs({ "xlink:href": "#a", "x.y": "1", _z: "2" })),
		' xlink:href="#a" x.y="1" _z="2"',
	);
});

test("attrs: URL attributes go through the policy", () => {
	assert.deepStrictEqual(
		String(attrs({ href: "javascript:x" })),
		' href="about:invalid#blocked"',
	);
	assert.deepStrictEqual(
		String(attrs({ SRC: " JAVASCRIPT:x" })),
		' SRC="about:invalid#blocked"',
	);
	assert.deepStrictEqual(
		String(attrs({ data: "javascript:x" })),
		' data="about:invalid#blocked"',
	);
	assert.deepStrictEqual(
		String(attrs({ href: "/a?b=1&c=2" })),
		' href="/a?b=1&amp;c=2"',
	);
	assert.deepStrictEqual(
		String(attrs({ href: url("data:x", { schemes: ["data"] }) })),
		' href="data:x"',
	);
	assert.deepStrictEqual(
		String(attrs({ href: unsafeRaw("javascript:ok()") })),
		' href="javascript:ok()"',
	);
	assert.deepStrictEqual(
		String(attrs({ srcset: srcset([{ url: "/a b.png" }]) })),
		' srcset="/a%20b.png"',
	);
	valueErr(() => attrs({ srcset: "/a.png 2x" }), "srcset");
	valueErr(() => attrs({ imagesrcset: "/a.png" }), "srcset");
});

test("attrs: refused names and values", () => {
	const names = [
		"onclick",
		"ONLOAD",
		"onx",
		"srcdoc",
		"SrcDoc",
		"ping",
		"1a",
		"-a",
		"a b",
		'a"',
		"a=b",
		"@click",
		":href",
		"",
	];
	for (const name of names) valueErr(() => attrs({ [name]: "x" }));
	const e = valueErr(() => attrs({ ok: "1", "bad name": "SECRET" }));
	assert.deepStrictEqual(e.message.includes("#1"), true);
	assert.deepStrictEqual(e.message.includes("SECRET"), false);
	assert.deepStrictEqual(e.message.includes("bad name"), false);
	valueErr(() => attrs({ a: html`<b>` as never }));
	valueErr(() => attrs({ a: {} as never }));
	valueErr(() => attrs(null as never));
	valueErr(() => attrs([] as never));
	valueErr(() => attrs(attrs({}) as never));
});

test("attrs: only in attr-list slots", () => {
	valueErr(() => html`<p>${attrs({ a: 1 })}</p>`);
	valueErr(() => html`<p title="${attrs({ a: 1 }) as never}">`);
});

test("srcset: vetting, encoding, descriptors", () => {
	const s = srcset([
		{ url: "/a.png" },
		{ url: "/b b.png", descriptor: "2x" },
		{ url: "javascript:x", descriptor: "3x" },
		{ url: ",c,.png,", descriptor: "800w" },
		{
			url: url("data:image/png;base64,AA", { schemes: ["data"] }),
			descriptor: "1.5x",
		},
		{ url: "  " },
		{ url: "" },
		{ url: "/d\t\n\f\r.png" },
		{ url: '/e".png' },
	]);
	assert.deepStrictEqual(isTrusted(s, "srcset"), true);
	assert.deepStrictEqual(
		String(s),
		'/a.png, /b%20b.png 2x, %2Cc,.png%2C 800w, data:image/png;base64,AA 1.5x, /d%09%0A%0C%0D.png, /e".png',
	);
	assert.deepStrictEqual(
		String(html`<img srcset="${s}">`).includes("/e&quot;.png"),
		true,
	);
	assert.deepStrictEqual(String(srcset([])), "");
	for (const d of [
		"2",
		"x",
		"2X",
		"-1x",
		"1.x",
		".5x",
		"1e2w",
		"2x ",
		" 2x",
		"",
		"2h",
	]) {
		valueErr(() => srcset([{ url: "/a.png", descriptor: d }]), "descriptor");
	}
	// descriptors are checked even when the URL is blocked
	valueErr(() => srcset([{ url: "javascript:x", descriptor: "bad" }]), "descriptor");
	valueErr(() => srcset([{ url: 1 as never }]));
	valueErr(() => srcset([null as never]));
	valueErr(() => srcset("a" as never));
});

test("jsonScript: safe in <script>, same value", () => {
	const v = { a: "</script><!-- -->", b: "\u2028\u2029", c: "&<>", d: [1, null, true] };
	const s = String(jsonScript(v));
	assert.deepStrictEqual(/[<>&\u2028\u2029]/.test(s), false);
	assert.deepStrictEqual(JSON.parse(s), v);
	// the output must also be a JS expression: indirect eval reads it as a script would
	// biome-ignore lint/security/noGlobalEval lint/complexity/noCommaOperator: that is the check
	assert.deepStrictEqual((0, eval)(`(${s})`), v);
	assert.deepStrictEqual(String(jsonScript("x", 2)), '"x"');
	assert.deepStrictEqual(String(jsonScript({ a: 1 }, 2)), '{\n  "a": 1\n}');
	assert.deepStrictEqual(
		String(jsonScript({ h: html`<b>` })),
		'{"h":"\\u003cb\\u003e"}',
	);
	valueErr(() => jsonScript(undefined), "no JSON representation");
	valueErr(() => jsonScript(() => 1), "no JSON representation");
	valueErr(() => jsonScript(1, "</script>" as never), "space");
	const cyc: Record<string, unknown> = {};
	cyc.self = cyc;
	assert.throws(() => jsonScript(cyc), TypeError);
	assert.throws(() => jsonScript(1n), TypeError);
});

test("scriptText: rewrites that keep meaning", () => {
	const t = (s: string) => String(scriptText(s));
	assert.deepStrictEqual(t('a = "</script>"'), 'a = "<\\/script>"');
	assert.deepStrictEqual(t('a = "</SCRIPT"'), 'a = "<\\/SCRIPT"');
	assert.deepStrictEqual(t("/<!--/u.test(x)"), "/\\x3C!--/u.test(x)");
	assert.deepStrictEqual(t("if (a < b) {}"), "if (a < b) {}");
	// meaning is preserved in strings, templates and regexes
	const src =
		'return ["</script>", `<!--${1}`, /<\\/script/u.source, /<!--/u.test("<!--")];';
	assert.deepStrictEqual(new Function(t(src))(), new Function(src)());
	// a trailing partial can't complete a sequence with static text after it
	for (const tail of ["<", "</", "</s", "</SCRIP", "<!", "<!-"]) {
		assert.deepStrictEqual(t("x" + tail).startsWith("x\\x3C"), true, tail);
	}
	assert.deepStrictEqual(t("</script"), "<\\/script");
	valueErr(() => scriptText(1 as never));
});

test("styleText: rewrites", () => {
	const t = (s: string) => String(styleText(s));
	assert.deepStrictEqual(
		t('a::after { content: "</style>" }'),
		'a::after { content: "<\\/style>" }',
	);
	assert.deepStrictEqual(t("</STYLE"), "<\\/STYLE");
	assert.deepStrictEqual(t("@media (width < 600px) {}"), "@media (width < 600px) {}");
	for (const tail of ["<", "</", "</st", "</STYL"]) {
		assert.deepStrictEqual(t("x" + tail).startsWith("x\\00003C"), true, tail);
	}
	assert.deepStrictEqual(t("<!--"), "<!--");
	valueErr(() => styleText(null as never));
});

test("unsafeRaw: verbatim, strings only", () => {
	assert.deepStrictEqual(String(unsafeRaw("<x>")), "<x>");
	assert.deepStrictEqual(isTrusted(unsafeRaw(""), "unsafe"), true);
	valueErr(() => unsafeRaw(1 as never));
});

test("join: text rules, separators, skips absent values", () => {
	assert.deepStrictEqual(
		String(join(["a", "<b>", 1, html`<i>c</i>`], ", ")),
		"a, &lt;b&gt;, 1, <i>c</i>",
	);
	assert.deepStrictEqual(
		String(join(["a", null, false, "b", undefined, true], " | ")),
		"a | b",
	);
	assert.deepStrictEqual(String(join(["a", "", "b"], "/")), "a//b");
	assert.deepStrictEqual(String(join(["a", "b"], html`<br>`)), "a<br>b");
	assert.deepStrictEqual(String(join(["a", "b"], "<&>")), "a&lt;&amp;&gt;b");
	assert.deepStrictEqual(String(join([])), "");
	assert.deepStrictEqual(String(join([["a", "b"], "c"], "-")), "ab-c");
	assert.deepStrictEqual(isTrusted(join([]), "html"), true);
	valueErr(() => join([{} as never]));
	valueErr(() => join([attrs({})]));
	valueErr(() => join(["a"], 1 as never));
	valueErr(() => join("ab" as never));
});

test("isTrusted and the brand", () => {
	const h = html`<b>`;
	assert.deepStrictEqual(isTrusted(h), true);
	assert.deepStrictEqual(isTrusted(h, "html"), true);
	assert.deepStrictEqual(isTrusted(h, "url"), false);
	assert.deepStrictEqual(isTrusted({ kind: "html", toString: () => "<b>" }), false);
	assert.deepStrictEqual(
		isTrusted(JSON.parse(JSON.stringify({ kind: "html" }))),
		false,
	);
	assert.deepStrictEqual(isTrusted(null), false);
	assert.deepStrictEqual(isTrusted("<b>"), false);
	// immutable: no setters, state in private fields (modules are strict, so assignment throws)
	assert.throws(() => ((h as { kind: string }).kind = "unsafe"), TypeError);
	assert.deepStrictEqual(h.kind, "html");
	assert.deepStrictEqual(Object.keys(h), []);
	assert.deepStrictEqual(JSON.stringify(h), '"<b>"');
	assert.deepStrictEqual(h + "", "<b>");
	assert.deepStrictEqual(h.kind, "html");
	assert.deepStrictEqual(h.toString(), "<b>");
	assert.deepStrictEqual(h.toJSON(), "<b>");
	assert.deepStrictEqual(`${h}`, "<b>");
});

test("HtmlValueError is a TypeError", () => {
	const e = valueErr(() => unsafeRaw(1 as never));
	assert.deepStrictEqual(e instanceof TypeError, true);
	assert.deepStrictEqual(e instanceof HtmlValueError, true);
	assert.deepStrictEqual(e.name, "HtmlValueError");
});
