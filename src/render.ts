/**
 * Rendering: value × context rules. Whether a render throws depends on a value's type or
 * trusted kind, never on the content of a string.
 */
import { describe, HtmlValueError } from "./errors.ts";
import { escapeHtml } from "./escape.ts";
import type { SlotInfo } from "./scanner.ts";
import {
	isNeutral,
	isNoscriptSafe,
	isSelectSafe,
	isTrusted,
	trustedString,
} from "./trusted.ts";
import type { SlotContext, Trusted } from "./types.ts";
import { type UrlPolicy, vetUrl } from "./url.ts";

/** Mutable state of one render. */
export interface RenderState {
	/** Stays true while every HTML fragment placed in a text slot is neutral. */
	neutral: boolean;
	/** Stays true while every HTML fragment placed in a text slot is noscript-safe. */
	noscript: boolean;
	/** Stays true while every HTML fragment placed in a text slot is select-safe. */
	select: boolean;
}

/** Guards against cyclic arrays. */
const MAX_DEPTH = 100;

const HINTS: Readonly<Record<SlotContext, string>> = {
	text: "",
	rcdata: "<title> and <textarea> hold text only: pass a string",
	"attr-list": "use attrs({ … })",
	"attr-value": "attribute values take strings, numbers or url()",
	url: "URL attributes take a string or url()",
	srcset: "use srcset([…])",
	script: "use jsonScript(data) for data, or scriptText(source) for code",
	style: "use styleText(source)",
};

/** Renders one interpolated value for a slot. */
export function renderValue(
	v: unknown,
	slot: SlotInfo,
	index: number | undefined,
	policy: UrlPolicy | undefined,
	st: RenderState,
	depth = 0,
): string {
	const ctx = slot.context;
	if (typeof v === "string") {
		if (ctx === "text" || ctx === "attr-value" || ctx === "rcdata") {
			return escapeHtml(v);
		}
		// biome-ignore lint/style/noNonNullAssertion: URL slots come from a kit, which passes its policy
		if (ctx === "url") return escapeHtml(vet(v, slot, policy!));
		return refuse(v, slot, index);
	}
	if (v === null || v === undefined || typeof v === "boolean") return "";
	if (typeof v === "object") {
		if (isTrusted(v)) {
			const out = renderTrusted(v, slot, st);
			if (out !== undefined) return out;
		} else if (
			Array.isArray(v) &&
			(ctx === "text" || ctx === "rcdata" || ctx === "attr-list")
		) {
			if (depth >= MAX_DEPTH) {
				throw new HtmlValueError("arrays nested too deeply (a cycle?)", {
					slot: index,
					context: ctx,
					received: "array",
				});
			}
			let out = "";
			for (let i = 0; i < v.length; i++) {
				out += renderValue(v[i], slot, index, policy, st, depth + 1);
			}
			return out;
		}
	} else if (typeof v === "number" || typeof v === "bigint") {
		if (ctx === "text" || ctx === "attr-value" || ctx === "rcdata") return String(v);
		// biome-ignore lint/style/noNonNullAssertion: URL slots come from a kit, which passes its policy
		if (ctx === "url") return escapeHtml(vet(String(v), slot, policy!));
	}
	return refuse(v, slot, index);
}

function renderTrusted(v: Trusted, slot: SlotInfo, st: RenderState): string | undefined {
	const ctx = slot.context;
	const s = trustedString(v);
	switch (v.kind) {
		case "unsafe":
			return s;
		case "html":
			if (ctx !== "text") return undefined;
			if (!isNeutral(v)) {
				if (slot.foreign) return undefined;
				st.neutral = false;
			}
			if (!isNoscriptSafe(v)) {
				if (slot.noscript) return undefined;
				st.noscript = false;
			}
			if (!isSelectSafe(v)) {
				if (slot.select) return undefined;
				st.select = false;
			}
			return s;
		case "attrs":
			return ctx === "attr-list" ? s : undefined;
		case "url":
			return ctx === "text" ||
				ctx === "rcdata" ||
				ctx === "attr-value" ||
				ctx === "url"
				? escapeHtml(s)
				: undefined;
		case "srcset":
			return ctx === "srcset" || ctx === "attr-value" ? escapeHtml(s) : undefined;
		case "json":
		case "js":
			return ctx === "script" ? s : undefined;
		case "css":
			return ctx === "style" ? s : undefined;
	}
	return undefined;
}

function vet(value: string, slot: SlotInfo, policy: UrlPolicy): string {
	return vetUrl(value, policy, slot.tag, slot.attr) ?? policy.blockedUrl;
}

function refuse(v: unknown, slot: SlotInfo, index: number | undefined): never {
	const ctx = slot.context;
	const received = describe(v);
	let msg: string;
	// biome-ignore lint/suspicious/noExplicitAny: probes an arbitrary value for a then() method
	if (typeof (v as any)?.then === "function") {
		msg = "async values are not supported: await before rendering";
	} else if (isTrusted(v)) {
		if (v.kind === "html" && ctx === "text") {
			msg =
				slot.foreign && !isNeutral(v)
					? "this HTML fragment can't go inside <svg>/<math>: it contains markup that parses differently there (e.g. <style>, <p>)"
					: slot.noscript && !isNoscriptSafe(v)
						? 'this HTML fragment can\'t go inside <noscript>: it has a <script>/<style> slot or a "</noscript" that would end the element'
						: "this HTML fragment can't go inside <select>: it contains a tag that older parsers ignore there (e.g. <style>, <title>, <svg>)";
		} else if (v.kind === "html" && (ctx === "attr-value" || ctx === "url")) {
			msg = "an html fragment can't be an attribute value";
		} else {
			msg = `cannot render ${received} in ${ctx} context: ${
				HINTS[ctx] || "not allowed"
			}`;
		}
	} else if (
		typeof v === "function" ||
		typeof v === "symbol" ||
		(typeof v === "object" && !Array.isArray(v))
	) {
		msg = "this value has no HTML rendering: convert it to a string first";
	} else if (Array.isArray(v)) {
		msg = `arrays render only in text and attribute-list slots, not in ${ctx} context`;
	} else msg = `cannot render ${received} in ${ctx} context: ${HINTS[ctx]}`;
	throw new HtmlValueError(msg, { slot: index, context: ctx, received });
}
