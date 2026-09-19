/**
 * Shared public types.
 */

/** The kinds of trusted value this package produces. */
export type TrustedKind =
	| "html" // html``, join()
	| "attrs" // attrs()
	| "url" // url()
	| "srcset" // srcset()
	| "json" // jsonScript()
	| "js" // scriptText()
	| "css" // styleText()
	| "unsafe"; // unsafeRaw()

/**
 * An immutable, branded value produced by this package. `String(v)`, `v.toString()` and
 * `JSON.stringify(v)` give its string.
 */
export interface Trusted<K extends TrustedKind = TrustedKind> {
	/** Which helper produced the value; decides where it may be interpolated. */
	readonly kind: K;
	/** The string. */
	toString(): string;
	/** The string, so `JSON.stringify` serializes the value as a plain string. */
	toJSON(): string;
}

/** Markup built by `html` or `join()`. */
export type SafeHtml = Trusted<"html">;
/** An attribute list built by `attrs()`. */
export type SafeAttrs = Trusted<"attrs">;
/** A scheme-vetted (not escaped) URL built by `url()`. */
export type SafeUrl = Trusted<"url">;
/** A vetted (not escaped) `srcset` value built by `srcset()`. */
export type SafeSrcset = Trusted<"srcset">;

/** What may be interpolated into `html`. Anything else is a type error and a runtime error. */
export type Renderable =
	| Trusted
	| string
	| number
	| bigint
	| boolean
	| null
	| undefined
	| readonly Renderable[];

/** A value accepted by `attrs()`. */
export type AttrValue =
	| string
	| number
	| bigint
	| boolean
	| null
	| undefined
	| Trusted<"url" | "srcset" | "unsafe">;

/** One `srcset` candidate. */
export interface SrcsetCandidate {
	/** Checked against the URL policy unless it is a `SafeUrl`. */
	url: string | SafeUrl;
	/** `"2x"`, `"1.5x"`, `"800w"`. Omitted means `1x`. */
	descriptor?: string;
}

/**
 * Where a slot sits in the template, as worked out from the static markup.
 *
 * - `text`: element content.
 * - `rcdata`: content of `<title>` or `<textarea>` (text only, no markup).
 * - `attr-list`: inside a start tag, where an attribute may begin.
 * - `attr-value`: inside a quoted attribute value.
 * - `url`: a URL attribute value that the slot starts.
 * - `srcset`: a `srcset` / `imagesrcset` value.
 * - `script`: `<script>` raw text.
 * - `style`: `<style>` raw text.
 */
export type SlotContext =
	| "text"
	| "rcdata"
	| "attr-list"
	| "attr-value"
	| "url"
	| "srcset"
	| "script"
	| "style";

/** Passed to `HtmlOptions.onBlockedUrl`. */
export interface BlockedUrlInfo {
	/** The URL as given. */
	url: string;
	/** Lowercased tag name, when known. */
	tag?: string;
	/** Lowercased attribute name, when known. */
	attribute?: string;
}

/** URL policy of a kit (see `createHtml`). */
export interface HtmlOptions {
	/**
	 * Allowed URL schemes, case-insensitive, without the colon.
	 * Default: `["http", "https", "mailto", "tel"]`.
	 */
	urlSchemes?: readonly string[];
	/** What a blocked URL renders as. Default: `"about:invalid#blocked"`. */
	blockedUrl?: string;
	/** Called once per blocked URL, e.g. to log a probe. May throw; that propagates. */
	onBlockedUrl?: (info: BlockedUrlInfo) => void;
}

/** The URL-policy-bound part of the API. `createHtml()` returns one. */
export interface HtmlKit {
	/** The template tag. Every interpolated value is escaped for the place it appears. */
	html(strings: TemplateStringsArray, ...values: Renderable[]): SafeHtml;
	/** An attribute list for a slot in attribute-list position: `<button ${attrs({...})}>`. */
	attrs(record: Readonly<Record<string, AttrValue>>): SafeAttrs;
	/** Checks `value` against the scheme allowlist. `schemes` replaces the kit's list. */
	url(value: string, options?: { schemes?: readonly string[] }): SafeUrl;
	/** A `srcset` value. Blocked candidates are dropped. */
	srcset(candidates: readonly SrcsetCandidate[]): SafeSrcset;
}
