import assert from "node:assert/strict";
import { test } from "node:test";
import { attrs, html, join, jsonScript, styleText, unsafeRaw } from "../src/mod.ts";
import { analyze } from "../src/scanner.ts";
import { contexts as c, templateErr, tpl, valueErr } from "./_util.ts";

const x = "x";

test("select: options, attributes and text work as outside", () => {
	assert.deepStrictEqual(
		c`<select name="${x}" ${x}><option value="${x}" ${x}>${x}</option><optgroup label="${x}"></optgroup></select>`,
		["attr-value", "attr-list", "attr-value", "attr-list", "text", "attr-value"],
	);
	// <script> and <textarea> parse the same inside <select> in every parser
	assert.deepStrictEqual(
		c`<select><script>${x}</script><textarea>${x}</textarea></select>`,
		["script", "rcdata"],
	);
	// ends at </select>
	assert.deepStrictEqual(c`<select></select><style>${x}</style><svg></svg>`, ["style"]);
	assert.deepStrictEqual(c`<SELECT></SELECT ><title>${x}</title>`, ["rcdata"]);
	// the SlotInfo flag
	const a = analyze(tpl("<select>", "</select><p>", "</p>")).slots;
	assert.deepStrictEqual([a[0].select, a[1].select], [true, false]);
});

test("select: tags that older parsers ignore there are refused", () => {
	// "in select" ignores them, so their content is markup: <select><title><script>${x}… ran x
	for (const t of [
		"title",
		"style",
		"xmp",
		"iframe",
		"noembed",
		"noframes",
		"noscript",
		"plaintext",
		"svg",
		"math",
		"template",
	]) {
		templateErr(
			() => html(tpl(`<select><${t}>`, `</${t}></select>`), x),
			"inside <select>",
		);
	}
	templateErr(
		() => html`<select><title><script>${x}</script></title></select>`,
		"inside <select>",
	);
	templateErr(
		() => html`<select><option><style>a{}</style></option></select>`,
		"inside <select>",
	);
	// <template> is processed there, but a </select> inside it is ignored
	templateErr(
		() =>
			html`<select><template></select></template><style>${styleText("a{}")}</style>`,
		"inside <select>",
	);
	// nested <select> keeps the scanner in select mode until the first </select>
	templateErr(() => html`<select><select><style></style></select>`, "inside <select>");
	// inside SVG, <select> is an ordinary foreign element
	assert.deepStrictEqual(c`<svg><select><style>.a{}</style>${x}</select></svg>`, [
		"text",
	]);
});

test("select: end of template", () => {
	templateErr(() => html`<select>${x}`, "ends inside <select>");
	templateErr(() => html`<select><option>`, "ends inside <select>");
	// a stray </select> outside is ignored, as in HTML
	assert.deepStrictEqual(c`</select>${x}`, ["text"]);
});

test("fragments in <select> text slots must be select-safe", () => {
	const option = (v: string, label: string, selected = false) =>
		html`<option value="${v}" ${attrs({ selected })}>${label}</option>`;
	assert.deepStrictEqual(
		String(
			html`<select>${[option("en", "English"), option("sk", "Slovenčina", true)]}</select>`,
		),
		'<select><option value="en" >English</option><option value="sk"  selected>Slovenčina</option></select>',
	);
	assert.deepStrictEqual(
		String(
			html`<select>${join([option("a", "A"), option("b", "B")], "\n")}</select>`,
		).includes("\n"),
		true,
	);
	assert.deepStrictEqual(
		String(
			html`<select>${html`<optgroup label="${"g"}">${option("a", "<A>")}</optgroup>`}</select>`,
		).includes("&lt;A&gt;"),
		true,
	);
	assert.deepStrictEqual(
		String(html`<select>${html`<script>${jsonScript(1)}</script>`}</select>`),
		"<select><script>1</script></select>",
	);
	// strings are always fine
	assert.deepStrictEqual(
		String(html`<select>${"<style>"}</select>`),
		"<select>&lt;style&gt;</select>",
	);
	// refused: tags that older parsers ignore inside <select>
	valueErr(
		() => html`<select>${html`<style>${styleText("a{}")}</style>`}</select>`,
		"inside <select>",
	);
	valueErr(
		() => html`<select>${html`<option><svg></svg>x</option>`}</select>`,
		"inside <select>",
	);
	valueErr(() => html`<select>${html`<title>t</title>`}</select>`, "inside <select>");
	// propagates through nesting, arrays and join()
	const bad = html`<div>${html`<style>.a{}</style>`}</div>`;
	valueErr(
		() => html`<select>${html`<option>${bad}</option>`}</select>`,
		"inside <select>",
	);
	valueErr(() => html`<select>${[option("a", "A"), bad]}</select>`, "inside <select>");
	valueErr(
		() => html`<select>${join([option("a", "A"), bad])}</select>`,
		"inside <select>",
	);
	valueErr(
		() => html`<select>${join([option("a", "A")], html`<svg></svg>`)}</select>`,
		"inside <select>",
	);
	// outside <select> all of these are fine
	assert.deepStrictEqual(
		String(html`<div>${bad}</div>`),
		"<div><div><style>.a{}</style></div></div>",
	);
	// unsafeRaw is unchecked, as everywhere
	assert.deepStrictEqual(
		String(html`<select>${unsafeRaw("<style>")}</select>`),
		"<select><style></select>",
	);
});
