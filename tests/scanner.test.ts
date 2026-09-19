// deno-fmt-ignore-file
// (deno fmt rewrites the contents of html`…` templates; these tests assert on them byte for byte)
import { assertEquals } from "@std/assert";
import { html, HtmlTemplateError } from "../src/mod.ts";
import { contexts as c, templateErr } from "./_util.ts";

const x = "x";

Deno.test("text and RCDATA", () => {
	assertEquals(c`<p>${x}</p>`, ["text"]);
	assertEquals(c`${x}`, ["text"]);
	assertEquals(c`a ${x} b ${x}`, ["text", "text"]);
	assertEquals(c`<title>${x}</title>`, ["rcdata"]);
	assertEquals(c`<textarea>a${x}</textarea>`, ["rcdata"]);
	assertEquals(c`<TITLE>${x}</TITLE >`, ["rcdata"]);
	// static markup inside RCDATA is text, not markup
	assertEquals(c`<title><!-- <b title="${x}"></title><p>${x}</p>`, ["rcdata", "text"]);
	assertEquals(c`<textarea></textareax>${x}</textarea>`, ["rcdata"]);
	// "<" followed by a non-letter is text
	assertEquals(c`a < b ${x} <1 ${x} <= ${x}`, ["text", "text", "text"]);
});

Deno.test("attribute list positions", () => {
	assertEquals(c`<div ${x}>`, ["attr-list"]);
	assertEquals(c`<input disabled ${x}>`, ["attr-list"]);
	assertEquals(c`<a href="x"${x}>`, ["attr-list"]);
	assertEquals(c`<a href='x' ${x}/>`, ["attr-list"]);
	assertEquals(c`<div ${x} ${x}>`, ["attr-list", "attr-list"]);
	assertEquals(c`<div ${x}${x}>`, ["attr-list", "attr-list"]);
	assertEquals(c`<div\n\t${x}\n>`, ["attr-list"]);
	assertEquals(c`<a href=x ${x}>`, ["attr-list"]);
	templateErr(() => html`<div ${x}class="a">`, "must be followed by whitespace");
	templateErr(() => html`<input disabled ${x}="1">`, "must be followed by whitespace");
	templateErr(() => html`<input disabled ${x} ="1">`, 'followed by "="');
	templateErr(() => html`<br/${x}>`, 'right after "/"');
	templateErr(() => html`</div ${x}>`, "end tag");
});

Deno.test("tag and attribute names are static", () => {
	templateErr(() => html`<${x}>`, "tag name");
	templateErr(() => html`</${x}>`, "tag name");
	templateErr(() => html`<h${x}>`, "tag name");
	templateErr(() => html`<div data-${x}="1">`, "attribute name");
	templateErr(() => html`<input disabled${x}>`, "attribute name");
});

Deno.test("unquoted values", () => {
	templateErr(() => html`<a href=${x}>`, "unquoted");
	templateErr(() => html`<a href= ${x}>`, "unquoted");
	templateErr(() => html`<a href=x${x}>`, "unquoted");
	templateErr(() => html`<a title=x${x} class="y">`, "unquoted");
});

Deno.test("quoted values: plain, event handlers, srcdoc, ping, srcset", () => {
	assertEquals(c`<p title="${x}">`, ["attr-value"]);
	assertEquals(c`<p title='${x}'>`, ["attr-value"]);
	assertEquals(c`<p class="a ${x} b ${x}">`, ["attr-value", "attr-value"]);
	assertEquals(c`<p style="color: ${x}">`, ["attr-value"]);
	assertEquals(c`<p title="a>b" data-x="${x}">`, ["attr-value"]);
	assertEquals(c`<p title='"' data-x="'${x}'">`, ["attr-value"]);
	assertEquals(c`<P TITLE="${x}">`, ["attr-value"]);
	templateErr(() => html`<button onclick="${x}">`, "event-handler");
	templateErr(() => html`<button ONCLICK="go(${x})">`, "event-handler");
	templateErr(() => html`<iframe srcdoc="${x}">`, "srcdoc");
	templateErr(() => html`<a ping="${x}">`, "ping");
	assertEquals(c`<img srcset="${x}">`, ["srcset"]);
	assertEquals(c`<img srcset=" ${x} ">`, ["srcset"]);
	assertEquals(c`<link imagesrcset="${x}">`, ["srcset"]);
	templateErr(() => html`<img srcset="${x}, b.png 2x">`, "whole value");
	templateErr(() => html`<img srcset="a.png 1x, ${x}">`, "whole value");
	templateErr(() => html`<img srcset="${x}${x}">`, "whole value");
});

Deno.test("URL attributes: prefix rules", () => {
	assertEquals(c`<a href="${x}">`, ["url"]);
	assertEquals(c`<a href=" ${x} ">`, ["url"]);
	assertEquals(c`<img src="${x}">`, ["url"]);
	assertEquals(c`<form action="${x}">`, ["url"]);
	assertEquals(c`<button formaction="${x}">`, ["url"]);
	assertEquals(c`<video poster="${x}">`, ["url"]);
	assertEquals(c`<q cite="${x}">`, ["url"]);
	assertEquals(c`<use xlink:href="${x}">`, ["url"]);
	assertEquals(c`<object data="${x}">`, ["url"]);
	assertEquals(c`<div data="${x}">`, ["attr-value"]); // data is a URL on <object> only
	// the slot settles the scheme, then the value may continue with / ? #
	assertEquals(c`<a href="${x}/p/${x}">`, ["url", "attr-value"]);
	assertEquals(c`<a href="${x}?q=${x}#${x}">`, ["url", "attr-value", "attr-value"]);
	assertEquals(c`<a href="${x}#top">`, ["url"]);
	templateErr(() => html`<a href="${x}${x}">`, "slot alone");
	templateErr(() => html`<a href="${x}:x">`, "slot alone");
	templateErr(() => html`<a href="${x}x">`, "slot alone");
	templateErr(() => html`<a href="${x} /x">`, "slot alone");
	templateErr(() => html`<a href="${x}\n:x">`, "slot alone");
	// the static prefix settles the scheme
	assertEquals(c`<a href="/items/${x}">`, ["attr-value"]);
	assertEquals(c`<a href="./${x}">`, ["attr-value"]);
	assertEquals(c`<a href="#${x}">`, ["attr-value"]);
	assertEquals(c`<a href="?q=${x}">`, ["attr-value"]);
	assertEquals(c`<a href="//cdn/${x}">`, ["attr-value"]);
	assertEquals(c`<a href="/a?b=1&amp;c=${x}">`, ["attr-value"]);
	assertEquals(c`<a href="items/${x}">`, ["attr-value"]);
	assertEquals(c`<a href="https://x.com/${x}">`, ["attr-value"]);
	assertEquals(c`<a href="mailto:${x}">`, ["attr-value"]);
	// ...or it could still become one
	templateErr(() => html`<a href="java${x}">`, "ambiguous");
	templateErr(() => html`<a href="http${x}://x">`, "ambiguous");
	templateErr(() => html`<a href="a.b-c+d${x}">`, "ambiguous");
	templateErr(() => html`<a href="&#x6a;ava${x}">`, "ambiguous");
	templateErr(() => html`<a href="java&#x73;${x}">`, "ambiguous");
	templateErr(() => html`<a href="\tjava\nscript${x}">`, "ambiguous");
	// a static scheme outside the kit's allowlist
	templateErr(() => html`<a href="javascript:go('${x}')">`, 'scheme "javascript:"');
	templateErr(() => html`<a href=" JavaScript:${x}">`, 'scheme "javascript:"');
	templateErr(() => html`<img src="data:image/png;base64,${x}">`, 'scheme "data:"');
});

Deno.test("raw text: script and style", () => {
	assertEquals(c`<script>${x}</script>`, ["script"]);
	assertEquals(c`<script type="application/ld+json">${x}</script>`, ["script"]);
	assertEquals(c`<script>const a = ${x}, b = ${x};</script>`, ["script", "script"]);
	assertEquals(c`<style>${x}</style>`, ["style"]);
	// <script/> still starts raw text (the self-closing flag is ignored)
	assertEquals(c`<script/>${x}</script>`, ["script"]);
	// raw text ends at </script + whitespace, / or >, case-insensitive
	assertEquals(c`<SCRIPT>${x}</SCRIPT >${x}`, ["script", "text"]);
	assertEquals(c`<script>${x}</script/>${x}`, ["script", "text"]);
	assertEquals(c`<script>"</scripts>"${x}</script>`, ["script"]);
	assertEquals(c`<style>a{}</STYLE\n>${x}`, ["text"]);
	// tags, comments and quotes inside raw text are not markup
	assertEquals(c`<script>"<p title='"${x}</script>`, ["script"]);
	assertEquals(c`<style>/* <!-- " */${x}</style>`, ["style"]);
	// attributes with ">" in them do not end the start tag
	assertEquals(c`<script data-x="a>b">${x}</script>`, ["script"]);
});

Deno.test("raw text: a slot may not complete a closing sequence", () => {
	templateErr(() => html`<script>if (a <${x}) {}</script>`, "add a space");
	templateErr(() => html`<script></${x}</script>`, "add a space");
	templateErr(() => html`<script></SCRIP${x}</script>`, "add a space");
	templateErr(() => html`<script><!-${x}</script>`, "add a space");
	templateErr(() => html`<script><!${x}</script>`, "add a space");
	templateErr(() => html`<style></sty${x}</style>`, "add a space");
	templateErr(() => html`<title></titl${x}</title>`, "add a space");
	templateErr(() => html`<textarea><${x}</textarea>`, "add a space");
	assertEquals(c`<script>if (a < ${x}) {}</script>`, ["script"]);
	assertEquals(c`<style>@media (width < ${x}) {}</style>`, ["style"]);
	// "<!-" is harmless in style
	assertEquals(c`<style><!-${x}</style>`, ["style"]);
});

Deno.test('"<!--" inside <script> is refused (escape states are not modeled)', () => {
	templateErr(() => html`<script><!-- legacy --></script>`, "<!--");
	templateErr(() => html`<script><!--<script></script>${x}--></script>`, "<!--");
	// but fine in style and outside
	assertEquals(c`<style><!-- a{} --></style>${x}`, ["text"]);
});

Deno.test("unsupported raw-text elements", () => {
	templateErr(() => html`<noscript>${x}</noscript>`, "<noscript>");
	templateErr(() => html`<iframe>${x}</iframe>`, "<iframe>");
	templateErr(() => html`<xmp>${x}</xmp>`, "<xmp>");
	templateErr(() => html`<noembed>${x}</noembed>`, "<noembed>");
	templateErr(() => html`<noframes>${x}</noframes>`, "<noframes>");
	// scanned to their end tag without slots
	assertEquals(c`<noscript><p title="</noscript>${x}`, ["text"]);
	templateErr(() => html`<plaintext>${x}`, "<plaintext>");
	templateErr(() => html`<plaintext>`, "ends inside <plaintext>");
});

Deno.test("comments and declarations", () => {
	templateErr(() => html`<!-- ${x} -->`, "comment");
	templateErr(() => html`<!--${x}-->`, "comment");
	templateErr(() => html`<!${x}>`, "comment");
	templateErr(() => html`<!-${x}->`, "comment");
	templateErr(() => html`<!doctype ${x}>`, "comment");
	templateErr(() => html`<?xml ${x}?>`, "comment");
	templateErr(() => html`</ ${x}>`, "comment");
	templateErr(() => html`<![CDATA[ x ]]>`, "CDATA");
	templateErr(() => html`<p><![cdata[ x ]]>`, "CDATA");
	// comments that contain < and " do not confuse the scanner
	assertEquals(c`<!-- <p title=" -->${x}`, ["text"]);
	assertEquals(c`<!-- a -- b --!>${x}`, ["text"]);
	assertEquals(c`<!-->${x}`, ["text"]);
	assertEquals(c`<!--->${x}`, ["text"]);
	assertEquals(c`<!doctype html><html lang="${x}">`, ["attr-value"]);
	assertEquals(c`</>${x}`, ["text"]);
});

Deno.test("end of template must be back in text", () => {
	templateErr(() => html`<div class="x">${x}<b title="`, "ends inside a tag");
	templateErr(() => html`<p>${x}<`, "ends inside a tag");
	templateErr(() => html`<p>${x}</`, "ends inside a tag");
	templateErr(() => html`<p>${x}<b`, "ends inside a tag");
	templateErr(() => html`${x}<script>`, "ends inside <script>");
	templateErr(() => html`${x}<style>a{}`, "ends inside <style>");
	templateErr(() => html`${x}<title>`, "ends inside <title>");
	templateErr(() => html`${x}<!-- `, "ends inside a comment");
	templateErr(() => html`${x}<!doctype html`, "ends inside a comment");
	templateErr(() => html`${x}<script></script`, "ends inside <script>");
	// unclosed normal elements are fine
	assertEquals(c`<div><p>${x}`, ["text"]);
});

Deno.test("a < or </ at a chunk end (slot follows) is refused", () => {
	templateErr(() => html`a <${x}`, "tag name");
	templateErr(() => html`a </${x}`, "tag name");
});

Deno.test("excerpts: static text only, slot marked, trimmed", () => {
	const e = templateErr(() => html`<p>${"SECRET"}</p><a href=${"SECRET2"}>`);
	assertEquals(e.slot, 1);
	assertEquals(e.excerpt, "<p>${…}</p><a href=${⟨here⟩}>");
	assertEquals(e.message.includes("SECRET"), false);
	const long = templateErr(
		() =>
			html`<div>${1}${2}${3} aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa <b ${x}class="x"> bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb</div>`,
	);
	assertEquals(long.excerpt.startsWith("…"), true);
	assertEquals(long.excerpt.endsWith("…"), true);
	assertEquals(long.excerpt.includes("<b ${⟨here⟩}class"), true);
	// whitespace collapses
	const ws = templateErr(() => html`<p>\n\n\t<a href=${x}>`);
	assertEquals(ws.excerpt, "<p> <a href=${⟨here⟩}>");
	// non-slot errors mark the offset
	const off = templateErr(() => html`<p>${x}</p><![CDATA[x]]>`);
	assertEquals(off.slot, undefined);
	assertEquals(off.excerpt, "<p>${…}</p>⟨here⟩<![CDATA[x]]>");
});

Deno.test("genuine template objects only", () => {
	const tag = html as unknown as (...a: unknown[]) => unknown;
	templateErr(() => tag("<p>x</p>"), "tagged template");
	templateErr(() => tag(["<p>", "</p>"], "x"), "tagged template");
	templateErr(() => tag(Object.freeze(["<p>", "</p>"]), "x"), "tagged template");
	const fake = Object.freeze(Object.assign(["<p>", "</p>"], { raw: ["<p>", "</p>"] }));
	templateErr(() => tag(fake, "x"), "tagged template");
	// arity mismatch
	const strings = ((s: TemplateStringsArray, ..._: unknown[]) => s)`<p>${1}</p>`;
	templateErr(() => tag(strings), "tagged template");
	templateErr(() => tag(strings, 1, 2), "tagged template");
});

Deno.test("invalid escape sequences are template errors", () => {
	const tag = html as unknown as (s: TemplateStringsArray) => unknown;
	// a tagged template with an invalid escape gets an undefined cooked string
	const strings = ((s: TemplateStringsArray) => s)`<p>\unicode</p>`;
	const e = templateErr(() => tag(strings), "invalid escape");
	assertEquals(e.excerpt.includes("\\unicode"), true);
});

Deno.test("a failed analysis rethrows on every render", () => {
	const bad = (v: string) => html`<a href=${v}>`;
	const e1 = templateErr(() => bad("a"));
	const e2 = templateErr(() => bad("b"));
	assertEquals(e1 instanceof HtmlTemplateError, true);
	assertEquals(e1.message, e2.message);
});
