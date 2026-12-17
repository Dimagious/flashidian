import { describe, expect, it, vi } from "vitest";
import { appendLog, type Entry, formatEntry, type GradeEntry, merge, newLog, parseLog, type SeedEntry } from "./log";
import { attach, localDay, replay, startedToday, stats, todayQueue } from "./schedule";

const at = (iso: string): Date => new Date(iso);
const grade = (iso: string, key: string, rating: GradeEntry["rating"], back = "b"): GradeEntry => ({ at: at(iso), key, rating, back });
const seed = (over: Partial<SeedEntry> = {}): SeedEntry => ({
    at: at("2026-12-01T09:00:00.000Z"),
    key: "k",
    kind: "S",
    back: "b",
    s: 30,
    d: 5,
    due: at("2026-12-20T00:00:00.000Z"),
    last: at("2026-11-20T00:00:00.000Z"),
    reps: 4,
    lapses: 1,
    src: "sr",
    ...over,
});
const fenced = (...lines: string[]): string => ["```flashy-log", ...lines, "```"].join("\n");

describe("a log written by 0.12.0", () => {
    const text = fenced(
        "2026-11-01T10:00:00.000Z a 3 h1",
        "2026-11-01T10:01:00.000Z b 1 h2",
        "2026-11-01T10:02:00.000Z c 3 h3",
        "2026-11-04T09:00:00.000Z a 3 h1",
        "2026-11-02T10:00:00.000Z b 3 h2",
        "2026-11-04T09:05:00.000Z c 1 h3",
        `2026-11-04T09:06:00.000Z c 0 ${at("2026-11-04T09:05:00.000Z").getTime()}`,
        "2026-11-10T08:00:00.000Z a 2 h1",
        "2026-11-10T08:01:00.000Z d 4 h4",
        "2026-11-10T08:02:00.000Z d 1 h4",
    );

    it("replays to the states it had before seeds existed (values taken from 0.12.0)", () => {
        const s = replay(merge([parseLog(text)]));
        const row = (k: string): unknown[] => {
            const v = s.get(k);
            return [v?.fsrs.due.toISOString(), Number(v?.fsrs.stability.toFixed(4)), Number(v?.fsrs.difficulty.toFixed(4)), v?.fsrs.reps, v?.fsrs.lapses, v?.fsrs.state, v?.last, v?.back];
        };
        expect(row("a")).toEqual(["2026-12-07T08:00:00.000Z", 27.2467, 4.7483, 3, 0, 2, 2, "h1"]);
        expect(row("b")).toEqual(["2026-11-05T10:00:00.000Z", 1.8868, 6.4021, 2, 0, 2, 3, "h2"]);
        expect(row("c")).toEqual(["2026-11-04T10:02:00.000Z", 2.3065, 2.1181, 1, 0, 2, 3, "h3"]);
        expect(row("d")).toEqual(["2026-11-11T08:02:00.000Z", 1.1824, 7.027, 2, 1, 2, 1, "h4"]);
        expect(s.get("a")?.firstDay).toBe(localDay(at("2026-11-01T10:00:00.000Z")));
        expect(s.size).toBe(4);
    });
});

describe("seed lines", () => {
    it("round-trip through a new file and an append, with five fields and a plain payload", () => {
        const a = seed();
        const g = grade("2026-12-02T10:00:00.000Z", "k2", 3);
        const file = appendLog(newLog("dev", [a]), "dev", [g]);
        expect(parseLog(file)).toEqual([a, g]);
        expect(formatEntry(a)).toBe("2026-12-01T09:00:00.000Z k S s=30;d=5;due=2026-12-20T00:00:00.000Z;last=2026-11-20T00:00:00.000Z;reps=4;lapses=1;src=sr b");
        expect(formatEntry(seed({ s: 0.1 + 0.2, d: 5.123456 }))).toContain("s=0.3;d=5.1235;");
    });

    it("skips a letter it does not know, a payload it cannot read and a line with the wrong number of fields", () => {
        const ok = "s=30;d=5;due=2026-12-20T00:00:00.000Z;last=2026-11-20T00:00:00.000Z;reps=4;lapses=1;src=sr";
        const t = "2026-12-01T09:00:00.000Z k";
        const text = fenced(
            `${t} X - b`,
            `${t} Z ${ok} b`,
            `${t} S ${ok.replace("s=30", "s=0")} b`,
            `${t} S ${ok.replace("s=30", "s=1e3")} b`,
            `${t} S ${ok.replace("s=30", "s=NaN")} b`,
            `${t} S ${ok.replace("d=5", "d=11")} b`,
            `${t} S ${ok.replace("d=5", "d=0.5")} b`,
            `${t} S ${ok.replace("reps=4", "reps=-1")} b`,
            `${t} S ${ok.replace("last=2026-11-20T00:00:00.000Z", "last=soon")} b`,
            `${t} S ${ok.replace(";lapses=1", "")} b`,
            `${t} S ${ok} `,
            `${t} S ${ok}`,
            `${t} 3 ${ok} b`,
            `${t} S ${ok} b`,
        );
        expect(parseLog(text)).toHaveLength(1);
        expect(parseLog(text)[0]).toMatchObject({ kind: "S", key: "k", s: 30 });
    });

    it("a payload with a repeated or inherited name keeps the first value and never touches the prototype", () => {
        const text = fenced("2026-12-01T09:00:00.000Z k S __proto__=x;s=30;s=99;d=5;due=2026-12-20T00:00:00.000Z;last=2026-11-20T00:00:00.000Z;reps=4;lapses=1 b");
        expect(parseLog(text)[0]).toMatchObject({ s: 30, src: "" });
        expect(({} as Record<string, unknown>).x).toBeUndefined();
    });
});

describe("a seed that cannot be replayed", () => {
    const ok = "s=30;d=5;due=2026-12-20T00:00:00.000Z;last=2026-11-20T00:00:00.000Z;reps=4;lapses=1;src=sr";
    const t = "2026-12-01T09:00:00.000Z k S";

    it("is dropped when its last review is after the import or after its due date", () => {
        const future = ok.replace("last=2026-11-20T00:00:00.000Z", "last=2099-01-01T00:00:00.000Z");
        const afterDue = ok.replace("last=2026-11-20T00:00:00.000Z", "last=2026-12-25T00:00:00.000Z");
        expect(parseLog(fenced(`${t} ${future} b`, `${t} ${afterDue} b`))).toEqual([]);
        expect(parseLog(fenced(`${t} ${ok} b`))).toHaveLength(1);
    });

    it("never takes the replay down: a line FSRS rejects is skipped with a warning and the rest replays", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        // Built by hand, as a log line cannot be: a seed whose last review is after the grade that follows it.
        const bad = seed({ at: at("2026-11-01T09:00:00.000Z"), last: at("2026-12-10T00:00:00.000Z"), due: at("2026-12-20T00:00:00.000Z") });
        const dated = grade("2026-12-02T10:00:00.000Z", "k", 3);
        const other = grade("2026-12-03T10:00:00.000Z", "other", 3);
        const states = replay([bad, dated, other]);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(states.get("other")?.last).toBe(3);
        expect(states.get("k")?.fsrs.stability).toBe(30);
        warn.mockRestore();
    });
});

describe("replaying seeds", () => {
    it("a seeded card is as its last review left it, learned, and not new today", () => {
        const s = replay([seed()]).get("k");
        expect(s?.fsrs.due.toISOString()).toBe("2026-12-20T00:00:00.000Z");
        expect(s?.fsrs.stability).toBe(30);
        expect(s?.fsrs.state).toBe(2);
        expect(s?.last).toBe(3);
        expect(s?.firstDay).toBe("");
        const states = replay([seed()]);
        expect(startedToday(states, at("2026-12-01T12:00:00.000Z"))).toBe(0);
        // Even a card last reviewed today in the old plugin is not a new card today, and a later grade keeps that.
        const today = replay([seed({ last: at("2026-12-01T08:00:00.000Z"), due: at("2026-12-09T00:00:00.000Z") })]);
        expect(startedToday(today, at("2026-12-01T12:00:00.000Z"))).toBe(0);
        const graded = replay([seed({ last: at("2026-12-01T08:00:00.000Z"), due: at("2026-12-09T00:00:00.000Z") }), grade("2026-12-01T10:00:00.000Z", "k", 3)]);
        expect(startedToday(graded, at("2026-12-01T12:00:00.000Z"))).toBe(0);
        const now = at("2026-12-01T12:00:00.000Z");
        expect(stats([states.get("k"), undefined], now)).toEqual({ total: 2, fresh: 1, due: 0, learned: 1, learning: 0 });
        expect(todayQueue(["seeded", "fresh"], [states.get("k"), undefined], now, 5, 0)).toEqual(["fresh"]);
        expect(stats([states.get("k")], at("2026-12-21T00:00:00.000Z")).due).toBe(1);
        expect(todayQueue(["seeded"], [states.get("k")], at("2026-12-21T00:00:00.000Z"), 0, 0)).toEqual(["seeded"]);
    });

    it("a grade after a seed continues from the seeded card", () => {
        const after = replay([seed(), grade("2026-12-20T10:00:00.000Z", "k", 3)]).get("k");
        expect(after?.fsrs.reps).toBe(5);
        expect(after?.fsrs.stability).toBeGreaterThan(30);
        expect(after?.fsrs.due.getTime()).toBeGreaterThan(at("2026-12-20T10:00:00.000Z").getTime() + 30 * 86400000);
        expect(after?.firstDay).toBe("");
        const lapse = replay([seed(), grade("2026-12-20T10:00:00.000Z", "k", 1)]).get("k");
        expect(lapse?.fsrs.lapses).toBe(2);
        expect(lapse?.last).toBe(1);
    });

    it("a seed after a grade is ignored", () => {
        const g = grade("2026-11-30T10:00:00.000Z", "k", 1);
        const s = replay([g, seed()]).get("k");
        expect(s).toEqual(replay([g]).get("k"));
        expect(s?.fsrs.reps).toBe(1);
    });

    it("the earliest of two seeds wins, and a second import changes nothing", () => {
        const first = seed();
        const second = seed({ at: at("2026-12-05T09:00:00.000Z"), s: 99, due: at("2027-03-01T00:00:00.000Z") });
        expect(replay([first, second]).get("k")?.fsrs.stability).toBe(30);
        expect(replay([first, second])).toEqual(replay([first]));
    });

    it("gives the same states whatever order the devices are read in, also for entries of the same millisecond", () => {
        const a: Entry[] = [seed(), grade("2026-12-20T10:00:00.000Z", "k", 3)];
        const b: Entry[] = [seed({ s: 99 }), grade("2026-12-02T10:00:00.000Z", "z", 3), seed({ key: "y", at: at("2026-12-01T09:00:00.000Z") })];
        const one = replay(merge([a, b]));
        const two = replay(merge([b, a]));
        expect(two).toEqual(one);
        expect(merge([a, b]).map(formatEntry)).toEqual(merge([b, a]).map(formatEntry));
        expect(merge([a, a, b]).length).toBe(merge([a, b]).length);
    });

    it("a rating 0 takes back grades only, never a seed", () => {
        const undo: GradeEntry = { at: at("2026-12-02T09:00:00.000Z"), key: "k", rating: 0, back: String(seed().at.getTime()) };
        expect(replay([seed(), undo]).get("k")?.fsrs.stability).toBe(30);
        const g = grade("2026-12-03T09:00:00.000Z", "k", 3);
        const cancel: GradeEntry = { at: at("2026-12-03T09:01:00.000Z"), key: "k", rating: 0, back: String(g.at.getTime()) };
        expect(replay([seed(), g, cancel]).get("k")?.fsrs.reps).toBe(4);
    });

    it("a seeded card edited afterwards is found again by its answer", () => {
        const states = replay([seed({ key: "oldfront", back: "ans" })]);
        const [moved] = attach([{ key: "newfront", back: "ans" }], states, new Set(["newfront"]));
        expect(moved?.key).toBe("oldfront");
        expect(moved?.fsrs.stability).toBe(30);
    });
});
