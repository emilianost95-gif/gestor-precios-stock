import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Coins,
  Download,
  Info,
  PiggyBank,
  Timer,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { ProfitChart } from '@/charts/ProfitChart';
import { useStore } from '@/context/StoreContext';
import { useToast } from '@/context/ToastContext';
import { useRegisterCopilotContext } from '@/context/CopilotContext';
import { useProductActions } from '@/context/ProductActionsContext';
import { useCurrency } from '@/hooks/useCurrency';
import {
  PERIOD_OPTIONS,
  customPeriod,
  financeByProduct,
  financeDailySeries,
  idleCapital,
  inventoryValuation,
  resolvePeriod,
  summarizeFinance,
  type PeriodPreset,
} from '@/services/financeService';
import { financeReportToCsv } from '@/services/financeCsv';
import { formatNumber, formatPercent } from '@/utils/format';
import { describeSaveOutcome, downloadTextFile, timestampedFilename } from '@/utils/file';

/**
 * Pantalla Finanzas.
 *
 * Contesta, para un período elegido: cuánto entró, cuánto costó la mercadería
 * que salió, y qué quedó en el medio. Todo sale de lo que ya está guardado en
 * los movimientos — no hay un modelo de caja aparte que pueda desincronizarse.
 *
 * Dos honestidades explícitas en pantalla, porque un número financiero sin
 * contexto es peor que no tenerlo:
 *  - "Utilidad bruta" nunca se llama "ganancia": no descuenta arriendo,
 *    sueldos ni impuestos, que la app no conoce.
 *  - Cuando parte del cálculo se estimó (movimientos viejos sin precio
 *    guardado, o productos sin lotes), un aviso dice qué proporción es.
 */
export function FinancePage() {
  const { loading, movements, products, batches } = useStore();
  const { viewProduct } = useProductActions();
  const { money, code } = useCurrency();
  const toast = useToast();

  const [preset, setPreset] = useState<PeriodPreset>('mes');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [exportando, setExportando] = useState(false);

  const range = useMemo(
    () => (preset === 'personalizado' ? customPeriod(desde, hasta) : resolvePeriod(preset)),
    [preset, desde, hasta],
  );

  const totals = useMemo(
    () => summarizeFinance({ movements, products, range }),
    [movements, products, range],
  );
  const porProducto = useMemo(
    () => financeByProduct({ movements, products, range }),
    [movements, products, range],
  );
  const serie = useMemo(
    () => financeDailySeries({ movements, products, range }),
    [movements, products, range],
  );
  const valorizacion = useMemo(() => inventoryValuation(products, batches), [products, batches]);
  const dormido = useMemo(
    () => idleCapital(products, batches, movements, 30).slice(0, 6),
    [products, batches, movements],
  );

  useRegisterCopilotContext({ periodo: range.label });

  /*
   * `viewProduct` abre la ficha y necesita el producto entero, no su id. Un
   * producto borrado sigue apareciendo en el informe (el historial sobrevive
   * al borrado), pero ya no se puede abrir: la fila queda sin botón.
   */
  const abrirProducto = (id: string) => {
    const p = products.find((x) => x.id === id);
    if (p) viewProduct(p);
  };

  const exportar = async () => {
    setExportando(true);
    try {
      const contenido = financeReportToCsv(totals, porProducto, range, code);
      const outcome = await downloadTextFile(
        timestampedFilename('finanzas', 'csv'),
        contenido,
        'text/csv',
        true,
      );
      toast.success('Informe generado', describeSaveOutcome(outcome));
    } catch {
      toast.error('No se pudo guardar el archivo', 'Probá de nuevo o revisá el espacio disponible.');
    } finally {
      setExportando(false);
    }
  };

  if (loading) {
    return (
      <Card>
        <ListSkeleton rows={6} />
      </Card>
    );
  }

  const hayEstimaciones = totals.estimatedRevenueCount > 0 || totals.estimatedCostCount > 0;
  const mejores = porProducto.filter((r) => r.profit > 0).slice(0, 8);
  const peores = porProducto.filter((r) => r.profit < 0).slice(-5).reverse();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 sm:text-2xl">
            Finanzas
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {range.label} · {totals.salesCount} venta{totals.salesCount === 1 ? '' : 's'} ·{' '}
            {formatNumber(totals.unitsSold)} unidad{totals.unitsSold === 1 ? '' : 'es'}
          </p>
        </div>
        <Button variant="secondary" onClick={exportar} disabled={exportando}>
          <Download className="h-4 w-4" aria-hidden />
          {exportando ? 'Generando…' : 'Exportar informe'}
        </Button>
      </div>

      {/* ---------------- Período ---------------- */}
      <Card className="p-3 sm:p-4">
        <div role="group" aria-label="Período" className="flex flex-wrap gap-2">
          {PERIOD_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => setPreset(o.value)}
              aria-pressed={preset === o.value}
              className={`h-9 rounded-lg border px-3 text-xs font-semibold transition focus-ring ${
                preset === o.value
                  ? 'border-brand-600 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-950/60 dark:text-brand-300'
                  : 'border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {o.short}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPreset('personalizado')}
            aria-pressed={preset === 'personalizado'}
            className={`h-9 rounded-lg border px-3 text-xs font-semibold transition focus-ring ${
              preset === 'personalizado'
                ? 'border-brand-600 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-950/60 dark:text-brand-300'
                : 'border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Personalizado
          </button>
        </div>

        {preset === 'personalizado' && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="fin-desde" className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Desde
              </label>
              <input
                id="fin-desde"
                type="date"
                value={desde}
                onChange={(e) => setDesde(e.target.value)}
                className="h-11 min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-ring dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="fin-hasta" className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Hasta
              </label>
              <input
                id="fin-hasta"
                type="date"
                value={hasta}
                onChange={(e) => setHasta(e.target.value)}
                className="h-11 min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-ring dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        )}
      </Card>

      {/* ---------------- Aviso de estimaciones ---------------- */}
      {hayEstimaciones && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <div className="min-w-0">
            <p className="font-medium">Parte de estos números es una estimación.</p>
            <ul className="mt-1 space-y-0.5 text-xs leading-relaxed">
              {totals.estimatedRevenueCount > 0 && (
                <li>
                  {totals.estimatedRevenueCount} movimiento
                  {totals.estimatedRevenueCount === 1 ? '' : 's'} sin precio guardado: se calculó con el
                  precio de lista de hoy ({formatPercent(totals.estimatedRevenueShare * 100)} del ingreso).
                </li>
              )}
              {totals.estimatedCostCount > 0 && (
                <li>
                  {totals.estimatedCostCount} movimiento
                  {totals.estimatedCostCount === 1 ? '' : 's'} sin lotes: el costo salió del precio de
                  compra del producto ({formatPercent(totals.estimatedCostShare * 100)} del costo).
                </li>
              )}
            </ul>
            <p className="mt-1 text-xs leading-relaxed">
              Los movimientos nuevos ya guardan el precio y el costo reales. Activar lotes en Configuración
              hace exacto también el costo.
            </p>
          </div>
        </div>
      )}

      {/* ---------------- Resultado del período ---------------- */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <FinanceStat
          label="Ingresos"
          value={money(totals.revenue)}
          hint={
            totals.returnsRevenue > 0
              ? `${money(totals.grossRevenue)} menos ${money(totals.returnsRevenue)} de devoluciones`
              : `${totals.salesCount} venta${totals.salesCount === 1 ? '' : 's'}`
          }
          icon={<Wallet className="h-4 w-4" aria-hidden />}
          tone="brand"
        />
        <FinanceStat
          label="Costo de lo vendido"
          value={money(totals.cost)}
          hint="Lo que costó la mercadería que salió"
          icon={<ArrowDownRight className="h-4 w-4" aria-hidden />}
          tone="neutral"
        />
        <FinanceStat
          label="Utilidad bruta"
          value={money(totals.profit)}
          hint="No descuenta gastos del negocio"
          icon={<TrendingUp className="h-4 w-4" aria-hidden />}
          tone={totals.profit < 0 ? 'danger' : 'success'}
        />
        <FinanceStat
          label="Margen"
          value={formatPercent(totals.marginPercent)}
          hint="Utilidad sobre ingresos"
          icon={<ArrowUpRight className="h-4 w-4" aria-hidden />}
          tone={totals.marginPercent < 0 ? 'danger' : 'neutral'}
        />
      </div>

      {(totals.purchases > 0 || totals.shrinkage > 0) && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <FinanceStat
            label="Compras del período"
            value={money(totals.purchases)}
            hint={`${formatNumber(totals.purchaseUnits)} unidades que entraron`}
            icon={<PiggyBank className="h-4 w-4" aria-hidden />}
            tone="neutral"
          />
          <FinanceStat
            label="Mermas y ajustes"
            value={money(totals.shrinkage)}
            hint={`${formatNumber(totals.shrinkageUnits)} unidades dadas de baja`}
            icon={<AlertTriangle className="h-4 w-4" aria-hidden />}
            tone={totals.shrinkage > 0 ? 'warning' : 'neutral'}
          />
          <FinanceStat
            label="Resultado de inventario"
            value={money(totals.netResult)}
            hint="Utilidad bruta menos mermas"
            icon={<Coins className="h-4 w-4" aria-hidden />}
            tone={totals.netResult < 0 ? 'danger' : 'success'}
          />
          {totals.returnsCount > 0 && (
            <FinanceStat
              label="Devoluciones"
              value={money(totals.returnsRevenue)}
              hint={`${totals.returnsCount} devolución${totals.returnsCount === 1 ? '' : 'es'}`}
              icon={<ArrowDownRight className="h-4 w-4" aria-hidden />}
              tone="warning"
            />
          )}
        </div>
      )}

      {/* ---------------- Evolución ---------------- */}
      <Card>
        <CardHeader
          title="Día a día"
          subtitle={`${serie.length} día${serie.length === 1 ? '' : 's'} con ventas en el período`}
        />
        <div className="p-4">
          <ProfitChart data={serie} money={money} />
        </div>
      </Card>

      {/* ---------------- Por producto ---------------- */}
      <Card>
        <CardHeader
          title="Qué deja cada producto"
          subtitle="Ordenado por utilidad del período"
          icon={<TrendingUp className="h-4 w-4" aria-hidden />}
        />
        {porProducto.length === 0 ? (
          <EmptyState
            icon={<Wallet className="h-6 w-6" aria-hidden />}
            title="Todavía no hay ventas en este período"
            description="Registrá una venta desde la ficha de un producto y acá vas a ver cuánto dejó."
          />
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {mejores.map((r) => (
              <ProductRow key={r.productId} row={r} money={money} onOpen={abrirProducto} />
            ))}
            {peores.length > 0 && (
              <li className="bg-red-50/60 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-red-700 dark:bg-red-950/30 dark:text-red-300">
                Vendidos por debajo del costo
              </li>
            )}
            {peores.map((r) => (
              <ProductRow key={r.productId} row={r} money={money} onOpen={abrirProducto} />
            ))}
          </ul>
        )}
      </Card>

      {/* ---------------- Inventario ---------------- */}
      <Card>
        <CardHeader
          title="Plata parada en el inventario"
          subtitle="Foto de ahora, no del período"
          icon={<PiggyBank className="h-4 w-4" aria-hidden />}
        />
        <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Figure label="Costo del stock" value={money(valorizacion.cost)} />
          <Figure label="Si se vendiera todo" value={money(valorizacion.retail)} />
          <Figure
            label="Utilidad potencial"
            value={money(valorizacion.potentialProfit)}
            hint={formatPercent(valorizacion.potentialMarginPercent)}
          />
          <Figure label="Unidades" value={formatNumber(valorizacion.units)} />
        </div>
        <p className="border-t border-slate-200 px-4 py-3 text-xs leading-relaxed text-slate-500 dark:border-slate-800 dark:text-slate-400">
          {valorizacion.productsWithBatches > 0
            ? `${money(valorizacion.costFromBatches)} de ese costo sale del costo real de cada lote (${valorizacion.productsWithBatches} producto${valorizacion.productsWithBatches === 1 ? '' : 's'} con lotes). `
            : ''}
          {valorizacion.productsWithoutBatches > 0
            ? `${valorizacion.productsWithoutBatches} producto${valorizacion.productsWithoutBatches === 1 ? ' usa' : 's usan'} el precio de compra actual como costo.`
            : ''}
        </p>
      </Card>

      {/* ---------------- Capital dormido ---------------- */}
      {dormido.length > 0 && (
        <Card>
          <CardHeader
            title="Plata que no rota"
            subtitle="Con stock y sin ventas hace más de 30 días"
            icon={<Timer className="h-4 w-4" aria-hidden />}
          />
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {dormido.map((p) => (
              <li key={p.productId} className="flex items-center justify-between gap-3 px-4 py-3">
                <button
                  type="button"
                  onClick={() => abrirProducto(p.productId)}
                  className="min-w-0 flex-1 text-left focus-ring"
                >
                  <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                    {p.productName}
                  </p>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                    {formatNumber(p.stock)} en stock ·{' '}
                    {p.daysSinceLastSale === null
                      ? 'nunca se vendió'
                      : `última venta hace ${p.daysSinceLastSale} días`}
                  </p>
                </button>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {money(p.tiedUpCost)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <p className="px-1 pb-2 text-xs leading-relaxed text-slate-400 dark:text-slate-500">
        Todo lo de esta pantalla es utilidad <strong>bruta</strong>: ingresos menos el costo de la
        mercadería. No incluye arriendo, sueldos, servicios ni impuestos, porque la app no los registra.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Piezas chicas                                                       */
/* ------------------------------------------------------------------ */

const TONES = {
  neutral: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  brand: 'bg-brand-100 text-brand-700 dark:bg-brand-950 dark:text-brand-300',
  success: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  warning: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  danger: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
} as const;

function FinanceStat({
  label,
  value,
  hint,
  icon,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  hint?: string;
  icon: React.ReactNode;
  tone?: keyof typeof TONES;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-card dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${TONES[tone]}`}>
          {icon}
        </span>
      </div>
      <p className="mt-2 truncate text-xl font-semibold tabular-nums tracking-tight text-slate-900 dark:text-slate-50 sm:text-2xl">
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs leading-snug text-slate-400 dark:text-slate-500">{hint}</p>}
    </div>
  );
}

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/60">
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-0.5 truncate text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
        {value}
      </p>
      {hint && <p className="text-xs text-slate-400 dark:text-slate-500">{hint}</p>}
    </div>
  );
}

function ProductRow({
  row,
  money,
  onOpen,
}: {
  row: { productId: string; productName: string; units: number; revenue: number; profit: number; marginPercent: number; estimated: boolean; deleted: boolean };
  money: (v: number) => string;
  onOpen: (id: string) => void;
}) {
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-3">
      <button
        type="button"
        onClick={() => !row.deleted && onOpen(row.productId)}
        disabled={row.deleted}
        className="min-w-0 flex-1 text-left focus-ring disabled:cursor-default"
      >
        <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
          {row.productName}
          {row.deleted && (
            <span className="ml-1.5 text-xs font-normal text-slate-400">(eliminado)</span>
          )}
        </p>
        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
          {formatNumber(row.units)} vendidas · {money(row.revenue)} facturado
          {row.estimated ? ' · estimado' : ''}
        </p>
      </button>
      <div className="shrink-0 text-right">
        <p
          className={`text-sm font-semibold tabular-nums ${
            row.profit < 0
              ? 'text-red-600 dark:text-red-400'
              : 'text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {money(row.profit)}
        </p>
        <p className="text-xs tabular-nums text-slate-400 dark:text-slate-500">
          {formatPercent(row.marginPercent)}
        </p>
      </div>
    </li>
  );
}
