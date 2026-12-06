import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import BilledRateNote from './BilledRateNote';

const noop = () => {};

/* Issue 1390: under an old line whose item's rate changed since it was billed. */
describe('BilledRateNote', () => {
  it('is a grey status hint with the rates and a Use button, in the line-hint markup of issue 1297', () => {
    const html = renderToStaticMarkup(<BilledRateNote boxId="invoice-product-1" billed={12} current={18} onUseCurrent={noop} />);
    expect(html).toBe(
      '<p id="invoice-product-1-rate" class="field-hint line-item__error line-item__error--rich line-item__error--rate" role="status">'
      + '<span>Billed at 12% GST. The item is now 18%.</span>'
      + '<button type="button" class="link-button link-button--tap line-item__fix">Use 18%</button>'
      + '</p>',
    );
    expect(html).not.toContain('field-error');
    expect(html).not.toContain('role="alert"');
  });

  it('writes a rate that is not whole as the GST column does', () => {
    const html = renderToStaticMarkup(<BilledRateNote boxId="invoice-product-2" billed={2.5} current={5} onUseCurrent={noop} />);
    expect(html).toContain('<span>Billed at 2.5% GST. The item is now 5%.</span>');
    expect(html).toContain('>Use 5%</button>');
  });

  /* #1505: a quotation has no button, the server keeps the quoted rate. */
  it('on a quotation says to make a new quotation and has no button', () => {
    const html = renderToStaticMarkup(<BilledRateNote boxId="invoice-product-1" billed={18} current={28} document="quotation" />);
    expect(html).toBe(
      '<p id="invoice-product-1-rate" class="field-hint line-item__error line-item__error--rich line-item__error--rate" role="status">'
      + '<span>Quoted at 18% GST. The item is now 28%. To quote at 28%, make a new quotation.</span>'
      + '</p>',
    );
    expect(html).not.toContain('<button');
  });

  it('on a proforma ends with make a new proforma invoice and has no button', () => {
    const html = renderToStaticMarkup(<BilledRateNote boxId="invoice-product-1" billed={18} current={28} document="proforma" />);
    expect(html).toContain('<span>Quoted at 18% GST. The item is now 28%. To quote at 28%, make a new proforma invoice.</span>');
    expect(html).not.toContain('<button');
  });
});
