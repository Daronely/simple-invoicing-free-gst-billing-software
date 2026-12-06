import { MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import api from '../api/client';
import { printPdf } from '../utils/printPdf';
import { PDF_REQUEST_TIMEOUT_MS, pdfDownloadErrorMessage } from '../utils/pdfDownload';
import PdfLoadFailed from './PdfLoadFailed';

export type PdfPreviewParams = Record<string, string | number | boolean | undefined>;

type UsePdfPreviewOptions = {
  /** API path the PDF is fetched from, e.g. `/ledgers/9/statement/pdf`. */
  path: string;
  /**
   * Query string for the request. Also the cache key: change a value and the
   * PDF is re-fetched, which is how the invoice preview reacts to the copies
   * stepper and the statement preview to a new From/To period.
   */
  params?: PdfPreviewParams;
  /** Shown when the request fails without a message of its own. */
  errorMessage?: string;
  /** Surfaces the same failure on the page behind the preview. */
  onError?: (message: string) => void;
  /**
   * The `title` of the toolbar's Download button. After "Try again" loads the
   * PDF, focus moves there: the Try again button it was on is gone, and focus
   * must not drop to the page behind the dialog (#1485).
   */
  downloadButtonTitle?: string;
};

export type PdfPreviewController = {
  pdfUrl: string | null;
  loading: boolean;
  error: string;
  /** The browser could not render the PDF inline; only the fallback is left. */
  previewFailed: boolean;
  /** False while there is no rendered document to print. */
  canPrint: boolean;
  /** True while the PDF that "Try again" asked for is still on its way. */
  retrying: boolean;
  iframeRef: MutableRefObject<HTMLIFrameElement | null>;
  viewerRef: MutableRefObject<HTMLDivElement | null>;
  print: () => void;
  openInNewTab: () => void;
  markPreviewFailed: () => void;
  /** Loads the PDF once more, keeping the message and its button on screen. */
  handleRetry: () => void;
};

/**
 * Fetches a PDF the API only serves to an authenticated request, and hands back
 * everything needed to show and act on it.
 *
 * The blob has to be fetched rather than pointed at, because an <iframe src>
 * carries no Authorization header — so the object URL is ours to clean up, on
 * unmount and before every re-fetch.
 */
export function usePdfPreview({ path, params, errorMessage, onError, downloadButtonTitle }: UsePdfPreviewOptions): PdfPreviewController {
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [previewFailed, setPreviewFailed] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const viewerRef = useRef<HTMLDivElement | null>(null);
  // Bumped by "Try again" to load the preview PDF once more.
  const [reloadKey, setReloadKey] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const retryingRef = useRef(false);
  // Set when "Try again" is pressed: if the PDF then loads, focus moves to Download (the
  // button it was on is gone), so a keyboard user does not drop to the page.
  const focusDownloadRef = useRef(false);

  // Callers pass an inline arrow, so depending on it directly would re-fetch on
  // every render of the parent.
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });

  // The request identity. Serialising it is what lets callers pass an object
  // literal without the effect firing on every render; the effect reads the
  // params back out of it, so the two can never drift apart.
  const paramsKey = JSON.stringify(params ?? {});

  useEffect(() => {
    let isMounted = true;
    let objectUrlToRevoke: string | null = null;

    const loadPdf = async () => {
      setLoading(true);
      // A retry keeps the message and its button on screen, so focus stays on the button.
      if (!retryingRef.current) setError('');
      setPdfUrl(null);
      setPreviewFailed(false);

      try {
        const response = await api.get(path, {
          params: JSON.parse(paramsKey) as PdfPreviewParams,
          responseType: 'blob',
          timeout: PDF_REQUEST_TIMEOUT_MS,
        });
        const nextUrl = window.URL.createObjectURL(response.data as Blob);
        objectUrlToRevoke = nextUrl;

        if (!isMounted) {
          window.URL.revokeObjectURL(nextUrl);
          return;
        }
        setError('');
        setPdfUrl(nextUrl);
      } catch (err) {
        if (!isMounted) return;
        // The plain sentence for a timeout, offline and 5xx; a reason the server
        // sent with a 4xx is kept, same as the bill preview (#1485).
        const message = await pdfDownloadErrorMessage(err);
        if (!isMounted) return;
        setError(message);
        onErrorRef.current?.(message);
      } finally {
        if (isMounted) {
          retryingRef.current = false;
          setRetrying(false);
          setLoading(false);
        }
      }
    };

    loadPdf();

    return () => {
      isMounted = false;
      if (objectUrlToRevoke) {
        window.URL.revokeObjectURL(objectUrlToRevoke);
      }
    };
  }, [path, paramsKey, errorMessage, reloadKey]);

  // Focus lands on the toolbar's Download button after a successful retry, not
  // on the page behind the dialog.
  useEffect(() => {
    if (!focusDownloadRef.current || !pdfUrl || loading) return;
    focusDownloadRef.current = false;
    if (downloadButtonTitle) {
      viewerRef.current
        ?.closest('.modal-panel')
        ?.querySelector<HTMLButtonElement>(`button[title="${downloadButtonTitle}"]`)
        ?.focus();
    }
  }, [pdfUrl, loading, downloadButtonTitle]);

  const handleRetry = useCallback(() => {
    retryingRef.current = true;
    focusDownloadRef.current = true;
    setRetrying(true);
    setReloadKey((key) => key + 1);
  }, []);

  const print = useCallback(() => {
    printPdf(iframeRef.current, pdfUrl);
  }, [pdfUrl]);

  const openInNewTab = useCallback(() => {
    if (!pdfUrl) return;
    window.open(pdfUrl, '_blank', 'noopener,noreferrer');
  }, [pdfUrl]);

  const markPreviewFailed = useCallback(() => {
    setPreviewFailed(true);
    onErrorRef.current?.('PDF preview failed. Open the PDF in a new tab.');
  }, []);

  return {
    pdfUrl,
    loading,
    error,
    previewFailed,
    canPrint: Boolean(pdfUrl) && !loading && !previewFailed,
    retrying,
    iframeRef,
    viewerRef,
    print,
    openInNewTab,
    markPreviewFailed,
    handleRetry,
  };
}

type PdfPreviewProps = {
  /** The controller returned by `usePdfPreview`. */
  preview: PdfPreviewController;
  /** Accessible name of the frame, e.g. `Statement for Acme PDF preview`. */
  title: string;
};

/**
 * The body of a document preview: the fetched PDF in a frame, or whichever of
 * loading / failed / unrenderable state it is in.
 *
 * Deliberately presentational — the toolbar above it stays with the caller,
 * because what you can do with an invoice is not what you can do with a
 * statement, and only the caller knows.
 */
export default function PdfPreview({ preview, title }: PdfPreviewProps) {
  const { pdfUrl, loading, error, previewFailed, iframeRef, viewerRef, openInNewTab, markPreviewFailed, retrying, handleRetry } = preview;

  return (
    <div
      ref={viewerRef}
      className={`invoice-pdf-viewer${error && (!loading || retrying) ? ' invoice-pdf-viewer--message' : ''}`}
      aria-live="polite"
    >
      {loading && !retrying ? <p className="muted-text">Loading PDF preview...</p> : null}
      {error && (!loading || retrying) ? <PdfLoadFailed message={error} retrying={retrying} onRetry={handleRetry} /> : null}
      {!loading && previewFailed && pdfUrl ? (
        <div style={{ display: 'grid', gap: '10px', justifyItems: 'center', textAlign: 'center', padding: '16px' }}>
          <p className="muted-text">PDF preview is unavailable in this browser.</p>
          <button
            type="button"
            className="button button--primary"
            onClick={openInNewTab}
            title="Open PDF in a new browser tab"
            aria-label="Open PDF in a new browser tab"
          >
            Open in New Tab
          </button>
        </div>
      ) : null}
      {!loading && pdfUrl && !previewFailed ? (
        <iframe
          ref={iframeRef}
          title={title}
          src={`${pdfUrl}#navpanes=0&toolbar=1&statusbar=0&messages=0`}
          className="invoice-pdf-viewer__frame"
          onError={markPreviewFailed}
        />
      ) : null}
    </div>
  );
}
