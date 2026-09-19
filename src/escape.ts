/**
 * HTML escaping: correct in text, RCDATA, and double- or single-quoted attribute values.
 * Not enough for unquoted values, which is why those are template errors.
 */

const TEST = /[&<>"']/;

/** Escapes `& < > " '`. Returns the input unchanged when there is nothing to escape. */
export function escapeHtml(value: string): string {
	const s = typeof value === "string" ? value : String(value);
	if (!TEST.test(s)) return s;
	let out = "";
	let last = 0;
	for (let i = 0; i < s.length; i++) {
		let rep: string;
		switch (s.charCodeAt(i)) {
			case 38: // &
				rep = "&amp;";
				break;
			case 60: // <
				rep = "&lt;";
				break;
			case 62: // >
				rep = "&gt;";
				break;
			case 34: // "
				rep = "&quot;";
				break;
			case 39: // '
				rep = "&#39;";
				break;
			default:
				continue;
		}
		if (last !== i) out += s.slice(last, i);
		out += rep;
		last = i + 1;
	}
	return out + s.slice(last);
}
