/**
 * Steady-state rendering vs hand-written concatenation with manual escaping.
 * Run: pnpm run bench (mitata, on Node)
 */
import { bench, group, run, summary } from "mitata";
import { escapeHtml, html, jsonScript } from "../src/mod.ts";

interface Row {
	id: number;
	name: string;
	email: string;
	url: string;
	score: number;
}

const rows: Row[] = Array.from({ length: 1000 }, (_, i) => ({
	id: i,
	name: i % 7 ? `User ${i}` : `<b>User</b> & "${i}"`,
	email: `user${i}@example.com`,
	url: i % 11 ? `https://example.com/u/${i}` : "javascript:alert(1)",
	score: i * 1.5,
}));

const comments = rows.slice(0, 20);
const nav = rows.slice(0, 10).map((r) => ({ label: r.name, href: `/u/${r.id}` }));

// ---- hand-written baseline -------------------------------------------------------------

const safeUrl = (u: string) =>
	/^\s*(?:javascript|data|vbscript):/i.test(u) ? "about:invalid#blocked" : u;

function tableByHand(): string {
	let out =
		"<table><thead><tr><th>ID</th><th>Name</th><th>Email</th><th>Score</th></tr></thead><tbody>";
	for (const r of rows) {
		out +=
			"<tr><td>" +
			r.id +
			'</td><td><a href="' +
			escapeHtml(safeUrl(r.url)) +
			'">' +
			escapeHtml(r.name) +
			"</a></td><td>" +
			escapeHtml(r.email) +
			"</td><td>" +
			r.score +
			"</td></tr>";
	}
	return out + "</tbody></table>";
}

function pageByHand(): string {
	let out =
		'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' +
		escapeHtml("Comments & more") +
		'</title><script type="application/ld+json">' +
		JSON.stringify({ "@type": "WebPage", name: "Comments" }).replace(
			/</g,
			"\\u003c",
		) +
		"</script></head><body><nav><ul>";
	for (const l of nav)
		out +=
			'<li><a href="' +
			escapeHtml(l.href) +
			'">' +
			escapeHtml(l.label) +
			"</a></li>";
	out += "</ul></nav><main><h1>Comments</h1>";
	for (const c of comments) {
		out +=
			'<article class="comment" id="c-' +
			c.id +
			'"><h2><a href="' +
			escapeHtml(safeUrl(c.url)) +
			'">' +
			escapeHtml(c.name) +
			"</a></h2><p>" +
			escapeHtml(c.email) +
			"</p></article>";
	}
	return out + "</main></body></html>";
}

// ---- safe-html -------------------------------------------------------------------------

const TableRow = (r: Row) =>
	html`<tr><td>${r.id}</td><td><a href="${r.url}">${r.name}</a></td><td>${r.email}</td><td>${r.score}</td></tr>`;

const table = () =>
	html`<table><thead><tr><th>ID</th><th>Name</th><th>Email</th><th>Score</th></tr></thead><tbody>${rows.map(TableRow)}</tbody></table>`;

const Comment = (c: Row) =>
	html`<article class="comment" id="c-${c.id}"><h2><a href="${c.url}">${c.name}</a></h2><p>${c.email}</p></article>`;

const NavItem = (l: { label: string; href: string }) =>
	html`<li><a href="${l.href}">${l.label}</a></li>`;

const page = () =>
	html`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${"Comments & more"}</title><script type="application/ld+json">${jsonScript({ "@type": "WebPage", name: "Comments" })}</script></head><body><nav><ul>${nav.map(NavItem)}</ul></nav><main><h1>Comments</h1>${comments.map(Comment)}</main></body></html>`;

// sanity: both produce the same markup
if (String(table()) !== tableByHand()) throw new Error("table mismatch");
if (String(page()) !== pageByHand()) throw new Error("page mismatch");

// summary() prints each safe-html case relative to its baseline, as `deno bench` did
summary(() => {
	group("table", () => {
		bench("1000-row table: hand-written", () => tableByHand()).baseline(true);
		bench("1000-row table: safe-html", () => String(table()));
	});
	group("page", () => {
		bench("page: hand-written", () => pageByHand()).baseline(true);
		bench("page: safe-html", () => String(page()));
	});
	group("escape", () => {
		bench("escapeHtml: no specials (fast path)", () =>
			escapeHtml("The quick brown fox jumps over the lazy dog, again and again."),
		);
		bench("escapeHtml: with specials", () =>
			escapeHtml(`The <quick> "brown" fox & the 'lazy' dog, again & again.`),
		);
	});
});

await run();
