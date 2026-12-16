import { describe, expect, it } from "vitest";
import { parseInline, readsInline } from "./inline";
import { cardIds } from "./key";
import { parseCards } from "./parse";
import { parseStructured, withoutSkipped } from "./structured";

describe("parseInline", () => {
    it("reads Question::Answer as one card on its own line", () => {
        expect(parseInline("# T\n\nCapital of France::Paris\n")).toEqual([{ front: "Capital of France", back: "Paris", line: 2 }]);
    });

    it("reads Question:::Answer as two cards, both ways, and no extra :: card", () => {
        expect(parseInline("Bark:::the sound of a dog")).toEqual([
            { front: "Bark", back: "the sound of a dog", line: 0 },
            { front: "the sound of a dog", back: "Bark", line: 0 },
        ]);
        // The first ::: splits; a :: left on the front side stays in the text.
        expect(parseInline("a::b:::c").map((c) => c.front)).toEqual(["a::b", "c"]);
    });

    it("needs text on both sides", () => {
        expect(parseInline("::answer\nquestion::\nq:::  \n :::a\nplain line")).toEqual([]);
    });

    it("drops a list marker from the question", () => {
        expect(parseInline("- one::1\n* two::2\n+ three::3\n4. four::4\n  - five::5").map((c) => c.front)).toEqual(["one", "two", "three", "four", "five"]);
    });

    it("strips an SR comment on the same line and treats a comment-only next line as part of the card", () => {
        const cards = parseInline("Q1::A1 <!--SR:!2026-01-01,3,250-->\nQ2::A2\n<!--SR:!2026-01-01,3,250-->\nQ3::A3");
        expect(cards).toEqual([
            { front: "Q1", back: "A1", line: 0 },
            { front: "Q2", back: "A2", line: 1 },
            { front: "Q3", back: "A3", line: 3 },
        ]);
    });

    it("skips frontmatter, fenced code (``` and ~~~), headings and table rows", () => {
        const md = "---\nkey:: value\n---\n```\na::b\n```\n~~~\nc::d\n~~~\n## h::x\n| e::f | g |\ne::kept";
        expect(parseInline(md)).toEqual([{ front: "e", back: "kept", line: 11 }]);
    });

    it("ignores a :: inside inline code but reads a real one after it", () => {
        expect(parseInline("`Vec::new()` creates a vector")).toEqual([]);
        expect(parseInline("``a::b`` and `c::d`")).toEqual([]);
        expect(parseInline("What does `Vec::new()` do?::An empty vector")).toEqual([{ front: "What does `Vec::new()` do?", back: "An empty vector", line: 0 }]);
        // An unclosed backtick is plain text.
        expect(parseInline("a ` b::c")).toHaveLength(1);
    });

    it("leaves the lines of a ? card alone", () => {
        const md = "Is this a::b card?\n?\nNo, it is the back::here\n\nreal::card";
        expect(parseInline(md)).toEqual([{ front: "real", back: "card", line: 4 }]);
    });

    it("leaves a Dataview field in brackets or parentheses out of the delimiter", () => {
        expect(parseInline("Read this book [rating:: 5] last year")).toEqual([]);
        expect(parseInline("Written by (author:: Someone) in 1990")).toEqual([]);
        expect(parseInline("Who wrote it? [rating:: 5]::Someone")).toEqual([{ front: "Who wrote it? [rating:: 5]", back: "Someone", line: 0 }]);
    });

    it("stays linear on a line of many brackets", () => {
        const line = "[(".repeat(30000) + "a::b";
        const t = Date.now();
        expect(parseInline(line)).toHaveLength(1);
        expect(Date.now() - t).toBeLessThan(2000);
    });

    it("drops blockquote and callout markers from the question, like list markers", () => {
        expect(parseInline("> Q1::A1\n> > - Q2::A2\n>Q3::A3").map((c) => c.front)).toEqual(["Q1", "Q2", "Q3"]);
    });

    it("skips indented code and $$ math blocks, but not nested list items", () => {
        expect(parseInline("    a::b\n\tc::d")).toEqual([]);
        expect(parseInline("$$\nx::y\n$$\nafter::math")).toEqual([{ front: "after", back: "math", line: 3 }]);
        expect(parseInline("Q::$$x$$")).toHaveLength(1);
        expect(parseInline("- top::1\n    - deep::2\n\t- tab::3").map((c) => c.front)).toEqual(["top", "deep", "tab"]);
    });

    it("gives no card for four or more colons in a row", () => {
        expect(parseInline("a::::b")).toEqual([]);
        expect(parseInline("a::::b::c")).toEqual([{ front: "a::::b", back: "c", line: 0 }]);
    });

    it("does not read a line inside a structured card again", () => {
        const md = "## Energy\nstatus:: draft\nThe ability to do work.\n\n## Mass\nWhat is mass::amount of matter\n";
        const structured = parseStructured(md, "headings");
        expect(structured.map((c) => c.front)).toEqual(["Energy", "Mass"]);
        expect(parseInline(md, structured)).toEqual([]);
        expect(parseInline(md).map((c) => c.front)).toEqual(["status", "What is mass"]);
        const before = parseStructured("## A\nx\n\n## B\ny\n", "headings");
        expect(before.map((c) => c.front)).toEqual(["A", "B"]);
    });

    it("a skipped section gives no inline card, first in the note or below another section", () => {
        const first = "## Hint\nmnemonic::Cells are bricks\n## Cell\nA unit.";
        const last = "## Cell\nA unit.\n## Hint\nmnemonic::Cells are bricks\n";
        for (const md of [first, last]) {
            expect(parseInline(md).map((c) => c.front)).toEqual(["mnemonic"]);
            expect(parseInline(withoutSkipped(md, ["Hint"]), parseStructured(md, "headings", { skip: ["Hint"] }))).toEqual([]);
        }
        const kept = "## Cell\nA unit.\n## Hint\nx\n## Other\nWhat::kept";
        expect(parseInline(withoutSkipped(kept, ["hint"]), []).map((c) => c.line)).toEqual([5]);
    });

    it("keeps lines outside structured cards: before the first heading, list items, table rows, callouts", () => {
        const md = "intro::kept\n\n- term - def::x\n- lone::line\n\nafter::list";
        const list = parseStructured(md, "list");
        expect(parseInline(md, list).map((c) => c.front)).toEqual(["intro", "lone", "after"]);
        const table = "| a | b |\n|---|---|\n| k | v::w |\n\nout::side";
        expect(parseInline(table, parseStructured(table, "table")).map((c) => c.front)).toEqual(["out"]);
        const callout = "> [!question] Q\n> body::inside\n\nout::side";
        expect(parseInline(callout, parseStructured(callout, "callouts")).map((c) => c.front)).toEqual(["out"]);
    });

    it("stays fast on a line of many backtick runs", () => {
        const line = "`".repeat(1) + " ``".repeat(20000) + " a::b";
        expect(parseInline(line)).toHaveLength(1);
    });

    it("keeps the key of a ? card whose front equals an inline front, because inline cards come last", () => {
        const md = "Bark\n?\nThe outer layer.\n\nBark::the dog sound";
        const cards = [...parseCards(md), ...parseInline(md)];
        const [first, second] = cardIds(cards);
        expect(cards).toHaveLength(2);
        expect(first?.key).toBe(cardIds(parseCards(md))[0]?.key);
        expect(second?.key).toBe(`${first?.key}-2`);
    });
});

describe("readsInline", () => {
    it("reads a note with a flashy property, except a note card", () => {
        expect(readsInline("a::b", { flashy: true })).toBe(true);
        expect(readsInline("a::b", { flashy: "list" })).toBe(true);
        expect(readsInline("a::b #flashcards", { flashy: "note" })).toBe(false);
        expect(readsInline("a::b", { flashy: "nonsense" })).toBe(false);
    });

    it("reads a note tagged in the body, nested tags too", () => {
        expect(readsInline("#flashcards\na::b")).toBe(true);
        expect(readsInline("text #flashcards/math.\na::b")).toBe(true);
        expect(readsInline("#Flashcards")).toBe(true);
        expect(readsInline("#flashcardsx\na::b")).toBe(false);
        expect(readsInline("see#flashcards\na::b")).toBe(false);
    });

    it("ignores the tag in code and frontmatter text", () => {
        expect(readsInline("```\n#flashcards\n```\na::b")).toBe(false);
        expect(readsInline("`#flashcards` a::b")).toBe(false);
        expect(readsInline("---\ntags: x\n#flashcards\n---\na::b")).toBe(false);
    });

    it("reads the tags property as a string or a list, with or without #", () => {
        expect(readsInline("a::b", { tags: "flashcards" })).toBe(true);
        expect(readsInline("a::b", { tags: "math, #flashcards/deep" })).toBe(true);
        expect(readsInline("a::b", { tags: ["math", "#flashcards"] })).toBe(true);
        expect(readsInline("a::b", { tags: ["math", 3, null] })).toBe(false);
        expect(readsInline("a::b", { tags: { flashcards: 1 } })).toBe(false);
    });

    it("gives no deck for a note with Dataview fields and no tag or property", () => {
        expect(readsInline("---\ntitle: x\n---\nstatus:: done\nrating:: 5", { title: "x" })).toBe(false);
        expect(readsInline("status:: done")).toBe(false);
    });
});
