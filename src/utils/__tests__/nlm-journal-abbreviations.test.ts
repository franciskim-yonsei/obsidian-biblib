import { lookupNlmJournalAbbreviation, normalizeJournalLookupKey, populateJournalAbbreviation } from '../nlm-journal-abbreviations';

describe('NLM journal abbreviation lookup', () => {
    it('normalizes punctuation and leading articles', () => {
        expect(normalizeJournalLookupKey('The Journal of Neuroscience')).toBe('journal of neuroscience');
        expect(normalizeJournalLookupKey('J. Neurosci.')).toBe('j neurosci');
    });

    it('finds NLM abbreviations by full journal title', () => {
        expect(lookupNlmJournalAbbreviation('Journal of Neuroscience')).toBe('J Neurosci');
        expect(lookupNlmJournalAbbreviation('Nature Communications')).toBe('Nat Commun');
    });

    it('matches title variants with subtitles or parentheticals', () => {
        expect(lookupNlmJournalAbbreviation('The Journal of Neuroscience')).toBe('J Neurosci');
        expect(lookupNlmJournalAbbreviation('Development')).toBe('Development');
    });

    it('finds NLM abbreviations by ISSN', () => {
        expect(lookupNlmJournalAbbreviation(undefined, '0270-6474')).toBe('J Neurosci');
        expect(lookupNlmJournalAbbreviation(undefined, '20411723')).toBe('Nat Commun');
    });

    it('recognizes already abbreviated dotted inputs', () => {
        expect(lookupNlmJournalAbbreviation('J. Neurosci.')).toBe('J Neurosci');
    });

    it('recognizes the publisher title and shorthand for PNAS, even without an ISSN', () => {
        expect(lookupNlmJournalAbbreviation('Proceedings of the National Academy of Sciences')).toBe('Proc Natl Acad Sci U S A');
        expect(lookupNlmJournalAbbreviation('PNAS')).toBe('Proc Natl Acad Sci U S A');
    });

    it('returns nothing for a title that is not in the index', () => {
        expect(lookupNlmJournalAbbreviation('constructor')).toBeUndefined();
    });

    it('uses ISSN first and preserves unmatched provider abbreviations', () => {
        const indexed = { type: 'article-journal', 'container-title': 'Nature', ISSN: ['0000-0000', '20411723'] };
        const unindexed = { type: 'article-journal', 'container-title-short': 'Obsc. J.' };
        populateJournalAbbreviation(indexed);
        populateJournalAbbreviation(unindexed);
        expect(indexed).toHaveProperty('container-title-short', 'Nat Commun');
        expect(unindexed).toHaveProperty('container-title-short', 'Obsc. J.');
    });

    it('does not abbreviate a non-journal container even when its name matches', () => {
        const chapter = { type: 'chapter', 'container-title': 'Development' };
        populateJournalAbbreviation(chapter);
        expect(chapter).not.toHaveProperty('container-title-short');
    });
});
