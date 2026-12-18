/**
 * 04 · The client half — see 04-vanilla-enhance.ts for the server half.
 *
 * Everything this file touches was rendered by safe-html and is already on the page.
 * `enhance()` ADOPTS the existing `#app` node and wires behaviour onto it; nothing here
 * builds the shell, the controls or the existing rows. Contrast that with a hydrating
 * framework, which re-creates the tree it was just sent.
 *
 * The division of labour:
 *
 *   server (safe-html)   the data, and every byte of the initial markup
 *   DOM                  the source of truth while the page is open
 *   observables          only the cross-cutting bits the DOM does not hold: the current
 *                        filter, and the derived "N left"
 *
 * Note that no string of HTML is built here either. New rows are cloned from the page's
 * one `<template>` and filled through `text:` (i.e. `textContent`) — the client-side
 * equivalent of a safe-html text slot. `innerHTML` never appears.
 *
 * The bare specifier below resolves through the `<script type="importmap">` the server
 * rendered — see the `VANILLA` constant in 04-vanilla-enhance.ts. Nothing is bundled.
 */
import {
	applyBindings,
	delegate,
	enhance,
	fromTemplate,
	observable,
	refs,
} from "@marianmeres/vanilla";

/* The server→client handoff: a `<script type="application/json">` island written by
 * `jsonScript()`. Open the page source and look at `config.note` — a `</script>` that
 * came out as `</script>` and so never ended the element. */
const config = JSON.parse(document.getElementById("app-config").textContent);

const app = enhance("#app", (el, track) => {
	const r = refs(el); // { input, list, count, empty }

	/* The only client-side state. Seeded from what the server rendered, so the first
	 * paint after enhancement is identical to the one before it. */
	const filter = observable(config.filter);
	const remaining = observable(0);

	const rows = () => [...r.list.querySelectorAll("li[data-id]")];
	const isDone = (li) => li.dataset.state === "done";
	const rowOf = (target) => target.closest("li[data-id]");
	const api = (id) => `${config.endpoint}/${encodeURIComponent(id)}`;

	/** "N left", derived from the DOM rather than from a mirrored copy of the list. */
	function recount() {
		remaining.set(rows().filter((li) => !isDone(li)).length);
	}

	/** Filtering is show/hide on the nodes the server sent. No re-render, no refetch —
	 *  which is the whole reason the server ships every row and merely hides some. */
	function applyFilter() {
		const f = filter.get();
		let visible = 0;
		for (const li of rows()) {
			const show = f === "all" || (f === "done") === isDone(li);
			li.hidden = !show;
			if (show) visible++;
		}
		r.empty.hidden = visible > 0;
		for (const a of el.querySelectorAll(".filter")) {
			a.classList.toggle("on", a.dataset.arg === f);
		}
		// Keep the address bar at the URL the server would render for this view, so a
		// reload (or a copied link) lands on the same page without JS.
		history.replaceState(null, "", f === "all" ? "/" : `/?filter=${f}`);
	}

	function setDone(li, done) {
		li.dataset.state = done ? "done" : "active";
		li.classList.toggle("done", done);
		li.querySelector(".check").textContent = done ? "☑" : "☐";
	}

	async function addTodo(text) {
		text = text.trim();
		if (!text) return;
		const res = await fetch(config.endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text }),
		});
		if (!res.ok) return;
		const todo = await res.json();

		// The one act of construction left: a brand-new row from the inert <template>.
		// `text:` writes textContent — the payload in a hostile todo stays text here
		// exactly as it does in the server's text slot.
		const li = fromTemplate("tpl-row");
		li.dataset.id = todo.id;
		li.dataset.state = "active";
		applyBindings(li, { rowClass: "row", text: todo.text, id: String(todo.id) });

		r.list.appendChild(li);
		r.input.value = "";
		r.input.focus();
		recount();
		applyFilter(); // the new row may not belong under the current filter
	}

	/* One listener per event type on #app, dispatching by `data-on="event:action"`.
	 * Every handler starts by cancelling the browser's own behaviour — without JS that
	 * behaviour (submit the form / follow the link) is what runs the app. */
	track(
		delegate(el, {
			add: (e) => {
				e.preventDefault();
				addTodo(r.input.value);
			},
			toggle: (e, target) => {
				e.preventDefault();
				const li = rowOf(target);
				const done = !isDone(li);
				setDone(li, done); // optimistic: the DOM changes now…
				recount();
				applyFilter();
				fetch(api(li.dataset.id), {
					// …the server catches up after
					method: "PATCH",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ done }),
				});
			},
			remove: (e, target) => {
				e.preventDefault();
				const li = rowOf(target);
				li.remove();
				recount();
				applyFilter();
				fetch(api(li.dataset.id), { method: "DELETE" });
			},
			filter: (e, target) => {
				e.preventDefault();
				filter.set(target.dataset.arg);
			},
		}),
	);

	/* `subscribe` runs immediately by default, so both of these sync themselves to the
	 * server-rendered markup on mount — then keep it in step. */
	track(filter.subscribe(applyFilter));
	recount();
	track(
		remaining.subscribe((n) => {
			r.count.textContent = `${n} left`;
		}),
	);

	return { filter, remaining };
});

// Poke at it from the console: app.filter.set("done"), app.remaining.get(), …
globalThis.app = app;
