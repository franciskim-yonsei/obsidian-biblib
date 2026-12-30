import { App } from 'obsidian';
import { NoteCreationService } from '../note-creation-service';
import { NoteContentBuilderService } from '../note-content-builder-service';
import { ReferenceParserService } from '../reference-parser-service';
import { AttachmentManagerService } from '../attachment-manager-service';
import { CitationService } from '../citation-service';
import { DEFAULT_SETTINGS } from '../../types/settings';

it('reports malformed CSL-JSON entries and continues without creating placeholder notes', async () => {
    const app = {
        vault: { getAbstractFileByPath: () => null, create: jest.fn() },
    } as unknown as App;
    const referenceParser = new ReferenceParserService(new CitationService());
    const contentBuilder = { buildNoteContent: jest.fn().mockResolvedValue('# Valid note') };
    const service = new NoteCreationService(app, DEFAULT_SETTINGS, referenceParser,
        contentBuilder as unknown as NoteContentBuilderService,
        new AttachmentManagerService(app, DEFAULT_SETTINGS));
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        const result = await service.bulkImportFromString(JSON.stringify([
            null, [], { id: 'good', title: 'Good', type: 'article-journal' },
        ]), 'json', 'test.json', {
            attachmentHandling: 'none', annoteToBody: false, citekeyPreference: 'imported', conflictResolution: 'skip',
        });
        expect(result).toMatchObject({ created: 1, skipped: 0 });
        expect(result.errors).toHaveLength(2);
        expect(app.vault.create).toHaveBeenCalledTimes(1);
        expect(app.vault.create).toHaveBeenCalledWith('@good.md', '# Valid note');
    } finally {
        log.mockRestore();
    }
});
