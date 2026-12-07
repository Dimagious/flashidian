import { describe, expect, it } from "vitest";
import { buildQuiz, gist, mask, plainTerm } from "./quiz";

describe("gist", () => {
    it("takes the first plain paragraph and skips callouts, tables, lists, headings, code and images", () => {
        const back = [
            "> [!tip] Exam context",
            "> Not this.",
            "",
            "| a | b |",
            "",
            "- a list",
            "",
            "### Sub",
            "",
            "```",
            "code",
            "",
            "more code",
            "```",
            "",
            "![[pic.png]]",
            "",
            "A control flow where **Claude** repeats",
            "until the task is done.",
            "",
            "Second paragraph.",
        ].join("\n");
        expect(gist(back)).toBe("A control flow where Claude repeats until the task is done.");
        expect(gist("> only a callout")).toBe("");
    });

    it("cuts a long paragraph at a word boundary", () => {
        const long = `${"word ".repeat(80)}end`;
        const g = gist(long);
        expect(g.endsWith("…")).toBe(true);
        expect(g.length).toBeLessThanOrEqual(281);
        expect(g).not.toMatch(/wor…$/);
    });
});

describe("mask", () => {
    it("hides the term in its definition, ignoring case and markdown", () => {
        expect(mask("The Agent SDK runs agents. agent sdk again.", "**Agent SDK**")).toBe("The ___ runs agents. ___ again.");
        expect(mask("a.b c d e", "a.b")).toBe("___ c d e");
        expect(mask("an ok text here", "ok")).toBe("an ok text here");
        expect(mask("A stop_reason value here.", "**stop_reason**")).toBe("A ___ value here.");
    });

    it("leaves a short answer alone: a name, not a sentence", () => {
        expect(mask("Mexico City", "Mexico")).toBe("Mexico City");
        expect(mask("The Agent SDK", "Agent SDK")).toBe("The Agent SDK");
    });
});

describe("plainTerm", () => {
    it("drops bold, italics around the whole term and code marks, keeps underscores in names", () => {
        expect(plainTerm("**stop_reason**")).toBe("stop_reason");
        expect(plainTerm("`tool_use`")).toBe("tool_use");
        expect(plainTerm("*Hook*")).toBe("Hook");
        expect(plainTerm("__Skill__")).toBe("Skill");
    });
});

describe("buildQuiz", () => {
    type C = { f: string; b: string };
    const cards: C[] = [
        { f: "Hook", b: "Code that runs around a tool call." },
        { f: "Skill", b: "A packaged prompt." },
        { f: "Subagent", b: "A separate Claude instance." },
        { f: "Plan mode", b: "Read only exploration." },
        { f: "hook", b: "Same front in another case." },
        { f: "Callout only", b: "> [!tip] nothing plain" },
    ];
    let seed = 7;
    const random = (): number => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

    it("asks each usable card once with four distinct options and the right answer among them", () => {
        const qs = buildQuiz(cards, (c) => c.f, (c) => c.b, 20, { random });
        expect(qs).toHaveLength(5);
        for (const q of qs) {
            const fronts = q.options.map((o) => o.f.toLowerCase());
            expect(new Set(fronts).size).toBe(q.options.length);
            expect(q.options[q.answer]).toBe(q.item);
            expect(q.options.length).toBeLessThanOrEqual(4);
            expect(q.prompt).not.toMatch(/hook/i);
        }
        expect(qs.find((q) => q.item.f === "Hook")?.options.some((o) => o.f === "hook")).toBe(false);
    });

    it("never offers a card that shares the question's answer (issue 16: times table)", () => {
        const table: C[] = [
            { f: "3×12", b: "36" },
            { f: "2×18", b: "36" },
            { f: "6×6", b: "36" },
            { f: "5×5", b: "25" },
            { f: "7×7", b: "49" },
            { f: "8×8", b: "64" },
        ];
        const qs = buildQuiz(table, (c) => c.f, (c) => c.b, 20, { random });
        expect(qs).toHaveLength(6);
        for (const q of qs) {
            const answers = q.options.map((o) => o.b);
            expect(answers.filter((a) => a === q.item.b)).toHaveLength(1);
            expect(q.options[q.answer]).toBe(q.item);
        }
        const thirtySix = qs.find((q) => q.item.f === "2×18");
        expect(thirtySix?.options.map((o) => o.b).sort()).toEqual(["25", "36", "49", "64"]);
    });

    it("wrong options may share an answer with each other, so a deck with few distinct answers still gets four", () => {
        const few: C[] = [
            { f: "a", b: "one" },
            { f: "b", b: "two" },
            { f: "c", b: "two" },
            { f: "d", b: "two" },
            { f: "e", b: "three" },
        ];
        const qs = buildQuiz(few, (c) => c.f, (c) => c.b, 20, { random });
        const a = qs.find((q) => q.item.f === "a");
        expect(a?.options).toHaveLength(4);
        expect(a?.options.filter((o) => o.b === "one")).toHaveLength(1);
    });

    it("compares answers ignoring case and markup", () => {
        const deck: C[] = [
            { f: "A", b: "**Paris**" },
            { f: "B", b: "paris" },
            { f: "C", b: "Rome" },
        ];
        const qs = buildQuiz(deck, (c) => c.f, (c) => c.b, 20, { random });
        const a = qs.find((q) => q.item.f === "A");
        expect(a?.options.map((o) => o.f).sort()).toEqual(["A", "C"]);
    });

    it("drops a question left with no wrong option: all answers equal means no quiz", () => {
        const same: C[] = [
            { f: "3×12", b: "36" },
            { f: "2×18", b: "36" },
            { f: "6×6", b: "36" },
        ];
        expect(buildQuiz(same, (c) => c.f, (c) => c.b, 20)).toEqual([]);
        expect(buildQuiz(same, (c) => c.f, (c) => c.b, 20, { reverse: true })).toEqual([]);
        // Two cards share an answer, one differs: the twins each get the odd one only.
        const mixed: C[] = [...same.slice(0, 2), { f: "5×5", b: "25" }];
        const qs = buildQuiz(mixed, (c) => c.f, (c) => c.b, 20, { random });
        expect(qs).toHaveLength(3);
        expect(qs.filter((q) => q.item.b === "36").every((q) => q.options.length === 2)).toBe(true);
        // The odd one out may be asked against both twins: they are wrong options that share an answer.
        expect(qs.find((q) => q.item.b === "25")?.options).toHaveLength(3);
    });

    it("reverse direction still offers the other cards' answers", () => {
        const qs = buildQuiz(cards.slice(0, 4), (c) => c.f, (c) => c.b, 20, { random, reverse: true });
        expect(qs).toHaveLength(4);
        expect(qs.every((q) => q.options.length === 4)).toBe(true);
    });

    it("limits the count and needs two usable cards", () => {
        expect(buildQuiz(cards, (c) => c.f, (c) => c.b, 2)).toHaveLength(2);
        expect(buildQuiz(cards.slice(5), (c) => c.f, (c) => c.b, 20)).toEqual([]);
        const two = buildQuiz(cards.slice(0, 2), (c) => c.f, (c) => c.b, 20);
        expect(two.every((q) => q.options.length === 2)).toBe(true);
    });

    it("reverse: shows the term and offers short definitions, each with its own term hidden", () => {
        const deck: C[] = [
            ...cards,
            { f: "Long", b: `Long is ${"very ".repeat(60)}long.` },
            { f: "Twin", b: "A packaged prompt." },
        ];
        const qs = buildQuiz(deck, (c) => c.f, (c) => c.b, 20, { random, reverse: true });
        expect(qs).toHaveLength(7);
        for (const q of qs) {
            expect(q.prompt).toBe(q.item.f);
            expect(q.labels).toHaveLength(q.options.length);
            expect(new Set(q.labels.map((l) => l.toLowerCase())).size).toBe(q.labels.length);
            q.options.forEach((o, i) => {
                expect(q.labels[i]?.length).toBeLessThanOrEqual(161);
                if (o.f === "Long") expect(q.labels[i]).toMatch(/^___ is very/);
            });
            expect(q.labels[q.answer]).toBe(gist(q.item.b, 160).replace(/^Long/, "___"));
        }
        // Two cards with the same definition never meet in one question.
        const skill = qs.find((q) => q.item.f === "Skill");
        expect(skill?.options.some((o) => o.f === "Twin")).toBe(false);
    });

    it("reverse labels drop markdown", () => {
        const deck = [
            { f: "A", b: "Uses `auto` or *any* with [[Note|a link]] and [[Plain]] and [web](https://x.y)." },
            { f: "B", b: "Other." },
        ];
        const q = buildQuiz(deck, (c) => c.f, (c) => c.b, 2, { reverse: true }).find((x) => x.item.f === "A");
        expect(q?.labels[q.answer]).toBe("Uses auto or any with a link and Plain and web.");
    });

    it("forward labels are plain terms", () => {
        const [q] = buildQuiz([{ f: "**stop_reason**", b: "Why it stopped." }, { f: "`tool_use`", b: "A call." }], (c) => c.f, (c) => c.b, 1);
        expect(q?.labels.slice().sort()).toEqual(["stop_reason", "tool_use"]);
    });
});
