// File processing for chat attachments: images, PDF text, ZIP listing/extraction, plain text.
// Uses CDN-loaded JSZip and pdf.js when available (window.JSZip, window.pdfjsLib).

import { toast } from './ui.js';
import { formatError } from './utils.js';

const MAX_IMAGE = 6 * 1024 * 1024;   // 6 MB
const MAX_PDF = 12 * 1024 * 1024;    // 12 MB
const MAX_ZIP = 25 * 1024 * 1024;    // 25 MB
const MAX_TEXT = 2 * 1024 * 1024;    // 2 MB
const MAX_EXTRACT_CHARS = 80_000;    // total text injected into a message

const TEXT_EXT = /\.(txt|md|markdown|json|csv|tsv|log|js|ts|jsx|tsx|css|html|xml|yml|yaml|py|php|java|c|cpp|h|rs|go|sh|sql|env|ini|toml|cfg|conf)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;
const PDF_EXT = /\.pdf$/i;
const ZIP_EXT = /\.zip$/i;

export function classifyFile(file) {
  const name = file.name || '';
  if (IMAGE_EXT.test(name) || (file.type || '').startsWith('image/')) return 'image';
  if (PDF_EXT.test(name) || file.type === 'application/pdf') return 'pdf';
  if (ZIP_EXT.test(name) || file.type === 'application/zip' || file.type === 'application/x-zip-compressed') return 'zip';
  if (TEXT_EXT.test(name) || (file.type || '').startsWith('text/') || file.type === 'application/json') return 'text';
  return 'other';
}

function truncateText(s, max = MAX_EXTRACT_CHARS) {
  s = String(s || '').trim();
  if (s.length <= max) return s;
  return s.slice(0, max) + `\n\n…[truncated, original ${s.length} characters]`;
}

export async function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const dataUrl = r.result;
      const base64 = dataUrl.split(',')[1] || '';
      resolve({ base64, mime: file.type || 'application/octet-stream', dataUrl });
    };
    r.onerror = () => reject(new Error('Could not read file'));
    r.readAsDataURL(file);
  });
}

export async function extractPdfText(file) {
  if (file.size > MAX_PDF) throw new Error(`PDF too large (max ${Math.round(MAX_PDF / 1e6)} MB)`);
  const pdfjs = window.pdfjsLib;
  if (!pdfjs) throw new Error('PDF library not loaded. Check network.');
  if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs';
  }
  const buf = await file.arrayBuffer();
  const doc = await pdfjs.getDocument({ data: buf }).promise;
  const parts = [];
  const maxPages = Math.min(doc.numPages, 40);
  for (let i = 1; i <= maxPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items.map((it) => it.str).join(' ');
    if (text.trim()) parts.push(`--- Page ${i} ---\n${text}`);
  }
  if (doc.numPages > maxPages) parts.push(`\n…[${doc.numPages - maxPages} more pages skipped]`);
  return truncateText(parts.join('\n\n'));
}

export async function listZipEntries(file) {
  if (file.size > MAX_ZIP) throw new Error(`ZIP too large (max ${Math.round(MAX_ZIP / 1e6)} MB)`);
  const JSZip = window.JSZip;
  if (!JSZip) throw new Error('ZIP library not loaded. Check network.');
  const zip = await JSZip.loadAsync(file);
  const entries = [];
  zip.forEach((path, entry) => {
    if (entry.dir) return;
    entries.push({
      path,
      name: path.split('/').pop(),
      size: entry._data?.uncompressedSize ?? 0,
      isText: TEXT_EXT.test(path) || TEXT_EXT.test(entry.name || ''),
    });
  });
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return { zip, entries };
}

export async function extractZipTexts(zip, selectedPaths) {
  const parts = [];
  let total = 0;
  for (const path of selectedPaths) {
    const entry = zip.file(path);
    if (!entry) continue;
    try {
      let text = await entry.async('string');
      text = truncateText(text, 25_000);
      parts.push(`### ${path}\n\`\`\`\n${text}\n\`\`\``);
      total += text.length;
      if (total > MAX_EXTRACT_CHARS) {
        parts.push('\n…[further ZIP content truncated]');
        break;
      }
    } catch {
      parts.push(`### ${path}\n[Could not extract as text]`);
    }
  }
  return parts.join('\n\n');
}

export async function readTextFile(file) {
  if (file.size > MAX_TEXT) throw new Error(`Text file too large (max ${Math.round(MAX_TEXT / 1e6)} MB)`);
  return truncateText(await file.text());
}

/**
 * Process a File into an attachment object usable by chat.
 * kind: 'image' | 'text' | 'pdf' | 'zip-pending' | 'error'
 */
export async function processFile(file) {
  const kind = classifyFile(file);
  try {
    if (kind === 'image') {
      if (file.size > MAX_IMAGE) throw new Error(`Image too large (max ${Math.round(MAX_IMAGE / 1e6)} MB)`);
      const { base64, mime, dataUrl } = await fileToBase64(file);
      return { id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, kind: 'image', name: file.name, size: file.size, mime, base64, dataUrl };
    }
    if (kind === 'pdf') {
      const text = await extractPdfText(file);
      return { id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, kind: 'pdf', name: file.name, size: file.size, text };
    }
    if (kind === 'text') {
      const text = await readTextFile(file);
      return { id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, kind: 'text', name: file.name, size: file.size, text };
    }
    if (kind === 'zip') {
      const { zip, entries } = await listZipEntries(file);
      return { id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, kind: 'zip-pending', name: file.name, size: file.size, zip, entries };
    }
    return { id: `att_${Date.now()}`, kind: 'error', name: file.name, error: 'Unsupported file type. Use image, PDF, text, or ZIP.' };
  } catch (e) {
    return { id: `att_${Date.now()}`, kind: 'error', name: file.name, error: formatError(e) };
  }
}

export function attachmentToMessageParts(att) {
  // Returns { textExtra: string, imagePart?: {mime, base64} }
  if (att.kind === 'image') {
    return {
      textExtra: `[Attached image: ${att.name}]`,
      imagePart: { mime: att.mime || 'image/jpeg', base64: att.base64 },
    };
  }
  if (att.kind === 'pdf' || att.kind === 'text' || att.kind === 'zip') {
    const label = att.kind === 'pdf' ? 'PDF' : att.kind === 'zip' ? 'ZIP extract' : 'file';
    return { textExtra: `[Attached ${label}: ${att.name}]\n\n${att.text || ''}` };
  }
  return { textExtra: '' };
}

export function hasImages(attachments) {
  return (attachments || []).some((a) => a.kind === 'image');
}
