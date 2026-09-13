import type {
  Batch,
  BatchMethod,
  BatchStatus,
  MovementBatchLine,
  Product,
  Settings,
} from '@/types';
import { createId } from '@/utils/id';

/**
 * Servicio de lotes.
 *
 * ----------------------------------------------------------------------------
 * FUENTE DE VERDAD DEL STOCK — leer antes de tocar nada
 * ----------------------------------------------------------------------------
 * El modelo es HÍBRIDO GRADUAL:
 *
 *   · Producto SIN lotes  →  `product.stock` es la fuente de verdad, igual que
 *                            siempre. No cambia nada para él.
 *   · Producto CON lotes  →  la fuente de verdad es `suma(lote.availableQuantity)`,
 *                            y `product.stock` se recalcula desde ahí en cada
 *                            operación. Nunca se escribe a mano.
 *
 * Así no hay migración obligatoria, los datos viejos siguen valiendo, y en los
 * productos que sí usan lotes hay un solo número: el que sale de los lotes.
 * `findStockMismatches()` existe justamente para detectar si algún camino
 * rompiera esa regla.
 *
 * Todas las funciones de este archivo son PURAS: no tocan el store ni el
 * almacenamiento. Calculan y devuelven. Quien aplica es `StoreContext`.
 */

/* ================================================================== */
/* Consultas básicas                                                   */
/* ================================================================== */

export function batchesOf(batches: Batch[], productId: string): Batch[] {
  return batches.filter((b) => b.productId === productId);
}

/** Lotes que todavía tienen mercadería. */
export function activeBatchesOf(batches: Batch[], productId: string): Batch[] {
  return batchesOf(batches, productId).filter((b) => b.availableQuantity > 0);
}

/** true si el producto está trabajando con lotes. */
export function usesBatches(batches: Batch[], productId: string): boolean {
  return batches.some((b) => b.productId === productId);
}

/** Stock que surge de los lotes. Es la fuente de verdad cuando hay lotes. */
export function batchStockOf(batches: Batch[], productId: string): number {
  return roundQty(
    batchesOf(batches, productId).reduce((sum, b) => sum + Math.max(0, b.availableQuantity), 0),
  );
}

/** Valor de inventario real: cada lote a SU costo, no al costo actual del producto. */
export function batchInventoryValueOf(batches: Batch[], productId: string): number {
  return batchesOf(batches, productId).reduce(
    (sum, b) => sum + Math.max(0, b.availableQuantity) * b.unitCost,
    0,
  );
}

/** Redondeo a 3 decimales: evita que 0.1 + 0.2 deje 0.30000000000000004. */
export function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/* ================================================================== */
/* Correlativo                                                         */
/* ================================================================== */

/** Siguiente código dentro del producto: #001, #002, … */
export function nextBatchCode(batches: Batch[], productId: string): string {
  const existing = batchesOf(batches, productId);
  let max = 0;
  for (const b of existing) {
    const n = Number(String(b.code).replace(/[^\d]/g, ''));
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `#${String(max + 1).padStart(3, '0')}`;
}

/**
 * Etiqueta interna imprimible del lote.
 * No se asume que el proveedor traiga código de lote escaneable: éste es
 * nuestro, y el lector lo reconoce por el prefijo.
 */
export const BATCH_LABEL_PREFIX = 'LOT-';

export function batchLabel(batch: Batch): string {
  const date = new Date(batch.receivedAt);
  const stamp = Number.isNaN(date.getTime())
    ? '00000000'
    : `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
  return `${BATCH_LABEL_PREFIX}${stamp}-${String(batch.code).replace(/[^\d]/g, '').padStart(3, '0')}`;
}

/** true si el texto escaneado parece una etiqueta interna de lote. */
export function looksLikeBatchLabel(raw: string): boolean {
  return /^LOT-\d{8}-\d{1,4}$/i.test(raw.trim());
}

/** Encuentra el lote al que apunta una etiqueta interna. */
export function findBatchByLabel(batches: Batch[], raw: string): Batch | null {
  const target = raw.trim().toUpperCase();
  return batches.find((b) => batchLabel(b).toUpperCase() === target) ?? null;
}

/** Encuentra un lote por el número impreso que trae el proveedor. */
export function findBatchBySupplierNumber(batches: Batch[], raw: string): Batch | null {
  const target = raw.trim().toLowerCase();
  if (!target) return null;
  return batches.find((b) => (b.supplierBatchNumber ?? '').trim().toLowerCase() === target) ?? null;
}

/* ================================================================== */
/* Vencimientos                                                        */
/* ================================================================== */

const MS_PER_DAY = 86_400_000;

/** Días que faltan para el vencimiento. Negativo si ya venció. */
export function daysUntilExpiry(batch: Batch, today = new Date()): number | null {
  if (!batch.expiresAt) return null;
  const expiry = new Date(batch.expiresAt);
  if (Number.isNaN(expiry.getTime())) return null;
  const a = Date.UTC(expiry.getFullYear(), expiry.getMonth(), expiry.getDate());
  const b = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((a - b) / MS_PER_DAY);
}

export function batchStatus(batch: Batch, alertDays: number, today = new Date()): BatchStatus {
  if (batch.availableQuantity <= 0) return 'agotado';
  const days = daysUntilExpiry(batch, today);
  if (days === null) return 'sin-vencimiento';
  if (days < 0) return 'vencido';
  if (days <= alertDays) return 'por-vencer';
  return 'vigente';
}

export const BATCH_STATUS_LABEL: Record<BatchStatus, string> = {
  vencido: 'Vencido',
  'por-vencer': 'Por vencer',
  vigente: 'Vigente',
  'sin-vencimiento': 'Sin vencimiento',
  agotado: 'Agotado',
};

/** Icono textual: el estado nunca se distingue sólo por color. */
export const BATCH_STATUS_ICON: Record<BatchStatus, string> = {
  vencido: '⛔',
  'por-vencer': '⚠',
  vigente: '✓',
  'sin-vencimiento': '–',
  agotado: '∅',
};

export function describeExpiry(batch: Batch, alertDays: number, today = new Date()): string {
  const status = batchStatus(batch, alertDays, today);
  const days = daysUntilExpiry(batch, today);
  if (status === 'agotado') return 'Lote agotado';
  if (days === null) return 'Sin vencimiento';
  if (days < 0) return `Venció hace ${Math.abs(days)} día${Math.abs(days) === 1 ? '' : 's'}`;
  if (days === 0) return 'Vence hoy';
  return `Vence en ${days} día${days === 1 ? '' : 's'}`;
}

export interface ExpiryOverview {
  expired: Batch[];
  expiringSoon: Batch[];
  /** Unidades en juego, para poder decir "12 unidades vencidas". */
  expiredUnits: number;
  expiringSoonUnits: number;
}

export function getExpiryOverview(batches: Batch[], alertDays: number, today = new Date()): ExpiryOverview {
  const expired: Batch[] = [];
  const expiringSoon: Batch[] = [];
  for (const batch of batches) {
    const status = batchStatus(batch, alertDays, today);
    if (status === 'vencido') expired.push(batch);
    else if (status === 'por-vencer') expiringSoon.push(batch);
  }
  const sortByExpiry = (a: Batch, b: Batch) => (a.expiresAt ?? '').localeCompare(b.expiresAt ?? '');
  return {
    expired: expired.sort(sortByExpiry),
    expiringSoon: expiringSoon.sort(sortByExpiry),
    expiredUnits: roundQty(expired.reduce((s, b) => s + b.availableQuantity, 0)),
    expiringSoonUnits: roundQty(expiringSoon.reduce((s, b) => s + b.availableQuantity, 0)),
  };
}

/* ================================================================== */
/* Orden de consumo — FIFO / LIFO                                      */
/* ================================================================== */

/**
 * Ordena los lotes según el método configurado.
 *
 * FIFO: sale primero el recibido más antiguo.
 * LIFO: sale primero el recibido más reciente.
 *
 * Cuando dos lotes entraron el mismo día se desempata por el correlativo, para
 * que el resultado sea siempre el mismo y no dependa del orden de la lista.
 */
export function sortForConsumption(batches: Batch[], method: BatchMethod): Batch[] {
  const dir = method === 'FIFO' ? 1 : -1;
  return [...batches].sort((a, b) => {
    const byDate = a.receivedAt.localeCompare(b.receivedAt);
    if (byDate !== 0) return byDate * dir;
    const byCode = a.code.localeCompare(b.code, 'es', { numeric: true });
    if (byCode !== 0) return byCode * dir;
    return a.id.localeCompare(b.id) * dir;
  });
}

/** El lote que el sistema propone usar para la próxima salida. */
export function suggestedBatch(
  batches: Batch[],
  productId: string,
  method: BatchMethod,
): Batch | null {
  const ordered = sortForConsumption(activeBatchesOf(batches, productId), method);
  return ordered[0] ?? null;
}

/** Lotes ordenados como se van a ir consumiendo. Para mostrar en el lector. */
export function consumptionOrder(
  batches: Batch[],
  productId: string,
  method: BatchMethod,
): Batch[] {
  return sortForConsumption(activeBatchesOf(batches, productId), method);
}

/* ================================================================== */
/* Plan de consumo (salidas)                                           */
/* ================================================================== */

export interface ConsumptionPlan {
  /** De qué lote sale cada parte. Vacío si no se puede cumplir. */
  lines: MovementBatchLine[];
  /** Costo real de la mercadería que sale. */
  totalCost: number;
  /** Cantidad que NO se pudo cubrir. Si es > 0 la operación no es válida. */
  shortfall: number;
  /** Disponible total en los lotes del producto. */
  available: number;
  requested: number;
  ok: boolean;
}

/**
 * Calcula de qué lotes saldría una cantidad, SIN modificar nada.
 *
 * Es deliberadamente un cálculo previo: la operación se valida completa antes
 * de escribir. Si falta stock, `ok` es false y el llamador no aplica nada —
 * así nunca queda "lote A descontado, lote B sin descontar".
 */
export function planConsumption(
  batches: Batch[],
  productId: string,
  quantity: number,
  method: BatchMethod,
): ConsumptionPlan {
  const available = batchStockOf(batches, productId);
  const requested = roundQty(quantity);

  if (!Number.isFinite(requested) || requested <= 0) {
    return { lines: [], totalCost: 0, shortfall: 0, available, requested: 0, ok: false };
  }

  const ordered = sortForConsumption(activeBatchesOf(batches, productId), method);
  const lines: MovementBatchLine[] = [];
  let pending = requested;
  let totalCost = 0;

  for (const batch of ordered) {
    if (pending <= 0) break;
    const take = roundQty(Math.min(batch.availableQuantity, pending));
    if (take <= 0) continue;
    lines.push({
      batchId: batch.id,
      batchCode: batch.code,
      quantity: take,
      unitCost: batch.unitCost,
    });
    totalCost += take * batch.unitCost;
    pending = roundQty(pending - take);
  }

  const shortfall = roundQty(Math.max(0, pending));
  return {
    lines: shortfall > 0 ? [] : lines,
    totalCost: shortfall > 0 ? 0 : roundMoney(totalCost),
    shortfall,
    available,
    requested,
    ok: shortfall === 0,
  };
}

/** Mensaje claro cuando no alcanza el stock. */
export function describeShortfall(plan: ConsumptionPlan): string {
  return `Stock insuficiente. Disponible: ${plan.available}. Solicitado: ${plan.requested}.`;
}

/**
 * Aplica un plan de consumo a la lista de lotes.
 * Devuelve una lista NUEVA; no muta la original. Sólo se llama cuando
 * `plan.ok` es true, así la operación es atómica desde el punto de vista
 * lógico: o se aplican todas las líneas o no se aplica ninguna.
 */
export function applyConsumption(batches: Batch[], plan: ConsumptionPlan, now: string): Batch[] {
  if (!plan.ok || plan.lines.length === 0) return batches;
  const byId = new Map(plan.lines.map((l) => [l.batchId, l.quantity]));
  return batches.map((batch) => {
    const take = byId.get(batch.id);
    if (take === undefined) return batch;
    return {
      ...batch,
      availableQuantity: roundQty(Math.max(0, batch.availableQuantity - take)),
      updatedAt: now,
    };
  });
}

/* ================================================================== */
/* Devoluciones                                                        */
/* ================================================================== */

export interface ReturnPlan {
  lines: MovementBatchLine[];
  totalCost: number;
  /** Lote nuevo a crear cuando no se puede identificar el lote original. */
  newBatch?: Batch;
  ok: boolean;
}

/**
 * Devolución de venta.
 *
 * Si se sabe de qué lote salió, la mercadería vuelve a ese lote y recupera su
 * costo original — que es lo que hace que la utilidad quede bien calculada.
 * Si no se sabe, se crea un lote de devolución con el costo actual del
 * producto, para no inventar un costo que no existió.
 */
export function planReturn(
  batches: Batch[],
  product: Product,
  quantity: number,
  now: string,
  originalBatchId?: string,
): ReturnPlan {
  const qty = roundQty(quantity);
  if (!Number.isFinite(qty) || qty <= 0) return { lines: [], totalCost: 0, ok: false };

  if (originalBatchId) {
    const batch = batches.find((b) => b.id === originalBatchId && b.productId === product.id);
    if (batch) {
      return {
        lines: [{ batchId: batch.id, batchCode: batch.code, quantity: qty, unitCost: batch.unitCost }],
        totalCost: roundMoney(qty * batch.unitCost),
        ok: true,
      };
    }
  }

  const newBatch: Batch = {
    id: createId('lot'),
    productId: product.id,
    code: nextBatchCode(batches, product.id),
    initialQuantity: qty,
    availableQuantity: qty,
    unitCost: product.purchasePrice,
    receivedAt: now,
    supplierId: product.supplierId,
    purchaseReference: 'Devolución de venta',
    createdAt: now,
    updatedAt: now,
  };
  return {
    lines: [{ batchId: newBatch.id, batchCode: newBatch.code, quantity: qty, unitCost: newBatch.unitCost }],
    totalCost: roundMoney(qty * newBatch.unitCost),
    newBatch,
    ok: true,
  };
}

/** Devuelve mercadería a los lotes indicados. Lista nueva, sin mutar. */
export function applyReturn(batches: Batch[], plan: ReturnPlan, now: string): Batch[] {
  if (!plan.ok) return batches;
  const withNew = plan.newBatch ? [...batches, plan.newBatch] : batches;
  const byId = new Map(plan.lines.map((l) => [l.batchId, l.quantity]));
  return withNew.map((batch) => {
    const give = byId.get(batch.id);
    if (give === undefined) return batch;
    // Un lote nuevo ya viene con la cantidad puesta: no se suma dos veces.
    if (plan.newBatch && batch.id === plan.newBatch.id) return batch;
    return {
      ...batch,
      availableQuantity: roundQty(batch.availableQuantity + give),
      updatedAt: now,
    };
  });
}

/* ================================================================== */
/* Ingresos                                                            */
/* ================================================================== */

export interface NewBatchInput {
  productId: string;
  quantity: number;
  unitCost: number;
  receivedAt?: string;
  expiresAt?: string;
  supplierBatchNumber?: string;
  purchaseReference?: string;
  supplierId?: string | null;
}

/**
 * Crea un lote para un ingreso de stock.
 *
 * Cada entrada genera SU lote: dos compras al mismo producto a costos
 * distintos no se promedian, quedan separadas. Eso es lo que permite calcular
 * después el costo real de cada salida.
 */
export function buildBatch(batches: Batch[], input: NewBatchInput, now: string): Batch {
  const quantity = roundQty(input.quantity);
  return {
    id: createId('lot'),
    productId: input.productId,
    code: nextBatchCode(batches, input.productId),
    initialQuantity: quantity,
    availableQuantity: quantity,
    unitCost: Number.isFinite(input.unitCost) && input.unitCost >= 0 ? input.unitCost : 0,
    receivedAt: input.receivedAt ?? now,
    expiresAt: input.expiresAt || undefined,
    supplierBatchNumber: input.supplierBatchNumber || undefined,
    purchaseReference: input.purchaseReference || undefined,
    supplierId: input.supplierId ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

/* ================================================================== */
/* Migración de stock existente                                        */
/* ================================================================== */

export interface MigrationPreviewRow {
  productId: string;
  productName: string;
  stock: number;
  unitCost: number;
  /** true si el producto ya tiene lotes y por lo tanto se saltea. */
  alreadyHasBatches: boolean;
  /** true si no tiene stock que migrar. */
  nothingToMigrate: boolean;
}

export interface MigrationPreview {
  rows: MigrationPreviewRow[];
  /** Productos que van a recibir un lote inicial. */
  toMigrate: number;
  skipped: number;
  totalUnits: number;
  /** Productos sin costo de compra: el lote quedaría con costo 0. */
  withoutCost: number;
}

/**
 * Calcula qué pasaría al activar lotes sobre el stock que ya existe.
 * No modifica nada: es lo que se le muestra al usuario antes de decidir.
 */
export function previewMigration(products: Product[], batches: Batch[]): MigrationPreview {
  const rows = products.map<MigrationPreviewRow>((p) => ({
    productId: p.id,
    productName: p.name,
    stock: p.stock,
    unitCost: p.purchasePrice,
    alreadyHasBatches: usesBatches(batches, p.id),
    nothingToMigrate: p.stock <= 0,
  }));

  const migrables = rows.filter((r) => !r.alreadyHasBatches && !r.nothingToMigrate);
  return {
    rows,
    toMigrate: migrables.length,
    skipped: rows.length - migrables.length,
    totalUnits: roundQty(migrables.reduce((s, r) => s + r.stock, 0)),
    withoutCost: migrables.filter((r) => r.unitCost <= 0).length,
  };
}

/**
 * Crea los lotes iniciales para el stock existente.
 *
 * El lote histórico lleva el costo de compra conocido del producto y la fecha
 * de la migración, porque es lo único que sabemos con certeza: inventar fechas
 * de recepción que nunca se registraron sería peor que decir la verdad.
 */
export function buildInitialBatches(
  products: Product[],
  batches: Batch[],
  now: string,
  onlyProductIds?: string[],
): Batch[] {
  const filter = onlyProductIds ? new Set(onlyProductIds) : null;
  const created: Batch[] = [];
  for (const product of products) {
    if (filter && !filter.has(product.id)) continue;
    if (product.stock <= 0) continue;
    if (usesBatches(batches, product.id)) continue;
    created.push({
      id: createId('lot'),
      productId: product.id,
      code: '#001',
      initialQuantity: product.stock,
      availableQuantity: product.stock,
      unitCost: product.purchasePrice,
      receivedAt: now,
      supplierId: product.supplierId,
      purchaseReference: 'Lote inicial (stock histórico)',
      isInitial: true,
      createdAt: now,
      updatedAt: now,
    });
  }
  return created;
}

/* ================================================================== */
/* Integridad                                                          */
/* ================================================================== */

export interface StockMismatch {
  productId: string;
  productName: string;
  productStock: number;
  batchStock: number;
  difference: number;
}

/**
 * Compara el stock del producto contra la suma de sus lotes.
 *
 * Sólo mira los productos que tienen lotes: los que no, no pueden descuadrar.
 * Si esta función devuelve algo, hay un camino escribiendo `product.stock` sin
 * pasar por los lotes y es un bug que hay que arreglar, no un aviso a ignorar.
 */
export function findStockMismatches(products: Product[], batches: Batch[]): StockMismatch[] {
  const out: StockMismatch[] = [];
  for (const product of products) {
    if (!usesBatches(batches, product.id)) continue;
    const batchStock = batchStockOf(batches, product.id);
    if (roundQty(Math.abs(batchStock - product.stock)) > 0.001) {
      out.push({
        productId: product.id,
        productName: product.name,
        productStock: product.stock,
        batchStock,
        difference: roundQty(batchStock - product.stock),
      });
    }
  }
  return out;
}

/**
 * Deja el `stock` de cada producto con lotes igual a la suma de sus lotes.
 * Los productos sin lotes se devuelven intactos.
 */
export function syncProductStock(products: Product[], batches: Batch[], now: string): Product[] {
  const withBatches = new Set(batches.map((b) => b.productId));
  return products.map((product) => {
    if (!withBatches.has(product.id)) return product;
    const stock = batchStockOf(batches, product.id);
    if (roundQty(Math.abs(stock - product.stock)) <= 0.001) return product;
    return { ...product, stock, updatedAt: now };
  });
}

/* ================================================================== */
/* Costo de venta / utilidad — base para la parte financiera            */
/* ================================================================== */

export interface GrossProfit {
  revenue: number;
  cost: number;
  profit: number;
  marginPercent: number;
}

/**
 * Utilidad bruta de una salida, con el costo REAL de los lotes consumidos.
 *
 * Es el puente hacia la Fase 4: cuando exista el módulo de ventas, la venta va
 * a traer su `batchLines` y esta función da el costo de mercadería vendida sin
 * tener que estimar nada.
 */
export function grossProfitFrom(lines: MovementBatchLine[], salePrice: number): GrossProfit {
  const quantity = lines.reduce((s, l) => s + l.quantity, 0);
  const cost = roundMoney(lines.reduce((s, l) => s + l.quantity * l.unitCost, 0));
  const revenue = roundMoney(quantity * salePrice);
  const profit = roundMoney(revenue - cost);
  return {
    revenue,
    cost,
    profit,
    marginPercent: revenue > 0 ? roundMoney((profit / revenue) * 100) : 0,
  };
}

/** Resumen legible de un plan de consumo, para mostrar antes de confirmar. */
export function describeConsumption(plan: ConsumptionPlan): string {
  if (!plan.ok) return describeShortfall(plan);
  if (plan.lines.length === 0) return 'Sin lotes afectados.';
  const detalle = plan.lines
    .map((l) => `${l.quantity} × ${l.batchCode} a ${l.unitCost}`)
    .join(' + ');
  return `${detalle} = ${plan.totalCost}`;
}

/* ================================================================== */
/* Helpers de configuración                                            */
/* ================================================================== */

export function batchMethodOf(settings: Settings): BatchMethod {
  return settings.batchMethod === 'LIFO' ? 'LIFO' : 'FIFO';
}

export function expiryAlertDaysOf(settings: Settings): number {
  const value = Number(settings.expiryAlertDays);
  return Number.isFinite(value) && value >= 0 ? Math.round(value) : 7;
}
