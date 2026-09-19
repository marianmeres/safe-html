// deno-fmt-ignore-file
// (deno fmt rewrites the contents of html`…` templates; these tests assert on them byte for byte)
import { assertEquals, assertThrows } from "@std/assert";
import {
	attrs,
	html,
	HtmlValueError,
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

Deno.test("attrs: output, booleans, order", () => {
	const a = attrs({
		type: "submit",
		disabled: true,
		hidden: false,
		title: null,
		id: undefined,
		n: 0,
		"data-x": `"<'&>`,
	});
	assertEquals(String(a), ' type="submit" disabled n="0" data-x="&quot;&lt;&#39;&amp;&gt;"');
	assertEquals(isTrusted(a, "attrs"), true);
	assertEquals(
		String(html`<button ${a}>x</button>`),
		'<button  type="submit" disabled n="0" data-x="&quot;&lt;&#39;&amp;&gt;">x</button>',
	);
	assertEquals(String(attrs({})), "");
	assertEquals(String(attrs({ "xlink:href": "#a", "x.y": "1", _z: "2" })), ' xlink:href="#a" x.y="1" _z="2"');
});

Deno.test("attrs: URL attributes go through the policy", () => {
	assertEquals(String(attrs({ href: "javascript:x" })), ' href="about:invalid#blocked"');
	assertEquals(String(attrs({ SRC: " JAVASCRIPT:x" })), ' SRC="about:invalid#blocked"');
	assertEquals(String(attrs({ data: "javascript:x" })), ' data="about:invalid#blocked"');
	assertEquals(String(attrs({ href: "/a?b=1&c=2" })), ' href="/a?b=1&amp;c=2"');
	assertEquals(String(attrs({ href: url("data:x", { schemes: ["data"] }) })), ' href="data:x"');
	assertEquals(String(attrs({ href: unsafeRaw("javascript:ok()") })), ' href="javascript:ok()"');
	assertEquals(String(attrs({ srcset: srcset([{ url: "/a b.png" }]) })), ' srcset="/a%20b.png"');
	valueErr(() => attrs({ srcset: "/a.png 2x" }), "srcset");
	valueErr(() => attrs({ imagesrcset: "/a.png" }), "srcset");
});

Deno.test("attrs: refused names and values", () => {
	const names = ["onclick", "ONLOAD", "onx", "srcdoc", "SrcDoc", "ping", "1a", "-a", "a b", 'a"', "a=b", "@click", ":href", ""];
	for (const name of names) valueErr(() => attrs({ [name]: "x" }));
	const e = valueErr(() => attrs({ ok: "1", "bad name": "SECRET" }));
	assertEquals(e.message.includes("#1"), true);
	assertEquals(e.message.includes("SECRET"), false);
	assertEquals(e.message.includes("bad name"), false);
	valueErr(() => attrs({ a: html`<b>` as never }));
	valueErr(() => attrs({ a: {} as never }));
	valueErr(() => attrs(null as never));
	valueErr(() => attrs([] as never));
	valueErr(() => attrs(attrs({}) as never));
});

Deno.test("attrs: only in attr-list slots", () => {
	valueErr(() => html`<p>${attrs({ a: 1 })}</p>`);
	valueErr(() => html`<p title="${attrs({ a: 1 }) as never}">`);
});

Deno.test("srcset: vetting, encoding, descriptors", () => {
	const s = srcset([
		{ url: "/a.png" },
		{ url: "/b b.png", descriptor: "2x" },
		{ url: "javascript:x", descriptor: "3x" },
		{ url: ",c,.png,", descriptor: "800w" },
		{ url: url("data:image/png;base64,AA", { schemes: ["data"] }), descriptor: "1.5x" },
		{ url: "  " },
		{ url: "" },
		{ url: "/d\t\n\f\r.png" },
		{ url: '/e".png' },
	]);
	assertEquals(isTrusted(s, "srcset"), true);
	assertEquals(
		String(s),
		'/a.png, /b%20b.png 2x, %2Cc,.png%2C 800w, data:image/png;base64,AA 1.5x, /d%09%0A%0C%0D.png, /e".png',
	);
	assertEquals(String(html`<img srcset="${s}">`).includes("/e&quot;.png"), true);
	assertEquals(String(srcset([])), "");
	for (const d of ["2", "x", "2X", "-1x", "1.x", ".5x", "1e2w", "2x ", " 2x", "", "2h"]) {
		valueErr(() => srcset([{ url: "/a.png", descriptor: d }]), "descriptor");
	}
	// descriptors are checked even when the URL is blocked
	valueErr(() => srcset([{ url: "javascript:x", descriptor: "bad" }]), "descriptor");
	valueErr(() => srcset([{ url: 1 as never }]));
	valueErr(() => srcset([null as never]));
	valueErr(() => srcset("a" as never));
});

Deno.test("jsonScript: safe in <script>, same value", () => {
	const v = { a: "</script><!-- -->", b: "\u2028\u2029", c: "&<>", d: [1, null, true] };
	const s = String(jsonScript(v));
	assertEquals(/[<>&\u2028\u2029]/.test(s), false);
	assertEquals(JSON.parse(s), v);
	assertEquals((0, eval)(`(${s})`), v);
	assertEquals(String(jsonScript("x", 2)), '"x"');
	assertEquals(String(jsonScript({ a: 1 }, 2)), '{\n  "a": 1\n}');
	assertEquals(String(jsonScript({ h: html`<b>` })), '{"h":"\\u003cb\\u003e"}');
	valueErr(() => jsonScript(undefined), "no JSON representation");
	valueErr(() => jsonScript(() => 1), "no JSON representation");
	valueErr(() => jsonScript(1, "</script>" as never), "space");
	const cyc: Record<string, unknown> = {};
	cyc.self = cyc;
	assertThrows(() => jsonScript(cyc), TypeError);
	assertThrows(() => jsonScript(1n), TypeError);
});

Deno.test("scriptText: rewrites that keep meaning", () => {
	const t = (s: string) => String(scriptText(s));
	assertEquals(t('a = "</script>"'), 'a = "<\\/script>"');
	assertEquals(t('a = "</SCRIPT"'), 'a = "<\\/SCRIPT"');
	assertEquals(t("/<!--/u.test(x)"), "/\\x3C!--/u.test(x)");
	assertEquals(t("if (a < b) {}"), "if (a < b) {}");
	// meaning is preserved in strings, templates and regexes
	const src = 'return ["</script>", `<!--${1}`, /<\\/script/u.source, /<!--/u.test("<!--")];';
	assertEquals(new Function(t(src))(), new Function(src)());
	// a trailing partial can't complete a sequence with static text after it
	for (const tail of ["<", "</", "</s", "</SCRIP", "<!", "<!-"]) {
		assertEquals(t("x" + tail).startsWith("x\\x3C"), true, tail);
	}
	assertEquals(t("</script"), "<\\/script");
	valueErr(() => scriptText(1 as never));
});

Deno.test("styleText: rewrites", () => {
	const t = (s: string) => String(styleText(s));
	assertEquals(t('a::after { content: "</style>" }'), 'a::after { content: "<\\/style>" }');
	assertEquals(t("</STYLE"), "<\\/STYLE");
	assertEquals(t("@media (width < 600px) {}"), "@media (width < 600px) {}");
	for (const tail of ["<", "</", "</st", "</STYL"]) {
		assertEquals(t("x" + tail).startsWith("x\\00003C"), true, tail);
	}
	assertEquals(t("<!--"), "<!--");
	valueErr(() => styleText(null as never));
});

Deno.test("unsafeRaw: verbatim, strings only", () => {
	assertEquals(String(unsafeRaw("<x>")), "<x>");
	assertEquals(isTrusted(unsafeRaw(""), "unsafe"), true);
	valueErr(() => unsafeRaw(1 as never));
});

Deno.test("join: text rules, separators, skips absent values", () => {
	assertEquals(String(join(["a", "<b>", 1, html`<i>c</i>`], ", ")), "a, &lt;b&gt;, 1, <i>c</i>");
	assertEquals(String(join(["a", null, false, "b", undefined, true], " | ")), "a | b");
	assertEquals(String(join(["a", "", "b"], "/")), "a//b");
	assertEquals(String(join(["a", "b"], html`<br>`)), "a<br>b");
	assertEquals(String(join(["a", "b"], "<&>")), "a&lt;&amp;&gt;b");
	assertEquals(String(join([])), "");
	assertEquals(String(join([["a", "b"], "c"], "-")), "ab-c");
	assertEquals(isTrusted(join([]), "html"), true);
	valueErr(() => join([{} as never]));
	valueErr(() => join([attrs({})]));
	valueErr(() => join(["a"], 1 as never));
	valueErr(() => join("ab" as never));
});

Deno.test("isTrusted and the brand", () => {
	const h = html`<b>`;
	assertEquals(isTrusted(h), true);
	assertEquals(isTrusted(h, "html"), true);
	assertEquals(isTrusted(h, "url"), false);
	assertEquals(isTrusted({ kind: "html", toString: () => "<b>" }), false);
	assertEquals(isTrusted(JSON.parse(JSON.stringify({ kind: "html" }))), false);
	assertEquals(isTrusted(null), false);
	assertEquals(isTrusted("<b>"), false);
	// immutable: no setters, state in private fields (modules are strict, so assignment throws)
	assertThrows(() => ((h as { kind: string }).kind = "unsafe"), TypeError);
	assertEquals(h.kind, "html");
	assertEquals(Object.keys(h), []);
	assertEquals(JSON.stringify(h), '"<b>"');
	assertEquals(h + "", "<b>");
	assertEquals(h.kind, "html");
	assertEquals(h.toString(), "<b>");
	assertEquals(h.toJSON(), "<b>");
	assertEquals(`${h}`, "<b>");
});

Deno.test("HtmlValueError is a TypeError", () => {
	const e = valueErr(() => unsafeRaw(1 as never));
	assertEquals(e instanceof TypeError, true);
	assertEquals(e instanceof HtmlValueError, true);
	assertEquals(e.name, "HtmlValueError");
});
