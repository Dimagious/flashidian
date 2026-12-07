import { type App, getLanguage, normalizePath, PluginSettingTab, type SettingDefinitionItem } from "obsidian";
import { levelOf, skipList } from "../core/structured";
import { isSide, type Side } from "../core/side";
import type FlashyPlugin from "../main";
import { copyPrompt, RECIPES } from "../ui/prompts";
import { isLangChoice, LANGS, type LangChoice, setLanguage, strings } from "../i18n";

export interface FlashySettings {
    folder: string;
    newPerDay: number;
    /** The side a card shows first; also switchable on the deck screen, which saves it here. */
    side: Side;
    /** Interface language: `auto` follows Obsidian. */
    language: LangChoice;
    /** The heading level that makes a card in notes with headings (1 to 6); a note's `flashy-heading` overrides it. */
    headingLevel: number;
    /** Heading names whose sections never become cards. */
    skipHeadings: string[];
}

export const DEFAULTS: FlashySettings = { folder: "Flashy", newPerDay: 20, side: "term", language: "auto", headingLevel: 2, skipHeadings: [] };

/** The settings tab, declared rather than drawn: Obsidian renders, searches and persists it (1.13+). */
export class FlashySettingTab extends PluginSettingTab {
    constructor(
        app: App,
        private readonly plugin: FlashyPlugin,
    ) {
        super(app, plugin);
    }

    override getSettingDefinitions(): SettingDefinitionItem[] {
        const t = strings();
        return [
            {
                name: t.setLang,
                desc: t.setLangDesc,
                control: { type: "dropdown", key: "language", options: { auto: t.setLangAuto, ...Object.fromEntries(LANGS.map((l) => [l.code, l.native])) } },
            },
            { name: t.setFolder, desc: t.setFolderDesc, control: { type: "text", key: "folder", placeholder: DEFAULTS.folder } },
            { name: t.setNew, desc: t.setNewDesc, control: { type: "slider", key: "newPerDay", min: 0, max: 100, step: 5 } },
            {
                name: t.setLevel,
                desc: t.setLevelDesc,
                control: { type: "dropdown", key: "headingLevel", options: { "1": "H1", "2": "H2", "3": "H3", "4": "H4", "5": "H5", "6": "H6" } },
            },
            { name: t.setSkip, desc: t.setSkipDesc, control: { type: "textarea", key: "skipHeadings", rows: 4 } },
            {
                name: t.side,
                desc: t.setSideDesc,
                control: { type: "dropdown", key: "side", options: { term: t.sideTerm, definition: t.sideDefinition, mixed: t.sideMixed } },
            },
            {
                type: "group",
                heading: t.promptsHeading,
                items: RECIPES.map((r) => ({ name: r.name(t), desc: r.desc(t), action: () => void copyPrompt(r) })),
            },
        ];
    }

    override getControlValue(key: string): unknown {
        if (key === "folder") return this.plugin.settings.folder;
        if (key === "newPerDay") return this.plugin.settings.newPerDay;
        if (key === "side") return this.plugin.settings.side;
        if (key === "language") return this.plugin.settings.language;
        if (key === "headingLevel") return String(this.plugin.settings.headingLevel);
        if (key === "skipHeadings") return this.plugin.settings.skipHeadings.join("\n");
        return undefined;
    }

    override async setControlValue(key: string, value: unknown): Promise<void> {
        if (key === "folder" && typeof value === "string") {
            this.plugin.settings.folder = value.trim() ? normalizePath(value.trim()) : DEFAULTS.folder;
        } else if (key === "newPerDay" && typeof value === "number") {
            this.plugin.settings.newPerDay = Math.max(0, Math.round(value));
        } else if (key === "side" && isSide(value)) {
            this.plugin.settings.side = value;
        } else if (key === "headingLevel" && levelOf(value) !== null) {
            this.plugin.settings.headingLevel = levelOf(value) ?? DEFAULTS.headingLevel;
        } else if (key === "skipHeadings" && typeof value === "string") {
            this.plugin.settings.skipHeadings = skipList(value);
        } else if (key === "language" && isLangChoice(value)) {
            this.plugin.settings.language = value;
            setLanguage(value, getLanguage());
            await this.plugin.saveSettings();
            // Redraw the tab in the new language.
            this.update();
            return;
        } else return;
        await this.plugin.saveSettings();
    }
}
