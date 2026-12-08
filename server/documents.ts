import path from 'node:path';
import type { DocumentClassification } from '../src/types/brief.ts';

export const ALLOWED_DOC_EXTENSIONS = new Set(['.txt', '.md', '.csv', '.json', '.pdf', '.log']);
export const MAX_DOC_BYTES = 5 * 1024 * 1024;
export const MAX_DOCS_COUNT = 25;

const ALLOWED_CLASSIFICATIONS: Set<DocumentClassification> = new Set([
  'public',
  'internal',
  'confidential',
  'restricted',
]);

const ALLOWED_CATEGORIES = new Set([
  'General',
  'Financial',
  'Legal',
  'Engineering',
  'Board',
  'Operations',
]);

const ALLOWED_MIME_BY_EXT: Record<string, Set<string>> = {
  '.pdf': new Set(['application/pdf', 'application/octet-stream']),
  '.json': new Set(['application/json', 'text/json', 'text/plain', 'application/octet-stream']),
  '.csv': new Set(['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel', 'application/octet-stream']),
  '.md': new Set(['text/markdown', 'text/x-markdown', 'text/plain', 'application/octet-stream']),
  '.txt': new Set(['text/plain', 'application/octet-stream']),
  '.log': new Set(['text/plain', 'text/x-log', 'application/octet-stream']),
};

export function sanitizeFilename(originalName: string): string {
  const base = path.basename(originalName || 'document.txt').replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.slice(0, 120) || 'document.txt';
}

export function sanitizeClassification(raw: unknown): DocumentClassification {
  if (typeof raw === 'string' && ALLOWED_CLASSIFICATIONS.has(raw as DocumentClassification)) {
    return raw as DocumentClassification;
  }
  return 'internal';
}

export function sanitizeCategory(raw: unknown): string {
  if (typeof raw === 'string' && ALLOWED_CATEGORIES.has(raw.trim())) {
    return raw.trim();
  }
  return 'General';
}

export function sanitizeTextForPrompt(text: string): string {
  // Strip ASCII control chars except tab/newline/carriage-return so prompt input stays clean
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

export function validateDocumentFile(params: {
  originalName: string;
  mimeType: string;
  buffer: Buffer;
}): {
  ok: true;
  safeName: string;
  ext: string;
  excerpt: string;
  hasPreview: boolean;
} | {
  ok: false;
  error: string;
} {
  const safeName = sanitizeFilename(params.originalName);
  const ext = path.extname(safeName).toLowerCase();

  if (!ALLOWED_DOC_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: 'Unsupported file type. Allowed formats: .txt, .md, .csv, .json, .pdf, .log.',
    };
  }

  const normalizedMime = (params.mimeType || 'application/octet-stream').toLowerCase().split(';')[0].trim();
  const allowedMimes = ALLOWED_MIME_BY_EXT[ext];
  if (allowedMimes && !allowedMimes.has(normalizedMime)) {
    return {
      ok: false,
      error: `MIME type "${normalizedMime}" does not match file extension "${ext}".`,
    };
  }

  if (params.buffer.length === 0) {
    return {
      ok: false,
      error: 'Uploaded file is empty.',
    };
  }

  if (ext === '.pdf') {
    const header = params.buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      return {
        ok: false,
        error: 'Invalid PDF file signature. File header does not match %PDF-.',
      };
    }
    return {
      ok: true,
      safeName,
      ext,
      excerpt: '',
      hasPreview: false,
    };
  }

  // Verify text-based files do not contain null bytes or binary payloads
  if (params.buffer.includes(0)) {
    return {
      ok: false,
      error: `Invalid ${ext} file: binary null bytes detected.`,
    };
  }

  const rawText = params.buffer.toString('utf8');
  let controlCount = 0;
  const sampleLen = Math.min(rawText.length, 4096);
  for (let i = 0; i < sampleLen; i += 1) {
    const code = rawText.charCodeAt(i);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      controlCount += 1;
    }
  }
  if (sampleLen > 0 && controlCount / sampleLen > 0.05) {
    return {
      ok: false,
      error: `Invalid ${ext} file: non-text control characters detected.`,
    };
  }

  if (ext === '.json') {
    try {
      JSON.parse(rawText);
    } catch {
      return {
        ok: false,
        error: 'Invalid JSON file: content is not well-formed JSON.',
      };
    }
  }

  const cleaned = sanitizeTextForPrompt(rawText);
  return {
    ok: true,
    safeName,
    ext,
    excerpt: cleaned.slice(0, 8000),
    hasPreview: cleaned.length > 0,
  };
}
