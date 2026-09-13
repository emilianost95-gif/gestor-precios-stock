import type {
  ActivityLog,
  Batch,
  Category,
  DatabaseSnapshot,
  PriceChange,
  Product,
  Settings,
  StockMovement,
  Supplier,
} from '@/types';
import { SCHEMA_VERSION } from '@/storage/adapter';
import { DEFAULT_SETTINGS } from '@/data/defaults';
import { normalizeText } from '@/utils/format';
import { createId } from '@/utils/id';
import { findStockMismatches, syncProductStock } from './batchService';

export interface BackupValidationResult {
  ok: boolean;
  snapshot?: DatabaseSnapshot;
  errors: string[];
  warnings: string[];
  summary?: {
    products: number;
    categories: number;
    suppliers: number;
    batches: number;
    movements: number;
    exportedAt: string;
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/**
 * Valida un archivo de respaldo ANTES de reemplazar los datos actuales.
 * Nunca confía en el archivo: revisa estructura, tipos y campos obligatorios.
 */
export function validateBackup(rawJson: string): BackupValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, errors: ['El archivo no es un JSON válido.'], warnings };
  }

  if (!isObject(parsed)) {
    return { ok: false, errors: ['El archivo no tiene el formato esperado.'], warnings };
  }

  if (!Array.isArray(parsed.products)) {
    errors.push('El respaldo no contiene la lista de productos.');
  }
  if (typeof parsed.version === 'number' && parsed.version > SCHEMA_VERSION) {
    warnings.push(
      `El respaldo fue creado con una versión más nueva (v${parsed.version}). Puede que algunos campos se ignoren.`,
    );
  }

  if (errors.length > 0) return { ok: false, errors, warnings };

  const rawProducts = asArray<Record<string, unknown>>(parsed.products);
  const products: Product[] = [];
  rawProducts.forEach((p, index) => {
    if (!isObject(p) || typeof p.name !== 'string' || !p.name.trim()) {
      warnings.push(`Producto #${index + 1} descartado: no tiene nombre.`);
      return;
    }
    const salePrice = Number(p.salePrice);
    const purchasePrice = Number(p.purchasePrice);
    const stock = Number(p.stock);
    const minStock = Number(p.minStock);
    if (!Number.isFinite(salePrice) || salePrice < 0) {
      warnings.push(`Producto "${p.name}" descartado: precio de venta inválido.`);
      return;
    }
    const now = new Date().toISOString();
    products.push({
      id: typeof p.id === 'string' && p.id ? p.id : `prd_${index}_${Date.now().toString(36)}`,
      name: p.name.trim(),
      barcode: typeof p.barcode === 'string' ? p.barcode : undefined,
      categoryId: typeof p.categoryId === 'string' ? p.categoryId : null,
      supplierId: typeof p.supplierId === 'string' ? p.supplierId : null,
      purchasePrice: Number.isFinite(purchasePrice) && purchasePrice >= 0 ? purchasePrice : 0,
      salePrice,
      stock: Number.isFinite(stock) && stock >= 0 ? stock : 0,
      minStock: Number.isFinite(minStock) && minStock >= 0 ? minStock : 0,
      unit: (typeof p.unit === 'string' ? p.unit : 'unidad') as Product['unit'],
      description: typeof p.description === 'string' ? p.description : undefined,
      imageUrl: typeof p.imageUrl === 'string' ? p.imageUrl : undefined,
      createdAt: typeof p.createdAt === 'string' ? p.createdAt : now,
      updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : now,
    });
  });

  if (products.length === 0) {
    errors.push('El respaldo no tiene ningún producto válido.');
    return { ok: false, errors, warnings };
  }

  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    ...(isObject(parsed.settings) ? (parsed.settings as Partial<Settings>) : {}),
    updatedAt: new Date().toISOString(),
  };

  /* ---- Lotes ---- */
  // Un respaldo v1 no trae lotes: es una lista vacía y el respaldo sigue
  // siendo perfectamente válido.
  const productIds = new Set(products.map((p) => p.id));
  const rawBatches = asArray<Record<string, unknown>>(parsed.batches);
  const batches: Batch[] = [];
  rawBatches.forEach((b, index) => {
    if (!isObject(b) || typeof b.productId !== 'string') return;
    if (!productIds.has(b.productId)) {
      warnings.push(`Lote #${index + 1} descartado: su producto no está en el respaldo.`);
      return;
    }
    const initial = Number(b.initialQuantity);
    const available = Number(b.availableQuantity);
    const unitCost = Number(b.unitCost);
    if (!Number.isFinite(available) || available < 0) {
      warnings.push(`Lote #${index + 1} descartado: cantidad disponible inválida.`);
      return;
    }
    const now = new Date().toISOString();
    batches.push({
      id: typeof b.id === 'string' && b.id ? b.id : createId('lot'),
      productId: b.productId,
      code: typeof b.code === 'string' && b.code ? b.code : `#${String(index + 1).padStart(3, '0')}`,
      initialQuantity: Number.isFinite(initial) && initial >= 0 ? initial : available,
      availableQuantity: available,
      unitCost: Number.isFinite(unitCost) && unitCost >= 0 ? unitCost : 0,
      receivedAt: typeof b.receivedAt === 'string' ? b.receivedAt : now,
      expiresAt: typeof b.expiresAt === 'string' ? b.expiresAt : undefined,
      supplierBatchNumber: typeof b.supplierBatchNumber === 'string' ? b.supplierBatchNumber : undefined,
      purchaseReference: typeof b.purchaseReference === 'string' ? b.purchaseReference : undefined,
      supplierId: typeof b.supplierId === 'string' ? b.supplierId : null,
      isInitial: b.isInitial === true,
      createdAt: typeof b.createdAt === 'string' ? b.createdAt : now,
      updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt : now,
    });
  });

  // Si el respaldo trae lotes que no cuadran con el stock del producto se
  // avisa, pero no se descarta nada: el usuario decide.
  for (const mismatch of findStockMismatches(products, batches)) {
    warnings.push(
      `"${mismatch.productName}": el stock del respaldo (${mismatch.productStock}) no coincide con la suma de sus lotes (${mismatch.batchStock}). Se va a usar el de los lotes.`,
    );
  }

  const snapshot: DatabaseSnapshot = {
    version: SCHEMA_VERSION,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    // Con lotes presentes, el stock se deriva de ellos.
    products: syncProductStock(products, batches, new Date().toISOString()),
    categories: asArray(parsed.categories),
    suppliers: asArray(parsed.suppliers),
    batches,
    movements: asArray(parsed.movements),
    priceChanges: asArray(parsed.priceChanges),
    activity: asArray(parsed.activity),
    settings,
  };

  return {
    ok: true,
    snapshot,
    errors,
    warnings,
    summary: {
      products: snapshot.products.length,
      categories: snapshot.categories.length,
      suppliers: snapshot.suppliers.length,
      batches: snapshot.batches.length,
      movements: snapshot.movements.length,
      exportedAt: snapshot.exportedAt,
    },
  };
}

export function snapshotToJSON(snapshot: DatabaseSnapshot): string {
  return JSON.stringify({ ...snapshot, exportedAt: new Date().toISOString() }, null, 2);
}

/* ================================================================== */
/* Fusión de respaldos                                                 */
/* ================================================================== */

/**
 * Restaurar reemplaza todo; fusionar integra. La fusión NUNCA borra: en el
 * peor caso deja los datos como estaban. Los conflictos (un producto que
 * existe de los dos lados) los resuelve el usuario con una política explícita.
 */
export type MergeConflictPolicy = 'mantener-actuales' | 'usar-respaldo';

export interface MergeAnalysis {
  currentProducts: number;
  backupProducts: number;
  /** Productos que existen de los dos lados (mismo código de barras o nombre). */
  matches: number;
  /** Productos del respaldo que no existen todavía. */
  newProducts: number;
  newCategories: number;
  newSuppliers: number;
  /** Movimientos del respaldo que no están en el historial actual. */
  newMovements: number;
  /** Lotes que aporta el respaldo. */
  newBatches: number;
  /** Nombres de los primeros conflictos, para poder mostrarlos. */
  sampleMatches: string[];
}

function productKeyMaps(products: Product[]) {
  const byBarcode = new Map<string, Product>();
  const byName = new Map<string, Product>();
  for (const p of products) {
    if (p.barcode) byBarcode.set(normalizeText(p.barcode), p);
    byName.set(normalizeText(p.name), p);
  }
  return { byBarcode, byName };
}

function findCounterpart(
  product: Product,
  byBarcode: Map<string, Product>,
  byName: Map<string, Product>,
): Product | null {
  if (product.barcode) {
    const hit = byBarcode.get(normalizeText(product.barcode));
    if (hit) return hit;
  }
  return byName.get(normalizeText(product.name)) ?? null;
}

/** Calcula qué pasaría al fusionar, SIN modificar nada. */
export function analyzeMerge(current: DatabaseSnapshot, incoming: DatabaseSnapshot): MergeAnalysis {
  const { byBarcode, byName } = productKeyMaps(current.products);
  const currentCategoryNames = new Set(current.categories.map((c) => normalizeText(c.name)));
  const currentSupplierNames = new Set(current.suppliers.map((s) => normalizeText(s.name)));
  const currentMovementIds = new Set(current.movements.map((m) => m.id));

  const sampleMatches: string[] = [];
  let matches = 0;
  for (const p of incoming.products) {
    if (findCounterpart(p, byBarcode, byName)) {
      matches += 1;
      if (sampleMatches.length < 6) sampleMatches.push(p.name);
    }
  }

  return {
    currentProducts: current.products.length,
    backupProducts: incoming.products.length,
    matches,
    newProducts: incoming.products.length - matches,
    newCategories: incoming.categories.filter((c) => !currentCategoryNames.has(normalizeText(c.name))).length,
    newSuppliers: incoming.suppliers.filter((s) => !currentSupplierNames.has(normalizeText(s.name))).length,
    newMovements: incoming.movements.filter((m) => !currentMovementIds.has(m.id)).length,
    newBatches: (incoming.batches ?? []).length,
    sampleMatches,
  };
}

const MAX_MOVEMENTS = 1000;
const MAX_PRICE_CHANGES = 600;
const MAX_ACTIVITY = 400;

function byDateDesc(a: { date: string }, b: { date: string }): number {
  return b.date.localeCompare(a.date);
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/**
 * Fusiona un respaldo con los datos actuales.
 *
 * Reglas, en orden de importancia:
 *  1. No se borra nada. Lo que existe hoy sigue existiendo.
 *  2. Las categorías y proveedores se emparejan por nombre; los ids del
 *     respaldo se reescriben para apuntar a los que ya existen.
 *  3. Los productos se emparejan por código de barras y, si no hay, por nombre.
 *     Los conflictos los decide `policy`.
 *  4. Los movimientos, cambios de precio y actividad se unen por id, se
 *     reordenan por fecha y se recortan al mismo tope que usa el store.
 *  5. La configuración actual NO se pisa nunca: es del dispositivo, no del
 *     archivo.
 */
export function mergeSnapshots(
  current: DatabaseSnapshot,
  incoming: DatabaseSnapshot,
  policy: MergeConflictPolicy,
): { snapshot: DatabaseSnapshot; created: number; updated: number; kept: number } {
  const now = new Date().toISOString();

  /* --- Categorías --- */
  const categories: Category[] = [...current.categories];
  const categoryIdMap = new Map<string, string>();
  const categoryByName = new Map(categories.map((c) => [normalizeText(c.name), c]));
  const usedCategoryIds = new Set(categories.map((c) => c.id));
  for (const c of incoming.categories) {
    if (!c || typeof c.name !== 'string' || !c.name.trim()) continue;
    const key = normalizeText(c.name);
    const existing = categoryByName.get(key);
    if (existing) {
      categoryIdMap.set(c.id, existing.id);
      continue;
    }
    const id = usedCategoryIds.has(c.id) ? createId('cat') : c.id;
    const created: Category = {
      ...c,
      id,
      createdAt: c.createdAt ?? now,
      updatedAt: c.updatedAt ?? now,
      color: c.color ?? '#64748b',
    };
    categories.push(created);
    categoryByName.set(key, created);
    usedCategoryIds.add(id);
    categoryIdMap.set(c.id, id);
  }

  /* --- Proveedores --- */
  const suppliers: Supplier[] = [...current.suppliers];
  const supplierIdMap = new Map<string, string>();
  const supplierByName = new Map(suppliers.map((s) => [normalizeText(s.name), s]));
  const usedSupplierIds = new Set(suppliers.map((s) => s.id));
  for (const s of incoming.suppliers) {
    if (!s || typeof s.name !== 'string' || !s.name.trim()) continue;
    const key = normalizeText(s.name);
    const existing = supplierByName.get(key);
    if (existing) {
      supplierIdMap.set(s.id, existing.id);
      continue;
    }
    const id = usedSupplierIds.has(s.id) ? createId('sup') : s.id;
    const created: Supplier = { ...s, id, createdAt: s.createdAt ?? now, updatedAt: s.updatedAt ?? now };
    suppliers.push(created);
    supplierByName.set(key, created);
    usedSupplierIds.add(id);
    supplierIdMap.set(s.id, id);
  }

  const remapCategory = (id: string | null): string | null =>
    id ? (categoryIdMap.get(id) ?? (usedCategoryIds.has(id) ? id : null)) : null;
  const remapSupplier = (id: string | null): string | null =>
    id ? (supplierIdMap.get(id) ?? (usedSupplierIds.has(id) ? id : null)) : null;

  /* --- Productos --- */
  const products: Product[] = [...current.products];
  const productIdMap = new Map<string, string>();
  const usedProductIds = new Set(products.map((p) => p.id));
  const { byBarcode, byName } = productKeyMaps(products);
  let created = 0;
  let updated = 0;
  let kept = 0;

  for (const incomingProduct of incoming.products) {
    const counterpart = findCounterpart(incomingProduct, byBarcode, byName);
    if (counterpart) {
      productIdMap.set(incomingProduct.id, counterpart.id);
      if (policy === 'usar-respaldo') {
        const index = products.findIndex((p) => p.id === counterpart.id);
        products[index] = {
          ...counterpart,
          name: incomingProduct.name,
          barcode: incomingProduct.barcode || counterpart.barcode,
          categoryId: remapCategory(incomingProduct.categoryId) ?? counterpart.categoryId,
          supplierId: remapSupplier(incomingProduct.supplierId) ?? counterpart.supplierId,
          purchasePrice: incomingProduct.purchasePrice,
          salePrice: incomingProduct.salePrice,
          stock: incomingProduct.stock,
          minStock: incomingProduct.minStock,
          unit: incomingProduct.unit,
          description: incomingProduct.description || counterpart.description,
          imageUrl: incomingProduct.imageUrl || counterpart.imageUrl,
          updatedAt: now,
        };
        updated += 1;
      } else {
        kept += 1;
      }
      continue;
    }

    const id = usedProductIds.has(incomingProduct.id) ? createId('p') : incomingProduct.id;
    const product: Product = {
      ...incomingProduct,
      id,
      categoryId: remapCategory(incomingProduct.categoryId),
      supplierId: remapSupplier(incomingProduct.supplierId),
      createdAt: incomingProduct.createdAt ?? now,
      updatedAt: incomingProduct.updatedAt ?? now,
    };
    products.push(product);
    usedProductIds.add(id);
    productIdMap.set(incomingProduct.id, id);
    if (product.barcode) byBarcode.set(normalizeText(product.barcode), product);
    byName.set(normalizeText(product.name), product);
    created += 1;
  }

  const remapProduct = (id: string): string => productIdMap.get(id) ?? id;

  /* --- Lotes ---
   * Los lotes siguen al producto que "gana":
   *   · producto nuevo            → vienen sus lotes
   *   · repetido + usar respaldo  → si el respaldo trae lotes, reemplazan a los
   *                                 actuales; si no trae, quedan los actuales
   *   · repetido + mantener míos  → quedan los actuales
   * Nunca se suman los lotes de los dos lados: eso duplicaría el stock.
   */
  const incomingBatches = incoming.batches ?? [];
  const incomingByProduct = new Map<string, Batch[]>();
  for (const b of incomingBatches) {
    if (!b || typeof b.productId !== 'string') continue;
    const list = incomingByProduct.get(b.productId) ?? [];
    list.push(b);
    incomingByProduct.set(b.productId, list);
  }

  const replacedProductIds = new Set<string>();
  const adoptedBatches: Batch[] = [];
  const usedBatchIds = new Set(current.batches?.map((b) => b.id) ?? []);

  for (const [incomingProductId, list] of incomingByProduct) {
    const finalProductId = remapProduct(incomingProductId);
    const isNewProduct = !current.products.some((p) => p.id === finalProductId);
    const takeFromBackup = isNewProduct || policy === 'usar-respaldo';
    if (!takeFromBackup) continue;

    replacedProductIds.add(finalProductId);
    for (const b of list) {
      const id = usedBatchIds.has(b.id) ? createId('lot') : b.id;
      usedBatchIds.add(id);
      adoptedBatches.push({
        ...b,
        id,
        productId: finalProductId,
        supplierId: remapSupplier(b.supplierId),
        createdAt: b.createdAt ?? now,
        updatedAt: now,
      });
    }
  }

  const batches: Batch[] = [
    ...(current.batches ?? []).filter((b) => !replacedProductIds.has(b.productId)),
    ...adoptedBatches,
  ];

  // Con lotes presentes mandan los lotes: el stock del producto se recalcula.
  const syncedProducts = syncProductStock(products, batches, now);

  /* --- Historial --- */
  const movements: StockMovement[] = dedupeById([
    ...current.movements,
    ...incoming.movements
      .filter((m) => m && typeof m.id === 'string')
      .map((m) => ({ ...m, productId: remapProduct(m.productId) })),
  ])
    .sort(byDateDesc)
    .slice(0, MAX_MOVEMENTS);

  const priceChanges: PriceChange[] = dedupeById([
    ...current.priceChanges,
    ...incoming.priceChanges
      .filter((c) => c && typeof c.id === 'string')
      .map((c) => ({ ...c, productId: remapProduct(c.productId) })),
  ])
    .sort(byDateDesc)
    .slice(0, MAX_PRICE_CHANGES);

  const activity: ActivityLog[] = dedupeById([...current.activity, ...incoming.activity.filter(Boolean)])
    .sort(byDateDesc)
    .slice(0, MAX_ACTIVITY);

  return {
    snapshot: {
      version: SCHEMA_VERSION,
      exportedAt: now,
      products: syncedProducts,
      categories,
      suppliers,
      batches,
      movements,
      priceChanges,
      activity,
      // La configuración del dispositivo manda: un respaldo no cambia tu moneda
      // ni tu tema sin que lo pidas.
      settings: current.settings,
    },
    created,
    updated,
    kept,
  };
}
