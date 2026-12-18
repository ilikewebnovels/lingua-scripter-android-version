import JSZip from 'jszip';

function stripHtml(html: string): string {
    if (!html) return '';

    // Remove script and style elements
    let text = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
    text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');

    // Replace block elements with newlines
    text = text.replace(/<\/(p|div|h[1-6]|li|tr|br)[^>]*>/gi, '\n');
    text = text.replace(/<br\s*\/?>/gi, '\n');

    // Remove all remaining tags
    text = text.replace(/<[^>]+>/g, '');

    // Decode common HTML entities
    text = text.replace(/&nbsp;/g, ' ');
    text = text.replace(/&amp;/g, '&');
    text = text.replace(/&lt;/g, '<');
    text = text.replace(/&gt;/g, '>');
    text = text.replace(/&quot;/g, '"');
    text = text.replace(/&#39;/g, "'");
    text = text.replace(/&apos;/g, "'");

    // Clean up excessive whitespace
    text = text.replace(/\r\n/g, '\n');
    text = text.replace(/\n{3,}/g, '\n\n');
    text = text.trim();

    return text;
}

/**
 * Parse EPUB file into chapters (client-side)
 */
export async function parseEpub(arrayBuffer: ArrayBuffer): Promise<{ title: string; originalText: string; translatedText: string }[]> {
    const chapters: { title: string; originalText: string; translatedText: string }[] = [];

    const zip = await JSZip.loadAsync(arrayBuffer);

    // Find the content.opf file (package file)
    let opfPath: string | null = null;
    let opfContent: string | null = null;

    // First, check META-INF/container.xml for the OPF location
    const containerFile = zip.file('META-INF/container.xml');
    if (containerFile) {
        const containerXml = await containerFile.async('text');
        const rootfileMatch = containerXml.match(/full-path="([^"]+\.opf)"/i);
        if (rootfileMatch) {
            opfPath = rootfileMatch[1];
        }
    }

    // If not found, search for .opf files
    if (!opfPath) {
        for (const path of Object.keys(zip.files)) {
            if (path.endsWith('.opf')) {
                opfPath = path;
                break;
            }
        }
    }

    if (opfPath) {
        const opfFile = zip.file(opfPath);
        if (opfFile) {
            opfContent = await opfFile.async('text');
        }
    }

    // Get the base directory of the OPF file
    const opfDir = opfPath ? opfPath.substring(0, opfPath.lastIndexOf('/') + 1) : '';

    // Extract spine order from OPF
    const spineItems: string[] = [];
    if (opfContent) {
        // Get manifest items
        const manifestItems: Record<string, string> = {};
        const manifestRegex = /<item[^>]+id="([^"]+)"[^>]+href="([^"]+)"[^>]*>/gi;
        let match;
        while ((match = manifestRegex.exec(opfContent)) !== null) {
            manifestItems[match[1]] = match[2];
        }

        // Also try alternate order (href before id)
        const manifestRegex2 = /<item[^>]+href="([^"]+)"[^>]+id="([^"]+)"[^>]*>/gi;
        while ((match = manifestRegex2.exec(opfContent)) !== null) {
            manifestItems[match[2]] = match[1];
        }

        // Get spine order
        const spineRegex = /<itemref[^>]+idref="([^"]+)"[^>]*>/gi;
        while ((match = spineRegex.exec(opfContent)) !== null) {
            if (manifestItems[match[1]]) {
                spineItems.push(manifestItems[match[1]]);
            }
        }
    }

    // Process files in spine order, or all xhtml/html files if no spine
    const filesToProcess = spineItems.length > 0
        ? spineItems.map(href => opfDir + href)
        : Object.keys(zip.files).filter(path =>
            path.match(/\.(xhtml|html|htm)$/i) &&
            !path.includes('toc') &&
            !path.includes('nav')
        ).sort();

    let chapterNumber = 1;

    for (const filePath of filesToProcess) {
        const file = zip.file(filePath);
        if (!file) continue;

        const content = await file.async('text');
        const text = stripHtml(content);

        // Skip empty or very short content (likely nav/toc pages)
        if (text.length < 100) continue;

        // Try to extract title from content
        let title = `Chapter ${chapterNumber}`;

        // Look for h1, h2, or title tags
        const titleMatch = content.match(/<(h1|h2|title)[^>]*>([^<]+)<\/(h1|h2|title)>/i);
        if (titleMatch && titleMatch[2].trim()) {
            title = titleMatch[2].trim();
        }

        chapters.push({
            title,
            originalText: text,
            translatedText: ''
        });

        chapterNumber++;
    }

    return chapters;
}

/**
 * Parse TXT file into chapters (client-side).
 *
 * The previous patterns required a leading `\n` and a trailing `\n` and only
 * matched `Chapter <digits>` / `第<digits>章`. Real-world TXTs routinely fail
 * those constraints (heading on first line, CRLF endings, "Chapter One",
 * "Ch. 1", roman numerals, Chinese numerals, etc.) so we'd silently fall back
 * to "single chapter" — see the regression where every imported file landed as
 * one giant blob.
 */
export async function parseTxt(text: string): Promise<{ title: string; originalText: string; translatedText: string }[]> {
    const chapters: { title: string; originalText: string; translatedText: string }[] = [];

    // Normalise CRLF / lone CR to LF so anchors and `[^\n]` behave predictably.
    text = text.replace(/\r\n?/g, '\n');

    // Each pattern anchors on start-of-string OR a preceding newline so the
    // very first line of the file is eligible. The capture group is the
    // heading text alone — we recompute its absolute index below to skip the
    // consumed `\n`.
    const wordNum = '(?:One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|Eleven|Twelve|Thirteen|Fourteen|Fifteen|Sixteen|Seventeen|Eighteen|Nineteen|Twenty)';
    const enNum = `(?:\\d+|[IVXLCDM]+|${wordNum})`;
    const chapterPatterns = [
        // English: Chapter / CHAPTER / Ch / Ch. + digits|roman|word
        new RegExp(`(?:^|\\n)[ \\t]*((?:Chapter|Ch\\.?)\\s+${enNum}\\b[^\\n]*)`, 'gi'),
        // Part / Section / Volume / Book / Episode
        new RegExp(`(?:^|\\n)[ \\t]*((?:Part|Section|Volume|Book|Episode)\\s+${enNum}\\b[^\\n]*)`, 'gi'),
        // Chinese: 第N章/节/卷/回 with Han or Arabic numerals (incl. full-width)
        /(?:^|\n)[ \t]*(第[一二三四五六七八九十百千万零〇两0-9０-９]+[章节節卷回篇][^\n]*)/g,
    ];

    let splitPoints: { index: number; title: string }[] = [];

    for (const pattern of chapterPatterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
            // match.index points at the `\n` (or 0); the heading itself begins
            // wherever match[1] sits inside match[0].
            const headingStart = match.index + match[0].indexOf(match[1]);
            splitPoints.push({
                index: headingStart,
                title: match[1].trim()
            });
        }
    }

    // Dedupe by index — multiple patterns can match the same line.
    const seen = new Set<number>();
    splitPoints = splitPoints
        .filter(p => (seen.has(p.index) ? false : (seen.add(p.index), true)))
        .sort((a, b) => a.index - b.index);

    if (splitPoints.length > 0) {
        for (let i = 0; i < splitPoints.length; i++) {
            const start = splitPoints[i].index;
            const end = i < splitPoints.length - 1 ? splitPoints[i + 1].index : text.length;
            const chapterText = text.substring(start, end).trim();

            if (chapterText.length > 0) {
                chapters.push({
                    title: splitPoints[i].title,
                    originalText: chapterText,
                    translatedText: ''
                });
            }
        }

        // If there's substantial content before the first heading, keep it as a Prologue.
        if (splitPoints[0].index > 0) {
            const prologueText = text.substring(0, splitPoints[0].index).trim();
            if (prologueText.length > 0) {
                chapters.unshift({
                    title: 'Prologue',
                    originalText: prologueText,
                    translatedText: ''
                });
            }
        }
    } else {
        // No chapter markers found - import as single chapter
        chapters.push({
            title: 'Imported Text Content',
            originalText: text.trim(),
            translatedText: ''
        });
    }

    return chapters;
}
