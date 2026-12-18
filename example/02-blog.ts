/**
 * 02 · Blog — composition, and a tour of the helpers.
 *
 * A two-route site (index + post page) built the way you would build a real one:
 * a layout function, small component functions, `.map()` for lists, `? :` and `&&`
 * for conditionals. Every component returns `html`; nesting one inside another is
 * just an interpolation.
 *
 * Helpers on show: `attrs`, `join`, `srcset`, `jsonScript`, `styleText`.
 *
 * The third post is hostile on purpose — its title, tag, excerpt and author URL all
 * carry payloads. Read the rendered source (View Source, or --print) and note that
 * the page's structure is identical to the benign posts'.
 *
 *   node example/02-blog.ts
 *   node example/02-blog.ts --print   # print the index HTML, don't serve
 */

import process from "node:process";
import { serve } from "@marianmeres/demino/node";
// In an app: import { attrs, html, join, jsonScript, srcset, styleText } from "@marianmeres/safe-html";
import {
	attrs,
	html,
	join,
	jsonScript,
	type SafeHtml,
	srcset,
	styleText,
} from "../src/mod.ts";

interface Post {
	slug: string;
	title: string;
	date: string;
	author: { name: string; url: string };
	tags: string[];
	/** Base of the cover image; sizes are appended as path segments. */
	cover: string;
	excerpt: string;
	body: string;
	draft?: boolean;
}

const POSTS: Post[] = [
	{
		slug: "contextual-escaping",
		title: "Contextual escaping, once per call site",
		date: "2026-02-03",
		author: { name: "Ada", url: "https://example.com/ada" },
		tags: ["html", "security"],
		cover: "https://picsum.photos/seed/contextual",
		excerpt:
			"The template's static markup already says where every slot sits. Work it out once, cache it, and escaping stops being a per-value decision.",
		body: "A tagged template hands the tag two things: the static strings, which never change for a given call site, and the values, which change on every render. Everything about *where* a value lands is in the first half.",
	},
	{
		slug: "why-not-sanitise",
		title: "Escaping is not sanitising",
		date: "2026-03-11",
		author: { name: "Grace", url: "mailto:grace@example.com" },
		tags: ["html", "notes"],
		cover: "https://picsum.photos/seed/sanitise",
		excerpt:
			"An escaper keeps every byte of your data and makes it inert. A sanitiser throws bytes away and hopes what is left is inert.",
		body: "Reach for a sanitiser only where you genuinely need to accept markup from a user — and then run it before the value ever reaches a template.",
		draft: true,
	},
	{
		// Every field below is an injection attempt.
		slug: "hostile",
		title: `</h2><script>alert("title")</script>`,
		date: "2026-04-01",
		author: {
			name: `" onmouseover="alert('author')`,
			url: "javascript:alert('href')",
		},
		tags: [`" onfocus="alert('tag')`, "<b>bold?</b>"],
		cover: "https://picsum.photos/seed/hostile",
		excerpt: `<img src=x onerror=alert('excerpt')> and a lone quote: " and a stray tag: <div`,
		body: `<!-- can I open a comment? --><svg><script>alert("body")</script></svg>`,
	},
];

/**
 * CSS as a *value*. A static `<style>` block with no interpolation needs no helper —
 * `styleText()` is for CSS that arrives as a string (a theme file, a per-tenant
 * override) and so has to be checked for `</style` before it goes in.
 */
const CSS = `
	:root { color-scheme: light dark; --fg: #1a1a1a; --dim: #6b6b6b; --line: #e3e3e3; }
	@media (prefers-color-scheme: dark) { :root { --fg: #ececec; --dim: #9a9a9a; --line: #333; } }
	body { font: 16px/1.6 ui-sans-serif, system-ui, sans-serif; color: var(--fg);
		max-width: 46rem; margin: 0 auto; padding: 2rem 1rem; }
	a { color: inherit; }
	h1 { font-size: 1.6rem; } h2 { font-size: 1.15rem; margin: 0 0 .2rem; }
	article { border-top: 1px solid var(--line); padding: 1.4rem 0; }
	img { width: 100%; height: auto; border-radius: .4rem; display: block; margin: .8rem 0; }
	.meta { color: var(--dim); font-size: .85rem; }
	.tag { font-size: .8rem; border: 1px solid var(--line); border-radius: 1rem;
		padding: .05rem .5rem; text-decoration: none; }
	.draft { font-size: .7rem; text-transform: uppercase; letter-spacing: .08em;
		background: #ffe9a8; color: #6b4b00; border-radius: .2rem; padding: .1rem .35rem; }
`;

/**
 * The shell. `head` and `body` are already-rendered fragments — a fragment nested in
 * another fragment is inserted as is, never re-escaped.
 */
const Layout = (title: string, head: SafeHtml, body: SafeHtml) => html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · safe-html blog</title>
<style>${styleText(CSS)}</style>
${head}
</head>
<body>
	<header><a href="/"><strong>safe-html blog</strong></a></header>
	${body}
	<footer class="meta"><p>Rendered by <code>@marianmeres/safe-html</code>.</p></footer>
</body>
</html>`;

/** `join()` separates rendered values — and skips `null` / `undefined` / booleans, so a
 *  conditional item leaves no stray separator behind. */
const TagList = (tags: string[]) =>
	join(
		tags.map(
			(t) => html`<a class="tag" href="/?tag=${encodeURIComponent(t)}">${t}</a>`,
		),
		" ",
	);

/** `attrs()` takes a whole record. URL attributes in it are vetted exactly as a
 *  `href="${…}"` slot would be — the hostile author's `javascript:` URL included. */
const Byline = (post: Post) => html`<p class="meta">
		<time datetime="${post.date}">${post.date}</time> ·
		<a ${attrs({ href: post.author.url, rel: "author", title: post.author.name })}>${post.author.name}</a>
		${post.draft && html`<span class="draft">draft</span>`}
	</p>`;

const PostCard = (post: Post) => html`<article>
	<h2><a href="/post/${post.slug}">${post.title}</a></h2>
	${Byline(post)}
	<a href="/post/${post.slug}"><img
		src="${post.cover}/800/400"
		srcset="${srcset([
			{ url: `${post.cover}/400/200`, descriptor: "400w" },
			{ url: `${post.cover}/800/400`, descriptor: "800w" },
		])}"
		sizes="(min-width: 46rem) 44rem, 100vw"
		alt="Cover for ${post.title}"
		loading="lazy"></a>
	<p>${post.excerpt}</p>
	<p>${TagList(post.tags)}</p>
</article>`;

const IndexPage = () =>
	Layout(
		"Posts",
		html`<meta name="description" content="Example blog index">`,
		html`<h1>Posts</h1>
	${POSTS.length > 0 ? POSTS.map(PostCard) : html`<p>Nothing published yet.</p>`}`,
	);

/** A data island. `jsonScript()` is the only way a value may enter `<script>` raw text
 *  as data; `</script>`, `<`, `>`, `&`, U+2028 and U+2029 come out as `\uXXXX` escapes. */
const jsonLd = (post: Post) => ({
	"@context": "https://schema.org",
	"@type": "BlogPosting",
	headline: post.title,
	datePublished: post.date,
	author: { "@type": "Person", name: post.author.name },
	keywords: post.tags,
});

const PostPage = (post: Post) =>
	Layout(
		post.title,
		html`<meta name="description" content="${post.excerpt}">
<script type="application/ld+json">${jsonScript(jsonLd(post), 2)}</script>`,
		html`<article>
	<h1>${post.title}</h1>
	${Byline(post)}
	<img src="${post.cover}/800/400" alt="Cover for ${post.title}">
	<p>${post.body}</p>
	<p>${TagList(post.tags)}</p>
	<p class="meta"><a href="/">← all posts</a></p>
</article>`,
	);

const NotFoundPage = (slug: string) =>
	Layout(
		"Not found",
		html`<meta name="robots" content="noindex">`,
		html`<h1>404</h1>
	<p>No post has the slug <code>${slug}</code>.</p>
	<p class="meta"><a href="/">← all posts</a></p>`,
	);

if (process.argv.includes("--print")) {
	console.log(String(IndexPage()));
	process.exit(0);
}

const respond = (body: SafeHtml, status = 200) =>
	new Response(String(body), {
		status,
		headers: { "content-type": "text/html; charset=utf-8" },
	});

await serve(
	(req) => {
		const { pathname } = new URL(req.url);
		if (pathname === "/") return respond(IndexPage());

		const slug = pathname.startsWith("/post/")
			? decodeURIComponent(pathname.slice(6))
			: "";
		const post = POSTS.find((p) => p.slug === slug);
		return post ? respond(PostPage(post)) : respond(NotFoundPage(slug), 404);
	},
	{
		// PORT overrides it (PORT=0 picks a free port)
		port: Number(process.env.PORT ?? 21301),
		webSockets: false,
		onListen: ({ port }) => console.log(`02-blog  →  http://localhost:${port}/`),
	},
);
