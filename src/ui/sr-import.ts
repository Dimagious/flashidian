import { type App, Modal, Setting } from "obsidian";
import { strings } from "../i18n";

export interface ImportCounts {
    ready: number;
    existing: number;
    unreadable: number;
}

/** What an import of Spaced Repetition history would do, and the one button that does it. */
export class ImportModal extends Modal {
    constructor(
        app: App,
        private readonly counts: ImportCounts,
        private readonly onConfirm: () => Promise<void>,
    ) {
        super(app);
    }

    onOpen(): void {
        const t = strings();
        this.modalEl.addClass("flashy-import-modal");
        this.setTitle(t.importTitle);
        const el = this.contentEl;
        el.createEl("p", { cls: "flashy-import-found", text: t.importFound(this.counts.ready, this.counts.existing, this.counts.unreadable) });
        el.createEl("p", { cls: "flashy-import-warn", text: t.importWarn });
        new Setting(el)
            .addButton((b) => b.setButtonText(t.importCancel).onClick(() => this.close()))
            .addButton((b) =>
                b
                    .setButtonText(t.importConfirm)
                    .setCta()
                    .onClick(() => {
                        b.setDisabled(true);
                        void this.onConfirm().finally(() => this.close());
                    }),
            );
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
