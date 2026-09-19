/**
 * Policy-free helpers: jsonScript, scriptText, styleText, unsafeRaw, join.
 */
import { describe, HtmlValueError } from "./errors.ts";
import { escapeHtml } from "./escape.ts";
import { type RenderState, renderValue } from "./render.ts";
import { slotInfo } from "./scanner.ts";
import {
	isNeutral,
	isNoscriptSafe,
	isSelectSafe,
	isTrusted,
	makeTrusted,
	trustedString,
} from "./trusted.ts";
import type { Renderable, SafeHtml, Trusted } from "./types.ts";

const JSON_ESCAPES: Readonly<Record<string, string>> = {
	"<": "\\u003c",
	">": "\\u003e",
	"&": "\\u0026",
	"\u2028": "\\u2028",
	"\u2029": "\\u2029",
};

/**
 * `JSON.stringify(value, null, space)` made safe for `<script>` raw text: `<`, `>`, `&`,
 * U+2028 and U+2029 become `\uXXXX` escapes. The result is valid JSON decoding to the same
 * value, and a valid JavaScript expression. Accepted in `script` context only.
 *
 * Throws `HtmlValueError` when there is no JSON representation (a function, symbol or
 * `undefined` at the root). `JSON.stringify`'s own errors (cycles, BigInt) propagate.
 */
export function jsonScript(value: unknown, space?: number): Trusted<"json"> {
	if (space !== undefined && typeof space !== "number") {
		throw new HtmlValueError("jsonScript(): space must be a number", {
			received: describe(space),
		});
	}
	const json = JSON.stringify(value, null, space);
	if (json === undefined) {
		throw new HtmlValueError("jsonScript(): the value has no JSON representation", {
			received: describe(value),
		});
	}
	return makeTrusted(
		"json",
		json.replace(/[<>&\u2028\u2029]/g, (c) => JSON_ESCAPES[c]),
	);
}

// "<" followed by a proper prefix of "/script" or "!--" at the very end
const SCRIPT_TAIL = /<(?:\/(?:s(?:c(?:r(?:i(?:p)?)?)?)?)?|!-?)?$/i;
// "<" followed by a proper prefix of "/style" at the very end
const STYLE_TAIL = /<(?:\/(?:s(?:t(?:y(?:l)?)?)?)?)?$/i;

/**
 * Inline JavaScript that is code, not data. Every case-insensitive `</script` becomes
 * `<\/script`, every `<!--` becomes `\x3C!--`, and a `<` that ends the source (alone or
 * followed by the start of `/script` or `!--`) becomes `\x3C`, so the value can't complete
 * those sequences with the static text after it. Accepted in `script` context only.
 */
export function scriptText(source: string): Trusted<"js"> {
	if (typeof source !== "string") {
		throw new HtmlValueError("scriptText() takes a string", {
			received: describe(source),
		});
	}
	const s = source
		.replace(/<\/(script)/gi, "<\\/$1")
		.replace(/<!--/g, "\\x3C!--")
		.replace(SCRIPT_TAIL, (m) => "\\x3C" + m.slice(1));
	return makeTrusted("js", s);
}

/**
 * Inline CSS. Every case-insensitive `</style` becomes `<\/style`, and a `<` that ends the
 * source (alone or followed by the start of `/style`) becomes `\00003C`. Other `<` are kept
 * (media-query ranges use them). Prevents breakout, not CSS injection. Accepted in `style`
 * context only.
 */
export function styleText(source: string): Trusted<"css"> {
	if (typeof source !== "string") {
		throw new HtmlValueError("styleText() takes a string", {
			received: describe(source),
		});
	}
	const s = source
		.replace(/<\/(style)/gi, "<\\/$1")
		.replace(STYLE_TAIL, (m) => "\\00003C" + m.slice(1));
	return makeTrusted("css", s);
}

/**
 * The escape hatch: inserted verbatim in any context, with no checks. Means *trusted*, never
 * *cleaned*.
 */
export function unsafeRaw(value: string): Trusted<"unsafe"> {
	if (typeof value !== "string") {
		throw new HtmlValueError("unsafeRaw() takes a string", {
			received: describe(value),
		});
	}
	return makeTrusted("unsafe", value);
}

const TEXT_SLOT = slotInfo("text");

/**
 * Renders each value under the `text` rules, separated by `separator` (a string is escaped,
 * `html` is inserted as is). `null`, `undefined` and booleans are skipped, so
 * `join([a, cond && b], " · ")` leaves no stray separator.
 */
export function join(
	values: readonly Renderable[],
	separator: string | SafeHtml = "",
): SafeHtml {
	if (!Array.isArray(values)) {
		throw new HtmlValueError("join() takes an array", { received: describe(values) });
	}
	const st: RenderState = { neutral: true, noscript: true, select: true };
	let sep: string;
	if (typeof separator === "string") sep = escapeHtml(separator);
	else if (isTrusted(separator, "html")) {
		sep = trustedString(separator);
		if (!isNeutral(separator)) st.neutral = false;
		if (!isNoscriptSafe(separator)) st.noscript = false;
		if (!isSelectSafe(separator)) st.select = false;
	} else {
		throw new HtmlValueError("join(): the separator must be a string or html``", {
			received: describe(separator),
		});
	}
	let out = "";
	let first = true;
	for (let i = 0; i < values.length; i++) {
		const v = values[i];
		if (v === null || v === undefined || typeof v === "boolean") continue;
		const r = renderValue(v, TEXT_SLOT, undefined, undefined, st);
		out += first ? r : sep + r;
		first = false;
	}
	return makeTrusted("html", out, st.neutral, st.noscript, st.select);
}
