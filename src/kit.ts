/**
 * The URL-policy-bound API: `createHtml()` and the default kit.
 */
import { describe, HtmlValueError } from "./errors.ts";
import { escapeHtml } from "./escape.ts";
import { type RenderState, renderValue } from "./render.ts";
import { analyze, templateError, URL_ATTRIBUTES } from "./scanner.ts";
import { isTrusted, makeTrusted, trustedString } from "./trusted.ts";
import type {
	AttrValue,
	HtmlKit,
	HtmlOptions,
	Renderable,
	SafeAttrs,
	SafeHtml,
	SafeSrcset,
	SafeUrl,
	SrcsetCandidate,
} from "./types.ts";
import { createPolicy, normalizeSchemes, vetUrl } from "./url.ts";

const ATTR_NAME = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;
const DESCRIPTOR = /^(?:\d+(?:\.\d+)?x|\d+w)$/;
const BLANK = /^[\t\n\f\r ]*$/;

/** Percent-encodes what would break `srcset` parsing: ASCII whitespace, edge commas. */
function encodeSrcsetUrl(u: string): string {
	return u
		.replace(
			/[\t\n\f\r ]/g,
			(c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"),
		)
		.replace(/^,+|,+$/g, (m) => "%2C".repeat(m.length));
}

/**
 * Creates a kit whose `html`, `attrs`, `url` and `srcset` use the given URL policy.
 * Throws `TypeError` on malformed options.
 */
export function createHtml(options: HtmlOptions = {}): HtmlKit {
	const policy = createPolicy(options);
	const schemeLists = new WeakMap<readonly string[], ReadonlySet<string>>();

	function html(strings: TemplateStringsArray, ...values: Renderable[]): SafeHtml {
		const a = analyze(strings);
		const slots = a.slots;
		if (values.length !== slots.length) {
			throw templateError(
				strings,
				"html must be called as a tagged template: html`…`",
			);
		}
		const st: RenderState = {
			neutral: a.neutral,
			noscript: a.noscript,
			select: a.select,
		};
		let out = strings[0];
		for (let i = 0; i < slots.length; i++) {
			const slot = slots[i];
			if (slot.scheme !== "" && !policy.schemes.has(slot.scheme)) {
				throw templateError(
					strings,
					`the static URL text before the slot uses the scheme "${slot.scheme}:", which this kit does not allow; build the whole URL in code and pass it through url(value, { schemes })`,
					i,
				);
			}
			out += renderValue(values[i], slot, i, policy, st) + strings[i + 1];
		}
		return makeTrusted("html", out, st.neutral, st.noscript, st.select);
	}

	function attrValue(lower: string, value: unknown, n: number): string {
		if (lower === "srcset" || lower === "imagesrcset") {
			if (isTrusted(value, "srcset")) return escapeHtml(trustedString(value));
			if (isTrusted(value, "unsafe")) return trustedString(value);
			throw new HtmlValueError(`attrs(): "${lower}" takes srcset([…])`, {
				received: describe(value),
			});
		}
		switch (typeof value) {
			case "string":
			case "number":
			case "bigint": {
				const s = String(value);
				if (!URL_ATTRIBUTES.has(lower) && lower !== "data") return escapeHtml(s);
				return escapeHtml(
					vetUrl(s, policy, undefined, lower) ?? policy.blockedUrl,
				);
			}
			case "object":
				if (isTrusted(value, "url") || isTrusted(value, "srcset")) {
					return escapeHtml(trustedString(value));
				}
				if (isTrusted(value, "unsafe")) return trustedString(value);
		}
		throw new HtmlValueError(
			`attrs(): the value of attribute #${n} has no attribute rendering`,
			{
				received: describe(value),
			},
		);
	}

	function attrs(record: Readonly<Record<string, AttrValue>>): SafeAttrs {
		if (
			record === null ||
			typeof record !== "object" ||
			Array.isArray(record) ||
			isTrusted(record)
		) {
			throw new HtmlValueError("attrs() takes a plain object", {
				received: describe(record),
			});
		}
		let out = "";
		const names = Object.keys(record);
		for (let n = 0; n < names.length; n++) {
			const name = names[n];
			if (!ATTR_NAME.test(name)) {
				throw new HtmlValueError(
					`attrs(): attribute #${n} has an invalid name (must match ${ATTR_NAME})`,
					{ received: "attribute name" },
				);
			}
			const lower = name.toLowerCase();
			if (lower.startsWith("on")) {
				throw new HtmlValueError(
					`attrs(): attribute #${n} is an event handler (on*)`,
					{
						received: "attribute name",
					},
				);
			}
			if (lower === "srcdoc" || lower === "ping") {
				throw new HtmlValueError(`attrs(): "${lower}" is not supported`, {
					received: "attribute name",
				});
			}
			const value = record[name];
			if (value === null || value === undefined || value === false) continue;
			out +=
				value === true
					? " " + name
					: " " + name + '="' + attrValue(lower, value, n) + '"';
		}
		return makeTrusted("attrs", out);
	}

	function url(value: string, options?: { schemes?: readonly string[] }): SafeUrl {
		if (typeof value !== "string") {
			throw new HtmlValueError("url() takes a string", {
				received: describe(value),
			});
		}
		let schemes = policy.schemes;
		const list = options?.schemes;
		if (list !== undefined) {
			// cache only frozen lists: a mutable array could change between calls
			schemes = schemeLists.get(list) ?? normalizeSchemes(list);
			if (Object.isFrozen(list)) schemeLists.set(list, schemes);
		}
		return makeTrusted(
			"url",
			vetUrl(value, policy, undefined, undefined, schemes) ?? policy.blockedUrl,
		);
	}

	function srcset(candidates: readonly SrcsetCandidate[]): SafeSrcset {
		if (!Array.isArray(candidates)) {
			throw new HtmlValueError("srcset() takes an array", {
				received: describe(candidates),
			});
		}
		const parts: string[] = [];
		for (let n = 0; n < candidates.length; n++) {
			const c = candidates[n];
			if (c === null || typeof c !== "object") {
				throw new HtmlValueError(`srcset(): candidate #${n} must be an object`, {
					received: describe(c),
				});
			}
			const { url: u, descriptor } = c;
			if (
				descriptor !== undefined &&
				(typeof descriptor !== "string" || !DESCRIPTOR.test(descriptor))
			) {
				throw new HtmlValueError(
					`srcset(): candidate #${n} has an invalid descriptor (expected e.g. "2x", "1.5x", "800w")`,
					{ received: describe(descriptor) },
				);
			}
			let vetted: string | null;
			if (typeof u === "string") {
				vetted = vetUrl(u, policy, undefined, "srcset");
			} else if (isTrusted(u, "url")) vetted = trustedString(u);
			else {
				throw new HtmlValueError(
					`srcset(): candidate #${n} url must be a string or url()`,
					{
						received: describe(u),
					},
				);
			}
			if (vetted === null || BLANK.test(vetted)) continue;
			const enc = encodeSrcsetUrl(vetted);
			parts.push(descriptor ? `${enc} ${descriptor}` : enc);
		}
		return makeTrusted("srcset", parts.join(", "));
	}

	return Object.freeze({ html, attrs, url, srcset });
}

const defaultKit: HtmlKit = createHtml();

/** The template tag of the default kit. Every interpolated value is escaped for its context. */
export const html: HtmlKit["html"] = defaultKit.html;
/** `attrs()` of the default kit. */
export const attrs: HtmlKit["attrs"] = defaultKit.attrs;
/** `url()` of the default kit. */
export const url: HtmlKit["url"] = defaultKit.url;
/** `srcset()` of the default kit. */
export const srcset: HtmlKit["srcset"] = defaultKit.srcset;
