# 0002: Log entries that are not grades

**Date:** 2026-12-16
**Status:** Accepted (owner, 2026-12-16). Implemented for the SR import (B-14) only; suspend, stars and pause follow the same scheme later.

## Context

The review log ([ADR 0001](0001-progress-storage.md)) holds one line per grade, inside a `flashy-log` fence of `Flashy/log-<device>.md`:

```
<ISO time> <card key> <rating 0-4> <answer hash, or for rating 0 the time in ms of the review it cancels>
```

`replay()` (`src/core/schedule.ts`) feeds every line to FSRS as a rating. `parseLog()` (`src/core/log.ts`) skips any line that does not match `LINE`, so a hand edit cannot break the replay.

Four planned features need a line that is not a grade:

| Item | What the line says | Scope |
|---|---|---|
| B-14 SR import | this card already has a schedule: stability, difficulty, due, last review | one card |
| B-20 suspend | do not show this card; later, show it again | one card |
| B-05 stars | this card is starred; later, unstarred | one card |
| B-17 pause | shift every due date by N days | every card |

The log is a contract: what lands in a user's log stays there. One scheme for all four, decided before the first of them.

The constraint that shapes the choice is **mixed versions**. Devices update at different times. A device on an older Flashy reads the logs of a device on a newer one.

## Options

1. **Synthetic grades.** Write backdated `3` (good) lines so FSRS reaches roughly SR's interval. Older versions understand them. Rejected: the interval is only approximate, the log then holds reviews that never happened (a review heatmap, B-19, would show made-up activity), and suspend, stars and pause cannot be expressed as grades at all.
2. **A new kind of line in the same file**, marked by a letter in the rating field. **Chosen.**
3. **A separate file per device for events** (`Flashy/events-<device>.md`). Rejected: a second file per device, new store code and a second place for sync to diverge, and no gain in compatibility, since an older version does not read that file either.

## Decision

### Line shape

Same fence, same file. The third field is a digit for a grade (as today) or a letter for an event, and an event line has a fifth field:

```
<ISO time> <card key | *> <kind letter> <payload | -> <answer hash | ->
```

Five fields for an event, four for a grade, so no grade line can be read as an event. The payload has no spaces: `name=value` pairs joined by `;`, numbers in plain decimal, dates as `YYYY-MM-DD` or ISO time.

| Letter | Meaning | Key | Payload |
|---|---|---|---|
| `S` | seed: the card's FSRS state from an import | card | `s=<stability>;d=<difficulty>;due=<ISO>;last=<ISO>;reps=<n>;lapses=<n>;src=sr` |
| `X` / `x` | suspend / unsuspend (B-20) | card | `-` |
| `T` / `t` | star / unstar (B-05) | card | `-` |
| `P` | pause: shift due dates by N days (B-17) | `*` | `days=<n>` |

Only `S` is built now. The other letters are reserved here so a later item does not pick a colliding one. Each later item may refine its payload in its own PR, without changing the line shape.

Every card event carries the answer hash in the last field, like a grade. Without it, `attach()` cannot hand the history of an edited front over to the card (ADR 0001, "takes over an orphaned key").

### Reading

- `parseLog` returns grades and events. A line with an unknown letter, or a known letter with a payload that does not parse, is skipped like any other unreadable line. This keeps the format open: a newer kind of line is ignored by a version that does not know it.
- `replay` handles events in time order together with grades. Grades keep their current meaning. A rating `0` cancels grades only, never events. Events have their own off switch (`x`, `t`), or none (`S`, `P`).

### Seed (`S`) rules

- **A seed applies only to a card with no Flashy history yet.** If any grade or earlier seed for that key precedes it in the merged order, the seed is ignored. So a second import, or two devices importing the same deck, changes nothing. The earliest seed wins.
- A grade after a seed continues from the seeded state, as if the seed were the card's last review.
- A seeded card has no `firstDay` (it is empty, and a later grade keeps it empty): an imported card is never counted as a new card of any day, not even when its `last` review in the old plugin was today. (Amended during B-14: the first draft used the day of `last`, which made a card reviewed in the old plugin today count against new-per-day.)
- A seed whose `last` is after its own time or after `due` is not a line: FSRS rejects a negative interval, and one such line would stop every replay. `parseLog` drops it, the import counts it as unreadable, and `replay` skips any line FSRS throws on, with a warning, so no single line can break the vault.
- `last` (the last rating) of a seeded card is `3`, so it counts as learned while it is not due.

### Mapping from Spaced Repetition

Spaced Repetition keeps its schedule in a comment after the card (`src/data/constants.ts` in st3v3nmw/obsidian-spaced-repetition, checked 2026-12-16). Only the notes data store exists, other stores are commented out.

- **FSRS mode** (since May 2026): `<!--SR:!fsrs,<due>,<interval>,<stability>,<difficulty>,<state>,<reps>,<lapses>,<learningSteps>,<lastReview>-->`. Taken as it is: stability, difficulty, due, last review, reps, lapses. No conversion.
- **SM-2 mode**: `<!--SR:!<due date>,<interval days>,<ease>-->`, and for a card with two sides (`:::`, `??`) one triple per side in a row: `!d1,i1,e1!d2,i2,e2`. Mapping: stability = interval in days, `last` = due minus interval, difficulty from ease with SR's own conversion (`easeToDifficulty`: a straight line from ease 130 and below = 10 to ease 370 and above = 1, so SR's default 250 is 5.5, also for a missing ease), the one SR applies when its user switches to FSRS. (Amended during B-14: the first draft said "250 maps to 5".) A side with SR's placeholder due date `2000-01-01` (any interval and ease) or an FSRS schedule without a last review has no history and is not counted as unreadable.
- The order of the triples follows the order of the card's sides in SR. B-14 states how a Flashy card (front to back, or the reversed `:::` card) finds its triple, with a test.
- The import never writes to notes. It reads the comments, writes seeds to this device's log, and reports how many cards it seeded and skipped.

### Mixed versions

- An older Flashy skips the new lines. Until that device updates, a seeded card looks new there. Grades written there in the meantime are real grades and replay correctly everywhere: on a newer device, a grade that precedes the seed in time makes the seed ignored (see Seed rules), so the card continues from those grades.
- The import screen and the CHANGELOG say: update Flashy on every device before importing.
- No version field in the log: the per-line rule (skip what you cannot read) already covers it.

## Consequences

- `Entry` becomes a union of a grade and an event. `formatEntry`, `parseLog`, `merge` and `replay` change. This touches the card-key and log contract (CLAUDE.md), so the change needs a test that replays a log written by 0.12.0 and gets the same states, and a test that a log with events replays the same way on every device order.
- Counters and a future heatmap count grades only.
- Log size: an import adds one line per card. For a 2,000-card SR vault that is 2,000 lines, written once. Rotation and a replay cache stay with B-08.
- A pause (`P`) shifts every card, including cards that are not in the deck being reviewed. B-17 decides whether a pause is vault-wide (this ADR's default, key `*`) or per deck (it would need a deck id in the payload, not a card key).
