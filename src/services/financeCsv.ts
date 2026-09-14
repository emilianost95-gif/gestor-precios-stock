/**
 * Exportación del informe financiero a CSV.
 *
 * Vive separado de `financeService` a propósito: acá se importa `csvService`,
 * que es grande, y el panel principal necesita los cálculos financieros sin
 * arrastrar el serializador de CSV al chunk que se descarga al abrir la app.
 * Cálculo y serialización son dos cosas distintas y se pagan por separado.
 */

import type { CurrencyCode } from '@/types';
import { CSV_DELIMITER, buildCsvContent, serializeCsvNumber } from '@/services/csvService';
import type { FinanceTotals, PeriodRange, ProductFinanceRow } from '@/services/financeService';

/**
 * Informe del período como CSV, con el mismo criterio que el resto de la app:
 * separador `;` y coma decimal, para que Excel en español lo abra en columnas
 * de un doble clic. El BOM lo agrega `downloadTextFile`.
 *
 * El archivo tiene dos bloques: el resumen arriba y el detalle por producto
 * abajo, separados por una fila vacía. Es lo que se le puede pasar al contador
 * sin explicarle nada.
 */
export function financeReportToCsv(
  totals: FinanceTotals,
  rows: ProductFinanceRow[],
  range: PeriodRange,
  currency: CurrencyCode,
  delimiter = CSV_DELIMITER,
): string {
  const n = (v: number) => serializeCsvNumber(v, delimiter);

  const content: unknown[][] = [
    ['Informe financiero'],
    ['Período', range.label],
    ['Moneda', currency],
    ['Generado', new Date().toLocaleString('es-CL')],
    [],
    ['Concepto', 'Monto'],
    ['Ventas brutas', n(totals.grossRevenue)],
    ['Devoluciones', n(-totals.returnsRevenue)],
    ['Ingresos netos', n(totals.revenue)],
    ['Costo de la mercadería vendida', n(totals.cost)],
    ['Utilidad bruta', n(totals.profit)],
    ['Margen %', n(totals.marginPercent)],
    ['Compras del período', n(totals.purchases)],
    ['Mermas y ajustes a la baja', n(totals.shrinkage)],
    ['Resultado de inventario', n(totals.netResult)],
    [],
    ['Unidades vendidas', n(totals.unitsSold)],
    ['Ventas registradas', n(totals.salesCount)],
    ['Devoluciones registradas', n(totals.returnsCount)],
    [
      'Movimientos con costo estimado',
      n(totals.estimatedCostCount),
      'El costo no salió de lotes reales',
    ],
    [
      'Movimientos con ingreso estimado',
      n(totals.estimatedRevenueCount),
      'Se usó el precio de lista actual',
    ],
    [],
    ['Detalle por producto'],
    ['producto', 'unidades', 'ingresos', 'costo', 'utilidad', 'margen %', 'estimado'],
    ...rows.map((r) => [
      r.productName,
      n(r.units),
      n(r.revenue),
      n(r.cost),
      n(r.profit),
      n(r.marginPercent),
      r.estimated ? 'sí' : 'no',
    ]),
  ];

  return buildCsvContent(content, delimiter);
}
