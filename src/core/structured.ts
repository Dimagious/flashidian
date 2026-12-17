import { normalize } from "./key";
import { replaceSr } from "./sr";
import type { Card } from "./parse";

/**
 * Cards from ordinary markdown, for notes that opt in with a `flashy` property. One shape per note, so a glossary's
 * tables and lists stay inside its answers instead of turning into cards of their own:
 *
 * - `headings`: every heading of the chosen level (`##` by default) is a front, the text up to the next heading of that
 *   level or a higher one is the back; deeper headings stay in the back.
 * - `table`: every row of a table with two or more columns: the first cell is the front, the others the back.
 * - `list`: every top-level item `term - definition`, `term: definition` or `**term** definition`.
 * - `callouts`: every `> [!question] Front` callout, its body the back; a nested `> [!answer]` callout splits a longer
 *   question from its answer.
 *
 * `auto` (the property set to `true`) takes headings if the note has any with text under them, else tables, else lists,
 * else callouts. Callouts come last so a note that already had cards keeps the same ones.
 */
export type Shape = "headings" | "table" | "list" | "callouts";
export type Mode = Shape | "auto";

/** Reads the `flashy` property: true or "auto", a shape name, or `note` (the whole note is one card, see `noteCard`). */
export function modeOf(value: unknown): Mode | "note" | null {
    if (value === true || value === "true" || value === "auto") return "auto";
    if (value === "headings" || value === "table" || value === "list" || value === "callouts" || value === "note") return value;
    return null;
}

/** Where cards come from in a note: the heading level that makes a card and the heading names whose sections are cut. */
export interface StructuredOptions {
    /** 1 to 6, default 2. */
    level?: number;
    /** Heading names (see `skipList`); a matching heading removes its whole section. */
    skip?: readonly string[];
}

export const DEFAULT_LEVEL = 2;
/** More than this many names in the skip list are ignored: the list is typed by hand. */
const MAX_SKIP = 500;

/** A heading level from a property or a setting: 1 to 6 as a number or a numeric string, else null. */
export function levelOf(value: unknown): number | null {
    const n = typeof value === "string" && /^\s*[1-6]\s*$/.test(value) ? Number(value) : value;
    return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 6 ? n : null;
}

/** The skip list typed in the settings, one heading name per line: trimmed, empty lines dropped. */
export function skipList(text: string): string[] {
    return text
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, MAX_SKIP);
}

function isSpace(c: string | undefined): boolean {
    return c !== undefined && /\s/.test(c);
}

/** The level of a line that starts a heading (`#` to `######` and a space), text or not; 0 for any other line. */
function hashLevel(line: string): number {
    let level = 0;
    while (line[level] === "#") level++;
    return level >= 1 && level <= 6 && isSpace(line[level]) ? level : 0;
}

/** `text` without trailing whitespace, closing `#`s and the whitespace before them: one linear pass, no backtracking. */
function stripClosing(text: string, from = 0): string {
    let end = text.length;
    while (end > from && isSpace(text[end - 1])) end--;
    while (end > from && text[end - 1] === "#") end--;
    while (end > from && isSpace(text[end - 1])) end--;
    return text.slice(from, end);
}

/** A heading line: its level and its text without the closing `#`s. Linear in the line, whatever it holds. */
function headingOf(line: string): { level: number; text: string } | null {
    const level = hashLevel(line);
    if (!level) return null;
    let start = level;
    while (isSpace(line[start])) start++;
    if (start >= line.length) return null;
    // A text of `#`s only keeps its first one, as the title of `## ###` always was.
    const text = stripClosing(line, start) || "#";
    return { level, text };
}

/**
 * The markdown with every section under a skipped heading blanked, heading line included, up to the next heading of the
 * same or a higher level (deeper subsections go with it). Lines are blanked, not deleted, so line numbers stay right.
 * Names match whole, case-insensitive, at any level; headings in fenced code do not count.
 */
export function withoutSkipped(markdown: string, skip: readonly string[]): string {
    const names = new Set(skip.map((n) => normalizeHeading(n)).filter(Boolean));
    if (!names.size) return markdown;
    const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
    let start = 0;
    if (lines[0]?.trim() === "---") {
        const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
        if (end > 0) start = end + 1;
    }
    let fence = false;
    let cutting = 0;
    return lines
        .map((l, i) => {
            if (i < start) return l;
            const isFence = /^\s*(```|~~~)/.test(l);
            const h = fence || isFence ? null : headingOf(l);
            if (isFence) fence = !fence;
            if (h && cutting && h.level <= cutting) cutting = 0;
            if (h && !cutting && names.has(normalizeHeading(h.text))) cutting = h.level;
            return cutting ? "" : l;
        })
        .join("\n");
}

/** A heading name to compare: closing `#`s, bold, italic and code marks dropped, case folded. */
function normalizeHeading(text: string): string {
    let name = stripClosing(text.replace(/[*`]/g, "").replace(/__/g, ""));
    let from = 0;
    let to = name.length;
    while (from < to && name[from] === "_") from++;
    while (to > from && name[to - 1] === "_") to--;
    name = name.slice(from, to).trim();
    return name.toLowerCase();
}

/**
 * The front of a note that is one card: its `flashy-prompt` property, else its file name. A file name that more than one
 * note in the vault carries gets its folder, so two `Introduction` notes stay two cards; the check runs over the whole
 * vault, so the front does not depend on which notes a review takes.
 */
export function noteFront(basename: string, folder: string, duplicate: boolean, prompt?: unknown): string {
    if (typeof prompt === "string" && prompt.trim()) return prompt.trim();
    return duplicate && folder ? `${basename} (${folder})` : basename;
}

/**
 * A whole note as one card: the front given, the body as the back. Frontmatter, a first `# Heading` that only repeats the
 * note's name and the Spaced Repetition plugin's scheduling comments are left out. An empty body is no card.
 */
export function noteCard(markdown: string, front: string, basename: string, { skip = [] }: StructuredOptions = {}): Card | null {
    const lines = withoutSkipped(markdown, skip).replace(/\r\n?/g, "\n").split("\n");
    let start = 0;
    if (lines[0]?.trim() === "---") {
        const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
        if (end > 0) start = end + 1;
    }
    let body = replaceSr(lines.slice(start).join("\n")).trim();
    const nl = body.indexOf("\n");
    const first = nl < 0 ? body : body.slice(0, nl);
    const h1 = headingOf(first);
    if (h1?.level === 1 && h1.text.trim().toLowerCase() === basename.trim().toLowerCase()) body = body.slice(nl < 0 ? body.length : nl + 1).trim();
    return front.trim() && body ? { front: front.trim(), back: body, line: start } : null;
}

/** Lines outside frontmatter and fenced code, with their line numbers; code lines come back as blanks. */
function bodyLines(markdown: string): string[] {
    const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
    let start = 0;
    if (lines[0]?.trim() === "---") {
        const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
        if (end > 0) start = end + 1;
    }
    let fence = false;
    return lines.map((l, i) => {
        if (i < start) return "";
        if (/^\s*(```|~~~)/.test(l)) {
            fence = !fence;
            return "";
        }
        return fence ? "" : l;
    });
}

function headingCards(markdown: string, level: number): Card[] {
    const all = markdown.replace(/\r\n?/g, "\n").split("\n");
    const visible = bodyLines(markdown);
    // The latest heading seen at each level, to name the section a card sits in.
    const trail: (string | undefined)[] = [];
    const cards: Card[] = [];
    const parents: (string | undefined)[] = [];
    for (let i = 0; i < visible.length; i++) {
        const h = headingOf(visible[i] ?? "");
        if (h) {
            trail[h.level] = h.text;
            trail.length = h.level + 1;
        }
        if (h?.level !== level) continue;
        let end = i + 1;
        // The next heading of this level or a higher one ends the back.
        while (end < visible.length) {
            const next = hashLevel(visible[end] ?? "");
            if (next >= 1 && next <= level) break;
            end++;
        }
        // The back keeps fenced code: a code sample can be the answer.
        const back = all
            .slice(i + 1, end)
            .join("\n")
            .replace(/\n-{3,}\s*$/, "")
            .trim();
        if (back) {
            cards.push({ front: h.text, back, line: i, end: end - 1 });
            parents.push(trail.slice(0, level).reverse().find((t) => t !== undefined));
        }
        i = end - 1;
    }
    // From `###` down the same title repeats under different sections ("Check myself"): name the section too.
    if (level >= 3) {
        const counts = new Map<string, number>();
        for (const c of cards) counts.set(normalize(c.front), (counts.get(normalize(c.front)) ?? 0) + 1);
        cards.forEach((c, i) => {
            const parent = parents[i];
            if (parent && (counts.get(normalize(c.front)) ?? 0) > 1) c.front = `${parent} › ${c.front}`;
        });
    }
    return cards;
}

/** Cells of a table row; `\|` is a pipe inside a cell. No lookbehind: iOS before 16.4 cannot parse one. */
function cells(row: string): string[] {
    const PIPE = "\u0000";
    return row
        .trim()
        .replace(/\\\|/g, PIPE)
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((c) => c.trim().split(PIPE).join("|"));
}

function tableCards(markdown: string): Card[] {
    const lines = bodyLines(markdown);
    const cards: Card[] = [];
    for (let i = 0; i + 1 < lines.length; i++) {
        const head = lines[i] ?? "";
        const sep = lines[i + 1] ?? "";
        if (!head.trim().startsWith("|") || !/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(sep)) continue;
        if (cells(head).length < 2) continue;
        let r = i + 2;
        for (; r < lines.length && (lines[r] ?? "").trim().startsWith("|"); r++) {
            const [front, ...rest] = cells(lines[r] ?? "");
            const back = rest.filter(Boolean).join("\n\n");
            if (front && back) cards.push({ front, back, line: r, end: r });
        }
        i = r - 1;
    }
    return cards;
}

const LIST = [
    /^\*\*(.+?)\*\*\s*(?:[:\-–]\s*)?(.+)$/,
    /^(.{1,80}?)\s+[-–]\s+(.+)$/,
    /^([^:]{1,80}?):\s+(.+)$/,
];

function listCards(markdown: string): Card[] {
    const cards: Card[] = [];
    bodyLines(markdown).forEach((line, i) => {
        const item = /^[-*+]\s+(?!\[[ xX]\]\s)(.+)$/.exec(line);
        if (!item?.[1]) return;
        for (const re of LIST) {
            const m = re.exec(item[1].trim());
            if (m?.[1] && m[2]?.trim()) {
                cards.push({ front: m[1].trim(), back: m[2].trim(), line: i, end: i });
                return;
            }
        }
    });
    return cards;
}

const QUESTION = /^>\s*\[!(?:question|faq)(?:\|[^\]]*)?\][+-]?[ \t]*(.*)$/i;
const ANSWER = /^>\s*\[!answer(?:\|[^\]]*)?\][+-]?[ \t]*(.*)$/i;

/** One level of `>` off a callout line: `> text` is `text`, `> > [!answer]` is `> [!answer]`, a bare `>` is blank. */
function unquote(line: string): string {
    return line.replace(/^>[ \t]?/, "");
}

function calloutCards(markdown: string): Card[] {
    const lines = bodyLines(markdown);
    const cards: Card[] = [];
    for (let i = 0; i < lines.length; i++) {
        const m = QUESTION.exec(lines[i] ?? "");
        if (!m) continue;
        let end = i + 1;
        while (end < lines.length && (lines[end] ?? "").trimStart().startsWith(">")) end++;
        const body = lines.slice(i + 1, end).map((l) => unquote(l.trimStart()));
        const title = (m[1] ?? "").trim();
        const split = body.findIndex((l) => ANSWER.test(l));
        let front = title;
        let back: string;
        if (split >= 0) {
            front = [title, ...body.slice(0, split)].join("\n").trim();
            const answerTitle = (ANSWER.exec(body[split] ?? "")?.[1] ?? "").trim();
            const nested = body.slice(split + 1).filter((l) => l.trimStart().startsWith(">")).map((l) => unquote(l.trimStart()));
            back = [answerTitle, ...nested].join("\n").trim();
        } else {
            back = body.join("\n").trim();
        }
        if (front && back) cards.push({ front, back, line: i, end: end - 1 });
        i = end - 1;
    }
    return cards;
}

/** Cards of a note that opted in. */
export function parseStructured(markdown: string, mode: Mode, { level = DEFAULT_LEVEL, skip = [] }: StructuredOptions = {}): Card[] {
    const text = withoutSkipped(markdown, skip);
    const headings = (md: string): Card[] => headingCards(md, levelOf(level) ?? DEFAULT_LEVEL);
    if (mode === "headings") return headings(text);
    if (mode === "table") return tableCards(text);
    if (mode === "list") return listCards(text);
    if (mode === "callouts") return calloutCards(text);
    for (const read of [headings, tableCards, listCards, calloutCards]) {
        const cards = read(text);
        if (cards.length) return cards;
    }
    return [];
}
