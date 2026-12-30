import { App, Notice, Setting, TFile, ToggleComponent, stringifyYaml } from 'obsidian';
import { BibliographyModal } from './bibliography-modal';
import { BibliographyPluginSettings } from '../../types/settings';
import { Citation, Contributor, AttachmentData, AttachmentType } from '../../types/citation';
import { CitekeyGenerator } from '../../utils/citekey-generator';
import { TemplateEngine } from '../../utils/template-engine';
import {
    CSL_NAME_FIELDS,
    CSL_NUMBER_FIELDS,
    CSL_DATE_FIELDS
} from '../../utils/csl-variables';
import { DateParser } from '../../utils/date-parser';
import { NameParser } from '../../utils/name-parser';
import { organizeFrontmatter } from '../../utils/frontmatter-organization';
import { CitoidService } from '../../services/api/citoid';
import { NoteCreationService, CitationService, TemplateVariableBuilderService } from '../../services';

export class EditBibliographyModal extends BibliographyModal {
    private fileToEdit: TFile;
    private parsedFrontmatter: any;
    
    // Regeneration options
    private regenerateCitekeyOnSave: boolean;
    private regenerateBodyOnSave: boolean;
    
    // Toggle controls
    private regenerateCitekeyToggle: ToggleComponent;
    private regenerateBodyToggle: ToggleComponent;

    constructor(
        app: App,
        settings: BibliographyPluginSettings,
        citoidService: CitoidService,
        citationService: CitationService,
        noteCreationService: NoteCreationService,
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
        const optionsDesc = optionsContainer.createEl('p', {
            cls: 'setting-item-description',
            text: 'Choose which parts of the note should be updated when saving changes:'
        });
        
        // Citekey regeneration toggle
        new Setting(optionsContainer)
            .setName('Regenerate citekey')
            .setDesc('Generate a new citekey based on current data (may rename the file)')
            .addToggle(toggle => {
                this.regenerateCitekeyToggle = toggle;
                toggle.setValue(this.regenerateCitekeyOnSave)
                    .onChange(value => {
                        this.regenerateCitekeyOnSave = value;
                    });
            });

        // Note body regeneration toggle with warning
        const bodyRegenerationSetting = new Setting(optionsContainer)
            .setName('Regenerate note body')
            .setDesc('Replace the entire note body with the header template')
            .addToggle(toggle => {
                this.regenerateBodyToggle = toggle;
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
        const cslData: any = {};
        const contributors: { [role: string]: any[] } = {};
        
        // Process each frontmatter field
        for (const [key, value] of Object.entries(frontmatter)) {
            // Skip non-CSL fields and internal Obsidian fields
            if (key.startsWith('cssclass') || key === 'tags' || key === 'aliases') {
                continue;
            }
            
            // Check if it's a name field (author, editor, etc.)
            if (CSL_NAME_FIELDS.includes(key) && Array.isArray(value)) {
                contributors[key] = value;
            } else {
                // Only primary form-backed fields are used when the modal is populated.
                cslData[key] = value;
            }
        }
        
        // Convert contributors to the format expected by populateFormFromCitoid
        for (const [role, names] of Object.entries(contributors)) {
            cslData[role] = names;
        }
        
        // Populate attachments
        if (frontmatter.attachment || frontmatter.pdflink) {
            const attachments = frontmatter.attachment || frontmatter.pdflink;
            if (Array.isArray(attachments)) {
                // Filter to ensure only valid string paths are processed
                const validPaths = attachments.filter(path =>
                    typeof path === 'string' && path.trim().length > 0
                );
                validPaths.forEach(path => {
                    // Strip Obsidian wikilink formatting if present (e.g., "[[path|PDF]]" -> "path")
                    const rawPath = this.extractRawPathFromWikilink(path);
                    this.attachmentData.push({
                        type: AttachmentType.LINK,
                        path: rawPath
                    });
                });
            } else if (typeof attachments === 'string' && attachments.trim().length > 0) {
                // Strip Obsidian wikilink formatting if present
                const rawPath = this.extractRawPathFromWikilink(attachments);
                this.attachmentData.push({
                    type: AttachmentType.LINK,
                    path: rawPath
                });
            }
        }
        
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
        this.populateFormFromCitoid(cslData, true);
        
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
            // Get updated modal data
            const updatedModalData = {
                citation: this.getFormValues(),
                contributors: this.contributors,
                additionalFields: [],
                attachmentData: this.attachmentData,
                relatedNotePaths: this.relatedNotePaths
            };

            // Read current file content
            const originalFileContent = await this.app.vault.read(this.fileToEdit);
            
            // Get existing frontmatter
            const existingFrontmatter = this.parsedFrontmatter || {};
            
            // Get current citekey
            const currentCitekey = existingFrontmatter.id || existingFrontmatter.citekey;
            let newCitekey: string;

            // Generate new citekey if requested, otherwise use the form value
            if (this.regenerateCitekeyOnSave) {
                newCitekey = CitekeyGenerator.generate(updatedModalData.citation, this.settings.citekeyOptions);
                updatedModalData.citation.id = newCitekey;
            } else {
                // Use the citekey from the form (may have been manually edited)
                newCitekey = updatedModalData.citation.id || currentCitekey;
            }
            
            // Start with existing frontmatter to preserve non-CSL fields
            const finalFrontmatterOutput: any = { ...existingFrontmatter };
            
            // Merge CSL data from modal
            for (const [key, value] of Object.entries(updatedModalData.citation)) {
                if (key === 'issued') {
                    continue;
                }
                if (value !== undefined && value !== '') {
                    finalFrontmatterOutput[key] = value;
                }
            }

            const issuedString = DateParser.toStorageString(
                updatedModalData.citation.issued ?? DateParser.fromFields(
                    updatedModalData.citation.year?.toString() ?? '',
                    updatedModalData.citation.month?.toString(),
                    updatedModalData.citation.day?.toString()
                )
            );

            if (issuedString) {
                finalFrontmatterOutput.issued = issuedString;
            } else {
                delete finalFrontmatterOutput.issued;
            }
            
            // Merge contributors
            const contributorsByRole: { [role: string]: any[] } = {};
            updatedModalData.contributors.forEach(contributor => {
                if (!contributorsByRole[contributor.role]) {
                    contributorsByRole[contributor.role] = [];
                }
                
                const nameData: any = {};
                if (contributor.family) nameData.family = contributor.family;
                if (contributor.given) nameData.given = contributor.given;
                if (contributor.literal) nameData.literal = contributor.literal;
                
                if (Object.keys(nameData).length > 0) {
                    contributorsByRole[contributor.role].push(nameData);
                }
            });
            
            // Update frontmatter with contributors
            for (const [role, names] of Object.entries(contributorsByRole)) {
                if (role === 'author') {
                    finalFrontmatterOutput.author = names;
                } else {
                    const storedNames = NameParser.toStorageStrings(names);
                    if (storedNames.length > 0) {
                        finalFrontmatterOutput[role] = storedNames;
                    } else {
                        delete finalFrontmatterOutput[role];
                    }
                }
            }

            // Clear any old contributor fields that are now empty
            CSL_NAME_FIELDS.forEach(field => {
                if (!contributorsByRole[field] && finalFrontmatterOutput[field]) {
                    delete finalFrontmatterOutput[field];
                }
            });
            
            // Update attachment links
            if (updatedModalData.attachmentData.length > 0) {
                const attachmentPaths = updatedModalData.attachmentData.map(a => a.path).filter((p): p is string => p !== undefined);
                // Format attachment paths as Obsidian wikilinks (same logic as TemplateVariableBuilderService)
                const formattedAttachments = attachmentPaths.map(path => {
                    if (path.endsWith('.pdf')) {
                        return `[[${path}|PDF]]`;
                    } else if (path.endsWith('.epub')) {
                        return `[[${path}|EPUB]]`;
                    } else {
                        const extension = path.split('.').pop()?.toUpperCase() || 'FILE';
                        return `[[${path}|${extension}]]`;
                    }
                });
                finalFrontmatterOutput.attachment = formattedAttachments;
            } else {
                delete finalFrontmatterOutput.attachment;
                delete finalFrontmatterOutput.pdflink;
            }
            
            // Update related note links
            if (updatedModalData.relatedNotePaths.length > 0) {
                finalFrontmatterOutput.related = updatedModalData.relatedNotePaths;
            } else {
                delete finalFrontmatterOutput.related;
                delete finalFrontmatterOutput.links;
            }

            const organizedFrontmatter = organizeFrontmatter(
                finalFrontmatterOutput,
                this.settings.frontmatterFieldOrder
            );

            // Convert frontmatter to YAML string
            const newFrontmatterString = stringifyYaml(organizedFrontmatter);
            
            // Determine note body
            let newBody: string;
            if (this.regenerateBodyOnSave) {
                // Regenerate body from template
                const templateVariableBuilder = new TemplateVariableBuilderService();
                const templateVariables = templateVariableBuilder.buildVariables(
                    organizedFrontmatter as Citation,
                    updatedModalData.contributors,
                    updatedModalData.attachmentData.map(a => a.path).filter((p): p is string => p !== undefined),
                    updatedModalData.relatedNotePaths
                );
                newBody = TemplateEngine.render(this.settings.headerTemplate, templateVariables);
            } else {
                // Extract existing body
                const frontmatterRegex = /^---\n[\s\S]*?\n---\n*/;
                const match = originalFileContent.match(frontmatterRegex);
                if (match) {
                    newBody = originalFileContent.substring(match[0].length);
                } else {
                    newBody = originalFileContent;
                }
            }
            
            // Combine new frontmatter and body
            const newFullContent = `---\n${newFrontmatterString.trim()}\n---\n\n${newBody.trim()}`;
            
            // Update the file
            await this.app.vault.modify(this.fileToEdit, newFullContent);
            
            // Handle file renaming if citekey changed
            if (newCitekey !== currentCitekey && this.settings.editRenameFileOnCitekeyChange) {
                const newFileName = await this.generateFileName(organizedFrontmatter);
                const newPath = this.fileToEdit.parent?.path 
                    ? `${this.fileToEdit.parent.path}/${newFileName}.md`
                    : `${newFileName}.md`;
                
                if (newPath !== this.fileToEdit.path) {
                    await this.app.fileManager.renameFile(this.fileToEdit, newPath);
                }
            }
            
            new Notice('Literature note updated successfully');
            this.close();
            
        } catch (error) {
            console.error('Error updating literature note:', error);
            new Notice(`Failed to update note: ${error.message}`);
        }
    }
    
    /**
     * Generate filename from frontmatter data
     */
    private async generateFileName(frontmatter: any): Promise<string> {
        const templateVariableBuilder = new TemplateVariableBuilderService();
        const templateVariables = templateVariableBuilder.buildVariables(
            frontmatter,
            this.contributors,
            this.attachmentData.map(a => a.path).filter((p): p is string => p !== undefined),
            this.relatedNotePaths
        );

        let filename = TemplateEngine.render(this.settings.filenameTemplate, templateVariables);

        // Sanitize filename
        filename = filename.replace(/[\\/:*?"<>|]/g, '-');

        return filename;
    }

    /**
     * Extract raw path from Obsidian wikilink format
     * e.g., "[[path/to/file.pdf|PDF]]" -> "path/to/file.pdf"
     * If the input is not a wikilink, returns it unchanged.
     */
    private extractRawPathFromWikilink(input: string): string {
        // Match [[path|alias]] or [[path]] format
        const wikiLinkMatch = input.match(/^\[\[([^\]|]+)(?:\|[^\]]+)?\]\]$/);
        if (wikiLinkMatch) {
            return wikiLinkMatch[1];
        }
        return input;
    }
}
