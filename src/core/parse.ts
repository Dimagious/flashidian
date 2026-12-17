import { replaceSr, srSegments, tagSr } from "./sr";

/** One flashcard read from a note. `line` is the 0-based line of the `?` separator, for jumping back to the source. */
export interface Card {
    front: string;
    back: string;
    line: number;
    /** Last line of a card that spans lines in a structured note (a section, a callout); `parseInline` leaves them alone. */
    end?: number;
}

const SEPARATOR = /^\?{1,2}$/;
export const FENCE = /^\s*(```|~~~)/;

/** A `?` card's paragraphs in a note: the separator line `at`, the first line of the front and the last of the back. */
export interface QuestionBlock {
    top: number;
    at: number;
    bottom: number;
}

/** Where the body starts: after the frontmatter if the note has one, else line 0. */
export function bodyStart(lines: readonly string[]): number {
    if (lines[0]?.trim() === "---") {
        const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
        if (end > 0) return end + 1;
    }
    return 0;
}

/** The `?` and `??` cards' paragraphs, outside frontmatter and fenced code; `parseInline` leaves their lines alone. */
export function questionBlocks(lines: readonly string[]): QuestionBlock[] {
    const blocks: QuestionBlock[] = [];
    const start = bodyStart(lines);
    let inFence = false;
    for (let i = start; i < lines.length; i++) {
        const line = lines[i] ?? "";
        if (FENCE.test(line)) {
            inFence = !inFence;
            continue;
        }
        if (inFence || !SEPARATOR.test(line.trim())) continue;

        let top = i;
        while (top > start && (lines[top - 1] ?? "").trim() !== "") top--;
        let bottom = i;
        while (bottom + 1 < lines.length && (lines[bottom + 1] ?? "").trim() !== "") bottom++;
        blocks.push({ top, at: i, bottom });
        i = bottom;
    }
    return blocks;
}

/**
 * Reads cards in the Spaced Repetition plugin's multi-line format: the front is the paragraph right above a line that
 * holds only `?` (or `??`), the back is the paragraph right below it. The plugin's scheduling comments
 * (`<!--SR:...-->`) are dropped from the back. Frontmatter and fenced code are skipped, so a `?` inside them is not a card.
 */
export function parseCards(markdown: string): Card[] {
    const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
    const cards: Card[] = [];
    for (const { top, at, bottom } of questionBlocks(lines)) {
        const front = lines.slice(top, at).join("\n").trim();
        const raw = lines.slice(at + 1, bottom + 1).join("\n");
        const back = replaceSr(raw).trim();
        if (front && back) {
            const card: Card = { front, back, line: at };
            // `?` and `??` are one card front to back: the first schedule of the comment.
            tagSr(card, srSegments(raw), 0);
            cards.push(card);
        }
    }
    return cards;
}
