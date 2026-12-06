import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { BOMComponent, Product } from '../types/api';

const sampleProduct: Product = {
  id: 1,
  name: 'Notebook Pack of 5',
  sku: 'NB-5',
  description: null,
  price: 150,
  gst_rate: 12,
  hsn_sac: null,
  unit: 'Pieces',
  allow_decimal: false,
  is_producable: true,
  track_serials: false,
  production_cost: null,
  maintain_inventory: true,
  created_at: '2026-04-01T00:00:00',
};

const sampleBom: BOMComponent[] = [
  {
    id: 1,
    product_id: 1,
    component_product_id: 2,
    quantity_required: 1,
    created_at: null,
    component_sku: 'COVER',
    component_name: 'Cover Board',
    component_price: 10,
    component_unit: 'Pieces',
    component_allow_decimal: false,
    component_stock: 5,
    component_maintain_inventory: true,
  },
];

type ReactNodeLike = { type?: unknown; props?: Record<string, unknown> };

function collectElements(node: unknown, out: ReactNodeLike[] = []): ReactNodeLike[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectElements(item, out);
    return out;
  }
  const el = node as ReactNodeLike;
  out.push(el);
  if (el.props?.children) collectElements(el.props.children, out);
  return out;
}

async function setupProducePage(options: { quantity: string; produceShouldFail?: boolean; directCall?: boolean }) {
  vi.resetModules();
  const setQuantity = vi.fn();
  const setNotes = vi.fn();
  const setSuccess = vi.fn();
  const setError = vi.fn();
  const focus = vi.fn();
  const callOrder: string[] = [];

  const produceBatch = vi.fn(async () => {
    callOrder.push('produceBatch');
    if (options.produceShouldFail) throw new Error('Stock mismatch');
    return { message: 'ok' };
  });
  const fetchBOM = vi.fn(async () => {
    callOrder.push('fetchBOM');
    return sampleBom;
  });

  vi.doMock('../services/bomApi', () => ({
    fetchBOM,
    fetchProductionHistory: vi.fn(async () => ({ items: [], total: 0, total_pages: 1 })),
    produceBatch,
  }));

  vi.doMock('react', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react')>();
    let stateIndex = 0;
    let refIndex = 0;
    return {
      ...actual,
      useEffect: vi.fn(),
      useRef: <T,>(initial: T) => {
        refIndex += 1;
        if (refIndex === 1) return { current: { focus } } as unknown as { current: T };
        return { current: initial };
      },
      useState: (initial: unknown) => {
        stateIndex += 1;
        if (stateIndex === 1) return [[sampleProduct], vi.fn()];
        if (stateIndex === 2) return [false, vi.fn()];
        if (stateIndex === 3) return [sampleProduct, vi.fn()];
        if (stateIndex === 4) return [sampleBom, vi.fn()];
        if (stateIndex === 6) return [options.quantity, (v: string) => { callOrder.push(`setQuantity:${v}`); setQuantity(v); }];
        if (stateIndex === 7) return ['', setNotes];
        if (stateIndex === 12) return [0, vi.fn()];
        if (stateIndex === 13) return [true, vi.fn()];
        if (stateIndex === 14) return ['', setError];
        if (stateIndex === 15) return ['', setSuccess];
        if (options.directCall) return [typeof initial === 'function' ? (initial as () => unknown)() : initial, vi.fn()];
        return actual.useState(initial as never);
      },
    };
  });

  const { default: ProduceItemsPage } = await import('./ProduceItemsPage');
  return {
    ProduceItemsPage,
    setQuantity,
    setSuccess,
    setError,
    focus,
    callOrder,
    produceBatch,
    fetchBOM,
  };
}

describe('ProduceItemsPage post-produce quantity clearing (issue 1467)', () => {
  it('shows placeholder, disabled button without ?, and no shortfall when quantity is empty', async () => {
    const { ProduceItemsPage } = await setupProducePage({ quantity: '' });
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ProduceItemsPage />
      </MemoryRouter>,
    );
    expect(html).toContain('placeholder="e.g. 10"');
    expect(html).toContain('>Produce Notebook Pack of 5</button>');
    expect(html).not.toContain('Produce ? ×');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Produce Notebook Pack of 5<\/button>/);
    expect(html).not.toContain('Short by');
  });

  it('shows quantity in the Produce button when a valid quantity is typed', async () => {
    const { ProduceItemsPage } = await setupProducePage({ quantity: '3' });
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ProduceItemsPage />
      </MemoryRouter>,
    );
    expect(html).toContain('>Produce 3 × Notebook Pack of 5</button>');
  });

  it('clears quantity before refreshing BOM on a successful produce run', async () => {
    const { ProduceItemsPage, setQuantity, setSuccess, callOrder } = await setupProducePage({
      quantity: '3',
      directCall: true,
    });
    const tree = ProduceItemsPage();
    const form = collectElements(tree).find((el) => el.type === 'form');
    expect(form).toBeDefined();
    await (form!.props!.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({ preventDefault: vi.fn() });

    expect(setQuantity).toHaveBeenCalledWith('');
    expect(setSuccess).toHaveBeenCalledWith('Produced 3 × Notebook Pack of 5 successfully.');
    expect(callOrder.indexOf('setQuantity:')).toBeLessThan(callOrder.indexOf('fetchBOM'));
  });

  it('keeps the typed quantity when produce fails', async () => {
    const { ProduceItemsPage, setQuantity, setError } = await setupProducePage({
      quantity: '3',
      produceShouldFail: true,
      directCall: true,
    });
    const tree = ProduceItemsPage();
    const form = collectElements(tree).find((el) => el.type === 'form');
    await (form!.props!.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({ preventDefault: vi.fn() });

    expect(setQuantity).not.toHaveBeenCalled();
    expect(setError).toHaveBeenCalledWith('Stock mismatch');
  });
});
