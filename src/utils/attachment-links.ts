export function formatAttachmentLink(path: string, alias?: string): string {
    const filename = path.split('/').pop() || '';
    const extension = filename.includes('.') ? filename.split('.').pop()?.toUpperCase() : undefined;
    return `[[${path}|${alias?.trim() || extension || 'FILE'}]]`;
}

export function parseAttachmentLink(value: string): { path: string; alias?: string } {
    const wikilink = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(value.trim());
    return wikilink ? { path: wikilink[1], alias: wikilink[2] } : { path: value.trim() };
}

/** Parse an attachment source without requiring Obsidian or making a request. */
export function parseAttachmentUrl(value: string): URL {
    let url: URL;
    try {
        url = new URL(value.trim());
    } catch {
        throw new Error('Enter a valid HTTP or HTTPS file URL.');
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Enter an HTTP or HTTPS file URL without embedded credentials.');
    }
    return url;
}
