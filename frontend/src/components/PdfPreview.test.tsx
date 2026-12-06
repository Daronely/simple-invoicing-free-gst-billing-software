import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import PdfPreview from './PdfPreview';
import type { PdfPreviewController } from './PdfPreview';
import { PDF_DOWNLOAD_FAILED, PDF_REQUEST_TIMEOUT_MS } from '../utils/pdfDownload';

/* No DOM here, so the viewer is read back from server-rendered markup and the
   request wiring from the source, like the bill preview's skip button (#1440). */

const controller = (overrides: Partial<PdfPreviewController>): PdfPreviewController => ({
  pdfUrl: null,
  loading: false,
  error: '',
  previewFailed: false,
  canPrint: false,
  retrying: false,
  iframeRef: { current: null },
  viewerRef: { current: null },
  print: () => {},
  openInNewTab: () => {},
  markPreviewFailed: () => {},
  handleRetry: () => {},
  ...overrides,
});

describe('PdfPreview failure states (issue 1485)', () => {
  it('keeps saying Loading PDF preview while the PDF is on its way, with no message area', () => {
    const html = renderToStaticMarkup(<PdfPreview preview={controller({ loading: true })} title="Sample bill PDF preview" />);
    expect(html).toContain('Loading PDF preview...');
    expect(html).not.toContain('invoice-pdf-viewer--message');
    expect(html).not.toContain('Try again');
  });

  it('shows the sentence and Try again in the message area, not a bare error line', () => {
    const html = renderToStaticMarkup(<PdfPreview preview={controller({ error: PDF_DOWNLOAD_FAILED })} title="Statement PDF preview" />);
    expect(html).toContain('invoice-pdf-viewer--message');
    expect(html).toContain('invoice-pdf-viewer__message');
    expect(html).toContain('Couldn&#x27;t make the PDF. Check your internet and try again.');
    expect(html).toContain('>Try again</button>');
  });

  it('keeps the message and button while trying again, and does not bring the loading line back', () => {
    const html = renderToStaticMarkup(
      <PdfPreview preview={controller({ error: PDF_DOWNLOAD_FAILED, loading: true, retrying: true })} title="Statement PDF preview" />,
    );
    expect(html).toContain('invoice-pdf-viewer--message');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('>Trying again…</button>');
    expect(html).not.toContain('Loading PDF preview...');
  });

  it('shows a reason the server gave without a Try again button: nothing to retry', () => {
    const html = renderToStaticMarkup(<PdfPreview preview={controller({ error: 'Statement period not found' })} title="Statement PDF preview" />);
    expect(html).toContain('Statement period not found');
    expect(html).not.toContain('Try again');
  });
});

const source = readFileSync(fileURLToPath(new URL('./PdfPreview.tsx', import.meta.url)), 'utf8');
const designSource = readFileSync(fileURLToPath(new URL('./InvoiceDesignPreview.tsx', import.meta.url)), 'utf8');
const statementSource = readFileSync(fileURLToPath(new URL('./StatementPreview.tsx', import.meta.url)), 'utf8');

describe('usePdfPreview request and retry wiring (issue 1485)', () => {
  it('waits as long as the bill preview: the PDF request carries the 30 s timeout', () => {
    expect(source).toMatch(/responseType: 'blob',\s*\n\s*timeout: PDF_REQUEST_TIMEOUT_MS,/);
  });

  it('says the plain sentence for a timeout, offline and 5xx, not axios words', () => {
    expect(source).toContain('const message = await pdfDownloadErrorMessage(err);');
    expect(source).not.toContain('getApiErrorMessage(err');
    // The sentence pdfDownloadErrorMessage lands on is the one PdfLoadFailed pairs with Try again.
    expect(PDF_REQUEST_TIMEOUT_MS).toBe(30000);
  });

  it('re-fetches when Try again bumps the reload key, and a retry keeps the message on screen', () => {
    expect(source).toMatch(/\}, \[path, paramsKey, errorMessage, reloadKey\]\);/);
    expect(source).toMatch(/if \(!retryingRef\.current\) setError\(''\);/);
    expect(source).toMatch(/setReloadKey\(\(key\) => key \+ 1\);/);
  });

  it('moves focus to the toolbar Download button after a retry succeeds', () => {
    expect(source).toMatch(/querySelector<HTMLButtonElement>\(`button\[title="\$\{downloadButtonTitle\}"\]`\)/);
    expect(designSource).toContain("downloadButtonTitle: 'Download sample bill PDF'");
    expect(statementSource).toContain("downloadButtonTitle: 'Download statement PDF'");
  });
});
