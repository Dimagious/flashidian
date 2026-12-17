import { describe, expect, it } from "vitest";
import { deckNote, parsePasted } from "./paste";
import { parseCards } from "./parse";
import { cardIds } from "./key";
import { levelOf, modeOf, noteCard, noteFront, parseStructured, skipList } from "./structured";

describe("modeOf", () => {
    it("reads the flashy property", () => {
        expect(modeOf(true)).toBe("auto");
        expect(modeOf("true")).toBe("auto");
        expect(modeOf("auto")).toBe("auto");
        expect(modeOf("table")).toBe("table");
        expect(modeOf("headings")).toBe("headings");
        expect(modeOf("list")).toBe("list");
        expect(modeOf("callouts")).toBe("callouts");
        expect(modeOf("note")).toBe("note");
        expect(modeOf(false)).toBeNull();
        expect(modeOf(undefined)).toBeNull();
        expect(modeOf("cards")).toBeNull();
    });
});

const glossary = [
    "---",
    "flashy: true",
    "---",
    "# Glossary 1",
    "",
    "Intro line.",
    "",
    "## Agentic Loop",
    "",
    "A control flow that repeats.",
    "",
    "> [!tip] Exam context",
    "> Termination conditions.",
    "",
    "| a | b |",
    "|---|---|",
    "| x | y |",
    "",
    "## Empty",
    "",
    "## stop_reason ##",
    "",
    "Why the model stopped.",
    "```",
    "## not a heading",
    "```",
    "---",
    "# Next part",
    "## Late",
    "late answer",
].join("\n");

describe("parseStructured", () => {
    it("reads headings: level 2 fronts, text up to the next level 1 or 2 heading, code kept in the back", () => {
        const cards = parseStructured(glossary, "auto");
        expect(cards.map((c) => c.front)).toEqual(["Agentic Loop", "stop_reason", "Late"]);
        expect(cards[0]?.back).toContain("> [!tip] Exam context");
        expect(cards[0]?.back).toContain("| x | y |");
        expect(cards[1]?.back).toBe("Why the model stopped.\n```\n## not a heading\n```");
        expect(cards[0]?.line).toBe(7);
    });

    it("reads a table when there are no headings, and only the table when asked", () => {
        const md = ["| Term | Meaning | Note |", "| :--- | --- | ---: |", "| MCP | Model Context Protocol | open |", "| a \\| b | pipe | |", "| empty | |", "", "- x - y"].join("\n");
        expect(parseStructured(md, "auto")).toEqual([
            { front: "MCP", back: "Model Context Protocol\n\nopen", line: 2, end: 2 },
            { front: "a | b", back: "pipe", line: 3, end: 3 },
        ]);
        expect(parseStructured(md, "table")).toHaveLength(2);
        expect(parseStructured("| only |\n|---|\n| one |", "table")).toEqual([]);
        expect(parseStructured("| a | b |\nnot a separator", "table")).toEqual([]);
    });

    it("reads list items in three shapes and skips tasks and plain items", () => {
        const md = ["- **Hook** runs code around a tool call", "- Subagent - a separate instance", "- Plan mode: read only", "- [ ] a task: not a card", "- just a line", "  - nested - skipped", "* Skill – a packaged prompt"].join("\n");
        expect(parseStructured(md, "auto").map((c) => [c.front, c.back])).toEqual([
            ["Hook", "runs code around a tool call"],
            ["Subagent", "a separate instance"],
            ["Plan mode", "read only"],
            ["Skill", "a packaged prompt"],
        ]);
        expect(parseStructured(md, "list")).toHaveLength(4);
        expect(parseStructured(md, "headings")).toEqual([]);
        expect(parseStructured("nothing here", "auto")).toEqual([]);
    });
});

describe("parsePasted", () => {
    it("reads Quizlet's tab export and spreadsheet rows", () => {
        expect(parsePasted("Agentic Loop\tA control flow\r\nstop_reason\tWhy it stopped\textra\n\nlonely\t")).toEqual([
            { front: "Agentic Loop", back: "A control flow" },
            { front: "stop_reason", back: "Why it stopped extra" },
        ]);
    });

    it("reads CSV with quotes and semicolon CSV", () => {
        expect(parsePasted('"Hook, pre","Runs ""before"" a call"\nSkill,Prompt')).toEqual([
            { front: "Hook, pre", back: 'Runs "before" a call' },
            { front: "Skill", back: "Prompt" },
        ]);
        expect(parsePasted("Hook;runs code\nSkill;a prompt")).toEqual([
            { front: "Hook", back: "runs code" },
            { front: "Skill", back: "a prompt" },
        ]);
    });

    it("reads dash and colon lists, with or without bullets and numbers", () => {
        expect(parsePasted("- Hook - runs code, then more\n2. Skill: a prompt\nno separator")).toEqual([
            { front: "Hook", back: "runs code, then more" },
            { front: "Skill", back: "a prompt" },
        ]);
    });

    it("writes a deck note Flashy reads back", () => {
        const pairs = parsePasted("Hook\truns code\nSkill\ta prompt");
        expect(parseCards(deckNote(pairs)).map((c) => [c.front, c.back])).toEqual([
            ["Hook", "runs code"],
            ["Skill", "a prompt"],
        ]);
    });
});

describe("callout cards", () => {
    const note = [
        "---",
        "flashy: callouts",
        "---",
        "> [!Question|exam]- How far is the moon?",
        "> 384,400 km",
        ">",
        "> On average.",
        "",
        "> [!faq]+ **Bold** front",
        "> back",
        "",
        "> [!question]",
        "> Which planet is the largest,",
        "> and how big is it?",
        "> > [!answer]-",
        "> > Jupiter.",
        ">>",
        ">> About 11 Earths across.",
        "",
        "> [!question]",
        "> No title and no answer: not a card.",
        "",
        "> [!question] Open question, nothing under it",
        "",
        "> [!help]- A hint, not a card",
        "> text",
        "",
        "```",
        "> [!question] Inside code",
        "> no",
        "```",
        "",
        "> [!question] Answer callout with a title",
        "> > [!answer] Paris",
        "> > The capital.",
    ].join("\n");

    it("reads question callouts: title front, body back, blank lines kept, fold marks and metadata ignored", () => {
        const cards = parseStructured(note, "callouts");
        expect(cards.map((c) => c.front)).toEqual([
            "How far is the moon?",
            "**Bold** front",
            "Which planet is the largest,\nand how big is it?",
            "Answer callout with a title",
        ]);
        expect(cards[0]?.back).toBe("384,400 km\n\nOn average.");
        expect(cards[0]?.line).toBe(3);
        expect(cards[1]?.back).toBe("back");
        expect(cards[2]?.back).toBe("Jupiter.\n\nAbout 11 Earths across.");
        expect(cards[3]?.back).toBe("Paris\nThe capital.");
    });

    it("come last in auto, so a note that had cards keeps them", () => {
        const both = ["## Heading", "", "text", "", "> [!question] Q", "> A"].join("\n");
        expect(parseStructured(both, "auto").map((c) => c.front)).toEqual(["Heading"]);
        expect(parseStructured("> [!question] Q\n> A", "auto").map((c) => c.front)).toEqual(["Q"]);
    });
});

describe("a note as one card", () => {
    it("takes the prompt, else the file name, with the folder when the name is not unique", () => {
        expect(noteFront("Osmosis", "Biology", false)).toBe("Osmosis");
        expect(noteFront("Introduction", "Biology", true)).toBe("Introduction (Biology)");
        expect(noteFront("Introduction", "", true)).toBe("Introduction");
        expect(noteFront("Osmosis", "Biology", true, " What is osmosis? ")).toBe("What is osmosis?");
        expect(noteFront("Osmosis", "Biology", false, 42)).toBe("Osmosis");
        expect(noteFront("Osmosis", "Biology", false, "  ")).toBe("Osmosis");
    });

    it("is the whole body: no frontmatter, no heading that repeats the name, no SR comments", () => {
        const md = ["---", "flashy: note", "---", "# Osmosis", "", "Water moves across a membrane.", "", "> [!tip] Remember", "> Low to high concentration.", "<!--SR:!2026-01-01,3,250-->"].join("\n");
        const card = noteCard(md, "Osmosis", "Osmosis");
        expect(card?.front).toBe("Osmosis");
        expect(card?.back).toBe("Water moves across a membrane.\n\n> [!tip] Remember\n> Low to high concentration.");
        expect(card?.line).toBe(3);
    });

    it("keeps a first heading that says something else, and gives no card for an empty note", () => {
        expect(noteCard("# Summary\ntext", "Osmosis", "Osmosis")?.back).toBe("# Summary\ntext");
        expect(noteCard("---\nflashy: note\n---\n# Osmosis\n", "Osmosis", "Osmosis")).toBeNull();
        expect(noteCard("text", " ", "x")).toBeNull();
    });
});

describe("levelOf and skipList", () => {
    it("reads a level from a number or a numeric string, 1 to 6", () => {
        expect(levelOf(3)).toBe(3);
        expect(levelOf("4")).toBe(4);
        expect(levelOf(" 6 ")).toBe(6);
        for (const bad of [0, 7, 2.5, "x", "", "3a", true, null, undefined, [2]]) expect(levelOf(bad)).toBeNull();
    });

    it("splits the setting text into trimmed names without empty lines", () => {
        expect(skipList(" Summary \r\n\n  Check myself\n")).toEqual(["Summary", "Check myself"]);
        expect(skipList("")).toEqual([]);
    });
});

describe("heading level", () => {
    const note = [
        "---",
        "flashy: true",
        "---",
        "# Unit 1",
        "",
        "## Section 1",
        "",
        "### Check myself",
        "",
        "Answer one.",
        "",
        "#### Detail",
        "",
        "Deep detail.",
        "",
        "### Key terms",
        "",
        "Terms one.",
        "",
        "## Section 2",
        "",
        "### Check myself",
        "",
        "Answer two.",
        "",
        "### Unique",
        "",
        "Only here.",
        "",
        "# Unit 2",
        "",
        "## Section 1",
        "",
        "Back of a repeated level 2 front.",
    ].join("\n");

    it("level 2 is exactly what it was: same fronts, backs and lines (history stays)", () => {
        const expected = [
            { front: "Section 1", back: "### Check myself\n\nAnswer one.\n\n#### Detail\n\nDeep detail.\n\n### Key terms\n\nTerms one.", line: 5, end: 18 },
            { front: "Section 2", back: "### Check myself\n\nAnswer two.\n\n### Unique\n\nOnly here.", line: 19, end: 28 },
            { front: "Section 1", back: "Back of a repeated level 2 front.", line: 31, end: 33 },
        ];
        expect(parseStructured(note, "headings")).toEqual(expected);
        expect(parseStructured(note, "headings", { level: 2 })).toEqual(expected);
        expect(parseStructured(note, "auto")).toEqual(expected);
        expect(parseStructured(note, "headings", { level: 9 })).toEqual(expected);
    });

    it("level 3 makes cards of ###, deeper headings stay in the back, repeats get their section", () => {
        const cards = parseStructured(note, "headings", { level: 3 });
        expect(cards.map((c) => c.front)).toEqual(["Section 1 › Check myself", "Key terms", "Section 2 › Check myself", "Unique"]);
        expect(cards[0]?.back).toBe("Answer one.\n\n#### Detail\n\nDeep detail.");
        expect(cards[1]?.back).toBe("Terms one.");
        expect(cards[3]?.line).toBe(25);
    });

    it("auto takes the same level", () => {
        expect(parseStructured(note, "auto", { level: 3 }).map((c) => c.front)).toContain("Unique");
        expect(parseStructured("## Only twos\n\ntext", "auto", { level: 3 })).toEqual([]);
    });

    it("level 1 ends at the next # and keeps ## in the back", () => {
        const cards = parseStructured(note, "headings", { level: 1 });
        expect(cards.map((c) => c.front)).toEqual(["Unit 1", "Unit 2"]);
        expect(cards[0]?.back.startsWith("## Section 1")).toBe(true);
    });

    it("a repeat with the same parent, or none, is left to the key suffixes", () => {
        const md = "# A\n\n### Q\n\none\n\n### Q\n\ntwo\n";
        const cards = parseStructured(md, "headings", { level: 3 });
        expect(cards.map((c) => c.front)).toEqual(["A › Q", "A › Q"]);
        expect(cardIds(cards).map((c) => c.key)[1]?.endsWith("-2")).toBe(true);
        const orphan = parseStructured("### Q\n\none\n\n### Q\n\ntwo\n", "headings", { level: 3 });
        expect(orphan.map((c) => c.front)).toEqual(["Q", "Q"]);
    });

    it("the nearest higher heading names the card, whichever level it has", () => {
        const md = "# Top\n\n## Mid\n\n#### Q\n\none\n\n## Other\n\n#### Q\n\ntwo\n";
        expect(parseStructured(md, "headings", { level: 4 }).map((c) => c.front)).toEqual(["Mid › Q", "Other › Q"]);
    });
});

describe("skipped headings", () => {
    const md = [
        "---",
        "flashy: true",
        "---",
        "## Keep",
        "",
        "Kept answer.",
        "",
        "### Hint",
        "",
        "Cut me.",
        "",
        "Still the hint.",
        "",
        "More of the keeper.",
        "",
        "## Summary",
        "",
        "Not a card.",
        "",
        "### Inside summary",
        "",
        "Gone too.",
        "",
        "## Last",
        "",
        "Last answer.",
    ].join("\n");

    it("a skipped card-level heading is no card, its section goes up to the next heading of its level", () => {
        const cards = parseStructured(md, "headings", { skip: ["Summary"] });
        expect(cards.map((c) => c.front)).toEqual(["Keep", "Last"]);
        expect(cards[1]?.line).toBe(23);
    });

    it("a skipped deeper heading is cut out of the back, the rest of the back stays", () => {
        const cards = parseStructured(md, "headings", { skip: ["hint"] });
        expect(cards[0]?.back).toBe("Kept answer.");
        const open = parseStructured("## Keep\n\nA.\n\n### Hint\n\nCut.\n\n#### Deeper\n\nCut too.\n\n### Next\n\nKept.", "headings", { skip: ["Hint"] });
        expect(open[0]?.back).toBe("A.\n\n\n\n\n\n\n\n\n\n### Next\n\nKept.");
    });

    it("a skipped higher heading removes the whole subtree, cards included", () => {
        const tree = "# Unit\n\n## One\n\nOne.\n\n### Two\n\nTwo.\n\n# Unit B\n\n## Three\n\nThree.\n";
        expect(parseStructured(tree, "headings", { skip: ["Unit"] }).map((c) => c.front)).toEqual(["Three"]);
        expect(parseStructured(tree, "headings", { skip: ["One"], level: 3 })).toEqual([]);
    });

    it("a table under a skipped heading gives no rows, other tables do", () => {
        const t = "## Skip me\n\n| a | b |\n|---|---|\n| x | y |\n\n## Keep\n\n| c | d |\n|---|---|\n| p | q |\n";
        expect(parseStructured(t, "table", { skip: ["skip me"] }).map((c) => c.front)).toEqual(["p"]);
        expect(parseStructured(t, "table")).toHaveLength(2);
    });

    it("lists and callouts under a skipped heading are cut too, and auto sees what is left", () => {
        const l = "## Skip\n\n- a - b\n\n> [!question] Q\n> A\n\n## Keep\n\n- c - d\n";
        expect(parseStructured(l, "list", { skip: ["Skip"] }).map((c) => c.front)).toEqual(["c"]);
        expect(parseStructured(l, "callouts", { skip: ["Skip"] })).toEqual([]);
        expect(parseStructured("- c - d\n\n## Skip\n\ntext\n", "auto", { skip: ["Skip"] }).map((c) => c.front)).toEqual(["c"]);
        expect(parseStructured("- c - d\n\n## Skip\n\ntext\n", "auto").map((c) => c.front)).toEqual(["Skip"]);
    });

    it("a heading inside fenced code does not count, and does not end a skipped section", () => {
        const code = "## Keep\n\n```md\n## Summary\n```\n\nAfter.\n\n## Summary\n\ntext\n\n```\n## Keep2\n```\n\n## Tail\n\nT.\n";
        const cards = parseStructured(code, "headings", { skip: ["Summary"] });
        expect(cards.map((c) => c.front)).toEqual(["Keep", "Tail"]);
        expect(cards[0]?.back).toContain("## Summary");
    });

    it("matches whole text, case-insensitive, ignoring closing hashes", () => {
        const m = "## Summary ##\n\nx\n\n## Summary of notes\n\ny\n\n## SUMMARY\n\nz\n";
        expect(parseStructured(m, "headings", { skip: ["summary"] }).map((c) => c.front)).toEqual(["Summary of notes"]);
        expect(parseStructured(m, "headings", { skip: ["Summary ##"] }).map((c) => c.front)).toEqual(["Summary of notes"]);
    });

    it("ignores bold, italic and code marks around a heading", () => {
        const m = "## **Summary**\n\nx\n\n## _Summary_\n\ny\n\n## `Summary`\n\nz\n\n## Other\n\nw\n";
        expect(parseStructured(m, "headings", { skip: ["Summary"] }).map((c) => c.front)).toEqual(["Other"]);
        expect(parseStructured("## Plain\n\nx\n\n## Other\n\nw\n", "headings", { skip: ["**Plain**"] }).map((c) => c.front)).toEqual(["Other"]);
    });

    it("a heading line with thousands of spaces or hashes is read in linear time", () => {
        const long = `##${" ".repeat(5000)}#x${" ".repeat(5000)}x`;
        const hashes = `## a${"#".repeat(5000)}${" ".repeat(5000)}`;
        const t0 = Date.now();
        for (const level of [2, 3]) {
            parseStructured(`${long}\n\nback\n\n${hashes}\n\nback`, "headings", { level, skip: ["x"] });
        }
        expect(Date.now() - t0).toBeLessThan(100);
        expect(parseStructured(`${long}\n\nback`, "headings")[0]?.front).toBe(`#x${" ".repeat(5000)}x`);
    });

    it("whole-note cards lose skipped sections too", () => {
        const note = "---\nflashy: note\n---\nIntro.\n\n## Quiz\n\nGone.\n\n## Body\n\nStays.\n";
        const card = noteCard(note, "Front", "Front", { skip: ["Quiz"] });
        expect(card?.back).toContain("Intro.");
        expect(card?.back).toContain("Stays.");
        expect(card?.back).not.toContain("Gone");
        expect(noteCard("## Quiz\n\nGone.\n", "Front", "Front", { skip: ["Quiz"] })).toBeNull();
    });

    it("the ? format and frontmatter are not touched, no skip list changes nothing", () => {
        expect(parseStructured(md, "headings", { skip: [] })).toEqual(parseStructured(md, "headings"));
        expect(parseStructured("---\ntitle: # Summary\n---\n## A\n\nb\n", "headings", { skip: ["Summary"] })).toHaveLength(1);
    });

    it("noteCard drops a first heading that repeats the name as the old regex did, on one line", () => {
        const old = (body: string, name: string): string => {
            const h1 = /^#\s+(.+?)\s*#*\s*(\n|$)/.exec(body);
            return h1?.[1] && h1[1].trim().toLowerCase() === name.toLowerCase() ? body.slice(h1[0].length).trim() : body;
        };
        const cases = [
            "# Camel\nBody",
            "# Camel #\nBody",
            "# Camel ###  \nBody",
            "#\tCamel\nBody",
            "# camel\r\nBody",
            "# Camel",
            "# Camel   ",
            "#   Camel   #   \nBody\n\nMore",
            "# Other\nBody",
            "# Camel extra\nBody",
            "#Camel\nBody",
            "## Camel\nBody",
            "# # \nBody",
            "Intro\n# Camel\nBody",
        ];
        for (const c of cases) {
            const got = noteCard(c, "Front", "Camel");
            const body = old(c.replace(/\r\n?/g, "\n").trim(), "Camel");
            expect(got?.back ?? null, JSON.stringify(c)).toBe(body || null);
        }
    });

    it("noteCard differs from the old regex in two accepted ways: a line of only #s after the title stays, an empty heading does not reach into the next line", () => {
        // The old regex let `\s*#*` run over the newline and swallowed a following line of #s with the title.
        expect(noteCard("# Camel\n#\nBody", "Front", "Camel")?.back).toBe("#\nBody");
        expect(noteCard("# Ca\n\t ##\nBody", "Front", "Ca")?.back).toBe("##\nBody");
        // A heading with no text on its line is no heading; the old `#\s+` crossed the newline to the next line.
        expect(noteCard("# \nCa\nBody", "Front", "Ca")?.back).toBe("# \nCa\nBody".trim());
    });

    it("noteCard stays linear on a heading with a long run of spaces between words", () => {
        const t0 = Date.now();
        const card = noteCard(`# a${" ".repeat(2000)}b\nBody`, "Front", "Camel");
        expect(Date.now() - t0).toBeLessThan(200);
        expect(card?.back).toContain("Body");
    });
});
