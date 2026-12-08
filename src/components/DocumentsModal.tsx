import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, Eye, FileText, Trash2, Upload, X } from 'lucide-react';
import type { BriefingDocument, DocumentClassification, UserRole } from '../types/brief';
import { apiFetch, parseJsonResponse } from '../utils/api';

interface DocumentsModalProps {
  isOpen: boolean;
  documents: BriefingDocument[];
  userRole: UserRole;
  onClose: () => void;
  onUploadDocument: (
    file: File,
    meta: { classification: DocumentClassification; category: string; tags: string },
  ) => Promise<void>;
  onDeleteDocument: (docId: string) => Promise<void>;
  onExportTeamCsv: () => void;
  onExportTasksCsv: () => void;
}

const CATEGORIES = ['General', 'Financial', 'Legal', 'Engineering', 'Board', 'Operations'];

const CLASSIFICATION_STYLES: Record<DocumentClassification, string> = {
  public: 'bg-surface-container-highest text-on-surface-variant',
  internal: 'bg-success-container text-on-success-container',
  confidential: 'bg-secondary-container text-on-secondary-container',
  restricted: 'bg-error-container text-on-error-container',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DocumentsModal({
  isOpen,
  documents,
  userRole,
  onClose,
  onUploadDocument,
  onDeleteDocument,
  onExportTeamCsv,
  onExportTasksCsv,
}: DocumentsModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [classification, setClassification] = useState<DocumentClassification>('internal');
  const [category, setCategory] = useState<string>('General');
  const [tags, setTags] = useState<string>('');
  const [isUploading, setIsUploading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ name: string; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const canUpload = userRole === 'ceo' || userRole === 'admin';
  const canExportCsv = userRole === 'ceo' || userRole === 'admin';

  const allowedClassifications: DocumentClassification[] =
    userRole === 'ceo'
      ? ['public', 'internal', 'confidential', 'restricted']
      : ['public', 'internal'];

  useEffect(() => {
    if (!allowedClassifications.includes(classification)) {
      setClassification('internal');
    }
  }, [userRole]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setIsUploading(true);
    try {
      await onUploadDocument(file, { classification, category, tags });
      setTags('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload document.');
    } finally {
      setIsUploading(false);
    }
  };

  const handlePreview = async (docId: string) => {
    setError(null);
    try {
      const res = await apiFetch(`/api/documents/${encodeURIComponent(docId)}/preview`);
      const data = await parseJsonResponse<{
        name?: string;
        hasTextPreview?: boolean;
        textExcerpt?: string;
        error?: string;
      }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Unable to load preview.');
      }
      setPreviewDoc({
        name: data.name || 'Document',
        text: data.hasTextPreview
          ? data.textExcerpt || ''
          : 'Binary PDF stored. Use Download to open this file locally.',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to preview document.');
    }
  };

  const handleDownload = async (doc: BriefingDocument) => {
    setError(null);
    setDownloadingId(doc.id);
    try {
      const res = await apiFetch(`/api/documents/${encodeURIComponent(doc.id)}/download`);
      if (!res.ok) {
        const data = await parseJsonResponse<{ error?: string }>(res);
        throw new Error(data.error || 'Unable to download document.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = doc.name;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download document.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDelete = async (docId: string) => {
    setError(null);
    try {
      await onDeleteDocument(docId);
      setConfirmDeleteId(null);
      setPreviewDoc(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete document.');
    }
  };

  const canDeleteDoc = (docClass: DocumentClassification) =>
    userRole === 'ceo' || (userRole === 'admin' && (docClass === 'public' || docClass === 'internal'));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-[16px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="documents-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[740px] max-h-[85vh] overflow-y-auto bg-surface-container border border-outline-variant rounded-[8px] p-[20px] flex flex-col gap-[16px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-[12px] border-b border-outline-variant pb-[12px]">
          <div className="flex flex-col gap-[4px]">
            <h3
              id="documents-modal-title"
              className="font-headline text-[18px] leading-[24px] font-semibold text-on-surface"
            >
              {userRole === 'ceo'
                ? 'Executive Documents Vault & CSV Export'
                : 'Operational Docs (Public & Internal) & CSV Export'}
            </h3>
            <p className="text-[13px] leading-[18px] text-on-surface-variant">
              {userRole === 'ceo'
                ? 'Verified formats (.txt, .md, .csv, .json, .pdf, .log up to 5 MB). Full executive clearance across all classifications.'
                : 'Verified formats (.txt, .md, .csv, .json, .pdf, .log up to 5 MB). Admin clearance is scoped to Public and Internal operational documents.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close documents modal"
            className="p-[6px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100"
          >
            <X className="w-[16px] h-[16px]" aria-hidden="true" />
          </button>
        </div>

        {canUpload ? (
          <div className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[10px]">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-[10px]">
              <label className="flex flex-col gap-[4px]">
                <span className="font-label text-[11px] font-semibold text-on-surface-variant">
                  Classification
                </span>
                <select
                  aria-label="Document classification"
                  value={classification}
                  onChange={(e) => setClassification(e.target.value as DocumentClassification)}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
                >
                  {allowedClassifications.map((c) => (
                    <option key={c} value={c}>
                      {c.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-[4px]">
                <span className="font-label text-[11px] font-semibold text-on-surface-variant">
                  Category
                </span>
                <select
                  aria-label="Document category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-[4px]">
                <span className="font-label text-[11px] font-semibold text-on-surface-variant">
                  Tags (optional)
                </span>
                <input
                  type="text"
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="q4, soc2, budget"
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-[8px]">
              <div className="flex items-center gap-[8px]">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.md,.csv,.json,.pdf,.log"
                  className="hidden"
                  onChange={handleFileChange}
                />
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-[6px] px-[12px] py-[8px] rounded-[6px] bg-primary text-on-primary font-label text-[13px] leading-[18px] font-semibold hover:bg-primary-container hover:text-on-primary-container disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 whitespace-nowrap"
                >
                  <Upload className="w-[15px] h-[15px]" aria-hidden="true" />
                  <span>{isUploading ? 'Validating & uploading...' : 'Select & upload file'}</span>
                </button>
              </div>

              {canExportCsv ? (
                <div className="flex items-center gap-[8px]">
                  <button
                    type="button"
                    onClick={onExportTeamCsv}
                    className="inline-flex items-center gap-[6px] px-[10px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] leading-[16px] font-semibold hover:bg-surface-bright whitespace-nowrap"
                  >
                    <Download className="w-[14px] h-[14px] text-primary" aria-hidden="true" />
                    <span>Export team CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={onExportTasksCsv}
                    className="inline-flex items-center gap-[6px] px-[10px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] leading-[16px] font-semibold hover:bg-surface-bright whitespace-nowrap"
                  >
                    <Download className="w-[14px] h-[14px] text-primary" aria-hidden="true" />
                    <span>Export tasks CSV</span>
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="bg-error-container text-on-error-container border border-error/30 rounded-[6px] p-[10px] text-[13px] leading-[18px]"
          >
            {error}
          </div>
        ) : null}

        <div className="flex flex-col gap-[8px]">
          {documents.length === 0 ? (
            <div className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[16px] text-[13px] leading-[18px] text-on-surface-variant">
              No accessible documents available for your role ({userRole.toUpperCase()}).
            </div>
          ) : (
            documents.map((doc) => (
              <div
                key={doc.id}
                className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[12px] flex flex-wrap items-center justify-between gap-[12px]"
              >
                <div className="flex items-center gap-[10px] min-w-0">
                  <FileText className="w-[16px] h-[16px] text-primary shrink-0" aria-hidden="true" />
                  <div className="flex flex-col gap-[2px] min-w-0">
                    <div className="flex flex-wrap items-center gap-[6px]">
                      <span className="text-[14px] leading-[20px] font-semibold text-on-surface truncate">
                        {doc.name}
                      </span>
                      <span
                        className={`inline-flex px-[6px] py-[1px] rounded-[4px] font-label text-[10px] leading-[14px] font-semibold uppercase ${
                          CLASSIFICATION_STYLES[doc.classification ?? 'internal']
                        }`}
                      >
                        {doc.classification ?? 'internal'}
                      </span>
                      <span className="font-mono text-[10px] leading-[14px] text-outline">
                        {doc.category || 'General'}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] leading-[16px] text-outline tabular-nums">
                      {formatBytes(doc.sizeBytes)} · by {doc.uploadedBy || 'system'} ·{' '}
                      {new Date(doc.uploadedAt).toLocaleString([], {
                        month: 'short',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-[6px]">
                  <button
                    type="button"
                    onClick={() => void handlePreview(doc.id)}
                    className="inline-flex items-center gap-[4px] px-[8px] py-[4px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[11px] leading-[16px] font-semibold hover:bg-surface-bright whitespace-nowrap"
                  >
                    <Eye className="w-[13px] h-[13px]" aria-hidden="true" />
                    <span>Preview</span>
                  </button>

                  <button
                    type="button"
                    disabled={downloadingId === doc.id}
                    onClick={() => void handleDownload(doc)}
                    className="inline-flex items-center gap-[4px] px-[8px] py-[4px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[11px] leading-[16px] font-semibold hover:bg-surface-bright disabled:opacity-60 whitespace-nowrap"
                  >
                    <Download className="w-[13px] h-[13px]" aria-hidden="true" />
                    <span>{downloadingId === doc.id ? 'Downloading...' : 'Download'}</span>
                  </button>

                  {canDeleteDoc(doc.classification ?? 'internal') ? (
                    confirmDeleteId === doc.id ? (
                      <button
                        type="button"
                        onClick={() => void handleDelete(doc.id)}
                        className="px-[8px] py-[4px] rounded-[6px] bg-error-container text-on-error-container font-label text-[11px] leading-[16px] font-semibold hover:opacity-90 whitespace-nowrap"
                      >
                        Confirm delete
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(doc.id)}
                        aria-label={`Delete ${doc.name}`}
                        className="inline-flex items-center gap-[4px] px-[8px] py-[4px] rounded-[6px] bg-surface-container-high text-error border border-outline-variant font-label text-[11px] leading-[16px] font-semibold hover:bg-error-container hover:text-on-error-container whitespace-nowrap"
                      >
                        <Trash2 className="w-[13px] h-[13px]" aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    )
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>

        {previewDoc ? (
          <div className="bg-surface-container-lowest border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[8px]">
            <div className="flex items-center justify-between gap-[8px]">
              <span className="font-label text-[12px] leading-[16px] font-semibold text-primary">
                Preview: {previewDoc.name}
              </span>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="text-[11px] font-label text-outline hover:text-on-surface"
              >
                Close preview
              </button>
            </div>
            <pre className="text-[12px] leading-[18px] font-mono text-on-surface-variant whitespace-pre-wrap break-words max-h-[220px] overflow-y-auto">
              {previewDoc.text}
            </pre>
          </div>
        ) : null}
      </div>
    </div>
  );
}
