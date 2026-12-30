import { App, TFile, requestUrl } from 'obsidian';
import { AttachmentManagerService } from '../attachment-manager-service';
import { DEFAULT_SETTINGS } from '../../types/settings';
import { AttachmentData, AttachmentType } from '../../types/citation';
import { formatAttachmentLink, parseAttachmentLink } from '../../utils/attachment-links';

jest.mock('obsidian', () => ({
    ...jest.requireActual('obsidian'),
    Notice: jest.fn(() => ({ hide: jest.fn() })),
    requestUrl: jest.fn(),
}));

const request = jest.mocked(requestUrl);
const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer;
const response = (status: number, headers: Record<string, string> = {}, bytes = pdfBytes) => ({
    status, headers, arrayBuffer: bytes, json: {}, text: '',
});
const download = (url = 'https://example.org/download?id=123'): AttachmentData => ({
    type: AttachmentType.DOWNLOAD, url, alias: 'SI',
});

function setup() {
    const files = new Map<string, object>();
    const vault = {
        getAbstractFileByPath: (path: string) => files.get(path),
        createFolder: jest.fn(async (path: string) => { files.set(path, {}); }),
        createBinary: jest.fn(async (path: string) => { files.set(path, Object.create(TFile.prototype)); }),
    };
    const manager = new AttachmentManagerService({ vault } as unknown as App, {
        ...DEFAULT_SETTINGS, attachmentFolderPath: 'Attachments', createAttachmentSubfolder: true,
    });
    return { manager, vault };
}

describe('attachment downloads', () => {
    beforeEach(() => request.mockReset());

    it('uses Content-Disposition for a generic download URL and preserves its alias', async () => {
        const { manager, vault } = setup();
        request.mockResolvedValue(response(200, {
            'Content-Type': 'application/octet-stream', 'Content-Disposition': "attachment; filename*=UTF-8''appendix%20one.PDF",
        }));
        const queue = [download()];
        await expect(manager.prepareAttachments(queue, 'example')).resolves.toEqual({
            paths: ['Attachments/example/example.pdf'], aliases: ['SI'],
        });
        expect(request).toHaveBeenCalledWith({ url: 'https://example.org/download?id=123', throw: false });
        expect(vault.createBinary).toHaveBeenCalledWith('Attachments/example/example.pdf', pdfBytes);
        expect(queue[0]).toMatchObject({ type: AttachmentType.LINK, path: 'Attachments/example/example.pdf' });
    });

    it('keeps a successful download on retry without duplicating files', async () => {
        const { manager, vault } = setup();
        const queue = [download(), download('https://example.org/appendix')];
        const success = response(200, { 'Content-Type': 'application/pdf' });
        request.mockResolvedValueOnce(success).mockResolvedValueOnce(response(403)).mockResolvedValueOnce(success);
        await expect(manager.prepareAttachments(queue, 'example')).rejects.toThrow('HTTP 403');
        expect(queue[1].type).toBe(AttachmentType.DOWNLOAD);
        await expect(manager.prepareAttachments(queue, 'example')).resolves.toEqual({
            paths: ['Attachments/example/example.pdf', 'Attachments/example/example_1.pdf'], aliases: ['SI', 'SI'],
        });
        expect(request).toHaveBeenCalledTimes(3);
        expect(vault.createBinary).toHaveBeenCalledTimes(2);
    });

    it('does not write an HTML login page in place of a requested PDF', async () => {
        const { manager, vault } = setup();
        request.mockResolvedValue(response(200, { 'content-type': 'text/html; charset=UTF-8' }));
        await expect(manager.prepareAttachments([download('https://example.org/file.pdf')], 'test')).rejects.toThrow('web page instead of a file');
        expect(vault.createBinary).not.toHaveBeenCalled();
    });

    it('rejects unsupported URLs before making a request', async () => {
        const { manager } = setup();
        await expect(manager.prepareAttachments([download('file:///private.pdf')], 'test')).rejects.toThrow('HTTP or HTTPS');
        expect(request).not.toHaveBeenCalled();
    });

    it('fails in 30 seconds and ignores a later response', async () => {
        jest.useFakeTimers();
        try {
            const { manager, vault } = setup();
            let complete!: (value: ReturnType<typeof response>) => void;
            const pending = new Promise<ReturnType<typeof response>>(resolve => { complete = resolve; });
            request.mockReturnValue(pending as ReturnType<typeof requestUrl>);
            const failure = expect(manager.prepareAttachments([download()], 'test')).rejects.toThrow('30 seconds');
            await jest.advanceTimersByTimeAsync(30_000);
            await failure;
            complete(response(200, { 'content-type': 'application/pdf' }));
            await jest.runAllTimersAsync();
            expect(vault.createBinary).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });

    it('preserves existing short wikilinks and their aliases on edit', async () => {
        const { manager } = setup();
        const attachment = { type: AttachmentType.LINK, ...parseAttachmentLink('[[appendix.pdf|Supplement]]') };
        const { paths, aliases } = await manager.prepareAttachments([attachment], 'test', true);
        expect(formatAttachmentLink(paths[0], aliases[0])).toBe('[[appendix.pdf|Supplement]]');
    });
});
