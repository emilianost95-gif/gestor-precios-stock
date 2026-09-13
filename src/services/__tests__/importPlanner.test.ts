import { describe, expect, it } from 'vitest';
import type { Product } from '@/types';
import { analyzeCsv, autoDetectMapping, mapAndValidateRows, parseProductsCSV } from '../csvService';
import { buildImportPlan, describePlanImpact, type ImportStrategy } from '../importPlanner';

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

function rowsFrom(csv: string) {
  const analysis = analyzeCsv(csv);
  return mapAndValidateRows(analysis, autoDetectMapping(analysis.headers));
}

function plan(csv: string, products: Product[], strategy: ImportStrategy) {
  const { rows, errors } = rowsFrom(csv);
  return buildImportPlan({ rows, errors, products, strategy });
}

describe('Caso 1 — producto nuevo', () => {
  it('se marca como CREAR', () => {
    const p = plan('nombre;precio_venta;stock\nFideos 500 g;900;7', [product()], 'crear-actualizar');
    expect(p.counts.crear).toBe(1);
    expect(p.counts.actualizar).toBe(0);
    expect(p.items[0].action).toBe('crear');
    expect(p.items[0].resultingStock).toBe(7);
  });
});

describe('Caso 2 — producto existente', () => {
  it('se marca como ACTUALIZAR y reemplaza el stock', () => {
    const p = plan('nombre;precio_venta;stock\nArroz 1 kg;1500;25', [product()], 'crear-actualizar');
    expect(p.items[0].action).toBe('actualizar');
    expect(p.items[0].currentStock).toBe(10);
    expect(p.items[0].resultingStock).toBe(25);
    expect(p.stockChanges).toBe(1);
  });

  it('empareja por código de barras antes que por nombre', () => {
    const productos = [
      product({ id: 'a', name: 'Arroz viejo', barcode: '7801234567890' }),
      product({ id: 'b', name: 'Arroz 1 kg', barcode: '7809999999999' }),
    ];
    const p = plan('nombre;codigo_barras;precio_venta\nArroz 1 kg;7801234567890;1500', productos, 'crear-actualizar');
    expect(p.items[0].existingId).toBe('a');
    expect(p.items[0].matchedBy).toBe('codigo');
  });
});

describe('Caso 3 — sólo crear', () => {
  it('ignora los que ya existen', () => {
    const p = plan('nombre;precio_venta;stock\nArroz 1 kg;1500;25\nNuevo;100;3', [product()], 'crear');
    expect(p.counts.crear).toBe(1);
    expect(p.counts.ignorar).toBe(1);
    const ignorado = p.items.find((i) => i.action === 'ignorar');
    expect(ignorado?.resultingStock).toBe(10);
    expect(ignorado?.changesStock).toBe(false);
  });
});

describe('Caso 4 — sólo actualizar', () => {
  it('ignora los productos nuevos', () => {
    const p = plan('nombre;precio_venta;stock\nArroz 1 kg;1500;25\nNuevo;100;3', [product()], 'actualizar');
    expect(p.counts.actualizar).toBe(1);
    expect(p.counts.ignorar).toBe(1);
    expect(p.items.find((i) => i.action === 'ignorar')?.row.name).toBe('Nuevo');
  });
});

describe('Caso 5 — no tocar stock', () => {
  it('actualiza el resto pero deja el stock igual', () => {
    const p = plan('nombre;precio_venta;stock\nArroz 1 kg;1500;999', [product()], 'conservar-stock');
    expect(p.items[0].action).toBe('actualizar');
    expect(p.items[0].resultingStock).toBe(10);
    expect(p.items[0].changesStock).toBe(false);
    expect(p.stockChanges).toBe(0);
    // El precio del archivo sí llega al store.
    expect(p.items[0].row.salePrice).toBe(1500);
  });
});

describe('Caso 6 — sumar stock', () => {
  it('10 + 5 = 15', () => {
    const p = plan('nombre;precio_venta;stock\nArroz 1 kg;1450;5', [product({ stock: 10 })], 'sumar-stock');
    expect(p.items[0].resultingStock).toBe(15);
    expect(p.items[0].changesStock).toBe(true);
  });

  it('con la celda de stock vacía no suma nada', () => {
    const p = plan('nombre;precio_venta;stock\nArroz 1 kg;1450;', [product({ stock: 10 })], 'sumar-stock');
    expect(p.items[0].resultingStock).toBe(10);
  });

  it('suma decimales sin arrastrar error de coma flotante', () => {
    const p = plan('nombre;precio_venta;stock\nArroz 1 kg;1450;0,2', [product({ stock: 0.1 })], 'sumar-stock');
    expect(p.items[0].resultingStock).toBe(0.3);
  });
});

describe('Caso 7 — CSV inválido', () => {
  it('no produce ninguna acción cuando faltan columnas obligatorias', () => {
    const result = parseProductsCSV('foo;bar\n1;2');
    const p = buildImportPlan({ rows: result.rows, errors: result.errors, products: [product()], strategy: 'crear-actualizar' });
    expect(p.affected).toBe(0);
    expect(p.items).toHaveLength(0);
    expect(p.counts.error).toBeGreaterThan(0);
  });

  it('un archivo vacío tampoco genera acciones', () => {
    const result = parseProductsCSV('');
    expect(result.rows).toHaveLength(0);
    expect(result.errors[0].message).toContain('vacío');
  });
});

describe('Caso 8 — errores', () => {
  it('deja pasar las filas buenas y junta las malas', () => {
    const p = plan(
      'nombre;precio_venta;stock\nBueno;100;1\nMalo;ABC;1\n;500;1\nOtroBueno;200;2',
      [],
      'crear-actualizar',
    );
    expect(p.counts.crear).toBe(2);
    expect(p.counts.error).toBe(2);
    expect(p.errors.map((e) => e.field)).toContain('precio_venta');
    expect(p.errors.map((e) => e.field)).toContain('nombre');
  });
});

describe('protección del stock', () => {
  it('no deja que dos filas apunten al mismo producto existente', () => {
    const productos = [product({ id: 'a', name: 'Arroz 1 kg', barcode: '' })];
    const { rows } = rowsFrom(
      'nombre;codigo_barras;precio_venta;stock\nArroz 1 kg;;1450;5\nArroz 1 KG;;1450;7',
    );
    // El parser ya marca el nombre repetido; queda una sola fila válida.
    expect(rows).toHaveLength(1);
    const p = buildImportPlan({ rows, products: productos, strategy: 'sumar-stock' });
    expect(p.counts.actualizar).toBe(1);
    expect(p.items[0].resultingStock).toBe(15);
  });

  it('marca error si sumar supera el máximo permitido', () => {
    const p = plan('nombre;precio_venta;stock\nArroz 1 kg;1450;999999', [product({ stock: 999999 })], 'sumar-stock');
    expect(p.items[0].action).toBe('error');
    expect(p.items[0].resultingStock).toBe(999999);
  });

  it('con "crear y actualizar" y la celda vacía tampoco borra el stock', () => {
    const p = plan('nombre;precio_venta;stock\nArroz 1 kg;1500;', [product({ stock: 10 })], 'crear-actualizar');
    expect(p.items[0].resultingStock).toBe(10);
    expect(p.items[0].changesStock).toBe(false);
  });
});

describe('describePlanImpact', () => {
  it('avisa cuántos productos cambian de stock', () => {
    const p = plan('nombre;precio_venta;stock\nArroz 1 kg;1450;5\nNuevo;100;1', [product()], 'crear-actualizar');
    const texto = describePlanImpact(p);
    expect(texto).toContain('crear 1 producto');
    expect(texto).toContain('actualizar 1 producto');
    expect(texto).toContain('Cambia el stock de 1 producto');
  });

  it('lo dice claro cuando no hay nada que hacer', () => {
    const p = plan('nombre;precio_venta\nArroz 1 kg;1450', [product()], 'crear');
    expect(describePlanImpact(p)).toContain('no va a modificar');
  });
});
