import type { CardId } from "./key";
import type { SeedEntry } from "./log";
import type { Card } from "./parse";
import { attach, type CardState } from "./schedule";

/**
 * The scheduling comments of the Spaced Repetition plugin (checked against st3v3nmw/obsidian-spaced-repetition,
 * `src/data/constants.ts`, `fsrs-helpers.ts`, `rep-item-schedule-info-fsrs.ts` and `tests/unit/note-card-schedule-parser.test.ts`).
 *
 * A comment is `<!--SR:!a!b-->`: one schedule per side of the card, in the order of the sides, each starting with `!`.
 * - SM-2: `YYYY-MM-DD,<interval days>,<ease>`, for example `!2026-12-01,3,250`.
 * - FSRS: `fsrs,<due>,<interval>,<stability>,<difficulty>,<state>,<reps>,<lapses>,<learningSteps>,<lastReview>` with ISO
 *   times, `-` for no last review.
 * - `2000-01-01,1,250` is a placeholder for a side that has no schedule yet.
 * Both kinds can share one comment (a user who switched algorithm), so the schedules are read by position.
 *
 * A one-sided card (`?`, `??`, `Q::A`) has one schedule. `Q:::A` and SR's `??` have two, the first for the card read front
 * to back and the second for the reversed one: SR expands them in that order (`question-type.ts`). Flashy reads `??` as
 * one card front to back, so it takes the first.
 */

/** A comment's schedules are looked at up to this many, a comment's text up to this many characters. */
const MAX_SEGMENTS = 8;
const MAX_COMMENT = 2000;
/** The longest interval FSRS schedules (ts-fsrs `maximum_interval`); a longer one is cut to it. */
const MAX_DAYS = 36500;
/** SR marks a side that was never reviewed with this due date, whatever its interval and ease (it writes the user's base ease). */
const PLACEHOLDER_DAYS = new Set(["2000-01-01", "01-01-2000"]);
/** The smallest stability a seed carries: below it the line would round to 0 and be dropped. */
const MIN_STABILITY = 0.01;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const FLOAT = /^\d{1,12}(?:\.\d{1,20})?(?:e[+-]?\d{1,3})?$/;
const COUNT = /^\d{1,7}$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_FIRST = /^(\d{2})-(\d{2})-(\d{4})$/;

const OPEN = "<!--SR:";

/**
 * The comments of a text as `[start, end, body]`, the same ones `/<!--SR:[^>]*-->/g` finds, in one pass. The regular
 * expression is quadratic on a text that repeats `<!--SR:` with no `>`, because every start scans to the end. Here a
 * comment ends at the first `>` after its start and counts only if `--` comes right before it; a start that fails
 * shares that `>` with every start before it, so the scan continues after it.
 */
function comments(text: string): [number, number, string][] {
    const out: [number, number, string][] = [];
    let pos = 0;
    for (;;) {
        const start = text.indexOf(OPEN, pos);
        if (start < 0) return out;
        const close = text.indexOf(">", start + OPEN.length);
        if (close < 0) return out;
        if (close - 2 >= start + OPEN.length && text.startsWith("--", close - 2)) out.push([start, close + 1, text.slice(start + OPEN.length, close - 2)]);
        pos = close + 1;
    }
}

/** The text with every comment replaced by `replace(comment)`: nothing by default. */
export function replaceSr(text: string, replace: (comment: string) => string = () => ""): string {
    let out = "";
    let at = 0;
    for (const [start, end] of comments(text)) {
        out += text.slice(at, start) + replace(text.slice(start, end));
        at = end;
    }
    return out + text.slice(at);
}

/**
 * The schedule parts of the comments in a text, in order: `["2026-12-01,3,250", "fsrs,..."]`. Empty parts (`!!`) are
 * dropped, as SR does, so positions match its cards.
 */
export function srSegments(text: string): string[] {
    const out: string[] = [];
    for (const [, , whole] of comments(text)) {
        const body = whole.slice(0, MAX_COMMENT);
        for (const part of body.startsWith("!") ? body.slice(1).split("!") : [body]) {
            if (out.length >= MAX_SEGMENTS) return out;
            if (part.trim()) out.push(part.trim());
        }
    }
    return out;
}

/**
 * The comment text each card was read with, kept beside the card and not on it: the cards of a note stay what they were
 * (front, back, line), and only the import asks for this. Cards the parsers did not tag, such as the cards of headings,
 * tables, lists and callouts and whole notes, have none.
 */
const sources = new WeakMap<Card, string>();

/** Remembers the schedule at `index` of `segments` for `card`, if there is one. */
export function tagSr(card: Card, segments: readonly string[], index: number): void {
    const segment = segments[index];
    if (segment !== undefined) sources.set(card, segment);
}

/** The schedule text a card was read with, or undefined. */
export function srOf(card: Card): string | undefined {
    return sources.get(card);
}

/** A schedule as FSRS holds it. */
export interface SrSchedule {
    stability: number;
    difficulty: number;
    due: Date;
    last: Date;
    reps: number;
    lapses: number;
}

/**
 * FSRS difficulty (1 easy, 10 hard) from an SM-2 ease factor in percent: SR's own conversion (`easeToDifficulty` in its
 * `fsrs-helpers.ts`, used when its user switches to FSRS), so a card gets the difficulty SR would give it. A straight line
 * from ease 130 and below (10) to ease 370 and above (1); 250, SR's default, is 5.5. A missing or broken ease is 5.5.
 */
export function difficultyFromEase(ease: number | undefined): number {
    if (ease === undefined || !Number.isFinite(ease)) return 5.5;
    const clamped = Math.min(370, Math.max(130, ease));
    return Math.min(10, Math.max(1, 10 - (9 * (clamped - 130)) / 240));
}

/** A local calendar day at midnight, as SR reads `YYYY-MM-DD` or `DD-MM-YYYY`; null for a day that does not exist. `back` days earlier. */
function localDate(text: string, back = 0): Date | null {
    const iso = DAY.exec(text);
    const dm = iso ? null : DAY_FIRST.exec(text);
    const m = iso ?? dm;
    if (!m) return null;
    const [y, mo, d] = dm ? [Number(m[3]), Number(m[2]), Number(m[1])] : [Number(m[1]), Number(m[2]), Number(m[3])];
    const day = new Date(y, mo - 1, d);
    if (day.getFullYear() !== y || day.getMonth() !== mo - 1 || day.getDate() !== d) return null;
    return back ? new Date(y, mo - 1, d - back) : day;
}

function sm2(parts: readonly string[]): SrSchedule | null {
    const [day, span, ease] = parts;
    if (parts.length < 3 || parts.length > 4 || day === undefined || span === undefined || ease === undefined) return null;
    if (!COUNT.test(span) || !COUNT.test(ease)) return null;
    const interval = Math.min(Number(span), MAX_DAYS);
    if (interval < 1) return null;
    const due = localDate(day);
    const last = localDate(day, interval);
    if (!due || !last) return null;
    // SM-2 counts neither reviews nor lapses; SR's own conversion to FSRS guesses the reviews from the interval too.
    return { stability: Math.max(MIN_STABILITY, interval), difficulty: difficultyFromEase(Number(ease)), due, last, reps: Math.max(1, Math.round(Math.log2(interval + 1))), lapses: 0 };
}

function stamp(text: string | undefined): Date | null {
    if (text === undefined || !ISO.test(text)) return null;
    const d = new Date(text);
    return Number.isNaN(d.getTime()) ? null : d;
}

function fsrs(parts: readonly string[]): SrSchedule | null {
    if (parts.length < 10) return null;
    const [, dueText, , stabilityText, difficultyText, stateText, repsText, lapsesText, , lastText] = parts;
    const due = stamp(dueText);
    const last = stamp(lastText);
    if (!due || !last) return null;
    if (!stabilityText || !FLOAT.test(stabilityText) || !difficultyText || !FLOAT.test(difficultyText)) return null;
    if (!stateText || !/^[0-3]$/.test(stateText) || !repsText || !COUNT.test(repsText) || !lapsesText || !COUNT.test(lapsesText)) return null;
    const stability = Number(stabilityText);
    const difficulty = Number(difficultyText);
    if (!(stability > 0) || !Number.isFinite(difficulty)) return null;
    return { stability: Math.min(Math.max(stability, MIN_STABILITY), MAX_DAYS), difficulty: Math.min(10, Math.max(1, difficulty)), due, last, reps: Number(repsText), lapses: Number(lapsesText) };
}

/**
 * Reads one schedule part. A schedule when it is valid, `"placeholder"` for a side that has not been reviewed (SR's
 * `2000-01-01` due date with any interval and ease, or an FSRS schedule with no last review: no history, nothing wrong), null for anything else, which an import counts as unreadable.
 */
export function readSchedule(segment: string): SrSchedule | "placeholder" | null {
    const parts = segment.split(",").map((p) => p.trim());
    if (parts[0] === "fsrs") {
        // A card FSRS has not reviewed yet has no last review: no history, nothing wrong.
        return parts.length >= 10 && parts[9] === "-" ? "placeholder" : fsrs(parts);
    }
    return PLACEHOLDER_DAYS.has(parts[0] ?? "") ? "placeholder" : sm2(parts);
}

/** What an import would do with the cards of a vault. */
export interface ImportPlan {
    seeds: SeedEntry[];
    /** Cards with a readable schedule that already have Flashy history: left alone. */
    existing: number;
    /** Cards whose comment has a schedule that cannot be read. */
    unreadable: number;
}

/**
 * Seeds for the cards that carry a Spaced Repetition schedule and no Flashy history yet. `cards` are all the cards of the
 * vault (the ones without a schedule too, so a card taking over an edited card's history is seen as having one). Every
 * seed is stamped `now`.
 */
export function planImport(cards: readonly { id: CardId; sr: string | undefined }[], states: ReadonlyMap<string, CardState>, now: Date): ImportPlan {
    const attached = attach(
        cards.map((c) => c.id),
        states,
        new Set(cards.map((c) => c.id.key)),
    );
    const plan: ImportPlan = { seeds: [], existing: 0, unreadable: 0 };
    cards.forEach((c, i) => {
        if (c.sr === undefined) return;
        const read = readSchedule(c.sr);
        if (read === "placeholder") return;
        // The log drops a seed whose last review is after the import or after its due date, so those are unreadable here.
        if (!read || read.last.getTime() > now.getTime() || read.last.getTime() > read.due.getTime()) {
            plan.unreadable++;
            return;
        }
        if (attached[i]) {
            plan.existing++;
            return;
        }
        plan.seeds.push({ at: now, key: c.id.key, kind: "S", back: c.id.back, s: read.stability, d: read.difficulty, due: read.due, last: read.last, reps: read.reps, lapses: read.lapses, src: "sr" });
    });
    return plan;
}
