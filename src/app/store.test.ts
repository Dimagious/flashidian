import type { App, TFile } from "obsidian";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SeedEntry } from "../core/log";
import type { Deck } from "./progress";
import { DeckProgress } from "./progress";

/** Just enough of `obsidian` for the store: paths and a flat `key: value` properties block. */
vi.mock("obsidian", () => {
    const parse = (text: string): Record<string, unknown> => {
        const out: Record<string, unknown> = {};
        for (const line of text.split("\n")) {
            if (!line.trim()) continue;
            const i = line.indexOf(":");
            if (i < 0) throw new Error(`bad yaml: ${line}`);
            const v = line.slice(i + 1).trim();
            out[line.slice(0, i)] = v !== "" && !Number.isNaN(Number(v)) ? Number(v) : v;
        }
        return out;
    };
    return {
        normalizePath: (p: string): string => p.replace(/\/+/g, "/"),
        parseYaml: parse,
        getFrontMatterInfo: (text: string): { exists: boolean; frontmatter: string } => {
            const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
            return { exists: !!m, frontmatter: m?.[1] ?? "" };
        },
    };
});

const { ProgressStore } = await import("./store");

interface Fake {
    path: string;
    basename: string;
    extension: string;
    content: string;
}

function props(content: string): Record<string, unknown> {
    const m = /^---\n([\s\S]*?)\n---\n?/.exec(content);
    const out: Record<string, unknown> = {};
    for (const line of (m?.[1] ?? "").split("\n")) {
        const i = line.indexOf(":");
        if (i < 0) continue;
        const v = line.slice(i + 1).trim();
        out[line.slice(0, i)] = v !== "" && !Number.isNaN(Number(v)) ? Number(v) : v;
    }
    return out;
}

function setup(initial: Record<string, string>, gate: Promise<void> = Promise.resolve()) {
    const files = new Map<string, Fake>();
    const add = (path: string, content: string): Fake => {
        const name = path.split("/").pop() ?? path;
        const f = { path, basename: name.replace(/\.md$/, ""), extension: "md", content };
        files.set(path, f);
        return f;
    };
    for (const [p, c] of Object.entries(initial)) add(p, c);
    const rename = vi.fn(async (f: Fake, to: string) => {
        files.delete(f.path);
        f.path = to;
        f.basename = to.split("/").pop()?.replace(/\.md$/, "") ?? to;
        files.set(to, f);
    });
    const renameFile = vi.fn();
    const trashFile = vi.fn(async (f: Fake) => void files.delete(f.path));
    const processFrontMatter = vi.fn(async (f: Fake, fn: (fm: Record<string, unknown>) => void) => {
        const m = /^---\n([\s\S]*?)\n---\n?/.exec(f.content);
        if (m?.[1] && m[1].split("\n").some((l) => l.trim() && !l.includes(":"))) throw new Error("unreadable properties");
        const fm = props(f.content);
        fn(fm);
        f.content = `---\n${Object.entries(fm).map(([k, v]) => `${k}: ${String(v)}`).join("\n")}\n---\n`;
    });
    const app = {
        loadLocalStorage: (): string => "abcd1234",
        saveLocalStorage: (): void => undefined,
        vault: {
            getFileByPath: (p: string): Fake | null => files.get(p) ?? null,
            getFolderByPath: (): object => ({}),
            createFolder: async (): Promise<void> => undefined,
            create: async (p: string, c: string): Promise<Fake> => (await gate, add(p, c)),
            cachedRead: async (f: Fake): Promise<string> => f.content,
            getFiles: (): Fake[] => [...files.values()],
            rename,
            process: async (f: Fake, fn: (text: string) => string): Promise<void> => void (f.content = fn(f.content)),
        },
        fileManager: { processFrontMatter, trashFile, renameFile, generateMarkdownLink: (): string => "[[Note]]" },
        metadataCache: { getFileCache: (f: Fake): { frontmatter: Record<string, unknown> } => ({ frontmatter: props(f.content) }) },
    };
    const store = new ProgressStore(app as unknown as App, () => "Flashy");
    const deck: Deck = { name: "Note", files: [], note: { basename: "Note", path: "Decks/Note.md" } as TFile };
    const stats = { total: 3, fresh: 1, due: 0, learned: 2, learning: 0 };
    return { files, rename, renameFile, trashFile, processFrontMatter, store, deck, stats };
}

const OLD = "Flashy/Note.md";
const NEW = "Flashy/Note (Flashy).md";
const summary = (best?: number): string => `---\nflashy-deck: Decks/Note\nflashy-total: 9${best === undefined ? "" : `\nflashy-match-best: ${best}`}\n---\n`;

describe("summary migration", () => {
    beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => undefined));

    it("renames an old summary with vault.rename, never through the file manager, and writes the new name", async () => {
        const t = setup({ [OLD]: summary(12.5) });
        await t.store.writeSummary(t.deck, t.stats);
        expect(t.rename).toHaveBeenCalledTimes(1);
        expect(t.renameFile).not.toHaveBeenCalled();
        expect(t.files.has(OLD)).toBe(false);
        const moved = t.files.get(NEW);
        expect(props(moved?.content ?? "")["flashy-match-best"]).toBe(12.5);
        expect(props(moved?.content ?? "")["flashy-total"]).toBe(3);
        expect(t.trashFile).not.toHaveBeenCalled();
    });

    it("moves an old file that holds only the match best time", async () => {
        const t = setup({ [OLD]: "---\nflashy-match-best: 7.5\n---\n" });
        await t.store.writeMatchBest(t.deck, 9);
        expect(t.files.has(OLD)).toBe(false);
        // The write of a slower game after the move is the caller's check (isNewBest); the store keeps what it is given.
        expect(props(t.files.get(NEW)?.content ?? "")["flashy-match-best"]).toBe(9);
        expect(t.rename).toHaveBeenCalledTimes(1);
    });

    it("with both files keeps the new one, carries the smaller best time over and trashes the old", async () => {
        const t = setup({ [OLD]: summary(8.2), [NEW]: summary(12.5) });
        await t.store.writeSummary(t.deck, t.stats);
        expect(t.rename).not.toHaveBeenCalled();
        expect(t.trashFile).toHaveBeenCalledTimes(1);
        expect(t.files.has(OLD)).toBe(false);
        expect(props(t.files.get(NEW)?.content ?? "")["flashy-match-best"]).toBe(8.2);
        const keep = setup({ [OLD]: summary(30), [NEW]: summary(12.5) });
        await keep.store.writeSummary(keep.deck, keep.stats);
        expect(props(keep.files.get(NEW)?.content ?? "")["flashy-match-best"]).toBe(12.5);
        expect(keep.files.has(OLD)).toBe(false);
        const none = setup({ [OLD]: summary(5), [NEW]: summary() });
        await none.store.writeSummary(none.deck, none.stats);
        expect(props(none.files.get(NEW)?.content ?? "")["flashy-match-best"]).toBe(5);
    });

    it("leaves a note of the user's in the progress folder alone", async () => {
        const mine = "---\ntags: study\n---\nMy own note named like a deck.\n";
        const t = setup({ [OLD]: mine });
        await t.store.writeSummary(t.deck, t.stats);
        expect(t.rename).not.toHaveBeenCalled();
        expect(t.trashFile).not.toHaveBeenCalled();
        expect(t.files.get(OLD)?.content).toBe(mine);
        expect(t.files.has(NEW)).toBe(true);
        const bare = setup({ [OLD]: "No properties at all.\n", [NEW]: summary(3) });
        await bare.store.writeSummary(bare.deck, bare.stats);
        expect(bare.trashFile).not.toHaveBeenCalled();
        expect(bare.files.has(OLD)).toBe(true);
    });

    it("matchBest reads the smaller of the old and new files before any migration, and ignores a foreign old file", () => {
        expect(setup({ [OLD]: summary(9) }).store.matchBest(setup({}).deck)).toBe(9);
        const t = setup({ [OLD]: summary(9), [NEW]: summary(12) });
        expect(t.store.matchBest(t.deck)).toBe(9);
        const u = setup({ [OLD]: summary(15), [NEW]: summary(12) });
        expect(u.store.matchBest(u.deck)).toBe(12);
        const foreign = setup({ [OLD]: "---\nflashy-match-best-ish: 1\nrating: 1\n---\n" });
        expect(foreign.store.matchBest(foreign.deck)).toBeUndefined();
        expect(setup({}).store.matchBest(t.deck)).toBeUndefined();
    });

    it("a write of the summary and of the best time at once migrate once", async () => {
        const t = setup({ [OLD]: summary(12.5) });
        await Promise.all([t.store.writeSummary(t.deck, t.stats), t.store.writeMatchBest(t.deck, 11)]);
        expect(t.rename).toHaveBeenCalledTimes(1);
        const fm = props(t.files.get(NEW)?.content ?? "");
        expect(fm["flashy-match-best"]).toBe(11);
        expect(fm["flashy-total"]).toBe(3);
        expect(t.files.has(OLD)).toBe(false);
    });

    it("a failed move does not stop the summary from being written under the new name", async () => {
        const t = setup({ [OLD]: summary(12.5) });
        t.rename.mockRejectedValueOnce(new Error("locked"));
        await t.store.writeSummary(t.deck, t.stats);
        expect(console.warn).toHaveBeenCalled();
        expect(t.files.has(OLD)).toBe(true);
        expect(props(t.files.get(NEW)?.content ?? "")["flashy-total"]).toBe(3);
        expect(t.store.matchBest(t.deck)).toBe(12.5);
    });

    it("an unreadable new file next to an old one: the migration leaves both files alone, the write rejects", async () => {
        const t = setup({ [OLD]: summary(8), [NEW]: "---\nthis is not: valid\nbroken line\n---\n" });
        await expect(t.store.writeSummary(t.deck, t.stats)).rejects.toThrow("unreadable");
        // The migration itself left both files alone; only the write of the properties met the broken file.
        expect(t.trashFile).not.toHaveBeenCalled();
        expect(t.files.has(OLD)).toBe(true);
        expect(console.warn).toHaveBeenCalled();
        expect(t.store.matchBest(t.deck)).toBe(8);
    });

    it("a folder deck keeps its name and moves nothing", async () => {
        const t = setup({ "Flashy/Animals.md": summary(4) });
        const folderDeck: Deck = { name: "Animals", files: [], folder: "Animals" };
        await t.store.writeSummary(folderDeck, t.stats);
        expect(t.rename).not.toHaveBeenCalled();
        expect(t.files.has("Flashy/Animals (notes).md")).toBe(true);
        expect(t.files.has("Flashy/Animals.md")).toBe(true);
    });
});

describe("seeds in the store", () => {
    beforeEach(() => vi.stubGlobal("window", { setTimeout: (): number => 1, clearTimeout: (): void => undefined }));
    afterEach(() => vi.unstubAllGlobals());
    const seed = (key: string): SeedEntry => ({ at: new Date("2026-12-01T09:00:00.000Z"), key, kind: "S", back: "b", s: 30, d: 5, due: new Date("2026-12-20T00:00:00.000Z"), last: new Date("2026-11-20T00:00:00.000Z"), reps: 4, lapses: 1, src: "sr" });

    it("writes a batch to this device's log at once, and a fresh store replays it; a second batch for the same key changes nothing", async () => {
        const t = setup({});
        await t.store.seed([seed("a"), seed("b")]);
        const log = t.files.get("Flashy/log-abcd1234.md")?.content ?? "";
        expect(log.split("\n").filter((l) => / S s=30;/.test(l))).toHaveLength(2);
        const states = await t.store.load();
        expect(states.get("a")?.fsrs.stability).toBe(30);
        await t.store.seed([{ ...seed("a"), at: new Date("2026-12-09T09:00:00.000Z"), s: 99 }]);
        expect((await t.store.load()).get("a")?.fsrs.stability).toBe(30);
    });

    it("undo takes back the last grade, never a seed", async () => {
        const t = setup({});
        await t.store.seed([seed("a")]);
        t.store.unrecord("a");
        expect(t.store.current().get("a")?.fsrs.stability).toBe(30);
        t.store.record({ at: new Date("2026-12-02T09:00:00.000Z"), key: "a", rating: 3, back: "b" });
        await t.store.flush();
        t.store.unrecord("a");
        await t.store.flush();
        expect(t.store.current().get("a")?.fsrs.reps).toBe(4);
    });
});

describe("flush", () => {
    beforeEach(() => vi.stubGlobal("window", { setTimeout: (): number => 1, clearTimeout: (): void => undefined }));
    afterEach(() => vi.unstubAllGlobals());
    const grade = { at: new Date("2026-12-02T09:00:00.000Z"), key: "a", rating: 3 as const, back: "b" };

    it("a flush with nothing pending waits for the write already in flight, and the review counts meanwhile", async () => {
        let open: () => void = () => undefined;
        const t = setup({}, new Promise<void>((r) => (open = r)));
        t.store.record(grade);
        const first = t.store.flush();
        expect(t.store.current().get("a")?.fsrs.reps).toBe(1);
        let second = false;
        const waiting = t.store.flush().then(() => (second = true));
        await new Promise((r) => setTimeout(r, 5));
        expect(second).toBe(false);
        expect(t.files.has("Flashy/log-abcd1234.md")).toBe(false);
        open();
        await Promise.all([first, waiting]);
        expect(second).toBe(true);
        expect(t.files.get("Flashy/log-abcd1234.md")?.content).toContain(" a ");
    });

    it("a failed write puts the batch back: the flush rejects, the next one writes it once, and nothing counts twice", async () => {
        const t = setup({});
        t.store.record(grade);
        // The first write of the log fails: make the folder lookup throw once.
        const failing = t.store as unknown as { ensureFolder: () => Promise<void> };
        const real = failing.ensureFolder.bind(t.store);
        failing.ensureFolder = vi.fn().mockRejectedValueOnce(new Error("disk full")).mockImplementation(real);
        await expect(t.store.flush()).rejects.toThrow("disk full");
        expect(t.files.has("Flashy/log-abcd1234.md")).toBe(false);
        expect(t.store.current().get("a")?.fsrs.reps).toBe(1);
        await t.store.flush();
        const log = t.files.get("Flashy/log-abcd1234.md")?.content ?? "";
        expect(log.split("\n").filter((l) => / a 3/.test(l))).toHaveLength(1);
        expect(t.store.current().get("a")?.fsrs.reps).toBe(1);
        expect((await t.store.load()).get("a")?.fsrs.reps).toBe(1);
    });

    it("two batches are appended in order to one log", async () => {
        const t = setup({});
        t.store.record(grade);
        const a = t.store.flush();
        t.store.record({ ...grade, key: "c", at: new Date("2026-12-02T09:01:00.000Z") });
        await Promise.all([a, t.store.flush()]);
        const log = t.files.get("Flashy/log-abcd1234.md")?.content ?? "";
        expect(log.indexOf(" a ")).toBeGreaterThan(-1);
        expect(log.indexOf(" c ")).toBeGreaterThan(log.indexOf(" a "));
    });
});

describe("DeckProgress.save", () => {
    beforeEach(() => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        vi.stubGlobal("window", { setTimeout: (): number => 1, clearTimeout: (): void => undefined });
    });
    afterEach(() => vi.unstubAllGlobals());

    it("a summary that cannot be written is skipped with a warning and the later decks still get theirs", async () => {
        const t = setup({ "Flashy/Bad (Flashy).md": "---\nthis is not: valid\nbroken line\n---\n" });
        const file = (path: string, basename: string): TFile => ({ path, basename, extension: "md" }) as TFile;
        const bad: Deck = { name: "Bad", files: [file("Decks/Bad.md", "Bad")], note: file("Decks/Bad.md", "Bad") };
        const good: Deck = { name: "Good", files: [file("Decks/Good.md", "Good")], note: file("Decks/Good.md", "Good") };
        const items = [
            { card: { front: "q", back: "a", line: 0, end: 1 }, path: "Decks/Bad.md", deck: "Bad", id: { key: "k1", back: "b1" } },
            { card: { front: "r", back: "s", line: 0, end: 1 }, path: "Decks/Good.md", deck: "Good", id: { key: "k2", back: "b2" } },
        ];
        const progress = new DeckProgress(items, [bad, good], t.store, () => 20);
        await expect(progress.save()).resolves.toBeUndefined();
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("Flashy/Bad (Flashy).md"), expect.anything());
        expect(props(t.files.get("Flashy/Good (Flashy).md")?.content ?? "")["flashy-total"]).toBe(1);
    });
});
