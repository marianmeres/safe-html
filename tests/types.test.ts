// deno-fmt-ignore-file
// (deno fmt rewrites the contents of html`…` templates; these tests assert on them byte for byte)
// Type-level tests: `deno test` type-checks this file, so each @ts-expect-error must hold.
import assert from "node:assert/strict";
import { test } from "node:test";
import { attrs, html, type Renderable, type SafeHtml, srcset, url } from "../src/mod.ts";

test("types: only renderable values can be interpolated", () => {
	const reject = () => {
		// @ts-expect-error a Date has no rendering
		html`<p>${new Date()}</p>`;
		// @ts-expect-error a plain object has no rendering
		html`<p>${{ a: 1 }}</p>`;
		// @ts-expect-error a function has no rendering
		html`<p>${() => "x"}</p>`;
		// @ts-expect-error await before rendering
		html`<p>${Promise.resolve("x")}</p>`;
		// @ts-expect-error a symbol has no rendering
		html`<p>${Symbol("x")}</p>`;
		// @ts-expect-error arrays of non-renderables
		html`<p>${[new Date()]}</p>`;
		// @ts-expect-error html is not an attribute value
		attrs({ title: html`<b>` });
		// @ts-expect-error objects are not attribute values
		attrs({ title: { a: 1 } });
		// @ts-expect-error srcset candidates need a url
		srcset([{ descriptor: "2x" }]);
	};
	const accept = (): SafeHtml[] => {
		const list: Renderable = ["a", 1, 2n, null, undefined, true, [html`<b>`, url("/")]];
		return [
			html`<p>${list}</p>`,
			html`<p ${attrs({ a: "1", b: true, c: 1, d: null, href: url("/") })}>`,
			html`<img srcset="${srcset([{ url: "/a" }, { url: url("/b"), descriptor: "2x" }])}">`,
		];
	};
	assert.deepStrictEqual(typeof reject, "function");
	assert.deepStrictEqual(accept().length, 3);
});
