/**
 * Errors. Messages never contain an interpolated value, so a thrown error can't leak data into
 * logs. Template excerpts contain only static, developer-written text.
 */
import type { SlotContext } from "./types.ts";

/**
 * A template the scanner refuses: a slot in a position that can never be made safe, markup the
 * scanner does not model, or a call that is not a genuine tagged template. Depends on the
 * template only, never on data, so rendering each template once in a test surfaces them all.
 */
export class HtmlTemplateError extends Error {
	override name = "HtmlTemplateError";
	/** Index of the offending slot, when the error is about a slot. */
	readonly slot?: number;
	/** The static template text, slots shown as `${…}`, the error position as `⟨here⟩`. */
	readonly excerpt: string;

	constructor(message: string, excerpt = "", slot?: number) {
		super(
			excerpt
				? `${message}\n    ${
						slot === undefined ? "in" : `slot ${slot} in`
					}: ${excerpt}`
				: message,
		);
		this.excerpt = excerpt;
		this.slot = slot;
	}
}

/**
 * A value that has no rendering in the context it was placed in (depends on the value's type or
 * trusted kind), or an invalid attribute name / srcset descriptor (content that is expected to
 * come from code).
 */
export class HtmlValueError extends TypeError {
	override name = "HtmlValueError";
	/** Index of the slot, when raised while rendering a template. */
	readonly slot?: number;
	/** Context of the slot, when raised while rendering a template or `join()`. */
	readonly context?: SlotContext;
	/** Type or trusted kind of the value, e.g. `"object"`, `"Promise"`, `"Trusted<html>"`. */
	readonly received: string;

	constructor(
		message: string,
		details: { slot?: number; context?: SlotContext; received: string },
	) {
		const where = [
			details.slot !== undefined ? `slot ${details.slot}` : "",
			details.context ? `context ${details.context}` : "",
			`received ${details.received}`,
		]
			.filter(Boolean)
			.join(", ");
		super(`${message} (${where})`);
		this.slot = details.slot;
		this.context = details.context;
		this.received = details.received;
	}
}

/** Describes a value by type or kind, never by content. */
export function describe(v: unknown): string {
	if (v === null) return "null";
	const t = typeof v;
	if (t !== "object") return t;
	// biome-ignore lint/suspicious/noExplicitAny: probes an arbitrary value for the brand
	const kind =
		(v as any)?.[Symbol.for("@marianmeres/safe-html/brand")] === true
			? // biome-ignore lint/suspicious/noExplicitAny: reads the kind of a value that carries the brand
				(v as any).kind
			: undefined;
	if (typeof kind === "string") return `Trusted<${kind}>`;
	if (Array.isArray(v)) return "array";
	const tag = Object.prototype.toString.call(v).slice(8, -1);
	return tag === "Object" ? "object" : tag;
}
