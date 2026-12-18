/**
 * 04 · SSR + progressive enhancement — safe-html on the server, `@marianmeres/vanilla`
 * in the browser.
 *
 * The two halves of the round trip, in two files:
 *
 *   this file                       renders the WHOLE page — shell, controls, and every
 *                                   todo row — as a string, from data the server owns;
 *                                   it also answers the plain `<form>` posts a browser
 *                                   makes when JavaScript never arrives.
 *
 *   04-vanilla-enhance.client.js    adopts that exact markup with vanilla's `enhance()`
 *                                   and wires behaviour onto the nodes already on the
 *                                   page. It never rebuilds the list.
 *
 * So the page is a working app before any JS runs (try it with JS disabled: every button
 * is a real form submit, the filter is a real link), and a snappier one after. The DOM is
 * the source of truth on the client; the server keeps the data.
 *
 * Where the two halves meet, three seams are worth a look:
 *
 *   1. `jsonScript()` writes a `<script type="application/json">` island the client reads.
 *      Its `note` field is a `</script>` breakout attempt — see what it renders as.
 *   2. Server markup carries the wiring as plain data attributes (`data-ref`, `data-on`,
 *      `data-arg`). safe-html would REJECT `onclick="${…}"`, and that is the point:
 *      behaviour is attached by the client, never interpolated into the markup.
 *   3. The one `<template>` on the page mints brand-new rows. Its text is filled in with
 *      vanilla's `text:` binding (`textContent`) — the client-side counterpart of a text
 *      slot here. Neither side ever concatenates HTML.
 *
 *   node example/04-vanilla-enhance.ts
 *   node example/04-vanilla-enhance.ts --print
 *
 * The browser pulls vanilla from a CDN, so it needs network access.
 */

import { readFile } from "node:fs/promises";
import process from "node:process";
import { serve } from "@marianmeres/demino/node";
// In an app: import { attrs, html, jsonScript, styleText } from "@marianmeres/safe-html";
import { attrs, html, jsonScript, type SafeHtml, styleText } from "../src/mod.ts";

/* ────────────────────────────── the data the server owns ───────────────────────────── */

interface Todo {
	id: number;
	text: string;
	done: boolean;
}

let nextId = 1;
const TODOS: Todo[] = [
	{ id: nextId++, text: "Render the page on the server", done: true },
	{ id: nextId++, text: "Enhance it in place — never rebuild the list", done: false },
	// A todo someone typed hoping it would be executed rather than displayed.
	{ id: nextId++, text: `</li><img src=x onerror=alert('todo')>`, done: false },
];

/** Pinned once, here; the page hands it to the browser as an import map, so the client
 *  file can import `@marianmeres/vanilla` by name exactly as a bundled app would. */
const VANILLA = "https://esm.sh/@marianmeres/vanilla@1.10.0";

const FILTERS = ["all", "active", "done"] as const;
type Filter = (typeof FILTERS)[number];

const asFilter = (v: string | null): Filter =>
	(FILTERS as readonly string[]).includes(v ?? "") ? (v as Filter) : "all";

const matches = (t: Todo, f: Filter) => f === "all" || (f === "done") === t.done;

/* ─────────────────────────────────── the markup ────────────────────────────────────── */

const CSS = `
	:root { color-scheme: light dark; --line: #8883; --dim: #8888; }
	body { font: 16px/1.5 ui-sans-serif, system-ui, sans-serif; max-width: 34rem;
		margin: 0 auto; padding: 2rem 1rem; }
	h1 { font-size: 1.4rem; margin-bottom: .2rem; }
	.lede { color: var(--dim); font-size: .9rem; margin-top: 0; }
	form.add { display: flex; gap: .5rem; margin: 1.2rem 0 .8rem; }
	form.add input { flex: 1; padding: .45rem .6rem; border: 1px solid var(--line);
		border-radius: .35rem; font: inherit; }
	button { font: inherit; cursor: pointer; }
	.bar { display: flex; gap: .5rem; align-items: center; margin-bottom: .6rem;
		font-size: .85rem; }
	.filter { text-decoration: none; color: inherit; border: 1px solid var(--line);
		border-radius: 1rem; padding: .1rem .6rem; }
	.filter.on { background: canvastext; border-color: canvastext; color: canvas; }
	.count { margin-left: auto; color: var(--dim); }
	ul { list-style: none; padding: 0; margin: 0; }
	.row { display: flex; align-items: center; gap: .5rem; padding: .4rem .2rem;
		border-bottom: 1px solid var(--line); }
	/* an author 'display' beats the UA's [hidden] rule — so say it again, louder */
	[hidden] { display: none !important; }
	.row .text { flex: 1; overflow-wrap: anywhere; }
	.row.done .text { text-decoration: line-through; opacity: .5; }
	.inline { display: contents; }
	.inline button { background: none; border: 0; padding: .1rem .3rem; color: inherit; }
	.x { color: #dc2626; }
	.empty, noscript p { color: var(--dim); font-size: .85rem; }
	footer { margin-top: 2rem; font-size: .8rem; color: var(--dim); }
`;

/**
 * One row. Note there is no event handler anywhere: `data-on="click:toggle"` is data,
 * and the client decides what `toggle` means. Each button is also a real submit button
 * of a real form, which is what makes the page work without JavaScript.
 *
 * `hidden` comes from `attrs()`: `true` renders the bare attribute, `false` renders
 * nothing — so the server ships every row and hides the ones the filter excludes,
 * exactly as the client will once it takes over.
 */
const Row = (
	t: Todo,
	filter: Filter,
) => html`<li class="${t.done ? "row done" : "row"}" data-id="${t.id}" data-state="${t.done ? "done" : "active"}" ${attrs({ hidden: !matches(t, filter) })}>
			<form class="inline" method="post" action="/toggle">
				<input type="hidden" name="id" value="${t.id}">
				<input type="hidden" name="filter" value="${filter}">
				<button class="check" data-on="click:toggle" aria-label="toggle">${t.done ? "☑" : "☐"}</button>
			</form>
			<span class="text">${t.text}</span>
			<form class="inline" method="post" action="/remove">
				<input type="hidden" name="id" value="${t.id}">
				<input type="hidden" name="filter" value="${filter}">
				<button class="x" data-on="click:remove" aria-label="remove">✕</button>
			</form>
		</li>`;

/** Without JS this is a link the server honours; with JS the client hijacks the click. */
const FilterLink = (f: Filter, current: Filter) =>
	html`<a class="${f === current ? "filter on" : "filter"}" href="/?filter=${f}" data-on="click:filter" data-arg="${f}">${f}</a>`;

const page = (todos: Todo[], filter: Filter): SafeHtml => {
	const visible = todos.filter((t) => matches(t, filter)).length;
	const left = todos.filter((t) => !t.done).length;

	/* The server→client handoff. `jsonScript()` is the only way a value may enter
	 * `<script>` raw text as data: `<`, `>`, `&`, U+2028 and U+2029 become `\uXXXX`
	 * escapes, so `note` below cannot end the element early. */
	const config = {
		endpoint: "/api/todos",
		filter,
		note: `</script><img src=x onerror=alert('config')>`,
	};

	return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Todos — SSR + enhance</title>
<style>${styleText(CSS)}</style>
<script type="importmap">${jsonScript({ imports: { "@marianmeres/vanilla": VANILLA } })}</script>
</head>
<body>
	<h1>Todos</h1>
	<p class="lede">Server-rendered by <code>@marianmeres/safe-html</code>, enhanced in
		place by <code>@marianmeres/vanilla</code>.</p>

	<noscript><p>JavaScript is off — and the app still works. Every button below posts a
		form and the server re-renders the page.</p></noscript>

	<div id="app">
		<form class="add" method="post" action="/add" data-on="submit:add">
			<input name="text" data-ref="input" placeholder="What needs doing?" autocomplete="off" required>
			<input type="hidden" name="filter" value="${filter}">
			<button>Add</button>
		</form>

		<div class="bar">
			${FILTERS.map((f) => FilterLink(f, filter))}
			<span class="count" data-ref="count">${left} left</span>
		</div>

		<ul data-ref="list">
			${todos.map((t) => Row(t, filter))}
		</ul>

		<p class="empty" data-ref="empty" ${attrs({ hidden: visible > 0 })}>Nothing here.</p>
	</div>

	<template id="tpl-row">
		<li class="row" data-bind="class:rowClass">
			<form class="inline" method="post" action="/toggle">
				<input type="hidden" name="id" data-bind="value:id">
				<button class="check" data-on="click:toggle" aria-label="toggle">☐</button>
			</form>
			<span class="text" data-bind="text:text"></span>
			<form class="inline" method="post" action="/remove">
				<input type="hidden" name="id" data-bind="value:id">
				<button class="x" data-on="click:remove" aria-label="remove">✕</button>
			</form>
		</li>
	</template>

	<script type="application/json" id="app-config">${jsonScript(config)}</script>
	<script type="module" src="/client.js"></script>

	<footer>View source: the rows above are HTML the server wrote, not HTML the browser
		built.</footer>
</body>
</html>`;
};

/* ──────────────────────────────────── the server ───────────────────────────────────── */

if (process.argv.includes("--print")) {
	console.log(String(page(TODOS, "all")));
	process.exit(0);
}

const CLIENT = new URL("./04-vanilla-enhance.client.js", import.meta.url);

const htmlResponse = (body: SafeHtml) =>
	new Response(String(body), {
		headers: { "content-type": "text/html; charset=utf-8" },
	});

const json = (data: unknown, status = 200) =>
	new Response(JSON.stringify(data), {
		status,
		headers: { "content-type": "application/json; charset=utf-8" },
	});

/** POST / redirect / GET — the no-JS path, so a reload never re-posts the form. */
const seeOther = (to: string) =>
	new Response(null, { status: 303, headers: { location: to } });

const find = (id: number) => TODOS.findIndex((t) => t.id === id);

await serve(
	async (req) => {
		const url = new URL(req.url);
		const path = url.pathname;

		if (req.method === "GET" && path === "/") {
			return htmlResponse(page(TODOS, asFilter(url.searchParams.get("filter"))));
		}

		if (req.method === "GET" && path === "/client.js") {
			return new Response(await readFile(CLIENT, "utf8"), {
				headers: { "content-type": "text/javascript; charset=utf-8" },
			});
		}

		// ── no-JS fallbacks: ordinary form posts ────────────────────────────────────
		if (req.method === "POST" && ["/add", "/toggle", "/remove"].includes(path)) {
			const form = await req.formData();
			const back = `/?filter=${asFilter(String(form.get("filter") ?? ""))}`;
			const id = Number(form.get("id"));

			if (path === "/add") {
				const text = String(form.get("text") ?? "").trim();
				if (text) TODOS.push({ id: nextId++, text, done: false });
			} else if (path === "/toggle") {
				const i = find(id);
				if (i >= 0) TODOS[i].done = !TODOS[i].done;
			} else {
				const i = find(id);
				if (i >= 0) TODOS.splice(i, 1);
			}
			return seeOther(back);
		}

		// ── the same three operations for the enhanced client, as JSON ──────────────
		if (path === "/api/todos" && req.method === "POST") {
			// (Node types a JSON body as unknown; Deno typed it any)
			const { text } = (await req.json()) as { text?: unknown };
			const todo: Todo = {
				id: nextId++,
				text: String(text ?? "").trim(),
				done: false,
			};
			if (!todo.text) return json({ error: "empty" }, 400);
			TODOS.push(todo);
			return json(todo, 201);
		}

		if (path.startsWith("/api/todos/")) {
			const i = find(Number(path.slice("/api/todos/".length)));
			if (i < 0) return json({ error: "not found" }, 404);
			if (req.method === "PATCH") {
				TODOS[i].done = Boolean(((await req.json()) as { done?: unknown }).done);
				return json(TODOS[i]);
			}
			if (req.method === "DELETE") {
				TODOS.splice(i, 1);
				return new Response(null, { status: 204 });
			}
		}

		return new Response("Not found", { status: 404 });
	},
	{
		// PORT overrides it (PORT=0 picks a free port)
		port: Number(process.env.PORT ?? 21303),
		webSockets: false,
		onListen: ({ port }) =>
			console.log(
				`04-vanilla-enhance  →  http://localhost:${port}/  (try it with JS disabled too)`,
			),
	},
);
