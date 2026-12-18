/**
 * Context analysis (the scanner).
 *
 * Purpose: classify every slot of a template from its static strings alone, once per call
 * site, and cache the result (including a failure) by template object.
 *
 * Invariants:
 * - Models only the part of the HTML tokenizer, and of the tree construction that switches the
 *   tokenizer (raw text, RCDATA, SVG/MathML foreign content), needed to classify slots.
 *   Anything it does not model is an error, never a guess.
 * - A slot never changes the scanner state: every value renders so that it can't.
 * - A template ends where it started: in text, outside any tag, comment, raw text or foreign
 *   content. That makes a fragment safe to drop into another template's text slot.
 * - Foreign content: a fragment is "neutral" when a second scan that starts inside SVG/MathML
 *   agrees with the HTML scan; only neutral fragments may go into SVG/MathML text slots.
 * - `<noscript>` content is scanned as markup (scripting disabled) and must end where the
 *   raw-text reading (scripting enabled) ends it: at its first `</noscript`. Only fragments
 *   that can't produce a `</noscript` may go into its text slots.
 * - Inside `<select>`, older parsers ignore the start tags in `SELECT_REFUSED` and parse their
 *   content as markup, so those are refused there, and only fragments without them may go
 *   into its text slots.
 */
import { HtmlTemplateError } from "./errors.ts";
import type { SlotContext } from "./types.ts";
import { LEADING_C0_SPACE, ONLY_C0_SPACE } from "./url.ts";

/** What the scanner knows about one slot. All fields are always present (one object shape). */
export interface SlotInfo {
	readonly context: SlotContext;
	/** Lowercased tag name (attribute and raw-text slots), else `""`. */
	readonly tag: string;
	/** Lowercased attribute name (attribute value slots), else `""`. */
	readonly attr: string;
	/** Scheme written statically before a URL slot, else `""`; checked against the kit. */
	readonly scheme: string;
	/** A `text` slot inside SVG/MathML: HTML fragments must be neutral. */
	readonly foreign: boolean;
	/** A `text` slot inside `<noscript>`: HTML fragments must be noscript-safe. */
	readonly noscript: boolean;
	/** A `text` slot inside `<select>`: HTML fragments must be select-safe. */
	readonly select: boolean;
}

/** Creates a slot description (always the same shape, which keeps rendering monomorphic). */
export function slotInfo(
	context: SlotContext,
	tag = "",
	attr = "",
	scheme = "",
	foreign = false,
	noscript = false,
	select = false,
): SlotInfo {
	return Object.freeze({ context, tag, attr, scheme, foreign, noscript, select });
}

/** The cached result for one call site. */
export interface Analysis {
	readonly slots: readonly SlotInfo[];
	/** Parses the same inside SVG/MathML as in HTML (see module doc). */
	readonly neutral: boolean;
	/** May go inside `<noscript>`: can't produce a `</noscript` (see `noscriptSafe`). */
	readonly noscript: boolean;
	/** May go inside `<select>`: has no start tag from `SELECT_REFUSED`. */
	readonly select: boolean;
}

// ---- character classes ------------------------------------------------------------------

const isWs = (c: string): boolean =>
	c === " " || c === "\t" || c === "\n" || c === "\f" || c === "\r";
const isAlpha = (c: string): boolean => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z");
const isSchemeChar = (c: string): boolean =>
	isAlpha(c) || (c >= "0" && c <= "9") || c === "+" || c === "." || c === "-";

const WS_ONLY = /^[\t\n\f\r ]*$/;

// ---- element and attribute sets ---------------------------------------------------------

type RawKind = "script" | "style" | "rcdata" | "unsupported" | "plaintext";

/**
 * Elements whose start tag switches the tokenizer (HTML mode only). `<noscript>` is not here:
 * it is handled on its own (see `Scanner.noscript`).
 */
const RAW_KIND: ReadonlyMap<string, RawKind> = new Map([
	["script", "script"],
	["style", "style"],
	["title", "rcdata"],
	["textarea", "rcdata"],
	["iframe", "unsupported"],
	["noembed", "unsupported"],
	["noframes", "unsupported"],
	["xmp", "unsupported"],
	["plaintext", "plaintext"],
]);

/**
 * Start tags that older parsers ("in select" insertion mode) ignore inside `<select>`, parsing
 * their content as markup: raw text, RCDATA and foreign content that the scanner would model
 * otherwise. `<template>` is processed there, but a `</select>` inside it is ignored, so the
 * scanner would leave the `<select>` too early. (`<script>` and `<textarea>` parse the same.)
 */
const SELECT_REFUSED: ReadonlySet<string> = new Set([
	"title",
	"style",
	"xmp",
	"iframe",
	"noembed",
	"noframes",
	"noscript",
	"plaintext",
	"svg",
	"math",
	"template",
]);

/** Start tags that end SVG/MathML foreign content (`font` only with some attributes; always here). */
const BREAKOUT: ReadonlySet<string> = new Set(
	(
		"b big blockquote body br center code dd div dl dt em embed font h1 h2 h3 h4 h5 h6 head " +
		"hr i img li listing menu meta nobr ol p pre ruby s small span strong strike sub sup " +
		"table tt u ul var"
	).split(" "),
);

/** SVG HTML integration points: their content is parsed as HTML. */
const SVG_INTEGRATION: ReadonlySet<string> = new Set(["foreignobject", "desc", "title"]);

/** MathML text integration points and `annotation-xml`. */
const MATH_INTEGRATION: ReadonlySet<string> = new Set([
	"mi",
	"mo",
	"mn",
	"ms",
	"mtext",
	"annotation-xml",
]);

/** SVG animation elements, which can set another attribute (e.g. `href`) to any value. */
const SVG_ANIMATION: ReadonlySet<string> = new Set(["animate", "set"]);
const SVG_ANIMATION_ATTRS: ReadonlySet<string> = new Set([
	"attributename",
	"to",
	"from",
	"by",
	"values",
]);

/** Attributes whose value is a URL (plus `data` on `<object>`). */
export const URL_ATTRIBUTES: ReadonlySet<string> = new Set([
	"href",
	"src",
	"action",
	"formaction",
	"poster",
	"cite",
	"background",
	"longdesc",
	"manifest",
	"codebase",
	"icon",
	"xlink:href",
]);

const isUrlAttr = (tag: string, attr: string): boolean =>
	URL_ATTRIBUTES.has(attr) || (attr === "data" && tag === "object");

// ---- tokenizer states -------------------------------------------------------------------

const TEXT = 0;
const TAG_OPEN = 1;
const END_TAG_OPEN = 2;
const TAG_NAME = 3;
const BEFORE_ATTR_NAME = 4;
const ATTR_NAME = 5;
const AFTER_ATTR_NAME = 6;
const BEFORE_ATTR_VALUE = 7;
const ATTR_VALUE_QUOTED = 8;
const ATTR_VALUE_UNQUOTED = 9;
const AFTER_ATTR_VALUE_QUOTED = 10;
const SELF_CLOSING = 11;
const MARKUP_DECL = 12;
const COMMENT = 13;
const BOGUS_COMMENT = 14;
const RAW = 15;

/** Internal failure; turned into an `HtmlTemplateError` with an excerpt. */
class ScanError {
	readonly reason: string;
	readonly slot?: number;
	readonly chunk?: number;
	readonly offset?: number;
	readonly useRaw: boolean;
	constructor(
		reason: string,
		slot?: number,
		chunk?: number,
		offset?: number,
		useRaw = false,
	) {
		this.reason = reason;
		this.slot = slot;
		this.chunk = chunk;
		this.offset = offset;
		this.useRaw = useRaw;
	}
}

const closerCache = new Map<string, RegExp>();
function closerRe(name: string): RegExp {
	let re = closerCache.get(name);
	if (!re) {
		re = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, "gi");
		closerCache.set(name, re);
	}
	return re;
}

/** Does `text` end with a non-empty prefix of `seq` (case-insensitive)? E.g. `"<"`, `"</scr"`. */
function endsWithPartial(text: string, seq: string): boolean {
	const lt = text.lastIndexOf("<");
	return lt !== -1 && seq.startsWith(text.slice(lt).toLowerCase());
}

/** Index of the first `</noscript` end tag in `s` at or after `from`, else `Infinity`. */
function noscriptEnd(s: string, from: number): number {
	const re = closerRe("noscript");
	re.lastIndex = from;
	const m = re.exec(s);
	return m ? m.index : Infinity;
}

/**
 * The static text before the first slot of a URL attribute (normalized, non-empty):
 * returns the lowercased scheme it writes, `""` if it settles the URL as relative, or `false`
 * if it could still become the start of a scheme. Text from the first `&` on is ignored,
 * because a character reference may decode to scheme characters.
 */
function settleScheme(prefix: string): string | false {
	const amp = prefix.indexOf("&");
	const p = amp === -1 ? prefix : prefix.slice(0, amp);
	if (p === "") return false;
	if (!isAlpha(p[0])) return "";
	for (let i = 1; i < p.length; i++) {
		if (p[i] === ":") return p.slice(0, i).toLowerCase();
		if (!isSchemeChar(p[i])) return "";
	}
	return false;
}

class Scanner {
	readonly strings: readonly string[];
	readonly floor: boolean;
	readonly slots: SlotInfo[] = [];
	state = TEXT;
	k = 0; // current chunk

	// current tag and attribute
	tag = "";
	isEnd = false;
	selfClosing = false;
	attr = "";
	quote = "";
	valueStatic = "";
	valueSlots = 0;

	// raw text / RCDATA (HTML mode)
	raw = "";
	rawKind: RawKind = "script";
	rawStart = 0;

	// <noscript> (HTML mode). Its content is scanned as markup, which is how it parses with
	// scripting disabled. With scripting enabled it is raw text up to the first "</noscript",
	// so that must be where the markup reading ends it too: nsEnd is the index of that
	// "</noscript" in the current chunk, and the scan must reach it in text.
	noscript = false;
	nsEnd = Infinity;

	// <select> (HTML mode), and whether the template has a start tag refused inside it
	select = false;
	selectUnsafe = false;

	// foreign content: ns is the namespace of the outermost <svg>/<math> ("generic" for the
	// virtual one a neutrality scan starts inside); stack holds the open svg/math elements
	ns = "";
	stack: string[] = [];
	foreignRaw = ""; // inside <script>/<style> in foreign content
	integration = ""; // inside an integration point
	integrationHtml = false; // SVG integration point (content parsed as HTML)

	constructor(strings: readonly string[], floor: boolean) {
		this.strings = strings;
		this.floor = floor;
		if (floor) this.ns = "generic";
	}

	run(): SlotInfo[] {
		const n = this.strings.length;
		for (let k = 0; k < n; k++) {
			this.k = k;
			this.chunk(this.strings[k]);
			if (k < n - 1) this.slot(k);
		}
		this.end();
		return this.slots;
	}

	fail(reason: string, offset: number): never {
		throw new ScanError(reason, undefined, this.k, offset);
	}

	chunk(s: string): void {
		this.rawStart = 0;
		if (this.noscript) this.nsEnd = noscriptEnd(s, 0);
		const len = s.length;
		let i = 0;
		while (i < len) {
			const c = s[i];
			switch (this.state) {
				case TEXT: {
					const j = s.indexOf("<", i);
					if (j === -1) i = len;
					else {
						if (j === this.nsEnd) this.nsEnd = Infinity; // reached in text: the end tag
						this.state = TAG_OPEN;
						i = j + 1;
					}
					break;
				}
				case TAG_OPEN:
					if (c === "!") i = this.markupDecl(s, i + 1);
					else if (c === "/") {
						this.state = END_TAG_OPEN;
						i++;
					} else if (isAlpha(c)) {
						this.startTag(c, false);
						i++;
					} else if (c === "?") {
						this.state = BOGUS_COMMENT;
						i++;
					} else this.state = TEXT; // a stray "<" is text
					break;
				case END_TAG_OPEN:
					if (isAlpha(c)) {
						this.startTag(c, true);
						i++;
					} else if (c === ">") {
						this.state = TEXT; // "</>" is ignored
						i++;
					} else this.state = BOGUS_COMMENT;
					break;
				case TAG_NAME:
					if (isWs(c)) {
						this.state = BEFORE_ATTR_NAME;
						i++;
					} else if (c === "/") {
						this.state = SELF_CLOSING;
						i++;
					} else if (c === ">") i = this.emitTag(i);
					else {
						this.tag += c.toLowerCase();
						i++;
					}
					break;
				case BEFORE_ATTR_NAME:
				case AFTER_ATTR_NAME:
					if (isWs(c)) i++;
					else if (c === "/") {
						this.state = SELF_CLOSING;
						i++;
					} else if (c === ">") i = this.emitTag(i);
					else if (c === "=" && this.state === AFTER_ATTR_NAME) {
						this.state = BEFORE_ATTR_VALUE;
						i++;
					} else {
						this.attr = c.toLowerCase();
						this.state = ATTR_NAME;
						i++;
					}
					break;
				case ATTR_NAME:
					if (isWs(c)) {
						this.state = AFTER_ATTR_NAME;
						i++;
					} else if (c === "/") {
						this.state = SELF_CLOSING;
						i++;
					} else if (c === "=") {
						this.state = BEFORE_ATTR_VALUE;
						i++;
					} else if (c === ">") i = this.emitTag(i);
					else {
						this.attr += c.toLowerCase();
						i++;
					}
					break;
				case BEFORE_ATTR_VALUE:
					if (isWs(c)) i++;
					else if (c === '"' || c === "'") {
						this.quote = c;
						this.valueStatic = "";
						this.valueSlots = 0;
						this.state = ATTR_VALUE_QUOTED;
						i++;
					} else if (c === ">") i = this.emitTag(i);
					else this.state = ATTR_VALUE_UNQUOTED;
					break;
				case ATTR_VALUE_QUOTED: {
					const j = s.indexOf(this.quote, i);
					if (j === -1) {
						this.valueStatic += s.slice(i);
						i = len;
					} else {
						this.valueStatic += s.slice(i, j);
						this.state = AFTER_ATTR_VALUE_QUOTED;
						i = j + 1;
					}
					break;
				}
				case ATTR_VALUE_UNQUOTED:
					if (isWs(c)) {
						this.state = BEFORE_ATTR_NAME;
						i++;
					} else if (c === ">") i = this.emitTag(i);
					else i++;
					break;
				case AFTER_ATTR_VALUE_QUOTED:
					if (isWs(c)) {
						this.state = BEFORE_ATTR_NAME;
						i++;
					} else if (c === "/") {
						this.state = SELF_CLOSING;
						i++;
					} else if (c === ">") i = this.emitTag(i);
					else this.state = BEFORE_ATTR_NAME;
					break;
				case SELF_CLOSING:
					if (c === ">") {
						this.selfClosing = true;
						i = this.emitTag(i);
					} else this.state = BEFORE_ATTR_NAME;
					break;
				case BOGUS_COMMENT: {
					const j = s.indexOf(">", i);
					if (j === -1) i = len;
					else {
						this.state = TEXT;
						i = j + 1;
					}
					break;
				}
				case RAW:
					i = this.rawText(s, i);
					break;
				default: // COMMENT, MARKUP_DECL: unterminated in this chunk
					i = len;
			}
			if (i > this.nsEnd) {
				this.fail(
					'"</noscript" inside <noscript> that is not its end tag: with scripting enabled, it would end the element there',
					this.nsEnd,
				);
			}
		}
	}

	startTag(c: string, isEnd: boolean): void {
		this.tag = c.toLowerCase();
		this.isEnd = isEnd;
		this.selfClosing = false;
		this.attr = "";
		this.state = TAG_NAME;
	}

	/** After `<!`. Returns the next index. */
	markupDecl(s: string, i: number): number {
		if (s.startsWith("--", i)) {
			const j = i + 2;
			this.state = TEXT;
			if (s[j] === ">") return j + 1; // <!-->
			if (s.startsWith("->", j)) return j + 2; // <!--->
			const a = s.indexOf("-->", j);
			const b = s.indexOf("--!>", j);
			if (b !== -1 && (a === -1 || b < a)) return b + 4;
			if (a !== -1) return a + 3;
			this.state = COMMENT;
			return s.length;
		}
		const head = s.slice(i, i + 7);
		if (head.toUpperCase() === "[CDATA[") {
			this.fail("CDATA sections are not supported", i - 2);
		}
		if (
			i + head.length === s.length &&
			("--".startsWith(head) || "[CDATA[".startsWith(head.toUpperCase()))
		) {
			// the chunk ends before the kind of declaration is known
			this.state = MARKUP_DECL;
			return s.length;
		}
		this.state = BOGUS_COMMENT; // <!doctype …>, <!…>
		return i;
	}

	/** Raw text of the current element (HTML mode). Returns the next index. */
	rawText(s: string, i: number): number {
		if (this.rawKind === "plaintext") return s.length;
		const re = closerRe(this.raw);
		re.lastIndex = i;
		const m = re.exec(s);
		const end = m ? m.index : -1;
		if (this.rawKind === "script") {
			const c = s.indexOf("<!--", i);
			if (c !== -1 && (end === -1 || c < end)) {
				this.fail(
					'"<!--" inside <script> is not supported (script-data escape states are not modeled)',
					c,
				);
			}
		}
		if (end === -1) return s.length;
		// the end tag: continue in the tag machinery, which handles the terminator
		this.startTag(this.raw[0], true);
		this.tag = this.raw;
		this.raw = "";
		return end + 2 + this.tag.length;
	}

	/** Called with `i` at the `>` of a tag. Returns the next index. */
	emitTag(i: number): number {
		const tag = this.tag;
		this.state = TEXT;
		if (this.isEnd) {
			this.endTag(tag, i);
			return i + 1;
		}
		if (this.integration) {
			this.fail(
				`<${tag}> inside <${this.integration}> (an SVG/MathML integration point) is not supported`,
				i,
			);
		}
		if (this.ns) {
			if (BREAKOUT.has(tag)) {
				this.fail(
					`<${tag}> inside <svg>/<math> ends the foreign content; close the <svg>/<math> first`,
					i,
				);
			}
			if (this.selfClosing) return i + 1; // honored in foreign content
			if (tag === "svg" || tag === "math") this.stack.push(tag);
			else if (tag === "script" || tag === "style") this.foreignRaw ||= tag;
			else if (
				(this.ns === "svg" && SVG_INTEGRATION.has(tag)) ||
				(this.ns === "math" && MATH_INTEGRATION.has(tag))
			) {
				this.integration = tag;
				this.integrationHtml = this.ns === "svg";
			}
			return i + 1;
		}
		if (SELECT_REFUSED.has(tag)) {
			if (this.select) {
				this.fail(
					`<${tag}> inside <select> is not supported: older parsers ignore it there and parse its content as markup`,
					i,
				);
			}
			this.selectUnsafe = true;
		}
		if (tag === "svg" || tag === "math") {
			if (!this.selfClosing) {
				this.ns = tag;
				this.stack = [tag];
			}
			return i + 1;
		}
		// the self-closing flag is ignored below, as in HTML
		if (tag === "select") this.select = true;
		if (tag === "noscript") {
			if (this.noscript) {
				this.fail("<noscript> inside <noscript> is not supported", i);
			}
			this.noscript = true;
			this.nsEnd = noscriptEnd(this.strings[this.k], i + 1);
			return i + 1;
		}
		const kind = RAW_KIND.get(tag);
		if (kind) {
			this.raw = tag;
			this.rawKind = kind;
			this.rawStart = i + 1;
			this.state = RAW;
		}
		return i + 1;
	}

	endTag(tag: string, i: number): void {
		if (this.integration) {
			if (tag === this.integration) this.integration = "";
			else this.fail(`</${tag}> inside <${this.integration}> is not supported`, i);
			return;
		}
		if (!this.ns) {
			if (tag === "svg" || tag === "math") {
				this.fail(
					`</${tag}> without a matching <${tag}> in the same template`,
					i,
				);
			}
			if (tag === "noscript") this.noscript = false;
			else if (tag === "select") this.select = false;
			return;
		}
		if (tag === "noscript" && this.noscript) {
			this.fail("</noscript> inside <svg>/<math>: close the <svg>/<math> first", i);
		}
		if (tag === "br" || tag === "p") {
			this.fail(`</${tag}> inside <svg>/<math> ends the foreign content`, i);
		}
		if (tag === this.foreignRaw) this.foreignRaw = "";
		else if (tag === "svg" || tag === "math") {
			const at = this.stack.lastIndexOf(tag);
			if (at === -1) {
				this.fail(
					`</${tag}> without a matching <${tag}> in the same template`,
					i,
				);
			}
			this.stack.length = at;
			this.foreignRaw = "";
			if (!this.stack.length && !this.floor) this.ns = "";
		}
	}

	slot(k: number): void {
		const next = this.strings[k + 1];
		const fail = (reason: string): never => {
			throw new ScanError(reason, k);
		};
		switch (this.state) {
			case TEXT:
				if (this.foreignRaw) {
					fail(
						`slot inside <${this.foreignRaw}> within <svg>/<math> is not supported`,
					);
				}
				this.slots.push(
					slotInfo(
						"text",
						"",
						"",
						"",
						this.integration ? !this.integrationHtml : this.ns !== "",
						this.noscript,
						this.select,
					),
				);
				return;
			case RAW: {
				const kind = this.rawKind;
				if (kind === "unsupported" || kind === "plaintext") {
					fail(`slot inside <${this.raw}> is not supported`);
				}
				if (this.noscript && (kind === "script" || kind === "style")) {
					// scriptText()/styleText() may emit "</noscript", which ends the <noscript>
					fail(`slot inside <${this.raw}> within <noscript> is not supported`);
				}
				const before = this.strings[k].slice(this.rawStart);
				if (
					endsWithPartial(before, "</" + this.raw) ||
					(kind === "script" && endsWithPartial(before, "<!--")) ||
					(this.noscript && endsWithPartial(before, "</noscript"))
				) {
					fail(
						`slot right after "<" inside <${this.raw}>: add a space between them`,
					);
				}
				this.slots.push(
					slotInfo(kind as "rcdata" | "script" | "style", this.raw),
				);
				return;
			}
			case ATTR_VALUE_QUOTED:
				this.valueSlot(next, fail);
				return;
			case BEFORE_ATTR_NAME:
			case AFTER_ATTR_NAME:
			case AFTER_ATTR_VALUE_QUOTED:
				if (this.isEnd) fail("slot inside an end tag");
				if (SVG_ANIMATION.has(this.tag)) {
					fail(`attribute-list slot on <${this.tag}> is not supported`);
				}
				if (
					next !== "" &&
					!(isWs(next[0]) || next[0] === ">" || next[0] === "/")
				) {
					fail(
						'an attribute-list slot must be followed by whitespace, ">" or "/"',
					);
				}
				if (/^[\t\n\f\r ]*=/.test(next)) {
					fail('an attribute-list slot can\'t be followed by "="');
				}
				this.slots.push(slotInfo("attr-list", this.tag));
				this.state = BEFORE_ATTR_NAME;
				return;
			case TAG_OPEN:
			case END_TAG_OPEN:
			case TAG_NAME:
				fail("slot in a tag name: tag names must be static");
				break;
			case ATTR_NAME:
				fail(
					"slot in or right after an attribute name: add whitespace before it, or use attrs()",
				);
				break;
			case BEFORE_ATTR_VALUE:
			case ATTR_VALUE_UNQUOTED:
				fail('unquoted attribute value: quote it, e.g. name="${…}"');
				break;
			case SELF_CLOSING:
				fail('slot right after "/" in a tag');
				break;
			default:
				fail("slot inside a comment or declaration");
		}
	}

	valueSlot(next: string, fail: (reason: string) => never): void {
		const { tag, attr } = this;
		if (this.isEnd) fail("slot inside an end tag");
		if (attr.startsWith("on")) {
			fail(
				`slot in event-handler attribute "${attr}": write the handler literally, or use scriptText() in a <script>`,
			);
		}
		if (attr === "srcdoc") {
			fail('slot in "srcdoc" (HTML inside an attribute) is not supported');
		}
		if (attr === "ping") fail('slot in "ping" (a URL list) is not supported');
		if (SVG_ANIMATION.has(tag) && SVG_ANIMATION_ATTRS.has(attr)) {
			fail(
				`slot in "${attr}" on <${tag}> is not supported (SVG animation can set href)`,
			);
		}
		if (this.noscript && endsWithPartial(this.valueStatic, "</noscript")) {
			fail('slot right after "<" inside <noscript>: add a space between them');
		}

		const q = next.indexOf(this.quote);
		const after = q === -1 ? null : next.slice(0, q); // null: another slot comes first
		let info: SlotInfo;
		if (attr === "srcset" || attr === "imagesrcset") {
			if (
				this.valueSlots > 0 ||
				!WS_ONLY.test(this.valueStatic) ||
				after === null ||
				!WS_ONLY.test(after)
			) {
				fail(`a "${attr}" slot must be the whole value: use srcset([...])`);
			}
			info = slotInfo("srcset", tag, attr);
		} else if (!isUrlAttr(tag, attr) || this.valueSlots > 0) {
			// a later slot in a URL value: the first one already settled the scheme
			info = slotInfo("attr-value", tag, attr);
		} else {
			const prefix = this.valueStatic
				.replace(/[\t\n\r]/g, "")
				.replace(LEADING_C0_SPACE, "");
			if (prefix === "") {
				const rest = (after ?? next).replace(/[\t\n\r]/g, "");
				const ok =
					/^[/?#]/.test(rest) || (after !== null && ONLY_C0_SPACE.test(rest));
				if (!ok) {
					fail(
						'a URL value that starts with a slot must be the slot alone, or continue with "/", "?" or "#": build the URL in code',
					);
				}
				info = slotInfo("url", tag, attr);
			} else {
				const scheme = settleScheme(prefix);
				if (scheme === false) {
					fail(
						"ambiguous URL scheme: the static text before the slot could still become a scheme; build the URL in code",
					);
				}
				info = slotInfo("attr-value", tag, attr, scheme);
			}
		}
		this.slots.push(info);
		this.valueSlots++;
	}

	end(): void {
		const last = this.strings.length - 1;
		const at = this.strings[last].length;
		const fail = (reason: string): never => {
			throw new ScanError(reason, undefined, last, at);
		};
		switch (this.state) {
			case TEXT:
				break;
			case RAW:
				fail(`template ends inside <${this.raw}>: close it in the same template`);
				break;
			case COMMENT:
			case BOGUS_COMMENT:
			case MARKUP_DECL:
				fail("template ends inside a comment or declaration");
				break;
			default:
				fail("template ends inside a tag");
		}
		if (this.integration) fail(`template ends inside <${this.integration}>`);
		if (this.noscript) {
			fail("template ends inside <noscript>: close it in the same template");
		}
		if (this.select) {
			fail("template ends inside <select>: close it in the same template");
		}
		if (this.foreignRaw) fail(`template ends inside <${this.foreignRaw}>`);
		if (this.stack.length) {
			fail(
				`template ends inside <${this.stack[0]}>: close it in the same template`,
			);
		}
	}
}

// ---- cache ------------------------------------------------------------------------------

const cache = new WeakMap<TemplateStringsArray, Analysis | ScanError>();
let analyses = 0;

/** Number of analyses run so far. For tests only (not exported from mod.ts). */
export function analysisCount(): number {
	return analyses;
}

/**
 * May the template's markup go inside `<noscript>`? With scripting enabled, everything there up
 * to the first `</noscript` is text, so the template must not contain one (a nested
 * `<noscript>` included), must not be able to form one with a value (a chunk ending with a
 * prefix of it before a slot), and must not have script or style slots (`scriptText()` and
 * `styleText()` may emit one). Other slots render no `<`.
 */
function noscriptSafe(strings: TemplateStringsArray, slots: SlotInfo[]): boolean {
	const re = closerRe("noscript");
	for (let k = 0; k < strings.length; k++) {
		re.lastIndex = 0;
		if (re.test(strings[k])) return false;
		if (k < slots.length && endsWithPartial(strings[k], "</noscript")) return false;
	}
	return slots.every((s) => s.context !== "script" && s.context !== "style");
}

function compute(strings: TemplateStringsArray): Analysis | ScanError {
	for (let i = 0; i < strings.length; i++) {
		if (typeof strings[i] !== "string") {
			return new ScanError(
				"invalid escape sequence in the template",
				undefined,
				i,
				0,
				true,
			);
		}
	}
	try {
		const scan = new Scanner(strings, false);
		const slots = scan.run();
		let neutral = false;
		try {
			const f = new Scanner(strings, true).run();
			neutral = slots.every((h, i) => {
				const g = f[i];
				// rcdata accepts a subset of what text accepts, and renders it identically
				if (h.context === "rcdata") return g.context === "text";
				return (
					h.context === g.context &&
					h.tag === g.tag &&
					h.attr === g.attr &&
					h.scheme === g.scheme
				);
			});
		} catch (e) {
			if (!(e instanceof ScanError)) throw e;
		}
		return {
			slots,
			neutral,
			noscript: noscriptSafe(strings, slots),
			select: !scan.selectUnsafe,
		};
	} catch (e) {
		if (e instanceof ScanError) return e;
		throw e;
	}
}

/**
 * The analysis of a template, from the cache or computed once. Throws `HtmlTemplateError` if
 * `strings` is not a genuine template object, or if the template is refused.
 */
export function analyze(strings: TemplateStringsArray): Analysis {
	let a = cache.get(strings);
	if (a === undefined) {
		if (
			!Array.isArray(strings) ||
			!Object.isFrozen(strings) ||
			!Array.isArray(strings.raw) ||
			!Object.isFrozen(strings.raw) ||
			strings.raw.length !== strings.length ||
			strings.length === 0
		) {
			throw new HtmlTemplateError(
				"html must be called as a tagged template: html`…`",
			);
		}
		analyses++;
		a = compute(strings);
		cache.set(strings, a);
	}
	if (a instanceof ScanError) {
		throw templateError(strings, a.reason, a.slot, a.chunk, a.offset, a.useRaw);
	}
	return a;
}

// ---- excerpts ---------------------------------------------------------------------------

const collapse = (s: string): string => s.replace(/\s+/g, " ");

/**
 * An `HtmlTemplateError` whose excerpt shows the static text with slots as `${…}` and the
 * error position (a slot, or a chunk offset) marked `⟨here⟩`.
 */
export function templateError(
	strings: TemplateStringsArray,
	reason: string,
	slot?: number,
	chunk?: number,
	offset?: number,
	useRaw = false,
): HtmlTemplateError {
	const src = useRaw ? strings.raw : strings;
	let text = "";
	let mark = 0;
	for (let k = 0; k < src.length; k++) {
		const s = src[k] ?? "";
		if (k === chunk && offset !== undefined) {
			text += collapse(s.slice(0, offset));
			mark = text.length;
			text += "⟨here⟩" + collapse(s.slice(offset));
		} else text += collapse(s);
		if (k < src.length - 1) {
			if (k === slot) mark = text.length;
			text += k === slot ? "${⟨here⟩}" : "${…}";
		}
	}
	const from = Math.max(0, mark - 40);
	const to = Math.min(text.length, mark + 50);
	const excerpt =
		(from > 0 ? "…" : "") + text.slice(from, to) + (to < text.length ? "…" : "");
	return new HtmlTemplateError(reason, excerpt, slot);
}
