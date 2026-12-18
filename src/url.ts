/**
 * URL policy: scheme allowlist. Blocked URLs are replaced, never thrown, so data can't make a
 * render fail.
 */
import type { BlockedUrlInfo, HtmlOptions } from "./types.ts";

/** The default scheme allowlist. */
export const DEFAULT_URL_SCHEMES: readonly string[] = Object.freeze([
	"http",
	"https",
	"mailto",
	"tel",
]);

/** The default replacement for a blocked URL. */
export const DEFAULT_BLOCKED_URL = "about:invalid#blocked";

/** A kit's resolved URL policy. */
export interface UrlPolicy {
	readonly schemes: ReadonlySet<string>;
	readonly blockedUrl: string;
	readonly onBlockedUrl?: (info: BlockedUrlInfo) => void;
}

const SCHEME_NAME = /^[a-z][a-z0-9+.-]*$/;

/** Leading C0 controls and space, which the URL parser strips. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: C0 controls are what it matches
export const LEADING_C0_SPACE = /^[\x00-\x20]+/;

/** Only C0 controls and space (stripped by the URL parser at either end). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: C0 controls are what it matches
export const ONLY_C0_SPACE = /^[\x00-\x20]*$/;

/** Normalizes and validates a scheme list. Throws `TypeError` on a malformed entry (config). */
export function normalizeSchemes(list: readonly string[]): ReadonlySet<string> {
	if (!Array.isArray(list)) {
		throw new TypeError("urlSchemes must be an array of strings");
	}
	const out = new Set<string>();
	for (const entry of list) {
		const s =
			typeof entry === "string" ? entry.trim().toLowerCase().replace(/:$/, "") : "";
		if (!SCHEME_NAME.test(s)) {
			throw new TypeError(
				`Invalid URL scheme in urlSchemes: ${JSON.stringify(entry)}`,
			);
		}
		out.add(s);
	}
	return out;
}

/** Resolves kit options into a policy. */
export function createPolicy(options: HtmlOptions = {}): UrlPolicy {
	const blockedUrl = options.blockedUrl ?? DEFAULT_BLOCKED_URL;
	if (typeof blockedUrl !== "string") {
		throw new TypeError("blockedUrl must be a string");
	}
	if (
		options.onBlockedUrl !== undefined &&
		typeof options.onBlockedUrl !== "function"
	) {
		throw new TypeError("onBlockedUrl must be a function");
	}
	return Object.freeze({
		schemes: normalizeSchemes(options.urlSchemes ?? DEFAULT_URL_SCHEMES),
		blockedUrl,
		onBlockedUrl: options.onBlockedUrl,
	});
}

/** The lowercased scheme of `value` as a browser would parse it, or `null` if relative. */
export function urlScheme(value: string): string | null {
	// the URL parser strips leading C0 controls and space, and removes tab/LF/CR anywhere;
	// any other character ends the scheme
	const n = value.length;
	let i = 0;
	while (i < n && value.charCodeAt(i) <= 0x20) i++;
	const start = i;
	if (i >= n || !isAlpha(value.charCodeAt(i))) return null;
	let dirty = false;
	for (i++; i < n; i++) {
		const c = value.charCodeAt(i);
		if (c === 58) {
			// ":"
			const s = value.slice(start, i);
			return (dirty ? s.replace(/[\t\n\r]/g, "") : s).toLowerCase();
		}
		if (c === 9 || c === 10 || c === 13) dirty = true;
		else if (
			!isAlpha(c) &&
			!(c >= 48 && c <= 57) &&
			c !== 43 &&
			c !== 45 &&
			c !== 46
		) {
			return null; // not [A-Za-z0-9+.-]
		}
	}
	return null;
}

const isAlpha = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);

/**
 * Returns `value` if relative or its scheme is allowed, otherwise `null` after reporting it.
 * The result is not escaped.
 */
export function vetUrl(
	value: string,
	policy: UrlPolicy,
	tag?: string,
	attribute?: string,
	schemes: ReadonlySet<string> = policy.schemes,
): string | null {
	const scheme = urlScheme(value);
	if (scheme === null || schemes.has(scheme)) return value;
	if (policy.onBlockedUrl) {
		const info: BlockedUrlInfo = { url: value };
		if (tag) info.tag = tag;
		if (attribute) info.attribute = attribute;
		policy.onBlockedUrl(info);
	}
	return null;
}
