import { App, Modal, Notice, Setting } from 'obsidian';
import { AttachmentData, AttachmentType } from '../../types/citation';
import { parseAttachmentUrl } from '../../utils/attachment-links';

/** Collect a URL without relying on browser prompts, which Electron does not support. */
export class DownloadAttachmentModal extends Modal {
    constructor(app: App, private onQueue: (attachment: AttachmentData) => void) {
        super(app);
    }

    onOpen(): void {
        this.setTitle('Download attachment from URL');
        let urlInput!: HTMLInputElement;
        let aliasInput!: HTMLInputElement;

        new Setting(this.contentEl)
            .setName('File URL')
            .setDesc('Use a direct download link. BibLib downloads the file when you save the note.')
            .addText(text => {
                urlInput = text.inputEl;
                urlInput.type = 'url';
                text.setPlaceholder('https://example.org/file.pdf');
            });
        new Setting(this.contentEl)
            .setName('Attachment alias')
            .addText(text => {
                aliasInput = text.inputEl;
                text.setPlaceholder('Optional, e.g. SI');
            });

        const queue = () => {
            try {
                const url = parseAttachmentUrl(urlInput.value);
                this.onQueue({ type: AttachmentType.DOWNLOAD, url: url.href, alias: aliasInput.value.trim() || undefined });
                this.close();
            } catch (error) {
                new Notice(error instanceof Error ? error.message : String(error));
                urlInput.focus();
            }
        };

        new Setting(this.contentEl)
            .addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
            .addButton(button => button.setButtonText('Queue download').setCta().onClick(queue));
        this.scope.register([], 'Enter', event => {
            if (event.target !== urlInput && event.target !== aliasInput) return;
            queue();
            return false;
        });
        urlInput.focus();
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
