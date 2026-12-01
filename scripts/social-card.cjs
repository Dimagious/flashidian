#!/usr/bin/env node
/**
 * Draws the card people see when a link to the site or the repository is
 * shared (1280x640, what GitHub's social preview and Open Graph want).
 *
 * It carries a real fragment of a real screenshot: the review window from
 * `docs/listing/d2-card.png`, captured from running Obsidian by `npm run
 * capture`. Nothing in the picture is drawn by hand except the name and the
 * tagline.
 *
 * Output: `docs/screens/social-preview.png`. The assembler copies it to
 * `img/social-preview.png`, which is what the pages' og:image points at.
 * GitHub keeps its own copy as an upload (Settings, General, Social preview;
 * there is no API for it), so upload the same file there by hand.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { chromium } = require("@playwright/test");

const ROOT = path.resolve(__dirname, "..");
const SOURCE = path.join(ROOT, "docs/listing/d2-card.png");
const OUT = path.join(ROOT, "docs/screens/social-preview.png");

/** What GitHub asks for, and refuses to scale gracefully away from. */
const CARD = { width: 1280, height: 640, maxBytes: 1024 * 1024 };

/** The part of the 1200x800 capture worth showing: the review window. */
const CROP = { x: 340, y: 30, width: 520, height: 740, shownHeight: 540 };

const TAGLINE = "Your notes are<br>already flashcards.";
const FOOTNOTE = "An Obsidian plugin";

function html() {
    // Inlined rather than linked: the page is loaded via setContent, so it has
    // no origin of its own and the browser refuses to read `file://` from it.
    const shot = "data:image/png;base64," + fs.readFileSync(SOURCE).toString("base64");
    const scale = CROP.shownHeight / CROP.height;
    const px = (n) => `${Math.round(n)}px`;

    return `<!doctype html><meta charset="utf-8"><style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body {
            width: ${px(CARD.width)}; height: ${px(CARD.height)}; overflow: hidden;
            display: flex; align-items: center; justify-content: center; gap: 120px;
            background: #1e1e1e;
            font-family: -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif;
            color: #dadada;
        }
        .left { width: 520px; flex: none; }
        .mark { display: flex; align-items: center; gap: 18px; margin-bottom: 26px; }
        .name { font-size: 92px; font-weight: 700; letter-spacing: -2px; }
        .tag { font-size: 38px; line-height: 1.3; color: #a8a8a8; }
        .foot { margin-top: 34px; font-size: 21px; color: #707070; }
        .shot {
            width: ${px(CROP.width * scale)}; height: ${px(CROP.height * scale)};
            flex: none; border-radius: 14px; border: 1px solid #454545;
            box-shadow: 0 28px 70px rgba(0, 0, 0, .55);
            background-image: url("${shot}");
            background-repeat: no-repeat;
            background-size: ${px(1200 * scale)} auto;
            background-position: -${px(CROP.x * scale)} -${px(CROP.y * scale)};
        }
    </style>
    <div class="left">
        <div class="mark">
            <svg width="76" height="76" viewBox="0 0 32 32"><rect x="2" y="2" width="28" height="28" rx="7" fill="#f0b23e"/><rect x="8" y="10" width="14" height="15" rx="2.5" fill="#fff" fill-opacity=".45"/><g transform="rotate(8 18 14.5)"><rect x="11" y="7" width="14" height="15" rx="2.5" fill="#fff"/><path d="M20.4 8.6 14.2 15.6h3.9l-1.6 5.4 6.2-7.4h-3.9z" fill="#f0b23e"/></g></svg>
            <div class="name">Flashy</div>
        </div>
        <div class="tag">${TAGLINE}</div>
        <div class="foot">${FOOTNOTE}</div>
    </div>
    <div class="shot"></div>`;
}

async function launch() {
    // The installed Playwright may want a Chromium build that is not in the
    // cache, and downloading one to draw a single picture is not worth 150 MB.
    // The browser on the machine renders this page identically.
    try {
        return await chromium.launch({ channel: "chrome" });
    } catch {
        console.log("[social-card] no system Chrome; falling back to Playwright's own browser");
        return await chromium.launch();
    }
}

(async () => {
    if (!fs.existsSync(SOURCE)) {
        console.error(`[social-card] ${path.relative(ROOT, SOURCE)} is missing - run \`npm run capture\` first`);
        process.exit(1);
    }

    const browser = await launch();
    const page = await browser.newPage({
        viewport: { width: CARD.width, height: CARD.height },
        deviceScaleFactor: 1,
    });
    await page.setContent(html());
    await page.screenshot({ path: OUT });
    await browser.close();

    const bytes = fs.statSync(OUT).size;
    if (bytes > CARD.maxBytes) {
        console.error(`[social-card] ${bytes} bytes - GitHub refuses anything over ${CARD.maxBytes}`);
        process.exit(1);
    }
    console.log(`[social-card] ${path.relative(ROOT, OUT)}: ${CARD.width}x${CARD.height}, ${Math.round(bytes / 1024)} KB`);
    console.log("[social-card] upload it by hand: Settings, General, Social preview (GitHub has no API for it)");
})();
