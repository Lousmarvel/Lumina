import { extractText } from 'unpdf';

export interface ExtractedDocument {
  pages: { pageNumber: number; text: string }[];
  wordCount: number;
}

export async function extractDocumentPages(buffer: Buffer, mimeType: string): Promise<ExtractedDocument> {
  if (mimeType === 'application/pdf') {
    const uint8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const result = await extractText(uint8, { mergePages: false });
    const rawPages = Array.isArray(result.text) ? result.text : [String(result.text || '')];
    const pages = rawPages.map((txt, idx) => ({
      pageNumber: idx + 1,
      text: normalizeWhitespace(String(txt || '')),
    }));
    const nonEmptyPages = pages.length > 0 ? pages : [{ pageNumber: 1, text: '' }];
    const wordCount = nonEmptyPages.reduce(
      (sum, p) => sum + (p.text ? p.text.split(/\s+/).filter(Boolean).length : 0),
      0
    );
    return { pages: nonEmptyPages, wordCount };
  }

  // Plain text, Markdown, or CSV: chunk cleanly into ~550-word virtual pages for consistent citations
  const raw = buffer.toString('utf8');
  const normalized = normalizeWhitespace(raw);
  const words = normalized ? normalized.split(/\s+/) : [];
  const wordsPerPage = 550;
  const pages: { pageNumber: number; text: string }[] = [];

  if (words.length === 0) {
    pages.push({ pageNumber: 1, text: '' });
  } else {
    for (let i = 0; i < words.length; i += wordsPerPage) {
      pages.push({
        pageNumber: pages.length + 1,
        text: words.slice(i, i + wordsPerPage).join(' '),
      });
    }
  }

  return { pages, wordCount: words.length };
}

function normalizeWhitespace(input: string): string {
  return input
    .replace(/\r\n/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'her', 'was',
  'one', 'our', 'out', 'day', 'get', 'has', 'him', 'his', 'how', 'man', 'new',
  'now', 'old', 'see', 'two', 'who', 'did', 'its', 'let', 'put', 'say', 'she',
  'too', 'use', 'with', 'from', 'that', 'this', 'have', 'what', 'when', 'where',
  'which', 'their', 'there', 'about', 'would', 'could', 'should', 'explain',
  'describe', 'tell', 'mean', 'does', 'into', 'than', 'then', 'them', 'these',
  'those', 'some', 'more', 'very', 'just', 'like', 'also', 'between', 'page',
]);

/**
 * Selects the most relevant document pages for a user query so long academic
 * documents fit cleanly within the model context window while preserving exact
 * page-number citations.
 */
export function selectRelevantPages(
  pages: { page_number: number; content: string }[],
  query: string,
  maxChars = 32000
): { excerpt: string; candidatePages: number[] } {
  if (pages.length === 0) {
    return { excerpt: '', candidatePages: [] };
  }

  const totalChars = pages.reduce((sum, p) => sum + p.content.length, 0);
  if (totalChars <= maxChars) {
    const excerpt = pages
      .map((p) => `[Page ${p.page_number}]\n${p.content}`)
      .join('\n\n');
    return { excerpt, candidatePages: pages.map((p) => p.page_number) };
  }

  const terms = (query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));

  // Explicit page number request boost (e.g., "page 12" or "p.12")
  const explicitPages = new Set<number>();
  for (const m of (query || '').matchAll(/\b(?:page|p\.?)\s*(\d{1,4})\b/gi)) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n >= 1) explicitPages.add(n);
  }

  const scored = pages.map((p) => {
    const lower = p.content.toLowerCase();
    let score = 0;
    if (explicitPages.has(p.page_number)) score += 100;
    if (p.page_number === 1) score += 4;
    if (p.page_number === 2) score += 2;
    for (const t of terms) {
      const idx = lower.indexOf(t);
      if (idx !== -1) {
        score += 5;
        let count = 0;
        let pos = idx;
        while (pos !== -1 && count < 8) {
          count++;
          pos = lower.indexOf(t, pos + t.length);
        }
        score += count;
      }
    }
    return { page: p, score };
  });

  scored.sort((a, b) => b.score - a.score || a.page.page_number - b.page.page_number);

  const selected: { page_number: number; content: string }[] = [];
  let used = 0;
  for (const item of scored) {
    if (item.page.content.length === 0) continue;
    const chunk = item.page.content.slice(0, 6000);
    if (used + chunk.length > maxChars && selected.length > 0) continue;
    selected.push({ page_number: item.page.page_number, content: chunk });
    used += chunk.length;
    if (used >= maxChars) break;
  }

  selected.sort((a, b) => a.page_number - b.page_number);
  const excerpt = selected
    .map((p) => `[Page ${p.page_number}]\n${p.content}`)
    .join('\n\n');
  return {
    excerpt,
    candidatePages: selected.map((p) => p.page_number),
  };
}

export function buildDocumentOverviewExcerpt(
  pages: { pageNumber: number; text: string }[],
  maxChars = 42000
): string {
  const totalChars = pages.reduce((sum, p) => sum + p.text.length, 0);
  if (totalChars <= maxChars) {
    return pages.map((p) => `[Page ${p.pageNumber}]\n${p.text}`).join('\n\n');
  }
  // Sample evenly across the document so chapters & concepts represent the full length
  const sampleCount = Math.min(pages.length, 24);
  const chosenIndices = new Set<number>([0, 1, pages.length - 1]);
  for (let i = 0; i < sampleCount; i++) {
    const idx = Math.floor((i / Math.max(1, sampleCount - 1)) * (pages.length - 1));
    chosenIndices.add(idx);
  }
  const perPage = Math.max(900, Math.floor(maxChars / chosenIndices.size));
  return Array.from(chosenIndices)
    .sort((a, b) => a - b)
    .map((idx) => {
      const p = pages[idx];
      return `[Page ${p.pageNumber}]\n${p.text.slice(0, perPage)}`;
    })
    .join('\n\n');
}
