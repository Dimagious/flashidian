import { describe, expect, it } from "vitest";
import { parseInline } from "./inline";
import { type CardId, cardIds } from "./key";
import { parseCards } from "./parse";
import { replay, localDay } from "./schedule";
import { difficultyFromEase, planImport, replaceSr, readSchedule, srOf, srSegments, type SrSchedule } from "./sr";

const FSRS = "fsrs,2026-12-10T08:10:00.000Z,12,12.5,6.25,2,5,1,0,2026-11-28T08:00:00.000Z";
const schedule = (segment: string): SrSchedule => {
    const r = readSchedule(segment);
    if (!r || r === "placeholder") throw new Error(`not a schedule: ${segment}`);
    return r;
};

describe("difficultyFromEase", () => {
    it("is SR's own conversion: 130 and below is 10, 370 and above is 1, 250 is 5.5, a straight line between", () => {
        expect(difficultyFromEase(250)).toBe(5.5);
        expect(difficultyFromEase(130)).toBe(10);
        expect(difficultyFromEase(100)).toBe(10);
        expect(difficultyFromEase(0)).toBe(10);
        expect(difficultyFromEase(190)).toBeCloseTo(7.75, 10);
        expect(difficultyFromEase(300)).toBeCloseTo(3.625, 10);
        expect(difficultyFromEase(350)).toBeCloseTo(1.75, 10);
        expect(difficultyFromEase(370)).toBe(1);
        expect(difficultyFromEase(500)).toBe(1);
    });

    it("takes a missing or broken ease as the default and gets harder as the ease drops", () => {
        expect(difficultyFromEase(undefined)).toBe(5.5);
        expect(difficultyFromEase(Number.NaN)).toBe(5.5);
        expect(difficultyFromEase(200)).toBeGreaterThan(difficultyFromEase(250));
        expect(difficultyFromEase(300)).toBeLessThan(difficultyFromEase(250));
    });
});

describe("reading a schedule", () => {
    it("reads SM-2: stability is the interval, the last review is the due day minus the interval", () => {
        const s = schedule("2026-12-10,12,250");
        expect(s.stability).toBe(12);
        expect(s.difficulty).toBe(5.5);
        expect(localDay(s.due)).toBe("2026-12-10");
        expect(localDay(s.last)).toBe("2026-11-28");
        expect(s.lapses).toBe(0);
        expect(s.reps).toBe(4);
        expect(localDay(schedule("2026-03-01,3,250,7").last)).toBe("2026-02-26");
        expect(schedule("2026-12-10,12,130").difficulty).toBe(10);
        expect(schedule("2026-12-10,12,370").difficulty).toBe(1);
        expect(localDay(schedule("10-12-2026,12,250").due)).toBe("2026-12-10");
    });

    it("reads FSRS as it is", () => {
        const s = schedule(FSRS);
        expect(s).toEqual({ stability: 12.5, difficulty: 6.25, due: new Date("2026-12-10T08:10:00.000Z"), last: new Date("2026-11-28T08:00:00.000Z"), reps: 5, lapses: 1 });
        expect(schedule("fsrs,2026-12-10T00:10:00.000Z,0,0.4,5.5,1,1,0,1,2026-12-10T00:00:00.000Z").stability).toBe(0.4);
        expect(schedule(FSRS.replace(",6.25,", ",14,")).difficulty).toBe(10);
    });

    it("calls the placeholder of a side not yet reviewed no history, whatever ease and interval SR wrote into it", () => {
        for (const p of ["2000-01-01,1,250", "2000-01-01,1,230", "2000-01-01,1,300", "2000-01-01,7,250", "01-01-2000,1,270"]) expect(readSchedule(p), p).toBe("placeholder");
        expect(readSchedule("fsrs,2026-12-10T00:00:00.000Z,0,0,0,0,0,0,0,-")).toBe("placeholder");
        expect(readSchedule("2000-01-02,1,250")).not.toBe("placeholder");
    });

    it("calls anything broken unreadable", () => {
        const broken = [
            "", "garbage", "2026-13-01,3,250", "2026-02-30,3,250", "2026-12-10,0,250", "2026-12-10,3", "2026-12-10,-3,250", "2026-12-10,3,abc", "10-12-26,3,250",
            "2026-12-10,3,250,1,1", FSRS.replace("12.5", "0"), FSRS.replace("12.5", "1e999999"), FSRS.replace(",6.25,", ",NaN,"),
            FSRS.replace("2026-12-10T08:10:00.000Z", "soon"), FSRS.replace(",2,5,1,", ",9,5,1,"), FSRS.replace(",5,1,0,", ",-5,1,0,"), "fsrs,2026-12-10T08:10:00.000Z,12", "x".repeat(5000),
        ];
        for (const b of broken) expect(readSchedule(b), b.slice(0, 40)).toBeNull();
    });

    it("cuts an absurd interval to what FSRS schedules", () => {
        expect(schedule("2026-12-10,999999,250").stability).toBe(36500);
        expect(schedule(FSRS.replace("12.5", "0.00001")).stability).toBe(0.01);
        expect(schedule(FSRS.replace("12.5", "999999")).stability).toBe(36500);
    });

    it("splits comments into one schedule per side, and caps how many it looks at", () => {
        expect(srSegments("A <!--SR:!2026-12-10,3,250!2026-12-11,4,260-->")).toEqual(["2026-12-10,3,250", "2026-12-11,4,260"]);
        expect(srSegments(`x <!--SR:!2026-12-10,3,250!${FSRS}-->`)).toEqual(["2026-12-10,3,250", FSRS]);
        expect(srSegments("<!--SR:garbage-->")).toEqual(["garbage"]);
        expect(srSegments("<!--SR:!!2026-12-10,3,250!!2026-12-11,4,260!-->")).toEqual(["2026-12-10,3,250", "2026-12-11,4,260"]);
        expect(srSegments("no comment")).toEqual([]);
        expect(srSegments(`<!--SR:${"!1".repeat(50)}-->`)).toHaveLength(8);
    });
});

describe("finding comments", () => {
    const OLD = /<!--SR:[^>]*-->/g;
    const samples = [
        "", "no comment", "A <!--SR:!2026-12-10,3,250-->", "<!--SR:-->", "<!--SR:->", "<!--SR:--->", "a<!--SR:!x-->b<!--SR:!y-->c", "<!--SR:<!--SR:!x-->", "<!--SR:a>b-->", "<!--SR:a-> b -->",
        "<!--SR:!x-->\n<!--SR:!y-->", "<!--SR:!x--", "x <!--SR:!1,2,3--> y <!--SR:", "<!--SR:>-->", "<!--SR:a--->z", "<!--SR:!a--><!--SR:!b-->", "<!-- SR:!x-->", "<!--sr:!x-->",
    ];

    it("strips what the old pattern stripped, and blanks the same text", () => {
        for (const t of samples) {
            expect(replaceSr(t), t).toBe(t.replace(OLD, ""));
            expect(replaceSr(t, (m) => " ".repeat(m.length)), t).toBe(t.replace(OLD, (m) => " ".repeat(m.length)));
        }
    });

    it("stays linear on a text of opening marks with no closing one", () => {
        const text = "<!--SR:".repeat(40000);
        const t0 = Date.now();
        expect(replaceSr(text)).toBe(text);
        expect(srSegments(text)).toEqual([]);
        const mixed = "<!--SR:".repeat(40000) + ">" + "<!--SR:!1,1,250-->";
        expect(srSegments(mixed)).toEqual(["1,1,250"]);
        expect(Date.now() - t0).toBeLessThan(500);
    });
});

describe("which card gets which schedule", () => {
    const at = (md: string, i: number): string | undefined => {
        const cards = [...parseCards(md), ...parseInline(md)];
        const card = cards[i];
        return card ? srOf(card) : undefined;
    };

    it("a ? card takes the first schedule after its back, and so does ??", () => {
        expect(at("Q\n?\nA\n<!--SR:!2026-12-10,3,250!2026-12-11,4,260-->", 0)).toBe("2026-12-10,3,250");
        expect(at("Q\n??\nA <!--SR:!2026-12-10,3,250!2026-12-11,4,260-->", 0)).toBe("2026-12-10,3,250");
        expect(at("Q\n?\nA", 0)).toBeUndefined();
    });

    it("Q::A takes its one schedule, on the line or alone on the next", () => {
        expect(at("Q::A <!--SR:!2026-12-10,3,250-->", 0)).toBe("2026-12-10,3,250");
        expect(at("Q::A\n<!--SR:!2026-12-10,3,250-->\nR::B", 0)).toBe("2026-12-10,3,250");
        const md = "Q::A\n<!--SR:!2026-12-10,3,250-->\nR::B";
        expect(parseInline(md).map((c) => srOf(c))).toEqual(["2026-12-10,3,250", undefined]);
    });

    it("Q:::A gives the forward card the first schedule and the reversed card the second, as SR expands it", () => {
        const cards = parseInline("Q:::A <!--SR:!2026-12-10,3,250!2026-12-11,4,260-->");
        expect(cards.map((c) => [c.front, srOf(c)])).toEqual([["Q", "2026-12-10,3,250"], ["A", "2026-12-11,4,260"]]);
        const one = parseInline("Q:::A <!--SR:!2026-12-10,3,250-->");
        expect(one.map((c) => srOf(c))).toEqual(["2026-12-10,3,250", undefined]);
        expect(parseInline("Q:::A <!--SR:!2000-01-01,1,250!fsrs,x-->").map((c) => srOf(c))).toEqual(["2000-01-01,1,250", "fsrs,x"]);
    });

    it("leaves fronts, backs and lines as they were", () => {
        expect(parseCards("Q\n?\nA\n<!--SR:!2026-12-10,3,250-->")).toEqual([{ front: "Q", back: "A", line: 1 }]);
        expect(JSON.stringify(parseInline("Q:::A <!--SR:!2026-12-10,3,250-->"))).toBe('[{"front":"Q","back":"A","line":0},{"front":"A","back":"Q","line":0}]');
    });
});

describe("planning an import", () => {
    const now = new Date("2026-12-16T10:00:00.000Z");
    const made = cardIds([
        { front: "one", back: "1", line: 0 },
        { front: "two", back: "2", line: 1 },
        { front: "three", back: "3", line: 2 },
        { front: "four", back: "4", line: 3 },
        { front: "five", back: "5", line: 4 },
        { front: "six", back: "6", line: 5 },
    ]);
    const ids = (i: number): CardId => {
        const x = made[i];
        if (!x) throw new Error(`no card ${i}`);
        return x;
    };
    const cards = [
        { id: ids(0), sr: "2026-12-10,12,250" },
        { id: ids(1), sr: FSRS },
        { id: ids(2), sr: "garbage" },
        { id: ids(3), sr: "2000-01-01,1,250" },
        { id: ids(4), sr: undefined },
        { id: ids(5), sr: "2026-12-10,12,250" },
    ];

    it("seeds readable cards without history, counts the rest, and stamps every seed with the same time", () => {
        const states = replay([{ at: now, key: ids(5).key, rating: 3, back: ids(5).back }]);
        const plan = planImport(cards, states, now);
        expect(plan.seeds.map((s) => [s.key, s.src, s.at.getTime()])).toEqual([
            [ids(0).key, "sr", now.getTime()],
            [ids(1).key, "sr", now.getTime()],
        ]);
        expect(plan.seeds[0]).toMatchObject({ kind: "S", back: ids(0).back, s: 12, d: 5.5 });
        expect(plan).toMatchObject({ existing: 1, unreadable: 1 });
    });

    it("counts a last review in the future as unreadable, because the log would drop it", () => {
        const plan = planImport(
            [
                { id: ids(0), sr: "2099-06-10,40,270" },
                { id: ids(1), sr: FSRS.replace("2026-11-28T08:00:00.000Z", "2099-01-01T00:00:00.000Z") },
                { id: ids(2), sr: "2026-12-10,12,250" },
            ],
            new Map(),
            now,
        );
        expect(plan).toMatchObject({ existing: 0, unreadable: 2 });
        expect(plan.seeds.map((s) => s.key)).toEqual([ids(2).key]);
    });

    it("a second run seeds nothing", () => {
        const first = planImport(cards, new Map(), now);
        expect(first.seeds).toHaveLength(3);
        const again = planImport(cards, replay(first.seeds), now);
        expect(again).toMatchObject({ seeds: [], existing: 3, unreadable: 1 });
    });

    it("a card whose front was edited keeps the history it has", () => {
        const old = replay([{ at: now, key: "oldkey", rating: 3, back: ids(0).back }]);
        const plan = planImport(cards.slice(0, 1), old, now);
        expect(plan).toMatchObject({ seeds: [], existing: 1 });
    });
});
