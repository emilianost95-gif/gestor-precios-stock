/**
 * Servicio financiero.
 *
 * Responde una sola pregunta, que es la que de verdad importa en un almacén:
 * **¿cuánta plata entró, cuánta costó la mercadería que salió, y cuánto quedó
 * de diferencia?**
 *
 * Tres reglas que ordenan todo lo que hay acá abajo:
 *
 * 1. **No inventa datos.** Cada movimiento trae su ingreso (`totalRevenue`) y
 *    su costo (`totalCost`) guardados en el momento en que ocurrió. Si un
 *    movimiento viejo no los tiene, se estima con los precios de hoy y se
 *    marca como estimado. La pantalla avisa cuánto del total es estimación.
 * 2. **Distingue costo real de costo aproximado.** `costBasis: 'lote'` es el
 *    costo verdadero de las tandas que salieron. `'costo-actual'` es el precio
 *    de compra del producto en ese instante. Se suman igual, pero el informe
 *    dice qué proporción es cada cosa.
 * 3. **Es utilidad BRUTA, no ganancia.** Acá no hay arriendo, sueldos, luz ni
 *    impuestos: la app no los conoce. Todo lo que se calcula es
 *    `ingresos − costo de la mercadería vendida`. Los textos de la interfaz
 *    tienen que decirlo así, sin prometer más de lo que es.
 *
 * Todas las funciones son puras: reciben datos, devuelven datos, no tocan el
 * store ni el reloj salvo cuando se les pasa `now` explícitamente. Eso las
 * hace testeables sin navegador.
 */

import type { Batch, Product, StockMovement } from '@/types';
import { batchStockOf, usesBatches } from '@/services/batchService';

/** Redondeo a dos decimales, para que la suma de pesos no arrastre binarios. */
export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

/* ------------------------------------------------------------------ */
/* Períodos                                                            */
/* ------------------------------------------------------------------ */

export type PeriodPreset =
  | 'hoy'
  | 'ayer'
  | '7dias'
  | '30dias'
  | 'mes'
  | 'mes-pasado'
  | 'todo'
  | 'personalizado';

export interface PeriodRange {
  preset: PeriodPreset;
  /** Milisegundos desde epoch. `null` = sin límite inferior. */
  fromMs: number | null;
  /** Milisegundos desde epoch, EXCLUSIVO. `null` = sin límite superior. */
  toMs: number | null;
  label: string;
}

export const PERIOD_OPTIONS: { value: PeriodPreset; label: string; short: string }[] = [
  { value: 'hoy', label: 'Hoy', short: 'Hoy' },
  { value: 'ayer', label: 'Ayer', short: 'Ayer' },
  { value: '7dias', label: 'Últimos 7 días', short: '7 días' },
  { value: '30dias', label: 'Últimos 30 días', short: '30 días' },
  { value: 'mes', label: 'Este mes', short: 'Este mes' },
  { value: 'mes-pasado', label: 'Mes pasado', short: 'Mes pasado' },
  { value: 'todo', label: 'Todo el historial', short: 'Todo' },
];

/** Comienzo del día local de `d`. */
function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function addDays(d: Date, days: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + days);
  return x;
}

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/**
 * Traduce un preset a un rango concreto.
 *
 * Los límites son de día local, no UTC: "hoy" para alguien en Chile tiene que
 * empezar a las 00:00 de Chile, no a las 21:00 del día anterior.
 */
export function resolvePeriod(preset: PeriodPreset, now = new Date()): PeriodRange {
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);

  switch (preset) {
    case 'hoy':
      return { preset, fromMs: today.getTime(), toMs: tomorrow.getTime(), label: 'Hoy' };
    case 'ayer': {
      const yesterday = addDays(today, -1);
      return { preset, fromMs: yesterday.getTime(), toMs: today.getTime(), label: 'Ayer' };
    }
    case '7dias':
      return {
        preset,
        fromMs: addDays(today, -6).getTime(),
        toMs: tomorrow.getTime(),
        label: 'Últimos 7 días',
      };
    case '30dias':
      return {
        preset,
        fromMs: addDays(today, -29).getTime(),
        toMs: tomorrow.getTime(),
        label: 'Últimos 30 días',
      };
    case 'mes': {
      const first = new Date(today.getFullYear(), today.getMonth(), 1);
      return {
        preset,
        fromMs: first.getTime(),
        toMs: tomorrow.getTime(),
        label: `${MONTHS[first.getMonth()]} ${first.getFullYear()}`,
      };
    }
    case 'mes-pasado': {
      const first = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const next = new Date(today.getFullYear(), today.getMonth(), 1);
      return {
        preset,
        fromMs: first.getTime(),
        toMs: next.getTime(),
        label: `${MONTHS[first.getMonth()]} ${first.getFullYear()}`,
      };
    }
    case 'todo':
    default:
      return { preset: 'todo', fromMs: null, toMs: null, label: 'Todo el historial' };
  }
}

/** Rango a medida, a partir de dos fechas `YYYY-MM-DD` de un `<input type=date>`. */
export function customPeriod(fromDate: string, toDate: string): PeriodRange {
  const from = fromDate ? new Date(`${fromDate}T00:00:00`) : null;
  const to = toDate ? addDays(new Date(`${toDate}T00:00:00`), 1) : null;
  const valid = (d: Date | null) => (d && !Number.isNaN(d.getTime()) ? d : null);
  const f = valid(from);
  const t = valid(to);
  return {
    preset: 'personalizado',
    fromMs: f ? f.getTime() : null,
    toMs: t ? t.getTime() : null,
    label:
      f && t
        ? `${fromDate} a ${toDate}`
        : f
          ? `Desde ${fromDate}`
          : t
            ? `Hasta ${toDate}`
            : 'Todo el historial',
  };
}

export function inPeriod(iso: string, range: PeriodRange): boolean {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return false;
  if (range.fromMs !== null && t < range.fromMs) return false;
  if (range.toMs !== null && t >= range.toMs) return false;
  return true;
}

/* ------------------------------------------------------------------ */
/* Dinero de un movimiento                                             */
/* ------------------------------------------------------------------ */

export interface MovementFinance {
  /** Monto facturado. Siempre ≥ 0; el signo lo pone el tipo de movimiento. */
  revenue: number;
  /** Costo de la mercadería involucrada. Siempre ≥ 0. */
  cost: number;
  /** true cuando el ingreso se dedujo del precio de lista actual. */
  estimatedRevenue: boolean;
  /** true cuando el costo NO salió de lotes reales. */
  estimatedCost: boolean;
  /** El movimiento mueve mercadería hacia afuera (venta, merma). */
  isExit: boolean;
}

/**
 * Extrae el dinero de un movimiento.
 *
 * `product` puede faltar: el historial sobrevive al borrado del producto. En
 * ese caso lo que no esté guardado en el movimiento no se puede reconstruir, y
 * se informa como estimado en cero en vez de inventar un número.
 */
export function movementFinance(m: StockMovement, product?: Product): MovementFinance {
  const isExit = m.resultingStock < m.previousStock;
  const facturable = m.type === 'venta' || m.type === 'devolucion';

  let revenue = 0;
  let estimatedRevenue = false;
  if (facturable) {
    if (typeof m.totalRevenue === 'number' && Number.isFinite(m.totalRevenue)) {
      revenue = m.totalRevenue;
    } else if (typeof m.unitPrice === 'number' && Number.isFinite(m.unitPrice)) {
      revenue = m.quantity * m.unitPrice;
    } else {
      // Movimiento anterior a que se guardara el precio: se usa el de lista de
      // hoy, que puede no ser el que se cobró. Queda marcado como estimación.
      revenue = m.quantity * (product?.salePrice ?? 0);
      estimatedRevenue = true;
    }
  }

  let cost = 0;
  let estimatedCost = false;
  if (typeof m.totalCost === 'number' && Number.isFinite(m.totalCost)) {
    cost = m.totalCost;
    estimatedCost = m.costBasis !== 'lote';
  } else {
    cost = m.quantity * (product?.purchasePrice ?? 0);
    estimatedCost = true;
  }

  return {
    revenue: round2(Math.max(0, revenue)),
    cost: round2(Math.max(0, cost)),
    estimatedRevenue,
    estimatedCost,
    isExit,
  };
}

/* ------------------------------------------------------------------ */
/* Resumen del período                                                 */
/* ------------------------------------------------------------------ */

export interface FinanceTotals {
  /** Ventas menos devoluciones. */
  revenue: number;
  /** Costo de la mercadería vendida, neto de devoluciones. */
  cost: number;
  /** revenue − cost. Es utilidad BRUTA: no descuenta gastos del negocio. */
  profit: number;
  /** profit / revenue × 100. 0 si no hubo ingresos. */
  marginPercent: number;

  salesCount: number;
  unitsSold: number;
  grossRevenue: number;
  returnsCount: number;
  returnsRevenue: number;
  returnsCost: number;

  /** Plata puesta en mercadería que entró (compras y stock inicial). */
  purchases: number;
  purchaseUnits: number;
  purchaseCount: number;

  /** Valor de la mercadería que se perdió por ajustes a la baja. */
  shrinkage: number;
  shrinkageUnits: number;
  /** Valor de la mercadería que apareció por ajustes al alza. */
  found: number;

  /** Resultado de inventario: utilidad bruta menos mermas. */
  netResult: number;

  /** Cuántos movimientos con dinero tuvieron que estimarse. */
  estimatedRevenueCount: number;
  estimatedCostCount: number;
  /** Proporción del ingreso (0..1) que salió de una estimación. */
  estimatedRevenueShare: number;
  /** Proporción del costo (0..1) que NO salió de lotes reales. */
  estimatedCostShare: number;
  /** Total de movimientos considerados en el período. */
  movements: number;
}

const EMPTY_TOTALS: FinanceTotals = {
  revenue: 0,
  cost: 0,
  profit: 0,
  marginPercent: 0,
  salesCount: 0,
  unitsSold: 0,
  grossRevenue: 0,
  returnsCount: 0,
  returnsRevenue: 0,
  returnsCost: 0,
  purchases: 0,
  purchaseUnits: 0,
  purchaseCount: 0,
  shrinkage: 0,
  shrinkageUnits: 0,
  found: 0,
  netResult: 0,
  estimatedRevenueCount: 0,
  estimatedCostCount: 0,
  estimatedRevenueShare: 0,
  estimatedCostShare: 0,
  movements: 0,
};

export interface FinanceInput {
  movements: StockMovement[];
  products: Product[];
  range: PeriodRange;
}

function productIndex(products: Product[]): Map<string, Product> {
  return new Map(products.map((p) => [p.id, p]));
}

export function summarizeFinance({ movements, products, range }: FinanceInput): FinanceTotals {
  const index = productIndex(products);
  const t: FinanceTotals = { ...EMPTY_TOTALS };

  let estimatedRevenueAmount = 0;
  let estimatedCostAmount = 0;

  for (const m of movements) {
    if (!inPeriod(m.date, range)) continue;
    t.movements += 1;

    const f = movementFinance(m, index.get(m.productId));

    if (m.type === 'venta') {
      t.salesCount += 1;
      t.unitsSold += m.quantity;
      t.grossRevenue += f.revenue;
      t.cost += f.cost;
      if (f.estimatedRevenue) {
        t.estimatedRevenueCount += 1;
        estimatedRevenueAmount += f.revenue;
      }
      if (f.estimatedCost) {
        t.estimatedCostCount += 1;
        estimatedCostAmount += f.cost;
      }
    } else if (m.type === 'devolucion') {
      // La devolución deshace una venta: resta ingreso y devuelve mercadería.
      t.returnsCount += 1;
      t.returnsRevenue += f.revenue;
      t.returnsCost += f.cost;
      if (f.estimatedRevenue) t.estimatedRevenueCount += 1;
      if (f.estimatedCost) t.estimatedCostCount += 1;
    } else if (m.type === 'entrada') {
      t.purchaseCount += 1;
      t.purchaseUnits += m.quantity;
      t.purchases += f.cost;
    } else if (m.type === 'ajuste') {
      if (f.isExit) {
        t.shrinkage += f.cost;
        t.shrinkageUnits += m.quantity;
      } else {
        t.found += f.cost;
      }
    }
  }

  t.grossRevenue = round2(t.grossRevenue);
  t.returnsRevenue = round2(t.returnsRevenue);
  t.returnsCost = round2(t.returnsCost);
  t.revenue = round2(t.grossRevenue - t.returnsRevenue);
  t.cost = round2(t.cost - t.returnsCost);
  t.profit = round2(t.revenue - t.cost);
  t.marginPercent = t.revenue > 0 ? round2((t.profit / t.revenue) * 100) : 0;

  t.purchases = round2(t.purchases);
  t.shrinkage = round2(t.shrinkage);
  t.found = round2(t.found);
  t.netResult = round2(t.profit - t.shrinkage);

  t.estimatedRevenueShare = t.grossRevenue > 0 ? round2(estimatedRevenueAmount / t.grossRevenue) : 0;
  const costeBruto = round2(t.cost + t.returnsCost);
  t.estimatedCostShare = costeBruto > 0 ? round2(estimatedCostAmount / costeBruto) : 0;

  return t;
}

/* ------------------------------------------------------------------ */
/* Desglose por producto                                               */
/* ------------------------------------------------------------------ */

export interface ProductFinanceRow {
  productId: string;
  productName: string;
  /** Unidades vendidas menos devueltas. */
  units: number;
  revenue: number;
  cost: number;
  profit: number;
  marginPercent: number;
  /** true si alguna parte del cálculo de este producto fue estimada. */
  estimated: boolean;
  /** El producto ya no existe: quedó sólo el rastro en el historial. */
  deleted: boolean;
}

/**
 * Una fila por producto que se movió con dinero en el período.
 *
 * Ordena por utilidad descendente: arriba lo que más deja, abajo lo que
 * resta. Un producto vendido por debajo del costo aparece con utilidad
 * negativa, que es exactamente lo que hay que ver.
 */
export function financeByProduct({ movements, products, range }: FinanceInput): ProductFinanceRow[] {
  const index = productIndex(products);
  const rows = new Map<string, ProductFinanceRow>();

  for (const m of movements) {
    if (m.type !== 'venta' && m.type !== 'devolucion') continue;
    if (!inPeriod(m.date, range)) continue;

    const product = index.get(m.productId);
    const f = movementFinance(m, product);
    const sign = m.type === 'venta' ? 1 : -1;

    const row = rows.get(m.productId) ?? {
      productId: m.productId,
      productName: product?.name ?? m.productName,
      units: 0,
      revenue: 0,
      cost: 0,
      profit: 0,
      marginPercent: 0,
      estimated: false,
      deleted: !product,
    };

    row.units += sign * m.quantity;
    row.revenue += sign * f.revenue;
    row.cost += sign * f.cost;
    if (f.estimatedRevenue || f.estimatedCost) row.estimated = true;
    rows.set(m.productId, row);
  }

  return [...rows.values()]
    .map((r) => {
      const revenue = round2(r.revenue);
      const cost = round2(r.cost);
      const profit = round2(revenue - cost);
      return {
        ...r,
        units: round2(r.units),
        revenue,
        cost,
        profit,
        marginPercent: revenue > 0 ? round2((profit / revenue) * 100) : 0,
      };
    })
    .sort((a, b) => b.profit - a.profit || b.revenue - a.revenue);
}

/* ------------------------------------------------------------------ */
/* Serie diaria                                                        */
/* ------------------------------------------------------------------ */

export interface DailyPoint {
  /** `YYYY-MM-DD` en hora local. */
  day: string;
  revenue: number;
  cost: number;
  profit: number;
}

/** Clave de día local. `toISOString()` no sirve acá: convierte a UTC. */
export function dayKey(iso: string | Date): string {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/**
 * Ingreso, costo y utilidad por día.
 *
 * Devuelve los días **con movimiento**, en orden cronológico. No rellena los
 * días vacíos: en un almacén chico rellenar treinta ceros hace ilegible el
 * gráfico y no agrega información.
 */
export function financeDailySeries({ movements, products, range }: FinanceInput): DailyPoint[] {
  const index = productIndex(products);
  const byDay = new Map<string, DailyPoint>();

  for (const m of movements) {
    if (m.type !== 'venta' && m.type !== 'devolucion') continue;
    if (!inPeriod(m.date, range)) continue;

    const key = dayKey(m.date);
    if (!key) continue;
    const f = movementFinance(m, index.get(m.productId));
    const sign = m.type === 'venta' ? 1 : -1;

    const point = byDay.get(key) ?? { day: key, revenue: 0, cost: 0, profit: 0 };
    point.revenue += sign * f.revenue;
    point.cost += sign * f.cost;
    byDay.set(key, point);
  }

  return [...byDay.values()]
    .map((p) => ({
      day: p.day,
      revenue: round2(p.revenue),
      cost: round2(p.cost),
      profit: round2(p.revenue - p.cost),
    }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

/* ------------------------------------------------------------------ */
/* Valorización del inventario                                         */
/* ------------------------------------------------------------------ */

export interface InventoryValuation {
  /** Plata inmovilizada, a costo real de lote donde lo hay. */
  cost: number;
  /** Cuánto de ese costo salió de lotes reales. */
  costFromBatches: number;
  /** Lo que se cobraría si se vendiera todo al precio de lista. */
  retail: number;
  /** retail − cost. Utilidad bruta potencial, si se vendiera todo. */
  potentialProfit: number;
  potentialMarginPercent: number;
  units: number;
  productsWithBatches: number;
  productsWithoutBatches: number;
}

/**
 * Cuánta plata hay parada en las estanterías.
 *
 * Para un producto con lotes usa el costo de cada tanda; para el resto, el
 * costo de compra vigente. `costFromBatches` deja ver qué parte de la cifra es
 * exacta.
 */
export function inventoryValuation(products: Product[], batches: Batch[]): InventoryValuation {
  let cost = 0;
  let costFromBatches = 0;
  let retail = 0;
  let units = 0;
  let withBatches = 0;
  let withoutBatches = 0;

  const batchesByProduct = new Map<string, Batch[]>();
  for (const b of batches) {
    const list = batchesByProduct.get(b.productId);
    if (list) list.push(b);
    else batchesByProduct.set(b.productId, [b]);
  }

  for (const p of products) {
    const conLotes = usesBatches(batches, p.id);
    if (conLotes) {
      withBatches += 1;
      const stock = batchStockOf(batches, p.id);
      const value = (batchesByProduct.get(p.id) ?? []).reduce(
        (acc, b) => acc + Math.max(0, b.availableQuantity) * (b.unitCost || 0),
        0,
      );
      cost += value;
      costFromBatches += value;
      retail += stock * (p.salePrice || 0);
      units += stock;
    } else {
      withoutBatches += 1;
      const stock = Math.max(0, p.stock);
      cost += stock * (p.purchasePrice || 0);
      retail += stock * (p.salePrice || 0);
      units += stock;
    }
  }

  cost = round2(cost);
  retail = round2(retail);
  const potentialProfit = round2(retail - cost);

  return {
    cost,
    costFromBatches: round2(costFromBatches),
    retail,
    potentialProfit,
    potentialMarginPercent: retail > 0 ? round2((potentialProfit / retail) * 100) : 0,
    units: round2(units),
    productsWithBatches: withBatches,
    productsWithoutBatches: withoutBatches,
  };
}

/* ------------------------------------------------------------------ */
/* Capital dormido                                                     */
/* ------------------------------------------------------------------ */

export interface IdleProduct {
  productId: string;
  productName: string;
  stock: number;
  /** Plata parada en ese producto. */
  tiedUpCost: number;
  /** Días desde la última venta. `null` si nunca se vendió. */
  daysSinceLastSale: number | null;
}

/**
 * Productos con plata parada que no se venden hace rato.
 *
 * Es la contracara de la utilidad: un almacén puede tener buen margen y aun
 * así estar ahogado porque la plata está en cajas que no rotan.
 */
export function idleCapital(
  products: Product[],
  batches: Batch[],
  movements: StockMovement[],
  minDays = 30,
  now = new Date(),
): IdleProduct[] {
  const lastSale = new Map<string, number>();
  for (const m of movements) {
    if (m.type !== 'venta') continue;
    const t = new Date(m.date).getTime();
    if (!Number.isFinite(t)) continue;
    const prev = lastSale.get(m.productId);
    if (prev === undefined || t > prev) lastSale.set(m.productId, t);
  }

  const rows: IdleProduct[] = [];
  for (const p of products) {
    const conLotes = usesBatches(batches, p.id);
    const stock = conLotes ? batchStockOf(batches, p.id) : Math.max(0, p.stock);
    if (stock <= 0) continue;

    const tiedUpCost = conLotes
      ? batches
          .filter((b) => b.productId === p.id)
          .reduce((acc, b) => acc + Math.max(0, b.availableQuantity) * (b.unitCost || 0), 0)
      : stock * (p.purchasePrice || 0);

    const last = lastSale.get(p.id);
    const days =
      last === undefined ? null : Math.floor((now.getTime() - last) / (1000 * 60 * 60 * 24));

    if (days !== null && days < minDays) continue;
    if (tiedUpCost <= 0) continue;

    rows.push({
      productId: p.id,
      productName: p.name,
      stock: round2(stock),
      tiedUpCost: round2(tiedUpCost),
      daysSinceLastSale: days,
    });
  }

  return rows.sort((a, b) => b.tiedUpCost - a.tiedUpCost);
}
