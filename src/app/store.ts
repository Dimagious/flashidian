import { type App, getFrontMatterInfo, normalizePath, parseYaml, type TFile } from "obsidian";
import { appendLog, type Entry, type GradeEntry, isSeed, merge, newLog, parseLog, type SeedEntry } from "../core/log";
import { readBest } from "../core/match";
import type { Deck } from "./progress";
import { type CardState, replay, type Stats } from "../core/schedule";

const DEVICE_KEY = "flashy-device";
/** Reviews are written in batches: at the end of a round, on close, and this long after the last grade. */
const FLUSH_DELAY_MS = 15_000;
/** The summary note property with the match game's best time. */
const MATCH_BEST = "flashy-match-best";

/**
 * Review progress in the vault. Each device appends to its own `<folder>/log-<device>.md` and reads everyone's.
 * The device id lives in Obsidian's per-vault local storage, which no sync service copies.
 */
export class ProgressStore {
    private readonly device: string;
    private entries: Entry[] = [];
    private pending: Entry[] = [];
    private timer: number | null = null;
    /** The flush in flight, or the last one done; never rejects. */
    private writing: Promise<void> = Promise.resolve();
    /** Migrations of old summary names in flight, by the old path, so two writes do not move the same file twice. */
    private readonly migrating = new Map<string, Promise<void>>();

    constructor(
        private readonly app: App,
        private readonly folder: () => string,
    ) {
        const saved: unknown = app.loadLocalStorage(DEVICE_KEY);
        if (typeof saved === "string" && /^[a-z0-9]{4,}$/.test(saved)) this.device = saved;
        else {
            this.device = Math.random().toString(36).slice(2, 10);
            app.saveLocalStorage(DEVICE_KEY, this.device);
        }
    }

    private dir(): string {
        return normalizePath(this.folder() || "Flashy");
    }

    private logPath(): string {
        return normalizePath(`${this.dir()}/log-${this.device}.md`);
    }

    /** Reads every device's log and returns the replayed state of every card key. */
    async load(): Promise<Map<string, CardState>> {
        const prefix = `${this.dir()}/log-`;
        const files = this.app.vault.getFiles().filter((f) => f.path.startsWith(prefix) && f.extension === "md");
        const logs = await Promise.all(files.map(async (f) => parseLog(await this.app.vault.cachedRead(f))));
        // What this session already knows stays: right after a write the metadata cache can still serve the old file.
        this.entries = merge([...logs, this.entries]);
        return replay(merge([this.entries, this.pending]));
    }

    /** The state after the reviews recorded so far, written or not. */
    current(): Map<string, CardState> {
        return replay(merge([this.entries, this.pending]));
    }

    record(e: Entry): void {
        this.pending.push(e);
        if (this.timer !== null) window.clearTimeout(this.timer);
        this.timer = window.setTimeout(() => void this.flush(), FLUSH_DELAY_MS);
    }

    /**
     * Takes back the last review of a card: drops it if it is not written yet, otherwise appends a cancelling entry
     * (rating 0) that points at its time.
     */
    unrecord(key: string): void {
        const last = this.pending[this.pending.length - 1];
        if (last && !isSeed(last) && last.key === key && last.rating !== 0) {
            this.pending.pop();
            return;
        }
        // Grades only: a seed is no review to take back.
        const grades = merge([this.entries, this.pending]).filter((e): e is GradeEntry => !isSeed(e));
        const cancelled = new Set(grades.filter((e) => e.rating === 0).map((e) => `${e.key} ${e.back}`));
        const target = grades.filter((e) => e.key === key && e.rating !== 0 && !cancelled.has(`${e.key} ${e.at.getTime()}`)).pop();
        if (target) this.record({ at: new Date(), key, rating: 0, back: String(target.at.getTime()) });
    }

    /** Writes seeds of an import to this device's log in one batch, now. */
    async seed(seeds: readonly SeedEntry[]): Promise<void> {
        this.pending.push(...seeds);
        await this.flush();
    }

    /**
     * Writes what is pending. Flushes run one after another, and a call waits for the one in flight even with nothing
     * new to write: the end-of-round save and the save on close would otherwise count the cards before the log file
     * exists. A batch counts in `entries` from the moment it is taken, so `current()` never misses it; a write that
     * fails puts it back in `pending` and rejects.
     */
    async flush(): Promise<void> {
        if (this.timer !== null) {
            window.clearTimeout(this.timer);
            this.timer = null;
        }
        const batch = this.pending;
        this.pending = [];
        if (batch.length) this.entries = merge([this.entries, batch]);
        const run = this.writing.then(async () => {
            if (!batch.length) return;
            try {
                await this.append(batch);
            } catch (e) {
                // Not written: take it back from `entries` and queue it again, so the next flush writes it and nothing counts twice.
                const failed = new Set<Entry>(batch);
                this.entries = this.entries.filter((x) => !failed.has(x));
                this.pending = [...batch, ...this.pending];
                throw e;
            }
        });
        this.writing = run.catch(() => undefined);
        await run;
    }

    private async append(batch: Entry[]): Promise<void> {
        await this.ensureFolder();
        const path = this.logPath();
        const file = this.app.vault.getFileByPath(path);
        if (file) await this.app.vault.process(file, (text) => appendLog(text, this.device, batch));
        else await this.app.vault.create(path, newLog(this.device, batch));
    }

    /**
     * One note per deck with its numbers as properties, for Bases, Dataview or Dashy. Derived data: a conflict in it
     * loses nothing, the next review writes it again from the logs. The one exception is the match best time kept next
     * to them: a conflict can lose it, which a game score can afford.
     */
    async writeSummary(deck: Deck, s: Stats): Promise<void> {
        const file = await this.summaryFile(deck);
        await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
            fm["flashy-deck"] = this.deckLink(deck);
            fm["flashy-total"] = s.total;
            fm["flashy-new"] = s.fresh;
            fm["flashy-due"] = s.due;
            fm["flashy-learned"] = s.learned;
            fm["flashy-learning"] = s.learning;
        });
    }

    /**
     * The best time of the match game for a deck, in seconds, kept in the same summary note. `writeSummary` sets only
     * its own keys, so the best time survives every review.
     */
    matchBest(deck: Deck): number | undefined {
        const bests = [this.summaryPath(deck), this.legacyPath(deck)].flatMap((path) => {
            const file = path ? this.app.vault.getFileByPath(path) : null;
            const fm = file ? this.app.metadataCache.getFileCache(file)?.frontmatter : undefined;
            // The old file counts until it is moved, but only when it is Flashy's.
            const best = fm && (path === this.summaryPath(deck) || isSummaryProps(fm)) ? readBest(fm[MATCH_BEST]) : undefined;
            return best === undefined ? [] : [best];
        });
        return bests.length ? Math.min(...bests) : undefined;
    }

    async writeMatchBest(deck: Deck, seconds: number): Promise<void> {
        const file = await this.summaryFile(deck);
        await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
            fm[MATCH_BEST] = seconds;
        });
    }

    /**
     * `Flashy/<note> (Flashy).md` for a note, `Flashy/<folder> (notes).md` for a folder of note-cards: a folder note such
     * as `Biology/Biology.md` keeps its own summary. The suffix keeps a summary from sharing the note's name, which made
     * `[[Note]]` able to resolve to it.
     */
    summaryPath(deck: Deck): string {
        return normalizePath(`${this.dir()}/${deck.note ? `${deck.note.basename} (Flashy)` : `${deck.name} (notes)`}.md`);
    }

    /** Where versions before the suffix kept the summary of a note: `Flashy/<note>.md`. Folder decks never moved. */
    private legacyPath(deck: Deck): string | null {
        return deck.note ? normalizePath(`${this.dir()}/${deck.note.basename}.md`) : null;
    }

    /** A link to a note, the path of a folder (a folder cannot be linked). */
    private deckLink(deck: Deck): string {
        return deck.note ? this.app.fileManager.generateMarkdownLink(deck.note, this.summaryPath(deck)) : `${deck.folder || "/"}`;
    }

    private async summaryFile(deck: Deck): Promise<TFile> {
        await this.ensureFolder();
        await this.migrate(deck);
        const path = this.summaryPath(deck);
        return (
            this.app.vault.getFileByPath(path) ??
            (await this.app.vault.create(path, `%% Flashy progress of ${this.deckLink(deck)}. Flashy rewrites these properties after every review. %%\n`))
        );
    }

    /**
     * Moves a summary from its old name to the new one. Only a file inside the progress folder that carries Flashy's own
     * properties is touched. `vault.rename`, not `fileManager.renameFile`: the second one rewrites links, and a link
     * `[[Note]]` that had resolved to the summary would then point at it for good. With both files present (a device on
     * the old version wrote the old name again) the new one stays, takes the better match time, and the old one is
     * trashed.
     */
    private migrate(deck: Deck): Promise<void> {
        const old = this.legacyPath(deck);
        if (!old) return Promise.resolve();
        const running = this.migrating.get(old);
        if (running) return running;
        // A move that fails (a locked file, a sync in the middle of it) must not stop the summary from being written under
        // the new name: the old file stays, and `matchBest` reads both.
        const run = this.moveSummary(old, this.summaryPath(deck))
            .catch((e: unknown) => console.warn(`Flashy: could not move ${old} to its new name, it stays where it is`, e))
            .finally(() => this.migrating.delete(old));
        this.migrating.set(old, run);
        return run;
    }

    private async moveSummary(oldPath: string, newPath: string): Promise<void> {
        const oldFile = this.app.vault.getFileByPath(oldPath);
        if (!oldFile || !oldPath.startsWith(`${this.dir()}/`)) return;
        const oldProps = await this.propsOf(oldFile);
        if (!oldProps || !isSummaryProps(oldProps)) return;
        const newFile = this.app.vault.getFileByPath(newPath);
        if (!newFile) {
            await this.app.vault.rename(oldFile, newPath);
            return;
        }
        const newProps = await this.propsOf(newFile);
        // The new file cannot be read: leave both as they are rather than write into it or trash the only good copy.
        if (!newProps) return;
        const oldBest = readBest(oldProps[MATCH_BEST]);
        const newBest = readBest(newProps[MATCH_BEST]);
        if (oldBest !== undefined && (newBest === undefined || oldBest < newBest)) {
            await this.app.fileManager.processFrontMatter(newFile, (fm: Record<string, unknown>) => {
                fm[MATCH_BEST] = oldBest;
            });
        }
        await this.app.fileManager.trashFile(oldFile);
    }

    /**
     * The properties of a file read from its text, not from the metadata cache, which can lag behind a write: `{}` for a
     * file without any, null when they cannot be parsed.
     */
    private async propsOf(file: TFile): Promise<Record<string, unknown> | null> {
        const info = getFrontMatterInfo(await this.app.vault.cachedRead(file));
        if (!info.exists) return {};
        try {
            const data: unknown = parseYaml(info.frontmatter);
            return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
        } catch (e) {
            console.warn(`Flashy: unreadable properties in ${file.path}, the file is left alone`, e);
            return null;
        }
    }

    private async ensureFolder(): Promise<void> {
        const dir = this.dir();
        if (!this.app.vault.getFolderByPath(dir)) await this.app.vault.createFolder(dir);
    }

    dispose(): void {
        if (this.timer !== null) window.clearTimeout(this.timer);
        void this.flush();
    }
}

/** Properties only a Flashy summary carries: the deck link its review numbers hang on, or the match best time. */
function isSummaryProps(props: Record<string, unknown>): boolean {
    return Object.prototype.hasOwnProperty.call(props, "flashy-deck") || Object.prototype.hasOwnProperty.call(props, MATCH_BEST);
}
