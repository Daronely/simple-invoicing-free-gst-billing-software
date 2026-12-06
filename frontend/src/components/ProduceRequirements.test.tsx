import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import type { BOMComponent } from '../types/api';
import { analyseProduceStock } from '../utils/produceStock';
import { ProduceRequirements, ProduceShortfall } from './ProduceRequirements';

function part(id: number, name: string, perUnit: number, stock: number): BOMComponent {
  return {
    id, product_id: 1, component_product_id: id + 100, quantity_required: perUnit, created_at: null,
    component_sku: name.toUpperCase(), component_name: name, component_price: 1, component_unit: 'Pieces',
    component_allow_decimal: false, component_stock: stock, component_maintain_inventory: true,
  };
}
const chair = [part(1, 'Seat', 1, 3), part(2, 'Wheels', 5, 20)];

const table = (qty: number) =>
  renderToStaticMarkup(
    <ProduceRequirements analysis={analyseProduceStock(chair, qty, false)} productName="Office Chair" quantity={qty} />,
  );
const strip = (qty: number) =>
  renderToStaticMarkup(
    <StaticRouter location="/produce">
      <ProduceShortfall analysis={analyseProduceStock(chair, qty, false)} onSetQuantity={() => {}} />
    </StaticRouter>,
  );

describe('ProduceRequirements', () => {
  it('short run: Part | Needed | In stock, Short by lines and the max line', () => {
    const html = table(100);
    expect(html).toMatch(/<span>Part<\/span><span>Needed<\/span><span>In stock<\/span>/);
    expect(html).toContain('<strong>100</strong>');
    expect(html).toContain('<strong>500</strong>');
    expect(html).toContain('Short by 97 Pieces');
    expect(html).toContain('Short by 480 Pieces');
    expect(html).toContain('produce-part__figure--short');
    expect(html).toContain('role="alert"');
    expect(html).toContain('You can make up to 3 Office Chairs with the stock you have (Seat runs out first).');
    expect(html).not.toContain('.0000');
  });

  it('enough stock: no Short by, no red', () => {
    const html = table(2);
    expect(html).not.toContain('Short by');
    expect(html).not.toContain('--short');
    expect(html).toContain('You can make up to 3 Office Chairs');
  });

  it('with no quantity the header reads Per unit', () => {
    expect(table(0)).toMatch(/<span>Per unit<\/span>/);
  });
});

describe('ProduceShortfall', () => {
  it('short: the sentence, Set quantity and the way to Products & Stock', () => {
    const html = strip(100);
    expect(html).toContain('class="form-error produce-shortfall" role="alert"');
    expect(html).toContain('Not enough Seat. Add 97 Seat to stock, or produce 3 or fewer.');
    expect(html).toContain('Set quantity to 3');
    expect(html).toMatch(/href="\/catalogue"[^>]*>Add stock in Products &amp; Stock/);
  });

  it('renders nothing when the run fits', () => {
    expect(strip(2)).toBe('');
  });

  it('offers no Set quantity when nothing can be made', () => {
    const html = renderToStaticMarkup(
      <StaticRouter location="/produce">
        <ProduceShortfall analysis={analyseProduceStock([part(1, 'Seat', 1, 0)], 5, false)} onSetQuantity={() => {}} />
      </StaticRouter>,
    );
    expect(html).toContain('Not enough Seat. Add 1 Seat to stock to make any.');
    expect(html).not.toContain('Set quantity');
  });
});

describe('ProduceRequirements singular Short by', () => {
  it('writes singular Short by 1 Piece when missing exactly 1 Piece', () => {
    const html = renderToStaticMarkup(
      <ProduceRequirements
        analysis={analyseProduceStock([part(1, 'Cover Board', 1, 2)], 3, false)}
        productName="Notebook Pack of 5"
        quantity={3}
      />,
    );
    expect(html).toContain('Short by 1 Piece');
    expect(html).not.toContain('Short by 1 Pieces');
  });
});
