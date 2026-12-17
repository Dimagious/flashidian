# Changelog

## [Unreleased]

## [0.13.0] - 2026-12-17

### Added

- One-line cards of the Spaced Repetition plugin are read: `Question::Answer` is one card and `Question:::Answer` makes two, one each way. Quiz Generator writes this format. They count only in a note that is already a deck (tagged `#flashcards`, also nested like `#flashcards/math`, or with a `flashy` property), so in any other note a Dataview `key:: value` field is never a card. Code, table rows, headings and `[key:: value]` fields are never cards, and in a `flashy` note a line already inside a heading section, list item, table row or callout is not read twice. Cards you already have keep their history.

- The command **Import history from Spaced Repetition** brings your intervals over once. It reads the plugin's `<!--SR:...-->` comments (FSRS and SM-2 mode) of every `?`, `??`, `Q::A` and `Q:::A` card, asks you to confirm how many cards it will take and how many it skips (cards that already have Flashy history, schedules it cannot read), and writes each card's schedule to this device's log. Cards keep their due date and continue from there; a card read both ways takes the plugin's second schedule for the reversed side. Your notes are not changed and a second run imports nothing. Update Flashy on every device before importing: a device on an older version shows the imported cards as new. The log gets a new kind of line (`S`) that older versions skip.

### Changed

- The Cards tile on the deck screen no longer changes the schedule. It goes through every card of the deck as a practice round and writes nothing to the review log, like the quizzes and Match, so going over a deck before an exam no longer resets cards that are not due or introduces new ones. The Study button, today's cards, is the only round that grades. The tile's tooltip and the end of the round say it is practice.

### Fixed

- One summary note that cannot be written (its properties do not parse) no longer stops the summaries of the decks after it, or the refresh of the deck list when you close a review. Flashy logs a warning with the path of that summary note and goes on.
- A note that is one card and starts with a heading line of thousands of spaces no longer freezes Obsidian for seconds while the deck is built.
- Pressing Shuffle while a swiped card is still flying no longer grades the first card of the new order. Shuffle is ignored until the card has landed.
- Closing a review right after the last card no longer risks counting the round before its log was written, which could show the deck as not learned yet.

## [0.12.0] - 2026-12-07

### Added

- The heading level that makes a card is a setting (*Heading level for cards*, H1 to H6, default H2), and a note can set its own with `flashy-heading: 3` (issue #11). Headings of that level are the fronts and the answer runs to the next heading of that level or a higher one. From level 3 down, a repeated title gets its section in front of it (`Unit section 1 › Check myself`). At level 2 the cards are exactly what they were, so no history is lost.
- The setting *Headings to skip* takes heading names, one per line (issue #12). A matching heading and everything under it is left out of the cards, in every shape and in notes that are one card; `?` cards are not affected.

### Fixed

- The quiz offered a wrong option that had the same answer as the question, so a right pick was marked wrong (a times table with `3×12`, `2×18` and `6×6` all equal to 36). Options now never share the question's answer, and a question with nothing to choose from is dropped (issue #16).
- A deck's progress note shared its name with the note (`Flashy/My note.md`), so `[[My note]]` could open the progress note. It is now `Flashy/My note (Flashy).md`, and an old one is renamed with its best match time the next time the deck's progress is written. Notes that read these files by path (Bases, Dashy, Dataview queries) need the new name (issue #13).
- A heading with no text (`## ` and nothing after it) made a card with a blank front. It no longer makes a card.

### Changed

- The dev kit is `obsidian-plugin-dev-kit` 0.7.0 (was 0.6.0), with the workflow pins moved by `opdk kit upgrade`. The release `main.js` is now wrapped at about 1000 characters per line (same code, about 0.1% larger), so this release's `main.js` differs from the last one in line breaks. `opdk build` now also loads `main.js` as a phone would and rejects a dynamic `import()` of a Node builtin; this plugin passes both.

## [0.11.2] - 2026-11-25

### Fixed

- Animation frames go through `window`, as the community directory's review asks.

## [0.11.1] - 2026-11-25

### Fixed

- A deck of one card said "1 cards" (and "1 notes" for a folder of one note) in English, Spanish, German, French and Portuguese.

## [0.11.0] - 2026-11-25

### Added

- Seven languages: English, Russian, Spanish, German, French, Portuguese (Brazil) and Japanese. Flashy follows Obsidian's language by default and falls back to English; the *Language* setting picks another.

### Changed

- The notice after copying a prompt says where the material goes: right under the prompt's last line, in the same message.

## [0.10.0] - 2026-11-25

### Added

- Prompts for making cards with an assistant: *Copy a prompt for making cards* and four rows in the settings copy a prompt for lecture notes, foreign words, a chapter or short notes. The reply is a note in a format Flashy reads. Nothing calls a model from the plugin. The prompts are checked by an eval in `evals/prompts/` (24 inputs, each reply parsed by Flashy's own parsers).
- When a note has no cards, the message points to the prompts.

## [0.9.0] - 2026-11-25

### Added

- Question callouts as cards (`flashy: callouts`): `> [!question] Front` with the answer in its body, or a longer question with the answer in a nested `> [!answer]` callout. Other callouts stay notes.
- A note as one card (`flashy: note`): the note's name (or its `flashy-prompt`) on the front, the whole note as the answer. Such notes in one folder make one deck with one progress note, `Flashy/<folder> (notes).md`.

### Fixed

- A deck list drawn while Obsidian was still indexing notes (on startup or right after a sync) could miss decks that opt in with the `flashy` property. Flashy now reads the property from the note itself.

## [0.8.0] - 2026-11-25

### Added

- Match: a fourth tile on the deck screen. Six cards become twelve tiles, terms and definitions shuffled together; tap pairs against the clock. The best time of a deck lands in its progress note (`flashy-match-best`). Match writes nothing to the review log. The deck screen shows its four modes in a 2 by 2 grid.

## [0.7.2] - 2026-11-25

### Fixed

- On iPhone the front speaker showed through, mirrored, on the back of a card: only the side in view shows its speaker now. Reading aloud follows the silent switch, as other sounds of the system do.

## [0.7.1] - 2026-11-25

### Fixed

- Read aloud on iPhone: a full language tag (`en-US`, not `en`) and no cancel right before speaking, which iOS answered with silence. When reading does not start, a notice says so and points at silent mode.
- The speaker stays in the top right corner after the card turns over.

## [0.7.0] - 2026-11-25

### Added

- Deck screen: the ways through a deck as three tiles, Cards, Quiz and Reverse, under the Study button.
- Front side: Term, Definition or Mixed, on the deck screen and in the settings. Definition shows the answer with the term hidden and asks for the term; the schedule is the same card's.
- Read aloud: a speaker on the card and the S key read the side in view. The term side speaks the note's `flashy-lang` (for example `es`), an answer is read in Russian when it is Cyrillic, otherwise in English.

### Fixed

- The quiz no longer masks a short answer: "Mexico City" for Mexico stays whole instead of showing "___ City". Terms are still hidden inside definitions.

## [0.6.0] - 2026-11-25

### Added

- Reverse quiz: the term is the question, four short definitions are the options, each with its own term hidden. Retrying the missed keeps the direction.

## [0.5.1] - 2026-11-24

- Quiz on a phone: options read from the left and keep their green and red, which Obsidian's mobile button style covered.

## [0.5.0] - 2026-11-24

- Quiz: up to 20 multiple choice questions from the deck screen. The question is the first plain paragraph of an answer with the term hidden, the options are four terms from the same review. Right picks move on, wrong ones show the answer; retry the missed at the end. Does not change the schedule.

## [0.4.0] - 2026-11-24

- Cards without special syntax: a note with `flashy: true` gives cards from its `##` headings, the rows of its tables or the items of its lists (`flashy: headings`, `table` or `list` picks one shape). A glossary is a deck as it is.
- *Create a deck from pasted text*: terms and definitions from Quizlet, a spreadsheet, a CSV file or a list become a deck note.
- A card that two notes share is reviewed once.
- Undo works after the review was written to the log: Flashy appends a line that cancels it, so the log stays append-only.
- Closing the review while a swiped card is still flying keeps its grade.

## [0.3.0] - 2026-11-24

- A `flashy` code block with `folder: <path>` draws a deck list in any note: one row per deck with today's cards and a learned bar, a row for all decks, one tap to start the review. It redraws when the review closes.
- Progress written a moment before a reload is no longer missed when the metadata cache still holds the old log.

## [0.2.0] - 2026-11-24

- FSRS scheduling: swipe right and a card comes back in days, then weeks; swipe left and it comes back tomorrow.
- A deck screen before the review: today's cards, new cards, learned cards, and when the next cards are due.
- Progress lives in the vault, in a `Flashy/` folder: one review log per device, so syncing two devices cannot conflict, and one note per deck with its numbers as properties for Bases. Notes with cards are never written to.
- A card keeps its progress when its deck is moved or renamed, and when its front is edited.
- Settings: the progress folder and new cards per day.

## [0.1.2] - 2026-11-24

- A close button in a top bar with the deck name, clear of the iPhone status bar and notch. Obsidian's own close button is hidden in the review, on desktop and on mobile.

## [0.1.1] - 2026-11-24

- First published release. The 0.1.0 tag was made by hand and never published; 0.1.1 has the same code.

## [0.1.0]

- Review modal: a stack of cards, 3D flip on tap, swipe right to keep and left to repeat with spring physics, undo, shuffle, an end-of-round summary that offers the cards to repeat.
- Reads the Spaced Repetition plugin's multi-line card format from a note or a whole folder.
- English and Russian interface.
