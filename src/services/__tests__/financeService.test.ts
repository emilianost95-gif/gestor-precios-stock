import { describe, expect, it } from 'vitest';
import type { Batch, Product, StockMovement } from '@/types';
import {
  customPeriod,
  dayKey,
  financeByProduct,
  financeDailySeries,
  idleCapital,
  inPeriod,
  inventoryValuation,
  movementFinance,
  resolvePeriod,
  round2,
  summarizeFinance,
} from '../financeService';
import { financeReportToCsv } from '../financeCsv';

/* ------------------------------------------------------------------ */
/* Datos de prueba                                                     */
/* ------------------------------------------------------------------ */

/**
 * Fecha fija a mediodía LOCAL, no UTC.
 *
 * Los períodos de la app se cortan por día local. Si el reloj de prueba
 * estuviera en UTC, en un huso al oeste de Greenwich "hoy" empezaría el día
 * anterior y los tests pasarían o fallarían según la máquina.
 */
const HOY = new Date(2026, 8, 13, 12, 0, 0); // 13 de septiembre de 2026

function diasAtras(n: number, hora = 12): string {
  const d = new Date(HOY);
  d.setDate(d.getDate() - n);
  d.setHours(hora, 0, 0, 0);
  return d.toISOString();
}

function product(over: Partial<Product> = {}): Product {
  return {
    id: 'p1',
    name: 'Arroz 1 kg',
    categoryId: null,
    supplierId: null,
    purchasePrice: 1000,
    salePrice: 2000,
    stock: 20,
    minStock: 2,
    unit: 'unidad',
    createdAt: diasAtras(30),
    updatedAt: diasAtras(30),
    ...over,
  };
}

function movement(over: Partial<StockMovement> = {}): StockMovement {
  const date = over.date ?? diasAtras(1);
  return {
    id: 'm1',
    productId: 'p1',
    productName: 'Arroz 1 kg',
    type: 'venta',
    quantity: 1,
    previousStock: 10,
    resultingStock: 9,
    date,
    createdAt: date,
    updatedAt: date,
    ...over,
  };
}

function batch(over: Partial<Batch> = {}): Batch {
  const date = over.receivedAt ?? diasAtras(5);
  return {
    id: 'b1',
    productId: 'p1',
    code: '#001',
    initialQuantity: 10,
    availableQuantity: 10,
    unitCost: 1000,
    receivedAt: date,
    supplierId: null,
    createdAt: date,
    updatedAt: date,
    ...over,
  };
}

const TODO = resolvePeriod('todo', HOY);

/* ------------------------------------------------------------------ */

describe('round2', () => {
  it('redondea a dos decimales y tolera valores no finitos', () => {
    expect(round2(1.234)).toBe(1.23);
    expect(round2(1.236)).toBe(1.24);
    expect(round2(0.1 + 0.2)).toBe(0.3);
    expect(round2(12400.004)).toBe(12400);
    expect(round2(NaN)).toBe(0);
    expect(round2(Infinity)).toBe(0);
  });

  it('usa el mismo redondeo que el resto de la app, con su límite conocido', () => {
    /*
     * `1.005` en binario es 1.00499999…, así que redondea a 1, no a 1.01. Es
     * el comportamiento de `Math.round(x * 100) / 100`, el mismo que ya usan
     * `batchService` y el store al guardar `totalCost`. Se deja igual a
     * propósito: si el informe redondeara distinto que el dato guardado, la
     * suma de las filas no daría el total, que es peor que el medio centavo.
     */
    expect(round2(1.005)).toBe(1);
  });
});

describe('períodos', () => {
  it('"hoy" arranca a las 00:00 locales y termina antes de mañana', () => {
    const r = resolvePeriod('hoy', HOY);
    const inicio = new Date(r.fromMs as number);
    expect(inicio.getHours()).toBe(0);
    expect(inicio.getDate()).toBe(13);
    expect(new Date(r.toMs as number).getDate()).toBe(14);
  });

  it('"ayer" no incluye hoy', () => {
    const r = resolvePeriod('ayer', HOY);
    expect(inPeriod(diasAtras(1), r)).toBe(true);
    expect(inPeriod(diasAtras(0), r)).toBe(false);
    expect(inPeriod(diasAtras(2), r)).toBe(false);
  });

  it('"últimos 7 días" incluye hoy y los seis anteriores', () => {
    const r = resolvePeriod('7dias', HOY);
    expect(inPeriod(diasAtras(0), r)).toBe(true);
    expect(inPeriod(diasAtras(6), r)).toBe(true);
    expect(inPeriod(diasAtras(7), r)).toBe(false);
  });

  it('"este mes" empieza el día 1', () => {
    const r = resolvePeriod('mes', HOY);
    const inicio = new Date(r.fromMs as number);
    expect(inicio.getDate()).toBe(1);
    expect(inicio.getMonth()).toBe(8);
    expect(r.label).toBe('septiembre 2026');
  });

  it('"mes pasado" no se pisa con el actual', () => {
    const r = resolvePeriod('mes-pasado', HOY);
    expect(r.label).toBe('agosto 2026');
    expect(new Date(r.fromMs as number).getMonth()).toBe(7);
    expect(new Date(r.toMs as number).getMonth()).toBe(8);
    expect(new Date(r.toMs as number).getDate()).toBe(1);
  });

  it('"todo" no filtra nada', () => {
    expect(TODO.fromMs).toBeNull();
    expect(TODO.toMs).toBeNull();
    expect(inPeriod(diasAtras(3650), TODO)).toBe(true);
  });

  it('el período a medida incluye el día "hasta" completo', () => {
    const r = customPeriod('2026-09-01', '2026-09-13');
    expect(inPeriod(new Date(2026, 8, 13, 23, 30).toISOString(), r)).toBe(true);
    expect(inPeriod(new Date(2026, 8, 14, 0, 30).toISOString(), r)).toBe(false);
    expect(inPeriod(new Date(2026, 7, 31, 23, 30).toISOString(), r)).toBe(false);
  });

  it('una fecha inválida no rompe el filtro', () => {
    expect(inPeriod('no es una fecha', TODO)).toBe(false);
  });
});

describe('movementFinance', () => {
  it('usa el ingreso guardado antes que cualquier precio actual', () => {
    const f = movementFinance(
      movement({ quantity: 3, totalRevenue: 4500, totalCost: 3000, costBasis: 'lote' }),
      product({ salePrice: 9999 }),
    );
    expect(f.revenue).toBe(4500);
    expect(f.cost).toBe(3000);
    expect(f.estimatedRevenue).toBe(false);
    expect(f.estimatedCost).toBe(false);
  });

  it('cae al precio unitario guardado cuando no hay total', () => {
    const f = movementFinance(movement({ quantity: 4, unitPrice: 1500 }), product());
    expect(f.revenue).toBe(6000);
    expect(f.estimatedRevenue).toBe(false);
  });

  it('marca como estimado lo que tiene que deducir del precio de lista', () => {
    const f = movementFinance(movement({ quantity: 2 }), product({ salePrice: 2000 }));
    expect(f.revenue).toBe(4000);
    expect(f.estimatedRevenue).toBe(true);
    expect(f.estimatedCost).toBe(true);
  });

  it('un costo de costo-actual cuenta pero queda marcado', () => {
    const f = movementFinance(
      movement({ quantity: 2, totalCost: 2000, costBasis: 'costo-actual' }),
      product(),
    );
    expect(f.cost).toBe(2000);
    expect(f.estimatedCost).toBe(true);
  });

  it('una entrada no factura nada', () => {
    const f = movementFinance(
      movement({ type: 'entrada', quantity: 5, previousStock: 0, resultingStock: 5, totalCost: 5000 }),
      product(),
    );
    expect(f.revenue).toBe(0);
    expect(f.isExit).toBe(false);
  });

  it('si el producto ya no existe no inventa un ingreso', () => {
    const f = movementFinance(movement({ quantity: 2 }), undefined);
    expect(f.revenue).toBe(0);
    expect(f.cost).toBe(0);
    expect(f.estimatedRevenue).toBe(true);
  });
});

describe('summarizeFinance', () => {
  const productos = [product()];

  it('calcula la utilidad bruta del caso FIFO conocido', () => {
    /*
     * Es exactamente el ejemplo verificado en la fase de lotes: 12 unidades
     * sobre dos tandas de 10 (a 1000 y a 1200) cuestan 12.400 por FIFO. A
     * 2.000 la unidad, el ingreso es 24.000 y la utilidad 11.600.
     */
    const t = summarizeFinance({
      movements: [
        movement({
          quantity: 12,
          previousStock: 20,
          resultingStock: 8,
          totalRevenue: 24000,
          unitPrice: 2000,
          totalCost: 12400,
          costBasis: 'lote',
        }),
      ],
      products: productos,
      range: TODO,
    });

    expect(t.revenue).toBe(24000);
    expect(t.cost).toBe(12400);
    expect(t.profit).toBe(11600);
    expect(t.marginPercent).toBe(48.33);
    expect(t.unitsSold).toBe(12);
    expect(t.salesCount).toBe(1);
    expect(t.estimatedCostCount).toBe(0);
  });

  it('una devolución resta ingreso y devuelve el costo', () => {
    const t = summarizeFinance({
      movements: [
        movement({
          id: 'v',
          quantity: 10,
          previousStock: 20,
          resultingStock: 10,
          totalRevenue: 20000,
          totalCost: 10000,
          costBasis: 'lote',
        }),
        movement({
          id: 'd',
          type: 'devolucion',
          quantity: 2,
          previousStock: 10,
          resultingStock: 12,
          totalRevenue: 4000,
          totalCost: 2000,
          costBasis: 'lote',
        }),
      ],
      products: productos,
      range: TODO,
    });

    expect(t.grossRevenue).toBe(20000);
    expect(t.returnsRevenue).toBe(4000);
    expect(t.revenue).toBe(16000);
    expect(t.cost).toBe(8000);
    expect(t.profit).toBe(8000);
    expect(t.returnsCount).toBe(1);
  });

  it('separa compras, mermas y hallazgos de la utilidad', () => {
    const t = summarizeFinance({
      movements: [
        movement({
          id: 'v',
          quantity: 5,
          previousStock: 30,
          resultingStock: 25,
          totalRevenue: 10000,
          totalCost: 5000,
          costBasis: 'lote',
        }),
        movement({
          id: 'e',
          type: 'entrada',
          quantity: 20,
          previousStock: 25,
          resultingStock: 45,
          totalCost: 20000,
          costBasis: 'lote',
        }),
        movement({
          id: 'a',
          type: 'ajuste',
          quantity: 3,
          previousStock: 45,
          resultingStock: 42,
          totalCost: 3000,
          costBasis: 'lote',
        }),
        movement({
          id: 'a2',
          type: 'ajuste',
          quantity: 1,
          previousStock: 42,
          resultingStock: 43,
          totalCost: 1000,
          costBasis: 'lote',
        }),
      ],
      products: productos,
      range: TODO,
    });

    expect(t.purchases).toBe(20000);
    expect(t.purchaseUnits).toBe(20);
    expect(t.shrinkage).toBe(3000);
    expect(t.shrinkageUnits).toBe(3);
    expect(t.found).toBe(1000);
    // La compra NO baja la utilidad bruta: es plata que cambió de forma.
    expect(t.profit).toBe(5000);
    // El resultado de inventario sí descuenta la merma.
    expect(t.netResult).toBe(2000);
  });

  it('informa qué proporción del cálculo fue estimada', () => {
    const t = summarizeFinance({
      movements: [
        movement({
          id: 'exacto',
          quantity: 5,
          totalRevenue: 10000,
          totalCost: 5000,
          costBasis: 'lote',
        }),
        // Sin totalRevenue ni costBasis: todo estimado.
        movement({ id: 'estimado', quantity: 5 }),
      ],
      products: productos,
      range: TODO,
    });

    expect(t.estimatedRevenueCount).toBe(1);
    expect(t.estimatedCostCount).toBe(1);
    // El estimado aporta 5 × 2000 = 10.000 sobre 20.000 de ingreso bruto.
    expect(t.estimatedRevenueShare).toBe(0.5);
  });

  it('respeta el período elegido', () => {
    const movs = [
      movement({ id: 'viejo', date: diasAtras(40), totalRevenue: 5000, totalCost: 1000 }),
      movement({ id: 'nuevo', date: diasAtras(1), totalRevenue: 3000, totalCost: 1000 }),
    ];
    const mes = summarizeFinance({
      movements: movs,
      products: productos,
      range: resolvePeriod('mes', HOY),
    });
    expect(mes.movements).toBe(1);
    expect(mes.revenue).toBe(3000);

    const todo = summarizeFinance({ movements: movs, products: productos, range: TODO });
    expect(todo.revenue).toBe(8000);
  });

  it('sin movimientos devuelve ceros, no NaN', () => {
    const t = summarizeFinance({ movements: [], products: [], range: TODO });
    expect(t.revenue).toBe(0);
    expect(t.profit).toBe(0);
    expect(t.marginPercent).toBe(0);
    expect(t.estimatedCostShare).toBe(0);
  });
});

describe('financeByProduct', () => {
  const productos = [
    product({ id: 'p1', name: 'Arroz' }),
    product({ id: 'p2', name: 'Fideos', purchasePrice: 900, salePrice: 800 }),
  ];

  const movs = [
    movement({ id: 'a', productId: 'p1', quantity: 10, totalRevenue: 20000, totalCost: 10000, costBasis: 'lote' }),
    movement({
      id: 'b',
      productId: 'p2',
      productName: 'Fideos',
      quantity: 10,
      totalRevenue: 8000,
      totalCost: 9000,
      costBasis: 'lote',
    }),
  ];

  it('ordena por utilidad y deja abajo lo que da pérdida', () => {
    const rows = financeByProduct({ movements: movs, products: productos, range: TODO });
    expect(rows.map((r) => r.productName)).toEqual(['Arroz', 'Fideos']);
    expect(rows[0].profit).toBe(10000);
    expect(rows[1].profit).toBe(-1000);
    expect(rows[1].marginPercent).toBe(-12.5);
  });

  it('la devolución descuenta unidades e ingreso del producto', () => {
    const rows = financeByProduct({
      movements: [
        ...movs,
        movement({
          id: 'c',
          productId: 'p1',
          type: 'devolucion',
          quantity: 2,
          previousStock: 10,
          resultingStock: 12,
          totalRevenue: 4000,
          totalCost: 2000,
          costBasis: 'lote',
        }),
      ],
      products: productos,
      range: TODO,
    });
    const arroz = rows.find((r) => r.productId === 'p1');
    expect(arroz?.units).toBe(8);
    expect(arroz?.revenue).toBe(16000);
    expect(arroz?.profit).toBe(8000);
  });

  it('marca los productos borrados sin perder su historial', () => {
    const rows = financeByProduct({
      movements: [movement({ productId: 'zzz', productName: 'Ya no existe', totalRevenue: 100, totalCost: 40 })],
      products: productos,
      range: TODO,
    });
    expect(rows[0].deleted).toBe(true);
    expect(rows[0].productName).toBe('Ya no existe');
  });

  it('ignora entradas y ajustes', () => {
    const rows = financeByProduct({
      movements: [movement({ type: 'entrada', previousStock: 0, resultingStock: 5, totalCost: 5000 })],
      products: productos,
      range: TODO,
    });
    expect(rows).toHaveLength(0);
  });
});

describe('financeDailySeries', () => {
  it('agrupa por día local y ordena cronológicamente', () => {
    const serie = financeDailySeries({
      movements: [
        movement({ id: '1', date: diasAtras(2, 9), totalRevenue: 1000, totalCost: 400 }),
        movement({ id: '2', date: diasAtras(2, 20), totalRevenue: 500, totalCost: 200 }),
        movement({ id: '3', date: diasAtras(1, 10), totalRevenue: 300, totalCost: 100 }),
      ],
      products: [product()],
      range: TODO,
    });

    expect(serie).toHaveLength(2);
    expect(serie[0].revenue).toBe(1500);
    expect(serie[0].profit).toBe(900);
    expect(serie[1].revenue).toBe(300);
    expect(serie[0].day < serie[1].day).toBe(true);
  });

  it('no rellena los días sin ventas', () => {
    const serie = financeDailySeries({
      movements: [movement({ date: diasAtras(10), totalRevenue: 100, totalCost: 50 })],
      products: [product()],
      range: resolvePeriod('30dias', HOY),
    });
    expect(serie).toHaveLength(1);
  });

  it('dayKey usa el día local', () => {
    expect(dayKey(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
    expect(dayKey('no es fecha')).toBe('');
  });
});

describe('inventoryValuation', () => {
  it('usa el costo real del lote donde lo hay', () => {
    const productos = [product({ id: 'p1', stock: 15, salePrice: 2000 })];
    const lotes = [
      batch({ id: 'b1', availableQuantity: 10, unitCost: 1000 }),
      batch({ id: 'b2', code: '#002', availableQuantity: 5, unitCost: 1200 }),
    ];
    const v = inventoryValuation(productos, lotes);
    expect(v.cost).toBe(16000); // 10×1000 + 5×1200
    expect(v.costFromBatches).toBe(16000);
    expect(v.retail).toBe(30000);
    expect(v.potentialProfit).toBe(14000);
    expect(v.units).toBe(15);
    expect(v.productsWithBatches).toBe(1);
  });

  it('cae al precio de compra cuando el producto no usa lotes', () => {
    const v = inventoryValuation([product({ stock: 10, purchasePrice: 500, salePrice: 900 })], []);
    expect(v.cost).toBe(5000);
    expect(v.costFromBatches).toBe(0);
    expect(v.retail).toBe(9000);
    expect(v.productsWithoutBatches).toBe(1);
  });

  it('no cuenta stock negativo', () => {
    const v = inventoryValuation([product({ stock: -5 })], []);
    expect(v.cost).toBe(0);
    expect(v.units).toBe(0);
  });

  it('un inventario vacío no divide por cero', () => {
    const v = inventoryValuation([], []);
    expect(v.potentialMarginPercent).toBe(0);
  });
});

describe('idleCapital', () => {
  const productos = [
    product({ id: 'p1', name: 'Rota', stock: 5, purchasePrice: 100 }),
    product({ id: 'p2', name: 'Dormido', stock: 10, purchasePrice: 500 }),
    product({ id: 'p3', name: 'Nunca vendido', stock: 4, purchasePrice: 250 }),
    product({ id: 'p4', name: 'Sin stock', stock: 0, purchasePrice: 900 }),
  ];

  const movs = [
    movement({ id: 'm1', productId: 'p1', date: diasAtras(2) }),
    movement({ id: 'm2', productId: 'p2', date: diasAtras(90) }),
  ];

  it('deja fuera lo que rota y lo que no tiene stock', () => {
    const rows = idleCapital(productos, [], movs, 30, HOY);
    expect(rows.map((r) => r.productName)).toEqual(['Dormido', 'Nunca vendido']);
  });

  it('ordena por plata inmovilizada e informa los días', () => {
    const rows = idleCapital(productos, [], movs, 30, HOY);
    expect(rows[0].tiedUpCost).toBe(5000);
    expect(rows[0].daysSinceLastSale).toBe(90);
    expect(rows[1].daysSinceLastSale).toBeNull();
  });

  it('con lotes usa el costo de cada tanda', () => {
    const lotes = [batch({ id: 'b1', productId: 'p2', availableQuantity: 10, unitCost: 700 })];
    const rows = idleCapital(productos, lotes, movs, 30, HOY);
    expect(rows.find((r) => r.productId === 'p2')?.tiedUpCost).toBe(7000);
  });
});

describe('financeReportToCsv', () => {
  const totals = summarizeFinance({
    movements: [
      movement({ quantity: 12, totalRevenue: 24000, totalCost: 12400, costBasis: 'lote' }),
    ],
    products: [product()],
    range: TODO,
  });
  const rows = financeByProduct({
    movements: [
      movement({ quantity: 12, totalRevenue: 24000, totalCost: 12400, costBasis: 'lote' }),
    ],
    products: [product()],
    range: TODO,
  });

  const csv = financeReportToCsv(totals, rows, TODO, 'CLP');

  it('usa punto y coma como separador', () => {
    expect(csv).toContain('Utilidad bruta;11600');
  });

  it('escribe los decimales con coma, como espera Excel en español', () => {
    expect(csv).toContain('Margen %;48,33');
  });

  it('incluye el detalle por producto', () => {
    expect(csv).toContain('Detalle por producto');
    expect(csv).toContain('Arroz 1 kg;12;24000;12400;11600;48,33;no');
  });

  it('termina las líneas con CRLF', () => {
    expect(csv).toContain('\r\n');
  });
});
