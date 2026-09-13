import { describe, expect, it } from 'vitest';
import type { Batch, Product } from '@/types';
import {
  applyConsumption,
  applyReturn,
  batchInventoryValueOf,
  batchLabel,
  batchStatus,
  batchStockOf,
  buildBatch,
  buildInitialBatches,
  consumptionOrder,
  daysUntilExpiry,
  describeShortfall,
  findBatchByLabel,
  findStockMismatches,
  getExpiryOverview,
  grossProfitFrom,
  looksLikeBatchLabel,
  nextBatchCode,
  planConsumption,
  planReturn,
  previewMigration,
  sortForConsumption,
  suggestedBatch,
  syncProductStock,
  usesBatches,
} from '../batchService';

const HOY = new Date('2026-09-13T12:00:00.000Z');

function iso(daysFromToday: number): string {
  const d = new Date(HOY);
  d.setDate(d.getDate() + daysFromToday);
  return d.toISOString();
}

function product(over: Partial<Product> = {}): Product {
  return {
    id: 'p1',
    name: 'Arroz 1 kg',
    barcode: '7801234567890',
    categoryId: null,
    supplierId: null,
    purchasePrice: 1000,
    salePrice: 1450,
    stock: 10,
    minStock: 2,
    unit: 'unidad',
    createdAt: iso(-60),
    updatedAt: iso(-60),
    ...over,
  };
}

function batch(over: Partial<Batch> = {}): Batch {
  const received = over.receivedAt ?? iso(-10);
  return {
    id: 'lot-a',
    productId: 'p1',
    code: '#001',
    initialQuantity: 10,
    availableQuantity: 10,
    unitCost: 1000,
    receivedAt: received,
    supplierId: null,
    createdAt: received,
    updatedAt: received,
    ...over,
  };
}

/** Los dos lotes del enunciado: A más viejo y barato, B más nuevo y caro. */
const LOTE_A = batch({ id: 'A', code: '#001', availableQuantity: 10, initialQuantity: 10, unitCost: 1000, receivedAt: iso(-2) });
const LOTE_B = batch({ id: 'B', code: '#002', availableQuantity: 10, initialQuantity: 10, unitCost: 1200, receivedAt: iso(-1) });

/* ================================================================== */

describe('Caso 1 — un solo lote', () => {
  it('stock 10, venta 3 → queda 7', () => {
    const lotes = [batch({ availableQuantity: 10 })];
    const plan = planConsumption(lotes, 'p1', 3, 'FIFO');
    expect(plan.ok).toBe(true);
    const after = applyConsumption(lotes, plan, iso(0));
    expect(batchStockOf(after, 'p1')).toBe(7);
    expect(plan.totalCost).toBe(3000);
  });
});

describe('Caso 2 — FIFO', () => {
  const lotes = [LOTE_A, LOTE_B];

  it('venta de 12 deja A en 0 y B en 8', () => {
    const plan = planConsumption(lotes, 'p1', 12, 'FIFO');
    expect(plan.ok).toBe(true);
    const after = applyConsumption(lotes, plan, iso(0));
    expect(after.find((b) => b.id === 'A')!.availableQuantity).toBe(0);
    expect(after.find((b) => b.id === 'B')!.availableQuantity).toBe(8);
  });

  it('el costo es 10×1000 + 2×1200 = 12.400', () => {
    const plan = planConsumption(lotes, 'p1', 12, 'FIFO');
    expect(plan.totalCost).toBe(12_400);
    expect(plan.lines).toEqual([
      { batchId: 'A', batchCode: '#001', quantity: 10, unitCost: 1000 },
      { batchId: 'B', batchCode: '#002', quantity: 2, unitCost: 1200 },
    ]);
  });
});

describe('Caso 3 — LIFO', () => {
  const lotes = [LOTE_A, LOTE_B];

  it('venta de 12 deja B en 0 y A en 8', () => {
    const plan = planConsumption(lotes, 'p1', 12, 'LIFO');
    const after = applyConsumption(lotes, plan, iso(0));
    expect(after.find((b) => b.id === 'B')!.availableQuantity).toBe(0);
    expect(after.find((b) => b.id === 'A')!.availableQuantity).toBe(8);
  });

  it('el costo es 10×1200 + 2×1000 = 14.000', () => {
    const plan = planConsumption(lotes, 'p1', 12, 'LIFO');
    expect(plan.totalCost).toBe(14_000);
  });
});

describe('Caso 4 — vencimiento', () => {
  it('marca vencido, por vencer y vigente según los días configurados', () => {
    const vencido = batch({ id: 'v', expiresAt: iso(-1) });
    const porVencer = batch({ id: 'pv', expiresAt: iso(3) });
    const vigente = batch({ id: 'ok', expiresAt: iso(60) });
    const sinFecha = batch({ id: 'sf' });

    expect(batchStatus(vencido, 7, HOY)).toBe('vencido');
    expect(batchStatus(porVencer, 7, HOY)).toBe('por-vencer');
    expect(batchStatus(vigente, 7, HOY)).toBe('vigente');
    expect(batchStatus(sinFecha, 7, HOY)).toBe('sin-vencimiento');
  });

  it('el período de aviso es configurable', () => {
    const b = batch({ expiresAt: iso(10) });
    expect(batchStatus(b, 7, HOY)).toBe('vigente');
    expect(batchStatus(b, 15, HOY)).toBe('por-vencer');
  });

  it('un lote agotado no genera alerta aunque esté vencido', () => {
    const b = batch({ availableQuantity: 0, expiresAt: iso(-5) });
    expect(batchStatus(b, 7, HOY)).toBe('agotado');
    expect(getExpiryOverview([b], 7, HOY).expired).toHaveLength(0);
  });

  it('el resumen cuenta lotes y unidades', () => {
    const overview = getExpiryOverview(
      [
        batch({ id: '1', availableQuantity: 4, expiresAt: iso(-1) }),
        batch({ id: '2', availableQuantity: 6, expiresAt: iso(2) }),
        batch({ id: '3', availableQuantity: 9, expiresAt: iso(90) }),
      ],
      7,
      HOY,
    );
    expect(overview.expired).toHaveLength(1);
    expect(overview.expiredUnits).toBe(4);
    expect(overview.expiringSoon).toHaveLength(1);
    expect(overview.expiringSoonUnits).toBe(6);
  });

  it('cuenta bien los días que faltan', () => {
    expect(daysUntilExpiry(batch({ expiresAt: iso(7) }), HOY)).toBe(7);
    expect(daysUntilExpiry(batch({ expiresAt: iso(-3) }), HOY)).toBe(-3);
    expect(daysUntilExpiry(batch({}), HOY)).toBeNull();
  });
});

describe('Caso 5 — stock insuficiente', () => {
  it('pedir 20 cuando hay 12 no ejecuta nada', () => {
    const lotes = [batch({ availableQuantity: 12 })];
    const plan = planConsumption(lotes, 'p1', 20, 'FIFO');
    expect(plan.ok).toBe(false);
    expect(plan.available).toBe(12);
    expect(plan.requested).toBe(20);
    expect(plan.shortfall).toBe(8);
    // Ni una línea: no hay ejecución parcial.
    expect(plan.lines).toEqual([]);
    expect(applyConsumption(lotes, plan, iso(0))).toBe(lotes);
    expect(describeShortfall(plan)).toContain('Disponible: 12');
    expect(describeShortfall(plan)).toContain('Solicitado: 20');
  });

  it('nunca deja un lote en negativo', () => {
    const lotes = [LOTE_A, LOTE_B];
    const plan = planConsumption(lotes, 'p1', 25, 'FIFO');
    expect(plan.ok).toBe(false);
    const after = applyConsumption(lotes, plan, iso(0));
    expect(after.every((b) => b.availableQuantity >= 0)).toBe(true);
    expect(batchStockOf(after, 'p1')).toBe(20);
  });
});

describe('Caso 6 — producto sin lotes históricos', () => {
  it('sigue funcionando y no pierde stock', () => {
    const p = product({ stock: 50 });
    expect(usesBatches([], p.id)).toBe(false);
    // syncProductStock no toca a los productos sin lotes.
    expect(syncProductStock([p], [], iso(0))[0].stock).toBe(50);
    // Y no puede haber descuadre donde no hay lotes.
    expect(findStockMismatches([p], [])).toEqual([]);
  });

  it('al migrar conserva exactamente las unidades que había', () => {
    const productos = [product({ id: 'p1', stock: 50, purchasePrice: 800 }), product({ id: 'p2', stock: 0 })];
    const preview = previewMigration(productos, []);
    expect(preview.toMigrate).toBe(1);
    expect(preview.totalUnits).toBe(50);

    const creados = buildInitialBatches(productos, [], iso(0));
    expect(creados).toHaveLength(1);
    expect(creados[0].initialQuantity).toBe(50);
    expect(creados[0].unitCost).toBe(800);
    expect(creados[0].isInitial).toBe(true);
    // El stock antes y después coincide: es la validación que exige la migración.
    expect(batchStockOf(creados, 'p1')).toBe(50);
    expect(findStockMismatches(productos, creados)).toEqual([]);
  });

  it('no vuelve a migrar un producto que ya tiene lotes', () => {
    const productos = [product({ id: 'p1', stock: 10 })];
    const existentes = [batch({ productId: 'p1', availableQuantity: 10 })];
    expect(buildInitialBatches(productos, existentes, iso(0))).toHaveLength(0);
    expect(previewMigration(productos, existentes).toMigrate).toBe(0);
  });
});

describe('Caso 7 — código de barras y etiqueta de lote', () => {
  it('sugiere el lote correcto según el método', () => {
    const lotes = [LOTE_A, LOTE_B];
    expect(suggestedBatch(lotes, 'p1', 'FIFO')?.id).toBe('A');
    expect(suggestedBatch(lotes, 'p1', 'LIFO')?.id).toBe('B');
  });

  it('ignora los lotes agotados al sugerir', () => {
    const lotes = [{ ...LOTE_A, availableQuantity: 0 }, LOTE_B];
    expect(suggestedBatch(lotes, 'p1', 'FIFO')?.id).toBe('B');
  });

  it('devuelve null si el producto no tiene lotes disponibles', () => {
    expect(suggestedBatch([], 'p1', 'FIFO')).toBeNull();
  });

  it('reconoce una etiqueta interna de lote y encuentra el lote', () => {
    const b = batch({ id: 'x', code: '#007', receivedAt: '2026-09-12T10:00:00.000Z' });
    const label = batchLabel(b);
    expect(label).toBe('LOT-20260912-007');
    expect(looksLikeBatchLabel(label)).toBe(true);
    expect(looksLikeBatchLabel('7801234567890')).toBe(false);
    expect(findBatchByLabel([b], label)?.id).toBe('x');
  });
});

describe('Caso 8 — múltiples lotes', () => {
  const tres = [
    batch({ id: '1', code: '#001', availableQuantity: 5, unitCost: 900, receivedAt: iso(-30) }),
    batch({ id: '2', code: '#002', availableQuantity: 5, unitCost: 1000, receivedAt: iso(-20) }),
    batch({ id: '3', code: '#003', availableQuantity: 5, unitCost: 1100, receivedAt: iso(-10) }),
  ];

  it('FIFO consume del más viejo al más nuevo', () => {
    expect(consumptionOrder(tres, 'p1', 'FIFO').map((b) => b.id)).toEqual(['1', '2', '3']);
    const plan = planConsumption(tres, 'p1', 12, 'FIFO');
    expect(plan.lines.map((l) => l.batchCode)).toEqual(['#001', '#002', '#003']);
    expect(plan.totalCost).toBe(5 * 900 + 5 * 1000 + 2 * 1100);
  });

  it('LIFO consume del más nuevo al más viejo', () => {
    expect(consumptionOrder(tres, 'p1', 'LIFO').map((b) => b.id)).toEqual(['3', '2', '1']);
    const plan = planConsumption(tres, 'p1', 12, 'LIFO');
    expect(plan.totalCost).toBe(5 * 1100 + 5 * 1000 + 2 * 900);
  });

  it('desempata por correlativo cuando dos lotes entraron el mismo día', () => {
    const mismoDia = [
      batch({ id: 'y', code: '#002', receivedAt: iso(-5) }),
      batch({ id: 'x', code: '#001', receivedAt: iso(-5) }),
    ];
    expect(sortForConsumption(mismoDia, 'FIFO').map((b) => b.code)).toEqual(['#001', '#002']);
    expect(sortForConsumption(mismoDia, 'LIFO').map((b) => b.code)).toEqual(['#002', '#001']);
  });
});

/* ================================================================== */
/* Integridad, ingresos y devoluciones                                 */
/* ================================================================== */

describe('integridad del stock', () => {
  it('detecta cuando el producto y sus lotes no coinciden', () => {
    const p = product({ stock: 20 });
    const lotes = [batch({ availableQuantity: 10 }), batch({ id: 'b2', code: '#002', availableQuantity: 15 })];
    const mismatches = findStockMismatches([p], lotes);
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]).toMatchObject({ productStock: 20, batchStock: 25, difference: 5 });
  });

  it('syncProductStock deja el producto igual a la suma de sus lotes', () => {
    const p = product({ stock: 20 });
    const lotes = [batch({ availableQuantity: 10 }), batch({ id: 'b2', code: '#002', availableQuantity: 15 })];
    const [synced] = syncProductStock([p], lotes, iso(0));
    expect(synced.stock).toBe(25);
    expect(findStockMismatches([synced], lotes)).toEqual([]);
  });
});

describe('ingresos', () => {
  it('dos compras a distinto costo NO se promedian', () => {
    const now = iso(0);
    const primero = buildBatch([], { productId: 'p1', quantity: 20, unitCost: 1000 }, now);
    const segundo = buildBatch([primero], { productId: 'p1', quantity: 30, unitCost: 1150 }, now);

    expect(primero.code).toBe('#001');
    expect(segundo.code).toBe('#002');
    expect(primero.unitCost).toBe(1000);
    expect(segundo.unitCost).toBe(1150);
    expect(batchStockOf([primero, segundo], 'p1')).toBe(50);
    // El valor de inventario usa el costo de CADA lote, no un promedio.
    expect(batchInventoryValueOf([primero, segundo], 'p1')).toBe(20 * 1000 + 30 * 1150);
  });

  it('el correlativo no se repite', () => {
    expect(nextBatchCode([], 'p1')).toBe('#001');
    expect(nextBatchCode([batch({ code: '#001' }), batch({ id: 'z', code: '#009' })], 'p1')).toBe('#010');
  });
});

describe('devoluciones', () => {
  it('vuelve al lote original y recupera su costo', () => {
    const lotes = [LOTE_A, LOTE_B];
    const plan = planReturn(lotes, product(), 3, iso(0), 'A');
    expect(plan.ok).toBe(true);
    expect(plan.newBatch).toBeUndefined();
    expect(plan.totalCost).toBe(3000);
    const after = applyReturn(lotes, plan, iso(0));
    expect(after.find((b) => b.id === 'A')!.availableQuantity).toBe(13);
  });

  it('sin lote original crea un lote de devolución al costo actual', () => {
    const lotes = [LOTE_A];
    const plan = planReturn(lotes, product({ purchasePrice: 950 }), 2, iso(0));
    expect(plan.newBatch).toBeDefined();
    expect(plan.newBatch?.unitCost).toBe(950);
    const after = applyReturn(lotes, plan, iso(0));
    expect(after).toHaveLength(2);
    expect(batchStockOf(after, 'p1')).toBe(12);
    // El lote nuevo no se suma dos veces.
    expect(after.find((b) => b.id === plan.newBatch!.id)!.availableQuantity).toBe(2);
  });
});

describe('utilidad bruta', () => {
  it('calcula el costo real de la mercadería vendida', () => {
    const plan = planConsumption([LOTE_A, LOTE_B], 'p1', 12, 'FIFO');
    const utilidad = grossProfitFrom(plan.lines, 2000);
    expect(utilidad.revenue).toBe(24_000);
    expect(utilidad.cost).toBe(12_400);
    expect(utilidad.profit).toBe(11_600);
    expect(Math.round(utilidad.marginPercent)).toBe(48);
  });

  it('FIFO y LIFO dan utilidades distintas sobre la misma venta', () => {
    const fifo = grossProfitFrom(planConsumption([LOTE_A, LOTE_B], 'p1', 12, 'FIFO').lines, 2000);
    const lifo = grossProfitFrom(planConsumption([LOTE_A, LOTE_B], 'p1', 12, 'LIFO').lines, 2000);
    expect(fifo.cost).toBe(12_400);
    expect(lifo.cost).toBe(14_000);
    expect(fifo.profit).toBeGreaterThan(lifo.profit);
  });
});

describe('decimales', () => {
  it('no arrastra error de coma flotante', () => {
    const lotes = [batch({ availableQuantity: 0.3, unitCost: 1000 })];
    const plan = planConsumption(lotes, 'p1', 0.1, 'FIFO');
    const after = applyConsumption(lotes, plan, iso(0));
    expect(after[0].availableQuantity).toBe(0.2);
    expect(batchStockOf(after, 'p1')).toBe(0.2);
  });
});
