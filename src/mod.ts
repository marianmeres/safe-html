/**
 * @module
 * HTML tagged templates with contextual escaping. Every interpolated value is escaped for the
 * place it appears (text, attribute, URL, `<script>`, `<style>`), worked out once per call site
 * from the template's static markup. Slot positions that can never be made safe are rejected.
 *
 * @example
 * ```ts
 * import { html } from "@marianmeres/safe-html";
 *
 * const link = (href: string, label: string) => html`<a href="${href}">${label}</a>`;
 * String(link("javascript:alert(1)", "<b>hi</b>"));
 * // <a href="about:invalid#blocked">&lt;b&gt;hi&lt;/b&gt;</a>
 * ```
 */

export { HtmlTemplateError, HtmlValueError } from "./errors.ts";
export { escapeHtml } from "./escape.ts";
export { join, jsonScript, scriptText, styleText, unsafeRaw } from "./helpers.ts";
export { attrs, createHtml, html, srcset, url } from "./kit.ts";
export { isTrusted } from "./trusted.ts";
export type {
	AttrValue,
	BlockedUrlInfo,
	HtmlKit,
	HtmlOptions,
	Renderable,
	SafeAttrs,
	SafeHtml,
	SafeSrcset,
	SafeUrl,
	SlotContext,
	SrcsetCandidate,
	Trusted,
	TrustedKind,
} from "./types.ts";
export { DEFAULT_URL_SCHEMES } from "./url.ts";
