import { describe, expect, it } from 'vitest';
import type { Category, DatabaseSnapshot, Product, StockMovement, Supplier } from '@/types';
import { DEFAULT_SETTINGS } from '@/data/defaults';
import { analyzeMerge, mergeSnapshots, snapshotToJSON, validateBackup } from '../backupService';

const now = '2026-09-12T12:00:00.000Z';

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
    minStock: 5,
    unit: 'unidad',
    createdAt: now,
    updatedAt: now,
    ...over,
  };
}

function movement(over: Partial<StockMovement> = {}): StockMovement {
  return {
    id: 'm1',
    productId: 'p1',
    productName: 'Arroz 1 kg',
    type: 'entrada',
    quantity: 5,
    previousStock: 5,
    resultingStock: 10,
    date: now,
    createdAt: now,
    updatedAt: now,
    ...over,
  };
}

function snapshot(over: Partial<DatabaseSnapshot> = {}): DatabaseSnapshot {
  return {
    version: 1,
    exportedAt: now,
    products: [],
    categories: [],
    suppliers: [],
    batches: [],
    movements: [],
    priceChanges: [],
    activity: [],
    settings: { ...DEFAULT_SETTINGS },
    ...over,
  };
}

describe('validateBackup', () => {
  it('rechaza un archivo que no es JSON', () => {
    const result = validateBackup('esto no es json');
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain('JSON');
  });

  it('acepta un respaldo válido', () => {
    const json = snapshotToJSON(snapshot({ products: [product()] }));
    const result = validateBackup(json);
    expect(result.ok).toBe(true);
    expect(result.summary?.products).toBe(1);
  });
});

describe('analyzeMerge', () => {
  const actual = snapshot({
    products: [product({ id: 'a', name: 'Arroz 1 kg', barcode: '111' }), product({ id: 'b', name: 'Fideos' , barcode: '222' })],
  });
  const respaldo = snapshot({
    products: [
      product({ id: 'x', name: 'Arroz 1 kg', barcode: '111' }),
      product({ id: 'y', name: 'Yerba', barcode: '333' }),
    ],
    categories: [{ id: 'c1', name: 'Almacén', color: '#000', createdAt: now, updatedAt: now }],
  });

  it('cuenta coincidencias y nuevos sin tocar nada', () => {
    const analysis = analyzeMerge(actual, respaldo);
    expect(analysis.currentProducts).toBe(2);
    expect(analysis.backupProducts).toBe(2);
    expect(analysis.matches).toBe(1);
    expect(analysis.newProducts).toBe(1);
    expect(analysis.newCategories).toBe(1);
    expect(actual.products).toHaveLength(2);
  });
});

describe('mergeSnapshots', () => {
  const categoria: Category = { id: 'c-actual', name: 'Almacén', color: '#111', createdAt: now, updatedAt: now };
  const proveedor: Supplier = { id: 's-actual', name: 'Distribuidora', createdAt: now, updatedAt: now };

  const actual = snapshot({
    products: [product({ id: 'a', name: 'Arroz 1 kg', barcode: '111', stock: 10, salePrice: 1000, categoryId: 'c-actual' })],
    categories: [categoria],
    suppliers: [proveedor],
    movements: [movement({ id: 'm-actual', productId: 'a' })],
  });

  const respaldo = snapshot({
    products: [
      product({ id: 'x', name: 'Arroz 1 kg', barcode: '111', stock: 99, salePrice: 2000, categoryId: 'c-backup' }),
      product({ id: 'y', name: 'Yerba', barcode: '333', stock: 4, categoryId: 'c-backup' }),
    ],
    // Misma categoría con otro id: se tiene que emparejar por nombre.
    categories: [{ id: 'c-backup', name: 'ALMACEN', color: '#222', createdAt: now, updatedAt: now }],
    movements: [movement({ id: 'm-backup', productId: 'x', date: '2026-09-11T12:00:00.000Z' })],
  });

  it('nunca borra lo que ya existe', () => {
    const { snapshot: out } = mergeSnapshots(actual, respaldo, 'mantener-actuales');
    expect(out.products.some((p) => p.id === 'a')).toBe(true);
    expect(out.products).toHaveLength(2);
  });

  it('con "mantener actuales" no pisa el producto repetido', () => {
    const { snapshot: out, created, updated, kept } = mergeSnapshots(actual, respaldo, 'mantener-actuales');
    const arroz = out.products.find((p) => p.id === 'a')!;
    expect(arroz.stock).toBe(10);
    expect(arroz.salePrice).toBe(1000);
    expect({ created, updated, kept }).toEqual({ created: 1, updated: 0, kept: 1 });
  });

  it('con "usar respaldo" actualiza el repetido conservando su id', () => {
    const { snapshot: out, created, updated } = mergeSnapshots(actual, respaldo, 'usar-respaldo');
    const arroz = out.products.find((p) => p.id === 'a')!;
    expect(arroz.stock).toBe(99);
    expect(arroz.salePrice).toBe(2000);
    expect({ created, updated }).toEqual({ created: 1, updated: 1 });
  });

  it('empareja las categorías por nombre y no duplica', () => {
    const { snapshot: out } = mergeSnapshots(actual, respaldo, 'usar-respaldo');
    expect(out.categories).toHaveLength(1);
    const yerba = out.products.find((p) => p.name === 'Yerba')!;
    expect(yerba.categoryId).toBe('c-actual');
  });

  it('une el historial sin repetir y reapunta los ids de producto', () => {
    const { snapshot: out } = mergeSnapshots(actual, respaldo, 'usar-respaldo');
    expect(out.movements).toHaveLength(2);
    expect(out.movements.every((m) => m.productId === 'a')).toBe(true);
    // Ordenado del más nuevo al más viejo.
    expect(out.movements[0].id).toBe('m-actual');
  });

  it('no pisa la configuración del dispositivo', () => {
    const conMoneda = snapshot({ ...actual, settings: { ...DEFAULT_SETTINGS, currency: 'CLP' } });
    const conOtraMoneda = snapshot({ ...respaldo, settings: { ...DEFAULT_SETTINGS, currency: 'EUR' } });
    const { snapshot: out } = mergeSnapshots(conMoneda, conOtraMoneda, 'usar-respaldo');
    expect(out.settings.currency).toBe('CLP');
  });

  it('no genera ids repetidos si el respaldo trae ids que ya existen', () => {
    const choque = snapshot({ products: [product({ id: 'a', name: 'Otro producto', barcode: '999' })] });
    const { snapshot: out } = mergeSnapshots(actual, choque, 'usar-respaldo');
    const ids = out.products.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
