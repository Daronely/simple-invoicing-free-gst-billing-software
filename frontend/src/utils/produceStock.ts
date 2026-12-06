import type { BOMComponent } from '../types/api';

/** Float noise guard: 0.1 × 3 must not look like a shortfall of 5e-17. */
const EPSILON = 1e-9;

/** 100 rather than 100.0000; at most 3 decimals, trailing zeros stripped ("2.5"). */
export function formatPartQuantity(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded === 0 ? 0 : rounded);
}

export type PartStock = {
  part: BOMComponent;
  /** Quantity per unit × quantity typed (per unit alone when none is typed). */
  needed: number;
  stock: number;
  /** Parts that don't keep stock are never short: production skips them. */
  tracked: boolean;
  /** How much the stock falls short of the run, rounded up to 3 decimals; 0 when it covers it. */
  shortBy: number;
  /** The most units this part alone allows (Infinity when it doesn't keep stock). */
  maxUnits: number;
};

export type ProduceStock = {
  parts: PartStock[];
  /** Most units the stock allows, rounded down. */
  maxUnits: number;
  /** The part that runs out first (first in BOM order on a tie), if any keeps stock. */
  limiting: PartStock | null;
  /** First short part in BOM order, or when nothing can be made, the first part that is out. */
  firstShort: PartStock | null;
};

function roundDown(value: number, allowDecimal: boolean): number {
  if (!allowDecimal) return Math.floor(value + EPSILON);
  return Math.floor(value * 1000 + 1e-6) / 1000;
}

export function analyseProduceStock(
  bom: BOMComponent[],
  quantity: number,
  allowDecimal: boolean,
): ProduceStock {
  const parts: PartStock[] = bom.map((part) => {
    const tracked = part.component_maintain_inventory !== false;
    const stock = part.component_stock ?? 0;
    const needed = part.quantity_required * (quantity > 0 ? quantity : 1);
    const gap = needed - stock;
    return {
      part,
      needed,
      stock,
      tracked,
      shortBy: tracked && quantity > 0 && gap > EPSILON ? Math.ceil(gap * 1000 - 1e-6) / 1000 : 0,
      maxUnits: tracked ? roundDown(stock / part.quantity_required, allowDecimal) : Infinity,
    };
  });

  let limiting: PartStock | null = null;
  for (const p of parts) {
    if (p.tracked && (limiting === null || p.maxUnits < limiting.maxUnits)) limiting = p;
  }
  const maxUnits = limiting ? limiting.maxUnits : Infinity;

  const firstShort = parts.find((p) => p.shortBy > 0) ?? null;
  // With nothing makeable the sentence has to name a part that really is out,
  // which is not always the first one that is short for a large run.
  const blocker = maxUnits <= 0 && firstShort ? (parts.find((p) => p.tracked && p.maxUnits <= 0) ?? firstShort) : firstShort;

  return { parts, maxUnits, limiting, firstShort: blocker };
}

/** "Short by 97 Pieces", or "Short by 1 Piece" */
export function shortByText(p: PartStock): string {
  const unit = p.shortBy === 1 && p.part.component_unit === 'Pieces' ? 'Piece' : p.part.component_unit;
  return `Short by ${formatPartQuantity(p.shortBy)} ${unit}`;
}

/** "1 Office Chair", "3 Office Chairs". */
function countOf(count: number, productName: string): string {
  return `${formatPartQuantity(count)} ${count === 1 ? productName : `${productName}s`}`;
}

/** The "You can make up to 3 Office Chairs…" line; null when no part keeps stock. */
export function maxLineText(analysis: ProduceStock, productName: string): string | null {
  const { limiting, maxUnits } = analysis;
  if (!limiting) return null;
  const name = limiting.part.component_name;
  if (maxUnits <= 0) {
    const why = limiting.stock <= 0 ? `${name} is out of stock.` : `${name} doesn't have enough in stock.`;
    return `You can't make any ${productName}s right now. ${why}`;
  }
  return `You can make up to ${countOf(maxUnits, productName)} with the stock you have (${name} runs out first).`;
}

/** The sentence in the strip above Produce; null when nothing is short. */
export function shortageSentence(analysis: ProduceStock): string | null {
  const p = analysis.firstShort;
  if (!p) return null;
  const name = p.part.component_name;
  if (analysis.maxUnits <= 0) {
    return `Not enough ${name}. Add ${formatPartQuantity(p.part.quantity_required)} ${name} to stock to make any.`;
  }
  return `Not enough ${name}. Add ${formatPartQuantity(p.shortBy)} ${name} to stock, or produce ${formatPartQuantity(analysis.maxUnits)} or fewer.`;
}
