/**
 * The brand. Trusted values carry `Symbol.for` keys, so JSON or database rows can never pass as
 * trusted, and values stay recognized across duplicate copies of the package in one process.
 */
import type { Trusted, TrustedKind } from "./types.ts";

const BRAND: unique symbol = Symbol.for("@marianmeres/safe-html/brand");
const VALUE: unique symbol = Symbol.for("@marianmeres/safe-html/value");
const NEUTRAL: unique symbol = Symbol.for("@marianmeres/safe-html/neutral");
const NOSCRIPT: unique symbol = Symbol.for("@marianmeres/safe-html/noscript");
const SELECT: unique symbol = Symbol.for("@marianmeres/safe-html/select");

/**
 * The implementation. State lives in private fields behind getters, so a value is immutable
 * without the cost of `Object.freeze` (there is no setter, and nothing outside this class can
 * reach the fields). Exported for fast `instanceof` checks; values from another copy of the
 * package are recognized through the `Symbol.for` keys instead.
 */
export class TrustedValue<K extends TrustedKind = TrustedKind> implements Trusted<K> {
	readonly #kind: K;
	readonly #value: string;
	readonly #neutral: boolean;
	readonly #noscript: boolean;
	readonly #select: boolean;

	constructor(
		kind: K,
		value: string,
		neutral: boolean,
		noscript: boolean,
		select: boolean,
	) {
		this.#kind = kind;
		this.#value = value;
		this.#neutral = neutral;
		this.#noscript = noscript;
		this.#select = select;
	}

	get kind(): K {
		return this.#kind;
	}

	get [VALUE](): string {
		return this.#value;
	}

	get [NEUTRAL](): boolean {
		return this.#neutral;
	}

	get [NOSCRIPT](): boolean {
		return this.#noscript;
	}

	get [SELECT](): boolean {
		return this.#select;
	}

	toString(): string {
		return this.#value;
	}

	toJSON(): string {
		return this.#value;
	}

	[Symbol.toPrimitive](): string {
		return this.#value;
	}
}
Object.defineProperty(TrustedValue.prototype, BRAND, { value: true });
Object.freeze(TrustedValue.prototype);

/**
 * Creates a trusted value. For html only: `neutral` marks markup that parses the same inside
 * `<svg>`/`<math>` as in HTML, `noscript` markup that may go inside `<noscript>`, `select`
 * markup that may go inside `<select>` (see scanner.ts).
 */
export function makeTrusted<K extends TrustedKind>(
	kind: K,
	value: string,
	neutral = false,
	noscript = false,
	select = false,
): Trusted<K> {
	return new TrustedValue(kind, value, neutral, noscript, select);
}

/** Is `v` a value produced by this package (optionally, of the given kind)? */
export function isTrusted<K extends TrustedKind>(v: unknown, kind?: K): v is Trusted<K> {
	if (v instanceof TrustedValue) return kind === undefined || v.kind === kind;
	return (
		typeof v === "object" &&
		v !== null &&
		// biome-ignore lint/suspicious/noExplicitAny: probes an arbitrary object for the brand
		(v as any)[BRAND] === true &&
		// biome-ignore lint/suspicious/noExplicitAny: the value key of a branded object
		typeof (v as any)[VALUE] === "string" &&
		(kind === undefined || (v as Trusted).kind === kind)
	);
}

/** The string of a value already known to be trusted. */
export function trustedString(v: Trusted): string {
	// biome-ignore lint/suspicious/noExplicitAny: a Symbol.for key the public type does not declare
	return (v as any)[VALUE];
}

/** Whether trusted markup may be placed into SVG/MathML text. */
export function isNeutral(v: Trusted): boolean {
	// biome-ignore lint/suspicious/noExplicitAny: a Symbol.for key the public type does not declare
	return (v as any)[NEUTRAL] === true;
}

/**
 * Whether trusted markup may be placed into `<noscript>` text. Values from a copy of the
 * package that predates the flag read as `false` (refused there).
 */
export function isNoscriptSafe(v: Trusted): boolean {
	// biome-ignore lint/suspicious/noExplicitAny: a Symbol.for key the public type does not declare
	return (v as any)[NOSCRIPT] === true;
}

/** Whether trusted markup may be placed into `<select>` text (older copies: `false`). */
export function isSelectSafe(v: Trusted): boolean {
	// biome-ignore lint/suspicious/noExplicitAny: a Symbol.for key the public type does not declare
	return (v as any)[SELECT] === true;
}
