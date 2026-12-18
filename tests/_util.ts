import assert from "node:assert/strict";
import { HtmlTemplateError, HtmlValueError } from "../src/mod.ts";
import { analyze } from "../src/scanner.ts";

/** Slot contexts of a template (tag it: `contexts\`...\``). */
export function contexts(strings: TemplateStringsArray, ..._: unknown[]): string[] {
	return analyze(strings).slots.map((s) => s.context);
}

/**
 * Asserts that `fn` throws an instance of `cls` whose message includes `msg`, and returns
 * the error. (`node:assert`'s `throws` returns nothing, and its third argument is the
 * failure message, not a check on the error's.)
 */
export function throwsOf<E extends Error>(
	fn: () => unknown,
	cls: abstract new (...args: never[]) => E,
	msg?: string,
): E {
	try {
		fn();
	} catch (e) {
		assert.ok(e instanceof cls, `expected ${cls.name}, got ${String(e)}`);
		if (msg !== undefined) {
			assert.ok(
				e.message.includes(msg),
				`expected the message to include ${JSON.stringify(msg)}: ${JSON.stringify(e.message)}`,
			);
		}
		return e;
	}
	assert.fail(`expected ${cls.name} to be thrown`);
}

/** Asserts a template error whose message includes `msg`. */
export function templateErr(fn: () => unknown, msg?: string): HtmlTemplateError {
	return throwsOf(fn, HtmlTemplateError, msg);
}

/** Asserts a value error whose message includes `msg`. */
export function valueErr(fn: () => unknown, msg?: string): HtmlValueError {
	return throwsOf(fn, HtmlValueError, msg);
}

/** Deterministic PRNG (mulberry32). */
export function prng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const PIECES = [
	"<",
	">",
	'"',
	"'",
	"&",
	"=",
	"/",
	":",
	" ",
	"\t",
	"\n",
	"\r",
	"`",
	";",
	"#",
	"?",
	",",
	"script",
	"javascript",
	"onerror",
	"style",
	"svg",
	"math",
	"noscript",
	"title",
	"textarea",
	"srcdoc",
	"<!--",
	"-->",
	"--!>",
	"</",
	"<!",
	"<![CDATA[",
	"]]>",
	"&#x6a;",
	"&lt;",
	"&quot;",
	"&#39;",
	"\u2028",
	"\u2029",
	"\0",
	"\uD800",
	"\uDC00",
	"x",
	"a",
	"1",
	"data:",
	"http:",
	"JaVaScRiPt:",
];

/** A random adversarial string built from HTML-significant pieces. */
export function adversarial(rnd: () => number, maxPieces = 12): string {
	const n = 1 + Math.floor(rnd() * maxPieces);
	let s = "";
	for (let i = 0; i < n; i++) s += PIECES[Math.floor(rnd() * PIECES.length)];
	return s;
}

/** Fixed corpus: OWASP-style filter-evasion vectors and raw-text breakouts. */
export const VECTORS: readonly string[] = [
	"<script>alert(1)</script>",
	"<img src=x onerror=alert(1)>",
	'"><img src=x onerror=alert(1)>',
	"'><img src=x onerror=alert(1)>",
	"\"'><",
	"javascript:alert(1)",
	"JaVaScRiPt:alert(1)",
	" javascript:alert(1)",
	"\tjava\tscript:alert(1)",
	"java\nscript:alert(1)",
	"\x01javascript:alert(1)",
	"jav&#x09;ascript:alert(1)",
	"&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1)",
	"vbscript:msgbox(1)",
	"data:text/html,<script>alert(1)</script>",
	"</script><script>alert(1)</script>",
	"</noscript><img src=x onerror=alert(1)>",
	"</NOSCRIPT/><img src=x onerror=alert(1)>",
	"</SCRIPT ><img src=x onerror=alert(1)>",
	"</script/><img src=x onerror=alert(1)>",
	"<!--<script>",
	"--><img src=x onerror=alert(1)>",
	"</style><img src=x onerror=alert(1)>",
	"</title><img src=x onerror=alert(1)>",
	"</textarea><img src=x onerror=alert(1)>",
	"<svg onload=alert(1)>",
	'<math><mi//xlink:href="data:x,<script>alert(1)</script>">',
	'<a href="javascript:alert(1)">x</a>',
	"<![CDATA[<img src=x onerror=alert(1)>]]>",
	"x onmouseover=alert(1) y=",
	'" onmouseover="alert(1)',
	"' onmouseover='alert(1)",
	"\u2028\u2029",
	"\0",
	"\uD800",
	"/",
	"<",
	"-",
	"!",
	"",
	"${…}",
];

/** Builds a template object from parts, for tests that generate templates in a loop. */
export function tpl(...parts: string[]): TemplateStringsArray {
	return Object.freeze(Object.assign([...parts], { raw: Object.freeze([...parts]) }));
}
