import { readdirSync, readFileSync } from "node:fs";
import { cardIds } from "../src/core/key";
import { type Entry, newLog } from "../src/core/log";
import { parseInline, readsInline } from "../src/core/inline";
import { parseCards } from "../src/core/parse";
import { readSchedule, srOf } from "../src/core/sr";
import { modeOf, parseStructured } from "../src/core/structured";

/**
 * The properties of a seed note, read like `main.ts` reads them from the note's text. The seed vault only uses
 * `key: value` and `key: [a, b]`, so this is not a YAML parser.
 */
export function seedProperties(md: string): Record<string, unknown> | undefined {
    const block = /^---\n([\s\S]*?)\n---/.exec(md.replace(/\r\n?/g, "\n"))?.[1];
    if (block === undefined) return undefined;
    const props: Record<string, unknown> = {};
    for (const line of block.split("\n")) {
        const m = /^([\w-]+):\s*(.*?)\s*$/.exec(line);
        if (!m?.[1]) continue;
        const v = m[2] ?? "";
        props[m[1]] = v === "true" ? true : /^\[.*\]$/.test(v) ? v.slice(1, -1).split(",").map((t) => t.trim()) : v;
    }
    return props;
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * A review log for the decks of the seed vault, dated back from `now`, so a test or a demo film shows a deck in use
 * on any day: of every five cards one is new, one was missed yesterday and is due, three were learned over a month.
 * Seed it as `Flashy/log-demo.md`.
 */
export function demoHistory(now: Date, folder = "e2e-vault.pristine/Decks"): string {
    const entries: Entry[] = [];
    const at = (days: number): Date => new Date(now.getTime() - days * DAY);
    for (const name of readdirSync(folder).filter((f) => f.endsWith(".md")).sort()) {
        const md = readFileSync(`${folder}/${name}`, "utf8");
        const mode = modeOf(/^flashy:\s*(\S+)\s*$/m.exec(md)?.[1]);
        const cards = mode && mode !== "note" ? parseStructured(md, mode) : parseCards(md);
        if (readsInline(md, seedProperties(md))) cards.push(...parseInline(md, cards));
        cardIds(cards).forEach(({ key, back }, i) => {
            if (i % 5 === 0) return;
            if (i % 5 === 1) entries.push({ at: at(1), key, rating: 1, back });
            else for (const d of [30, 21, 9]) entries.push({ at: at(d + (i % 3)), key, rating: 3, back });
        });
    }
    entries.sort((a, b) => a.at.getTime() - b.at.getTime());
    return newLog("demo", entries);
}

/**
 * How many cards of the seed vault carry a readable Spaced Repetition schedule (the notes the import reads: `?` and
 * one-line cards, not those of a `flashy: note` or a heading deck).
 */
export function importableCards(folder = "e2e-vault.pristine"): number {
    let n = 0;
    const walk = (dir: string): void => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
            if (e.isDirectory()) walk(`${dir}/${e.name}`);
            else if (e.name.endsWith(".md")) {
                const md = readFileSync(`${dir}/${e.name}`, "utf8");
                const props = seedProperties(md);
                const mode = modeOf(props?.flashy);
                if (mode === "note") continue;
                const cards = mode ? parseStructured(md, mode) : [];
                const all = [...parseCards(md), ...cards, ...(readsInline(md, props) ? parseInline(md, cards) : [])];
                for (const c of all) {
                    const sr = srOf(c);
                    const read = sr === undefined ? null : readSchedule(sr);
                    if (read && read !== "placeholder") n++;
                }
            }
        }
    };
    walk(folder);
    return n;
}
