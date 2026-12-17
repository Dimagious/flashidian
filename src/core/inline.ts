import { bodyStart, type Card, FENCE, questionBlocks } from "./parse";
import { replaceSr, srSegments, tagSr } from "./sr";
import { modeOf } from "./structured";

/**
 * One-line cards of the Spaced Repetition plugin: `Question::Answer` is one card, `Question:::Answer` is two (the
 * question to the answer and the answer to the question). Quiz Generator writes this format.
 *
 * A `::` shows up in many notes that are no deck (Dataview `key:: value` fields, Rust paths), so the format is read only
 * in a note that already is one: see `readsInline`.
 */

const SR_ONLY = /^<!--SR:[^>]*-->$/;
const HEADING = /^\s{0,3}#{1,6}(\s|$)/;
const LIST_MARKER = /^\s*(?:[-*+]|\d{1,9}[.)])\s+/;
const QUOTE = /^\s*>[>\s]*/;
/** A Dataview inline field in brackets or parentheses: `[rating:: 5]`, `(author:: Someone)`. Linear: no nesting inside. */
const FIELD = /[[(][^\][()]*::[^\][()]*[\])]/g;
const BODY_TAG = /(^|[\s(])#flashcards(\/[^\s#]*)?(?=$|[\s.,;:!?)])/i;

/** Whether one tag (a property value, with or without `#`) is `flashcards` or nested under it. */
function isDeckTag(tag: string): boolean {
    const t = tag.trim().replace(/^#/, "").toLowerCase();
    return t === "flashcards" || t.startsWith("flashcards/");
}

/** The tags of a `tags` property: a string (comma or space separated) or a list of strings. */
function tagsOf(value: unknown): string[] {
    if (typeof value === "string") return value.split(/[\s,]+/);
    if (Array.isArray(value)) return value.flatMap((v): string[] => (typeof v === "string" ? v.split(/[\s,]+/) : []));
    return [];
}

/**
 * Replaces inline code spans (backticks included) with spaces of the same length, so a `::` or a tag in code is never
 * found. A backtick run closes at the next run of the same length; an unclosed run is plain text. One pass over the runs,
 * so a line of thousands of backticks stays linear.
 */
function blankCode(line: string): string {
    if (!line.includes("`")) return line;
    const runs: { at: number; len: number }[] = [];
    for (let i = 0; i < line.length; i++) {
        if (line[i] !== "`") continue;
        let j = i;
        while (line[j + 1] === "`") j++;
        runs.push({ at: i, len: j - i + 1 });
        i = j;
    }
    const next = new Array<number>(runs.length).fill(-1);
    const latest = new Map<number, number>();
    for (let k = runs.length - 1; k >= 0; k--) {
        const run = runs[k];
        if (!run) continue;
        next[k] = latest.get(run.len) ?? -1;
        latest.set(run.len, k);
    }
    const chars = line.split("");
    for (let k = 0; k < runs.length; k++) {
        const close = next[k] ?? -1;
        const open = runs[k];
        const end = runs[close];
        if (!open || !end) continue;
        for (let i = open.at; i < end.at + end.len; i++) chars[i] = " ";
        k = close;
    }
    return chars.join("");
}

/** The note's body lines outside fenced code and inline code. */
function bodyOutsideCode(lines: readonly string[]): string[] {
    const out: string[] = [];
    let inFence = false;
    for (let i = bodyStart(lines); i < lines.length; i++) {
        const line = lines[i] ?? "";
        if (FENCE.test(line)) {
            inFence = !inFence;
            continue;
        }
        if (!inFence) out.push(blankCode(line));
    }
    return out;
}

/**
 * Whether a note reads one-line cards, which it does when it is a deck already: it has a `flashy` property (any shape
 * or `true`; a `note` card note reads none), or it carries the `#flashcards` tag (also `#flashcards/math`), in the body
 * outside code or in the `tags` property. `props` are the note's parsed properties.
 */
export function readsInline(markdown: string, props?: Record<string, unknown>): boolean {
    const mode = modeOf(props?.flashy);
    if (mode === "note") return false;
    if (mode) return true;
    if ([props?.tags, props?.tag].some((v) => tagsOf(v).some(isDeckTag))) return true;
    const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
    return bodyOutsideCode(lines).some((l) => BODY_TAG.test(l));
}

/** The colon runs of a line: the first run of exactly three and the first of exactly two. Longer runs are no delimiter. */
function delimiter(masked: string): { at: number; len: 2 | 3 } | null {
    let double = -1;
    for (const m of masked.matchAll(/:{2,}/g)) {
        if (m[0].length === 3) return { at: m.index, len: 3 };
        if (m[0].length === 2 && double < 0) double = m.index;
    }
    return double >= 0 ? { at: double, len: 2 } : null;
}

/**
 * Reads the one-line cards of a note, in line order. `structured` are the cards the note's `flashy` shape already made:
 * a line inside one of them (a heading's section, a list item, a table row, a callout) is not read again.
 *
 * Skipped: frontmatter, fenced code, `$$` math blocks, indented code (4 spaces or a tab, unless the line is a list item
 * so nested lists work), headings, table rows, lines of a `?` card, a `::` inside inline code or inside a Dataview field
 * in `[ ]` or `( )`, and a line holding only an SR comment (it belongs to the card above). `:::` wins over `::` (the first
 * `:::` splits the line and no extra `::` card appears); four or more colons in a row are no delimiter, so `a::::b` is no
 * card. Both sides must have text. A leading `>` and list marker are dropped from the question and `<!--SR:...-->` from
 * the answer.
 */
export function parseInline(markdown: string, structured: readonly Card[] = []): Card[] {
    const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
    const taken = new Set<number>();
    for (const { top, bottom } of questionBlocks(lines)) for (let i = top; i <= bottom; i++) taken.add(i);
    for (const c of structured) for (let i = c.line; i <= (c.end ?? c.line); i++) taken.add(i);
    const cards: Card[] = [];
    let inFence = false;
    let inMath = false;
    for (let i = bodyStart(lines); i < lines.length; i++) {
        const raw = lines[i] ?? "";
        if (FENCE.test(raw)) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;
        // A line with an odd number of `$$` opens or closes a math block; `$$x$$` on one line is plain text.
        if (raw.split("$$").length % 2 === 0) {
            inMath = !inMath;
            continue;
        }
        if (inMath || taken.has(i) || HEADING.test(raw) || raw.trimStart().startsWith("|")) continue;
        if (/^(?: {4}|\t)/.test(raw) && !LIST_MARKER.test(raw)) continue;
        const text = replaceSr(raw, (m) => " ".repeat(m.length));
        const masked = blankCode(text).replace(FIELD, (m) => " ".repeat(m.length));
        const found = delimiter(masked);
        if (!found) continue;
        const front = text.slice(0, found.at).replace(QUOTE, "").replace(LIST_MARKER, "").trim();
        const back = text.slice(found.at + found.len).trim();
        if (!front || !back) continue;
        // The comment is on the line or alone on the next one; `:::` has the forward schedule first, the reversed second.
        const own = srSegments(raw);
        const nextOnly = SR_ONLY.test((lines[i + 1] ?? "").trim());
        const segments = own.length || !nextOnly ? own : srSegments(lines[i + 1] ?? "");
        const forward: Card = { front, back, line: i };
        tagSr(forward, segments, 0);
        cards.push(forward);
        if (found.len === 3) {
            const reverse: Card = { front: back, back: front, line: i };
            tagSr(reverse, segments, 1);
            cards.push(reverse);
        }
        if (nextOnly) i++;
    }
    return cards;
}
