// deno-fmt-ignore-file
// (deno fmt rewrites the contents of html`…` templates; these tests assert on them byte for byte)
import { assertEquals } from "@std/assert";
import { html, join, jsonScript, scriptText, styleText, unsafeRaw } from "../src/mod.ts";
import { analyze } from "../src/scanner.ts";
import { contexts as c, templateErr, tpl, valueErr } from "./_util.ts";

const x = "x";

Deno.test("svg: attributes and text work as in HTML", () => {
	assertEquals(c`<svg class="${x}" viewBox="0 0 ${x} ${x}"><path d="${x}"/></svg>`, ["attr-value", "attr-value", "attr-value", "attr-value"]);
	assertEquals(c`<svg><use href="#${x}"/><a xlink:href="${x}"><text>${x}</text></a></svg>`, ["attr-value", "url", "text"]);
	assertEquals(c`<svg ${x}><g ${x}></g></svg>`, ["attr-list", "attr-list"]);
	assertEquals(
		String(html`<svg><text>${"<b>"}</text><a href="${"javascript:x"}"/></svg>`),
		'<svg><text>&lt;b&gt;</text><a href="about:invalid#blocked"/></svg>',
	);
	assertEquals(c`<svg/><style>${x}</style>`, ["style"]); // <svg/> has no content
	assertEquals(c`<svg></svg><style>${x}</style>`, ["style"]);
	assertEquals(c`<math><mi>${x}</mi></math>`, ["text"]);
	assertEquals(analyze(tpl("<svg>", "</svg>")).slots[0].foreign, true);
	assertEquals(analyze(tpl("<p>", "</p>")).slots[0].foreign, false);
});

Deno.test("svg: <script>/<style> are not raw text there, slots refused", () => {
	templateErr(() => html`<svg><style>${styleText("a{}")}</style></svg>`, "within <svg>/<math>");
	templateErr(() => html`<svg><script>${scriptText("go()")}</script></svg>`, "within <svg>/<math>");
	templateErr(() => html`<math><style>${x}</style></math>`, "within <svg>/<math>");
	// static content is fine and scanned as markup
	assertEquals(c`<svg><style>.a{fill:red}</style><path d="${x}"/></svg>`, ["attr-value"]);
	// ...so markup inside it is real
	templateErr(() => html`<svg><style>a<b>{}</style></svg>`, "ends the foreign content");
});

Deno.test("svg: <title>/<textarea> are not RCDATA there", () => {
	// svg <title> is an HTML integration point: text only here
	assertEquals(c`<svg><title>${x}</title><desc>${x}</desc></svg>`, ["text", "text"]);
	templateErr(() => html`<svg><title><a href="${x}">x</a></title></svg>`, "integration point");
	templateErr(() => html`<svg><foreignObject><div>${x}</div></foreignObject></svg>`, "integration point");
	templateErr(() => html`<svg><title>a</b></title></svg>`, "inside <title>");
	assertEquals(c`<svg><title>a <!-- b --> ${x}</title></svg>`, ["text"]);
	// textarea is an ordinary element in SVG
	assertEquals(c`<svg><textarea><a href="${x}"></a></textarea></svg>`, ["url"]);
	// integration points only exist in their namespace
	assertEquals(c`<math><title><a href="${x}"></a></title></math>`, ["url"]);
	assertEquals(c`<svg><mi><a href="${x}"></a></mi></svg>`, ["url"]);
});

Deno.test("svg: HTML elements end foreign content; refused", () => {
	for (const t of ["p", "div", "img", "b", "span", "br", "table", "font", "h1"]) {
		templateErr(() => html(tpl(`<svg><${t}>`, "</svg>"), x), "ends the foreign content");
	}
	templateErr(() => html`<svg></p>${x}</svg>`, "ends the foreign content");
	templateErr(() => html`<svg></br></svg>`, "ends the foreign content");
});

Deno.test("svg: nesting and end tags", () => {
	assertEquals(c`<svg><svg><g></g></svg>${x}</svg><style>${x}</style>`, ["text", "style"]);
	assertEquals(c`<svg><math></svg><style>${x}</style>`, ["style"]); // </svg> pops the math too
	templateErr(() => html`${x}</svg>`, "without a matching");
	templateErr(() => html`<svg>${x}`, "ends inside <svg>");
	templateErr(() => html`<svg><style>`, "ends inside <style>");
	templateErr(() => html`<svg><title>`, "ends inside <title>");
	templateErr(() => html`<svg><![CDATA[x]]></svg>`, "CDATA");
});

Deno.test("svg: SVG animation can't be driven by data", () => {
	for (const a of ["to", "from", "by", "values", "attributeName"]) {
		templateErr(() => html(tpl(`<svg><set ${a}="`, `"/></svg>`), x), "SVG animation");
	}
	templateErr(() => html`<svg><animate ${x}/></svg>`, "attribute-list slot on <animate>");
	assertEquals(c`<svg><animate dur="${x}"/></svg>`, ["attr-value"]);
});

Deno.test("fragments in SVG text slots must be neutral", () => {
	const circle = (r: number) => html`<circle r="${r}"/>`;
	assertEquals(String(html`<svg>${[1, 2].map(circle)}</svg>`), '<svg><circle r="1"/><circle r="2"/></svg>');
	assertEquals(String(html`<svg>${html`<title>${"a<"}</title>`}</svg>`), "<svg><title>a&lt;</title></svg>");
	assertEquals(String(html`<svg>${html`<g>${html`<path d="${"M0"}"/>`}</g>`}</svg>`), '<svg><g><path d="M0"/></g></svg>');
	assertEquals(String(html`<svg>${join([circle(1), circle(2)], "\n")}</svg>`), '<svg><circle r="1"/>\n<circle r="2"/></svg>');
	assertEquals(String(html`<svg>${html`<style>.a{}</style>`}</svg>`), "<svg><style>.a{}</style></svg>");
	// not neutral: parse differently inside svg
	valueErr(() => html`<svg>${html`<p>x</p>`}</svg>`, "inside <svg>/<math>");
	valueErr(() => html`<svg>${html`<style>${styleText("a{}")}</style>`}</svg>`, "inside <svg>/<math>");
	valueErr(() => html`<svg>${html`<script>${jsonScript(1)}</script>`}</svg>`, "inside <svg>/<math>");
	valueErr(() => html`<svg>${html`<textarea><a href="${"x"}"></textarea>`}</svg>`, "inside <svg>/<math>");
	valueErr(() => html`<math><mi>${html`<b>x</b>`}</mi></math>`, "inside <svg>/<math>");
	// non-neutrality propagates through nesting and join()
	const bad = html`<div>${html`<p>x</p>`}</div>`;
	valueErr(() => html`<svg>${html`<g>${bad}</g>`}</svg>`);
	valueErr(() => html`<svg>${join([circle(1), html`<p>x</p>`])}</svg>`);
	valueErr(() => html`<svg>${join([circle(1)], html`<br>`)}</svg>`);
	// HTML integration points take any fragment
	assertEquals(String(html`<svg><title>${html`<b>x</b>`}</title></svg>`), "<svg><title><b>x</b></title></svg>");
	// unsafeRaw is unchecked, as everywhere
	assertEquals(String(html`<svg>${unsafeRaw("<p>")}</svg>`), "<svg><p></svg>");
	// strings are always fine
	assertEquals(String(html`<svg>${"<p>"}</svg>`), "<svg>&lt;p&gt;</svg>");
});
