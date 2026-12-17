/**
 * The review log. Every device appends to its own file and never touches another device's, so no sync service can
 * produce a conflict in it. The state of every card is replayed from the logs of all devices (see schedule.ts).
 *
 * One review per line inside a fenced block: `<ISO time> <card key> <rating> <answer hash>`.
 * Rating is FSRS's: 1 again, 2 hard, 3 good, 4 easy. Flashy writes 1 and 3.
 * Rating 0 takes a review back: its last field is the time (ms) of the review it cancels, not an answer hash.
 * The log stays append-only, and every device drops the same review on replay.
 *
 * A line that is not a grade has a letter where the rating is and one more field (ADR 0002):
 * `<ISO time> <card key> <letter> <payload> <answer hash>`. Only `S` (a seed from an import) exists so far. A line
 * with a letter this version does not know, or a payload it cannot read, is skipped like any other unreadable line.
 */
export interface GradeEntry {
    at: Date;
    key: string;
    rating: 0 | 1 | 2 | 3 | 4;
    back: string;
}

/** The card's FSRS state from an import: the schedule it already had in another plugin. `at` is the time of the import. */
export interface SeedEntry {
    at: Date;
    key: string;
    kind: "S";
    back: string;
    /** FSRS stability in days, above 0. */
    s: number;
    /** FSRS difficulty, 1 to 10. */
    d: number;
    due: Date;
    /** The last review in the old plugin. */
    last: Date;
    reps: number;
    lapses: number;
    /** Where the schedule came from; `sr` is the Spaced Repetition plugin. */
    src: string;
}

export type Entry = GradeEntry | SeedEntry;

export function isSeed(e: Entry): e is SeedEntry {
    return "kind" in e;
}

const FENCE = "```flashy-log";
const LINE = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z) (\S+) ([0-4]) (\S+)$/;
const EVENT = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z) (\S+) ([A-Za-z]) (\S+) (\S+)$/;
/** A plain decimal: no sign, no exponent, so a seed cannot carry `1e999` or `NaN`. */
const DECIMAL = /^\d{1,9}(?:\.\d{1,9})?$/;
const COUNT = /^\d{1,7}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
const MAX_STABILITY = 1_000_000;

/** A number as the seed payload writes it: plain decimal, at most 4 places. */
function decimal(n: number): string {
    return String(Number(n.toFixed(4)));
}

export function formatEntry(e: Entry): string {
    if (!isSeed(e)) return `${e.at.toISOString()} ${e.key} ${e.rating} ${e.back}`;
    const payload = `s=${decimal(e.s)};d=${decimal(e.d)};due=${e.due.toISOString()};last=${e.last.toISOString()};reps=${e.reps};lapses=${e.lapses};src=${e.src}`;
    return `${e.at.toISOString()} ${e.key} S ${payload} ${e.back}`;
}

/** The `name=value` pairs of an event payload. A name that repeats keeps its first value; `__proto__` is just a name. */
function pairs(payload: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const part of payload.split(";").slice(0, 32)) {
        const i = part.indexOf("=");
        if (i <= 0) continue;
        const name = part.slice(0, i);
        if (!out.has(name)) out.set(name, part.slice(i + 1));
    }
    return out;
}

function stamp(v: string | undefined): Date | null {
    if (v === undefined || !STAMP.test(v)) return null;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
}

/** A seed line's payload; null when any field is missing, not a plain number or out of range. */
function readSeed(at: Date, key: string, payload: string, back: string): SeedEntry | null {
    const p = pairs(payload);
    const num = (name: string, re: RegExp): number | null => {
        const v = p.get(name);
        return v !== undefined && re.test(v) ? Number(v) : null;
    };
    const s = num("s", DECIMAL);
    const d = num("d", DECIMAL);
    const reps = num("reps", COUNT);
    const lapses = num("lapses", COUNT);
    const due = stamp(p.get("due"));
    const last = stamp(p.get("last"));
    if (s === null || d === null || reps === null || lapses === null || !due || !last) return null;
    if (s <= 0 || s > MAX_STABILITY || d < 1 || d > 10) return null;
    // A last review after the import or after the due date cannot be replayed (FSRS rejects a negative interval).
    if (last.getTime() > at.getTime() || last.getTime() > due.getTime()) return null;
    return { at, key, kind: "S", back, s, d, due, last, reps, lapses, src: (p.get("src") ?? "").slice(0, 16) };
}

/** Reads the entries of one log file. Lines that do not parse are skipped, so a hand edit cannot break the replay. */
export function parseLog(text: string): Entry[] {
    const out: Entry[] = [];
    let inside = false;
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (line === FENCE) {
            inside = true;
            continue;
        }
        if (inside && line.startsWith("```")) {
            inside = false;
            continue;
        }
        if (!inside) continue;
        const m = LINE.exec(line);
        const ev = m ? null : EVENT.exec(line);
        const head = m ?? ev;
        if (!head) continue;
        const at = new Date(head[1] as string);
        if (Number.isNaN(at.getTime())) continue;
        if (m) out.push({ at, key: m[2] as string, rating: Number(m[3]) as GradeEntry["rating"], back: m[4] as string });
        else if (ev?.[3] === "S") {
            const seed = readSeed(at, ev[2] as string, ev[4] as string, ev[5] as string);
            if (seed) out.push(seed);
        }
    }
    return out;
}

/** A new log file for one device. */
export function newLog(device: string, entries: readonly Entry[]): string {
    return [
        "---",
        `flashy-device: ${device}`,
        "---",
        "",
        "%% Flashy review log of one device. Flashy only appends to it; editing it by hand changes your progress. %%",
        "",
        FENCE,
        ...entries.map(formatEntry),
        "```",
        "",
    ].join("\n");
}

/** Appends entries to an existing log, before its closing fence; a file without a log block gets one at the end. */
export function appendLog(text: string, device: string, entries: readonly Entry[]): string {
    if (!entries.length) return text;
    const lines = text.split("\n");
    const open = lines.findIndex((l) => l.trim() === FENCE);
    if (open < 0) return newLog(device, entries);
    let close = lines.findIndex((l, i) => i > open && l.trim().startsWith("```"));
    if (close < 0) {
        lines.push("```");
        close = lines.length - 1;
    }
    lines.splice(close, 0, ...entries.map(formatEntry));
    return lines.join("\n");
}

/**
 * All entries of all devices in time order, each review once even if a file was copied or synced twice. Entries of the
 * same millisecond are ordered by their line, so the order of the devices never changes the replay.
 */
export function merge(logs: readonly Entry[][]): Entry[] {
    const seen = new Set<string>();
    const out: Entry[] = [];
    const sorted = logs.flat().sort((a, b) => {
        const dt = a.at.getTime() - b.at.getTime();
        if (dt) return dt;
        const x = formatEntry(a);
        const y = formatEntry(b);
        return x < y ? -1 : x > y ? 1 : 0;
    });
    for (const e of sorted) {
        const id = `${e.at.getTime()} ${e.key}${isSeed(e) ? " S" : ""}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(e);
    }
    return out;
}
