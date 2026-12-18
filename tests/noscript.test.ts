import assert from "node:assert/strict";
import { test } from "node:test";
import {
	attrs,
	html,
	join,
	jsonScript,
	scriptText,
	styleText,
	unsafeRaw,
} from "../src/mod.ts";
import { analyze } from "../src/scanner.ts";
import { contexts as c, templateErr, tpl, valueErr } from "./_util.ts";

const x = "x";

test("noscript: content is markup, slots work as outside", () => {
	assert.deepStrictEqual(c`<noscript>${x}</noscript>`, ["text"]);
	assert.deepStrictEqual(
		c`<noscript><button type="submit" class="langs-go">${x}</button></noscript>`,
		["text"],
	);
	assert.deepStrictEqual(c`<noscript><a href="${x}" title="${x}">${x}</a></noscript>`, [
		"url",
		"attr-value",
		"text",
	]);
	assert.deepStrictEqual(c`<noscript><a href="/i/${x}?lang=${x}">x</a></noscript>`, [
		"attr-value",
		"attr-value",
	]);
	assert.deepStrictEqual(c`<noscript><p ${x}>${x}</p><img srcset="${x}"></noscript>`, [
		"attr-list",
		"text",
		"srcset",
	]);
	assert.deepStrictEqual(
		c`<noscript><textarea>${x}</textarea><title>${x}</title></noscript>`,
		["rcdata", "rcdata"],
	);
	assert.deepStrictEqual(
		c`<noscript><link rel="stylesheet" href="/css/${x}.css"></noscript>`,
		["attr-value"],
	);
	assert.deepStrictEqual(c`<noscript class="${x}">a</noscript>${x}`, [
		"attr-value",
		"text",
	]);
	assert.deepStrictEqual(c`<NOSCRIPT>${x}</NOSCRIPT >${x}`, ["text", "text"]);
	assert.deepStrictEqual(c`<noscript>${x}</noscript/>${x}`, ["text", "text"]);
	// the self-closing flag is ignored, as in HTML
	assert.deepStrictEqual(c`<noscript/>${x}</noscript>`, ["text"]);
	// spans chunks; ends at its end tag
	assert.deepStrictEqual(c`<noscript>${x} and ${x}</noscript><script>${x}</script>`, [
		"text",
		"text",
		"script",
	]);
	// static script, style and comments are fine
	assert.deepStrictEqual(
		c`<noscript><style>.a{}</style><script>go()</script><!-- a -->${x}</noscript>`,
		["text"],
	);
	// svg inside, closed before </noscript>
	assert.deepStrictEqual(c`<noscript><svg><title>${x}</title></svg>${x}</noscript>`, [
		"text",
		"text",
	]);
	// the SlotInfo flag
	const a = analyze(tpl("<noscript>", "</noscript><p>", "</p>")).slots;
	assert.deepStrictEqual([a[0].noscript, a[1].noscript], [true, false]);
});

test("noscript: script and style slots are refused (their output may contain </noscript)", () => {
	templateErr(
		() => html`<noscript><script>${scriptText("go()")}</script></noscript>`,
		"within <noscript>",
	);
	templateErr(
		() =>
			html`<noscript><script type="application/ld+json">${jsonScript(1)}</script></noscript>`,
		"within <noscript>",
	);
	templateErr(
		() => html`<noscript><style>${styleText("a{}")}</style></noscript>`,
		"within <noscript>",
	);
});

test("noscript: a </noscript that is not its end tag is refused", () => {
	// with scripting enabled it would end the element there; as markup, it doesn't
	const msg = "not its end tag";
	templateErr(() => html`<noscript><p title="</noscript>">${x}</p></noscript>`, msg);
	templateErr(() => html`<noscript><p title='</NOSCRIPT '>${x}</p></noscript>`, msg);
	templateErr(() => html`<noscript><!-- </noscript> -->${x}</noscript>`, msg);
	templateErr(() => html`<noscript><!x </noscript>${x}</noscript>`, msg); // a bogus comment
	templateErr(
		() => html`<noscript><textarea></noscript></textarea>${x}</noscript>`,
		msg,
	);
	templateErr(() => html`<noscript><script>"</noscript>"</script></noscript>`, msg);
	templateErr(() => html`<noscript><p a</noscript>${x}</noscript>`, msg);
	templateErr(() => html`<noscript></</noscript>`, msg);
	// refused without slots too: the element would end differently in the two readings
	templateErr(() => html`<noscript><p title="</noscript>"></p></noscript>`, msg);
	// the error marks the position
	const e = templateErr(() => html`<noscript><b title="</noscript>"></b></noscript>`);
	assert.deepStrictEqual(
		e.excerpt,
		'<noscript><b title="⟨here⟩</noscript>"></b></noscript>',
	);
	// a real end tag after "<" text is fine
	assert.deepStrictEqual(c`<noscript>a <</noscript>${x}`, ["text"]);
	// not an end tag: "</noscripts>", "</noscript" + other
	assert.deepStrictEqual(c`<noscript><p title="</noscripts>">${x}</p></noscript>`, [
		"text",
	]);
});

test("noscript: a slot may not complete </noscript", () => {
	templateErr(() => html`<noscript><p title="a <${x}"></p></noscript>`, "add a space");
	templateErr(
		() => html`<noscript><p title="</noscrip${x}"></p></noscript>`,
		"add a space",
	);
	templateErr(
		() => html`<noscript><textarea></NOSCRIPT${x}</textarea></noscript>`,
		"add a space",
	);
	assert.deepStrictEqual(c`<noscript><p title="a < ${x}"></p></noscript>`, [
		"attr-value",
	]);
	// outside <noscript> this is ordinary
	assert.deepStrictEqual(c`<p title="</noscrip${x}"></p>`, ["attr-value"]);
});

test("noscript: nesting, foreign content, end of template", () => {
	templateErr(
		() => html`<noscript><noscript></noscript></noscript>`,
		"<noscript> inside <noscript>",
	);
	templateErr(
		() => html`<noscript><svg></noscript></svg>`,
		"close the <svg>/<math> first",
	);
	templateErr(
		() => html`<noscript><svg><title></noscript></title></svg></noscript>`,
		"inside <title>",
	);
	templateErr(() => html`<noscript>${x}`, "ends inside <noscript>");
	templateErr(() => html`<noscript>`, "ends inside <noscript>");
	templateErr(() => html`<noscript>${x}</noscript`, "ends inside a tag");
	templateErr(() => html`<noscript>${x}</noscript ${x}>`, "end tag");
	// inside SVG/MathML, <noscript> is an ordinary foreign element
	assert.deepStrictEqual(c`<svg><noscript>${x}</noscript></svg>`, ["text"]);
	assert.deepStrictEqual(
		analyze(tpl("<svg><noscript>", "</noscript></svg>")).slots[0].noscript,
		false,
	);
	// a stray </noscript> outside is ignored, as in HTML
	assert.deepStrictEqual(c`</noscript>${x}`, ["text"]);
});

test("noscript: the itemqr fallback button", () => {
	const words = { languageGo: `Go "now" <it's>` };
	assert.deepStrictEqual(
		String(
			html`<noscript><button type="submit" class="langs-go">${words.languageGo}</button></noscript>`,
		),
		'<noscript><button type="submit" class="langs-go">Go &quot;now&quot; &lt;it&#39;s&gt;</button></noscript>',
	);
	// strings can never end it
	assert.deepStrictEqual(
		String(html`<noscript>${"</noscript><img src=x onerror=alert(1)>"}</noscript>`),
		"<noscript>&lt;/noscript&gt;&lt;img src=x onerror=alert(1)&gt;</noscript>",
	);
});

test("fragments in <noscript> text slots must be noscript-safe", () => {
	const link = (u: string) =>
		html`<a href="${u}" ${attrs({ rel: "nofollow" })}>${u}</a>`;
	assert.deepStrictEqual(
		String(html`<noscript>${link("javascript:x")}</noscript>`),
		'<noscript><a href="about:invalid#blocked"  rel="nofollow">javascript:x</a></noscript>',
	);
	assert.deepStrictEqual(
		String(html`<noscript>${["a", link("/b")]}</noscript>`),
		'<noscript>a<a href="/b"  rel="nofollow">/b</a></noscript>',
	);
	assert.deepStrictEqual(
		String(html`<noscript>${join([link("/a"), link("/b")], html`<br>`)}</noscript>`)
			.length > 0,
		true,
	);
	// static script or style content is fine
	assert.deepStrictEqual(
		String(html`<noscript>${html`<style>.js-only{display:none}</style>`}</noscript>`),
		"<noscript><style>.js-only{display:none}</style></noscript>",
	);
	// refused: script/style slots
	valueErr(
		() => html`<noscript>${html`<script>${jsonScript(1)}</script>`}</noscript>`,
		"inside <noscript>",
	);
	valueErr(
		() => html`<noscript>${html`<script>${scriptText("go()")}</script>`}</noscript>`,
		"inside <noscript>",
	);
	valueErr(
		() => html`<noscript>${html`<style>${styleText("a{}")}</style>`}</noscript>`,
		"inside <noscript>",
	);
	// refused: a "</noscript" in the fragment, or one a value could complete
	valueErr(
		() => html`<noscript>${html`<noscript>x</noscript>`}</noscript>`,
		"inside <noscript>",
	);
	valueErr(() => html`<noscript>${html`</noscript>`}</noscript>`, "inside <noscript>");
	valueErr(
		() => html`<noscript>${html`<p title="</noscript>">`}</noscript>`,
		"inside <noscript>",
	);
	valueErr(
		() => html`<noscript>${html`<p title="</noscrip${"t "}">`}</noscript>`,
		"inside <noscript>",
	);
	// propagates through nesting, arrays and join()
	const bad = html`<div>${html`<script>${jsonScript(1)}</script>`}</div>`;
	valueErr(
		() => html`<noscript>${html`<p>${bad}</p>`}</noscript>`,
		"inside <noscript>",
	);
	valueErr(() => html`<noscript>${[link("/a"), bad]}</noscript>`, "inside <noscript>");
	valueErr(
		() => html`<noscript>${join([link("/a"), bad])}</noscript>`,
		"inside <noscript>",
	);
	valueErr(
		() => html`<noscript>${join([link("/a")], html`</noscript>`)}</noscript>`,
		"inside <noscript>",
	);
	// outside <noscript> all of these are fine
	assert.deepStrictEqual(
		String(html`<div>${bad}</div>`),
		"<div><div><script>1</script></div></div>",
	);
	// unsafeRaw is unchecked, as everywhere
	assert.deepStrictEqual(
		String(html`<noscript>${unsafeRaw("</noscript>")}</noscript>`),
		"<noscript></noscript></noscript>",
	);
	// both rules apply inside <svg> inside <noscript>
	assert.deepStrictEqual(
		String(html`<noscript><svg>${html`<circle r="1"/>`}</svg></noscript>`),
		'<noscript><svg><circle r="1"/></svg></noscript>',
	);
	valueErr(
		() => html`<noscript><svg>${html`<p>x</p>`}</svg></noscript>`,
		"inside <svg>/<math>",
	);
	valueErr(() => html`<noscript><svg>${html`<g>${bad}</g>`}</svg></noscript>`);
});
