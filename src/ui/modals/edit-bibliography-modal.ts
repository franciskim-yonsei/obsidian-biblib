import { App, Notice, Setting, TFile, getFrontMatterInfo, parseYaml, stringifyYaml } from 'obsidian';
import { BibliographyModal } from './bibliography-modal';
import { BibliographyPluginSettings } from '../../types/settings';
import { Citation, AttachmentType } from '../../types/citation';
import { CitekeyGenerator } from '../../utils/citekey-generator';
import { TemplateEngine } from '../../utils/template-engine';
import { CSL_NAME_FIELDS } from '../../utils/csl-variables';
import { DateParser } from '../../utils/date-parser';
import { NameParser } from '../../utils/name-parser';
import { organizeFrontmatter } from '../../utils/frontmatter-organization';
import { CitoidService } from '../../services/api/citoid';
import { NoteCreationService, CitationService, TemplateVariableBuilderService } from '../../services';
import { AttachmentManagerService } from '../../services/attachment-manager-service';
import { formatAttachmentLink, parseAttachmentLink } from '../../utils/attachment-links';

export class EditBibliographyModal extends BibliographyModal {
    protected override submitLabel = 'Save changes';
    private fileToEdit: TFile;
    private parsedFrontmatter: any;
    
    // Regeneration options
    private regenerateCitekeyOnSave: boolean;
    private regenerateBodyOnSave: boolean;


    constructor(
        app: App,
        settings: BibliographyPluginSettings,
        citoidService: CitoidService,
        citationService: CitationService,
        noteCreationService: NoteCreationService,
        private attachmentManager: AttachmentManagerService,
        fileToEdit: TFile
    ) {
        super(app, settings, citoidService, citationService, noteCreationService, false); // false = not opened via command
        this.fileToEdit = fileToEdit;

        // Initialize with settings defaults
        this.regenerateCitekeyOnSave = settings.editRegenerateCitekeyDefault;
        this.regenerateBodyOnSave = settings.editRegenerateBodyDefault;
    }

    onOpen() {
        // Get frontmatter
        const cache = this.app.metadataCache.getCache(this.fileToEdit.path);
        this.parsedFrontmatter = cache?.frontmatter;
        
        if (!this.parsedFrontmatter) {
            new Notice('No frontmatter found in the selected file');
            this.close();
            return;
        }

        // Call parent onOpen to create the form
        super.onOpen();
        
        // Change modal title
        const titleEl = this.contentEl.querySelector('h2');
        if (titleEl) {
            titleEl.textContent = 'Edit literature note';
        }
        
        // Add regeneration options before submit buttons
        this.addRegenerationOptions();
        
        // Populate form with existing data
        this.populateFormFromCSLFrontmatter(this.parsedFrontmatter);
    }

    /**
     * Add regeneration option toggles to the modal
     */
    private addRegenerationOptions(): void {
        // Find the button container (it's the last element before closing)
        const buttonContainers = this.contentEl.querySelectorAll('.bibliography-form-buttons');
        const buttonContainer = buttonContainers[buttonContainers.length - 1];
        
        if (!buttonContainer || !buttonContainer.parentElement) return;
        
        // Create options container before the buttons
        const optionsContainer = buttonContainer.parentElement.createDiv({ 
            cls: 'edit-options-container' 
        });
        buttonContainer.parentElement.insertBefore(optionsContainer, buttonContainer);
        
        optionsContainer.createEl('h4', { text: 'Update options' });
        
        // Create a description for the section
        optionsContainer.createEl('p', {
            cls: 'setting-item-description',
            text: 'Choose which parts of the note should be updated when saving changes:'
        });
        
        // Citekey regeneration toggle
        new Setting(optionsContainer)
            .setName('Regenerate citekey')
            .setDesc('Generate a new citekey based on current data (may rename the file)')
            .addToggle(toggle => {
                toggle.setValue(this.regenerateCitekeyOnSave)
                    .onChange(value => {
                        this.regenerateCitekeyOnSave = value;
                    });
            });

        // Note body regeneration toggle with warning
        new Setting(optionsContainer)
            .setName('Regenerate note body')
            .setDesc('Replace the entire note body with the header template')
            .addToggle(toggle => {
                toggle.setValue(this.regenerateBodyOnSave)
                    .onChange(value => {
                        this.regenerateBodyOnSave = value;
                        this.updateBodyWarningVisibility(value, warningEl);
                    });
            });

        // Warning for body regeneration
        const warningEl = optionsContainer.createDiv({
            cls: 'edit-body-warning',
            attr: { style: this.regenerateBodyOnSave ? 'display: block;' : 'display: none;' }
        });
        
        warningEl.createEl('div', {
            cls: 'callout callout-warning',
        }, (callout) => {
            callout.createEl('div', { cls: 'callout-title', text: '⚠️ Warning' });
            callout.createEl('div', { 
                cls: 'callout-content', 
                text: 'Regenerating the note body will replace all content you\'ve added to this note with the header template. This action cannot be undone.' 
            });
        });
    }

    /**
     * Show/hide body regeneration warning
     */
    private updateBodyWarningVisibility(show: boolean, warningEl: HTMLElement): void {
        warningEl.style.display = show ? 'block' : 'none';
    }

    /**
     * Populate form from CSL frontmatter
     */
    private populateFormFromCSLFrontmatter(frontmatter: any): void {
        // Populate attachments
        const attachments = frontmatter.attachment || frontmatter.pdflink;
        this.attachmentData = (Array.isArray(attachments) ? attachments : [attachments])
            .filter((value): value is string => typeof value === 'string' && !!value.trim())
            .map(value => ({ type: AttachmentType.LINK, ...parseAttachmentLink(value) }));
        
        // Populate related notes
        if (frontmatter.related || frontmatter.links) {
            const related = frontmatter.related || frontmatter.links;
            if (Array.isArray(related)) {
                // Filter to ensure only valid string paths are processed
                this.relatedNotePaths = related.filter(path => 
                    typeof path === 'string' && path.trim().length > 0
                );
            } else if (typeof related === 'string' && related.trim().length > 0) {
                this.relatedNotePaths = [related];
            }
        }
        
        // Use the parent class method to populate the form
        this.populateFormFromCitoid({ ...frontmatter, id: frontmatter.id || frontmatter.citekey }, true);
        
        // Update attachment display
        if (this.attachmentsDisplayEl) {
            this.updateAttachmentsDisplay();
        }
        
        // Update related notes display
        const relatedNotesDisplay = this.contentEl.querySelector('.bibliography-related-notes-display');
        if (relatedNotesDisplay instanceof HTMLElement) {
            this.updateRelatedNotesDisplay(relatedNotesDisplay);
        }
    }

    /**
     * Override handleSubmit to update the existing file
     */
    protected async handleSubmit(citation: Citation): Promise<void> {
        try {
            const currentCitekey = this.parsedFrontmatter.id || this.parsedFrontmatter.citekey;
            if (this.regenerateCitekeyOnSave) {
                citation.id = CitekeyGenerator.generate(citation, this.settings.citekeyOptions);
            }
            const { paths, aliases } = await this.attachmentManager.prepareAttachments(this.attachmentData, citation.id, true);
            const related = this.relatedNotePaths.map(path => path.startsWith('[[') ? path : `[[${path}]]`);
            const shouldRename = citation.id !== currentCitekey && this.settings.editRenameFileOnCitekeyChange;
            let renameTo: string | undefined;

            // Use the current file, not the frontmatter snapshot from when the form opened.
            // Write only the YAML block unless the user explicitly asked to regenerate the body.
            await this.app.vault.process(this.fileToEdit, content => {
                const info = getFrontMatterInfo(content);
                if (!info.exists) throw new Error('The note no longer has a frontmatter block.');
                const frontmatter = this.applyFormValues(parseYaml(info.frontmatter) || {}, citation);
                if (paths.length) frontmatter.attachment = paths.map((path, index) => formatAttachmentLink(path, aliases[index]));
                else delete frontmatter.attachment;
                delete frontmatter.pdflink;
                if (related.length) frontmatter.related = related;
                else delete frontmatter.related;
                delete frontmatter.links;

                const ordered = organizeFrontmatter(frontmatter, this.settings.frontmatterFieldOrder);
                const variables = new TemplateVariableBuilderService().buildVariables(
                    ordered as unknown as Citation, this.contributors, paths, related, aliases
                );
                if (shouldRename) {
                    const name = TemplateEngine.render(this.settings.filenameTemplate, variables).replace(/[\\/:*?"<>|]/g, '-').trim();
                    if (!name || name === '.' || name === '..') throw new Error('The filename template produced an invalid name.');
                    const folder = this.fileToEdit.parent?.path;
                    const path = folder && folder !== '/' ? `${folder}/${name}.md` : `${name}.md`;
                    if (path !== this.fileToEdit.path) {
                        if (this.app.vault.getAbstractFileByPath(path)) throw new Error(`A file already exists at ${path}.`);
                        renameTo = path;
                    }
                }

                const newline = content.slice(0, info.from).endsWith('\r\n') ? '\r\n' : '\n';
                const yaml = stringifyYaml(ordered).trimEnd().replace(/\r?\n/g, newline);
                const revised = content.slice(0, info.from) + yaml + newline + content.slice(info.to);
                if (!this.regenerateBodyOnSave) return revised;

                const bodyStart = getFrontMatterInfo(revised).contentStart;
                return revised.slice(0, bodyStart) + newline + TemplateEngine.render(this.settings.headerTemplate, variables);
            });
            if (renameTo) await this.app.fileManager.renameFile(this.fileToEdit, renameTo);
            new Notice('Literature note updated successfully');
            this.close();
        } catch (error) {
            console.error('Error updating literature note:', error);
            new Notice(`Failed to update note: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    private applyFormValues(frontmatter: Record<string, unknown>, citation: Citation): Record<string, unknown> {
        const { issued, year, month, day, ...fields } = citation;
        for (const [key, value] of Object.entries(fields)) {
            if (value === undefined || value === '') delete frontmatter[key];
            else frontmatter[key] = value;
        }
        const storedDate = DateParser.toStorageString(issued ?? DateParser.fromFields(String(year ?? ''), month?.toString(), day?.toString()));
        if (storedDate) frontmatter.issued = storedDate;
        else delete frontmatter.issued;
        for (const key of ['year', 'month', 'day']) delete frontmatter[key];
        const originalNumber = this.parsedFrontmatter.number || this.parsedFrontmatter.issue || '';
        if (frontmatter.issue !== undefined && String(citation.number ?? '') !== String(originalNumber)) {
            if (citation.number === undefined) delete frontmatter.issue;
            else frontmatter.issue = citation.number;
        }

        for (const role of CSL_NAME_FIELDS) {
            const names = this.contributors.filter(person => person.role === role)
                .map(({ family, given, literal }) => ({ family, given, literal }))
                .filter(person => person.family || person.given || person.literal);
            const original = NameParser.toContributors(this.parsedFrontmatter[role], role);
            const unchanged = names.length === original.length && names.every((name, index) =>
                name.family === original[index].family && name.given === original[index].given && name.literal === original[index].literal
            );
            if (unchanged) continue;
            if (!names.length) delete frontmatter[role];
            else if (role === 'author') frontmatter[role] = names;
            else frontmatter[role] = NameParser.toStorageStrings(names);
        }
        return frontmatter;
    }

}
