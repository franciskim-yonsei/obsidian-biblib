import { App, TFile } from 'obsidian';
import { BibliographyBuilder } from '../bibliography-builder';
import { DEFAULT_SETTINGS } from '../../types/settings';

it('exports the exact frontmatter IDs as BibTeX keys, including punctuation (issue #29)', async () => {
    const keys = ['mycustomkey2023', 'jones-attention-2024', 'smith:2023-ml', 'brown.deep_2022'];
    const notes = keys.map((key, index) => ({
        file: { path: `test-${index}.md` } as TFile,
        frontmatter: {
            id: key,
            'citation-key': 'old-key',
            title: 'A study on machine learning',
            tags: ['literature_note/test'],
            type: 'article-journal',
            author: [{ family: 'Smith', given: 'John' }],
            issued: '2023-06-15',
        },
    }));
    const app = {
        vault: {
            getMarkdownFiles: () => notes.map(note => note.file),
            getAbstractFileByPath: () => null,
            createFolder: jest.fn(),
            create: jest.fn(),
        },
        metadataCache: { getFileCache: (file: TFile) => notes.find(note => note.file === file) },
    };
    await new BibliographyBuilder(app as unknown as App, {
        ...DEFAULT_SETTINGS, bibtexFilePath: 'Export/references.bib',
    }).exportBibTeX();

    expect(app.vault.createFolder).toHaveBeenCalledWith('Export');
    expect(app.vault.create).toHaveBeenCalledTimes(1);
    const [path, output] = app.vault.create.mock.calls[0];
    expect(path).toBe('Export/references.bib');
    for (const key of keys) expect(output).toContain(`@article{${key},`);
    expect(output).not.toContain('@article{old-key,');
});
