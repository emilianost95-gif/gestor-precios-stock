import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Minus, Plus, RotateCcw } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useStore } from '@/context/StoreContext';
import { useToast } from '@/context/ToastContext';
import { useCurrency } from '@/hooks/useCurrency';
import { BatchStatusBadge } from '@/components/batches/ProductBatches';
import {
  batchMethodOf,
  batchStatus,
  batchStockOf,
  describeExpiry,
  expiryAlertDaysOf,
  planConsumption,
  usesBatches,
} from '@/services/batchService';
import { MOVEMENT_TYPES, type MovementType, type Product } from '@/types';
import {
  formatDate,
  formatDateTime,
  formatNumber,
  formatPercent,
  parseMoneyInput,
} from '@/utils/format';
import { validateQuantityInput } from '@/utils/validation';

interface StockMovementModalProps {
  open: boolean;
  onClose: () => void;
  product: Product | null;
}

type Mode = 'sumar' | 'restar' | 'fijar';

const MODE_LABEL: Record<Mode, string> = {
  sumar: 'Agregar stock',
  restar: 'Descontar stock',
  fijar: 'Fijar stock',
};

const QUICK_STEPS = [1, 5, 10, 20];

export function StockMovementModal({ open, onClose, product }: StockMovementModalProps) {
  const { registerMovement, movementsFor, batches, settings } = useStore();
  const toast = useToast();
  const { money } = useCurrency();
  const method = batchMethodOf(settings);
  const alertDays = expiryAlertDaysOf(settings);

  const [mode, setMode] = useState<Mode>('sumar');
  const [quantity, setQuantity] = useState('1');
  const [type, setType] = useState<MovementType>('entrada');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | undefined>();
  /** Datos del lote que se crea en una entrada de un producto con lotes. */
  const [batchCost, setBatchCost] = useState('');
  const [batchExpiry, setBatchExpiry] = useState('');
  /** Devoluciones: de qué lote salió originalmente. Vacío = no se sabe. */
  const [originalBatchId, setOriginalBatchId] = useState('');
  /**
   * Precio al que se vende de verdad.
   *
   * Arranca en el precio de lista, pero se puede corregir: en un almacén se
   * hace descuento, se redondea y se vende por mayor. Lo que se escriba acá es
   * lo que va a quedar guardado en el movimiento, y es de donde sale después
   * la facturación del período. Si se dejara siempre el precio de lista, el
   * informe financiero estaría contando plata que nunca entró.
   */
  const [salePrice, setSalePrice] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !product) return;
    setMode('sumar');
    setType('entrada');
    setQuantity('1');
    setNote('');
    setError(undefined);
    setBatchCost(String(product.purchasePrice));
    setBatchExpiry('');
    setOriginalBatchId('');
    setSalePrice(String(product.salePrice));
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, product]);

  const history = useMemo(
    () => (product ? movementsFor(product.id).slice(0, 5) : []),
    [product, movementsFor],
  );

  const resulting = useMemo(() => {
    if (!product) return 0;
    const parsed = Number(quantity.replace(',', '.'));
    if (!Number.isFinite(parsed)) return product.stock;
    if (mode === 'sumar') return product.stock + parsed;
    if (mode === 'restar') return Math.max(0, product.stock - parsed);
    return Math.max(0, parsed);
  }, [product, quantity, mode]);

  /* --- Lotes: qué va a salir y a qué costo --- */
  const conLotes = product ? usesBatches(batches, product.id) : false;
  const stockLotes = product && conLotes ? batchStockOf(batches, product.id) : 0;

  const salida = useMemo(() => {
    if (!product || !conLotes) return null;
    const parsed = Number(quantity.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    const cantidad =
      mode === 'restar' ? parsed : mode === 'fijar' && parsed < stockLotes ? stockLotes - parsed : 0;
    if (cantidad <= 0) return null;
    return planConsumption(batches, product.id, cantidad, method);
  }, [product, conLotes, quantity, mode, stockLotes, batches, method]);

  const lotesDelProducto = useMemo(
    () => (product ? batches.filter((b) => b.productId === product.id) : []),
    [batches, product],
  );

  const loteSugerido = useMemo(() => {
    if (!salida || salida.lines.length === 0) return null;
    return batches.find((b) => b.id === salida.lines[0].batchId) ?? null;
  }, [salida, batches]);

  /**
   * Cuánto deja esta venta, calculado antes de aplicarla.
   *
   * El costo sale de los lotes cuando el producto los usa (`salida.totalCost`,
   * que ya es el costo real de las unidades que van a salir según FIFO/LIFO) y
   * del costo de compra vigente cuando no. `exacto` distingue las dos cosas
   * para no mostrar como certeza lo que es una aproximación.
   */
  const utilidad = useMemo(() => {
    if (!product) return null;
    const esVenta = mode === 'restar' && type === 'venta';
    if (!esVenta) return null;
    const unidades = Number(quantity.replace(',', '.'));
    if (!Number.isFinite(unidades) || unidades <= 0) return null;
    const precio = parseMoneyInput(salePrice);
    if (!Number.isFinite(precio) || precio < 0) return null;

    const ingreso = unidades * precio;
    const costo =
      conLotes && salida && salida.ok
        ? salida.totalCost
        : unidades * (Number.isFinite(product.purchasePrice) ? product.purchasePrice : 0);
    const bruta = ingreso - costo;
    return {
      ingreso,
      costo,
      bruta,
      margen: ingreso > 0 ? (bruta / ingreso) * 100 : 0,
      exacto: conLotes && !!salida?.ok,
    };
  }, [product, mode, type, quantity, salePrice, conLotes, salida]);

  if (!product) return null;

  const changeMode = (next: Mode) => {
    setMode(next);
    setError(undefined);
    if (next === 'sumar') setType('entrada');
    if (next === 'restar') setType('venta');
    if (next === 'fijar') {
      setType('ajuste');
      setQuantity(String(product.stock));
    } else if (mode === 'fijar') {
      setQuantity('1');
    }
  };

  const bump = (delta: number) => {
    const current = Number(quantity.replace(',', '.')) || 0;
    const next = Math.max(mode === 'fijar' ? 0 : 1, current + delta);
    setQuantity(String(next));
    setError(undefined);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (mode === 'fijar') {
      const parsed = Number(quantity.replace(',', '.'));
      if (!Number.isFinite(parsed) || parsed < 0) {
        setError('Ingresá un stock válido (0 o mayor).');
        return;
      }
      if (parsed === product.stock) {
        toast.info('Sin cambios', 'El stock ingresado es el mismo que el actual.');
        onClose();
        return;
      }
      const result = registerMovement({
        productId: product.id,
        type: 'ajuste',
        quantity: Math.abs(parsed - product.stock),
        absoluteStock: parsed,
        note: note.trim() || undefined,
      });
      if (!result.ok) {
        setError(result.error ?? 'No se pudo ajustar el stock.');
        return;
      }
      toast.success('Stock ajustado', `${product.name}: ${product.stock} → ${parsed}`);
      onClose();
      return;
    }

    const parsed = validateQuantityInput(quantity);
    if (parsed.error) {
      setError(parsed.error);
      return;
    }
    if (mode === 'restar' && parsed.value > product.stock) {
      setError(
        `Stock insuficiente. Disponible: ${formatNumber(product.stock)}. Solicitado: ${formatNumber(parsed.value)}.`,
      );
      return;
    }

    const esEntrada = mode === 'sumar';
    const precioAplicado = type === 'venta' || type === 'devolucion' ? parseMoneyInput(salePrice) : NaN;
    if ((type === 'venta' || type === 'devolucion') && !Number.isFinite(precioAplicado)) {
      setError('Ingresá un precio válido para la venta.');
      return;
    }
    if (Number.isFinite(precioAplicado) && precioAplicado < 0) {
      setError('El precio no puede ser negativo.');
      return;
    }

    const result = registerMovement({
      productId: product.id,
      type,
      quantity: parsed.value,
      unitPrice: Number.isFinite(precioAplicado) ? precioAplicado : undefined,
      note: note.trim() || undefined,
      // Sólo aplican en entradas de productos que trabajan con lotes.
      batch:
        conLotes && esEntrada && type !== 'devolucion'
          ? {
              unitCost: parseMoneyInput(batchCost),
              expiresAt: batchExpiry ? new Date(`${batchExpiry}T23:59:59`).toISOString() : undefined,
            }
          : undefined,
      originalBatchId: conLotes && type === 'devolucion' && originalBatchId ? originalBatchId : undefined,
    });
    if (!result.ok) {
      // El store ya validó contra los lotes: no se ejecutó nada.
      setError(result.error ?? 'No se pudo registrar el movimiento.');
      return;
    }

    const sign = mode === 'sumar' ? '+' : '-';
    toast.success(
      'Stock actualizado',
      [
        `${product.name}: ${formatNumber(product.stock)} ${sign}${formatNumber(parsed.value)} → ${formatNumber(result.resultingStock ?? resulting)}`,
        type === 'venta' && result.totalRevenue !== undefined && result.totalCost !== undefined
          ? `Utilidad bruta: ${money(result.totalRevenue - result.totalCost)}`
          : result.totalCost !== undefined && result.totalCost > 0
            ? `Costo de la mercadería: ${money(result.totalCost)}`
            : '',
      ]
        .filter(Boolean)
        .join(' · '),
    );
    onClose();
  };

  const availableTypes = MOVEMENT_TYPES.filter((t) =>
    mode === 'sumar' ? t.sign === 1 : mode === 'restar' ? t.sign === -1 : t.value === 'ajuste',
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      tourId="editor-stock"
      title="Movimiento de stock"
      description={product.name}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form="stock-form">
            Registrar movimiento
          </Button>
        </>
      }
    >
      <form id="stock-form" onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-800/60">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Stock actual
            </p>
            <p className="mt-0.5 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
              {formatNumber(product.stock)}
            </p>
          </div>
          <ArrowRight className="h-5 w-5 text-slate-400" aria-hidden />
          <div className="text-right">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Queda
            </p>
            <p
              className={`mt-0.5 text-2xl font-semibold tabular-nums ${
                resulting <= 0
                  ? 'text-red-600 dark:text-red-400'
                  : resulting <= product.minStock
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {formatNumber(resulting)}
            </p>
          </div>
        </div>

        <div role="group" aria-label="Tipo de operación" className="grid grid-cols-3 gap-2">
          {(['sumar', 'restar', 'fijar'] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => changeMode(m)}
              aria-pressed={mode === m}
              className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border text-sm font-medium transition focus-ring ${
                mode === m
                  ? 'border-brand-600 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-950/60 dark:text-brand-300'
                  : 'border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {m === 'sumar' && <Plus className="h-4 w-4" aria-hidden />}
              {m === 'restar' && <Minus className="h-4 w-4" aria-hidden />}
              {m === 'fijar' && <RotateCcw className="h-4 w-4" aria-hidden />}
              {MODE_LABEL[m].split(' ')[0]}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="quantity" className="text-sm font-medium text-slate-700 dark:text-slate-300">
            {mode === 'fijar' ? 'Stock final' : 'Cantidad'}
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => bump(-1)}
              aria-label="Restar uno"
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-slate-300 text-slate-600 transition hover:bg-slate-50 focus-ring dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Minus className="h-5 w-5" aria-hidden />
            </button>
            <input
              ref={inputRef}
              id="quantity"
              inputMode="decimal"
              autoComplete="off"
              value={quantity}
              onChange={(e) => {
                setQuantity(e.target.value);
                setError(undefined);
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'quantity-error' : undefined}
              className={`h-14 min-w-0 flex-1 rounded-xl border bg-white px-3 text-center text-2xl font-semibold tabular-nums text-slate-900 focus-ring dark:bg-slate-900 dark:text-slate-50 ${
                error ? 'border-red-400 dark:border-red-600' : 'border-slate-300 dark:border-slate-700'
              }`}
            />
            <button
              type="button"
              onClick={() => bump(1)}
              aria-label="Sumar uno"
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-slate-300 text-slate-600 transition hover:bg-slate-50 focus-ring dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Plus className="h-5 w-5" aria-hidden />
            </button>
          </div>
          {error && (
            <p id="quantity-error" role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <div className="mt-1 flex flex-wrap gap-2">
            {QUICK_STEPS.map((step) => (
              <button
                key={step}
                type="button"
                onClick={() => bump(step)}
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-600 transition hover:border-brand-400 hover:text-brand-600 focus-ring dark:border-slate-700 dark:text-slate-300 dark:hover:border-brand-600 dark:hover:text-brand-400"
              >
                +{step}
              </button>
            ))}
          </div>
        </div>

        {availableTypes.length > 1 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Tipo de movimiento</span>
            <div className="flex flex-wrap gap-2">
              {availableTypes.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setType(t.value)}
                  aria-pressed={type === t.value}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition focus-ring ${
                    type === t.value
                      ? 'border-brand-600 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-950/60 dark:text-brand-300'
                      : 'border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {(type === 'venta' || type === 'devolucion') && (
          /*
           * Precio real de la operación.
           *
           * Se muestra en las dos direcciones a propósito: una devolución que
           * no registra a cuánto se había vendido deja la facturación del
           * período inflada por una venta que se deshizo.
           */
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="precio-venta"
              className="text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              {type === 'venta' ? 'Precio de venta por unidad' : 'Precio al que se había vendido'}
            </label>
            <input
              id="precio-venta"
              inputMode="decimal"
              autoComplete="off"
              value={salePrice}
              onChange={(e) => {
                setSalePrice(e.target.value);
                setError(undefined);
              }}
              className="h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums text-slate-900 focus-ring dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {type === 'venta'
                ? `Precio de lista: ${money(product.salePrice)}. Si hiciste descuento, corregilo acá: se guarda en el movimiento y es lo que después suma en Finanzas.`
                : 'Se resta de la facturación del período, así la devolución no queda contada como venta.'}
            </p>

            {utilidad && (
              <div className="mt-1 rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/60">
                <dl className="grid grid-cols-3 gap-2 text-center">
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Ingreso
                    </dt>
                    <dd className="truncate text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {money(utilidad.ingreso)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Costo
                    </dt>
                    <dd className="truncate text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {money(utilidad.costo)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Utilidad
                    </dt>
                    <dd
                      className={`truncate text-sm font-semibold tabular-nums ${
                        utilidad.bruta < 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {money(utilidad.bruta)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-1.5 text-center text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Margen {formatPercent(utilidad.margen)} ·{' '}
                  {utilidad.exacto
                    ? 'costo real de los lotes que salen'
                    : 'costo estimado con el precio de compra actual'}
                </p>
                {utilidad.bruta < 0 && (
                  <p className="mt-1.5 rounded-lg bg-red-50 px-2.5 py-1.5 text-center text-[11px] font-medium text-red-800 dark:bg-red-950/50 dark:text-red-300">
                    A este precio estarías vendiendo por debajo del costo.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {conLotes && (
          <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Lotes · método {method}
            </p>

            {mode === 'sumar' && type === 'devolucion' ? (
              /* Devolución: si se sabe de qué lote salió, la mercadería vuelve
                 a ESE lote y recupera su costo original. */
              <div className="mt-2 flex flex-col gap-1.5">
                <label
                  htmlFor="lote-original"
                  className="text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  ¿De qué lote había salido?
                </label>
                <select
                  id="lote-original"
                  value={originalBatchId}
                  onChange={(e) => setOriginalBatchId(e.target.value)}
                  className="h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-ring dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="">No sé — crear un lote de devolución</option>
                  {lotesDelProducto.map((b) => (
                    <option key={b.id} value={b.id}>
                      Lote {b.code} · {money(b.unitCost)} c/u · recibido {formatDate(b.receivedAt)}
                    </option>
                  ))}
                </select>
                <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {originalBatchId
                    ? 'Vuelve a ese lote con su costo original, así la ganancia queda bien calculada.'
                    : `Se crea un lote de devolución al costo actual del producto (${money(product.purchasePrice)}).`}
                </p>
              </div>
            ) : mode === 'sumar' ? (
              /* Entrada: cada compra entra en su propio lote, con su costo. */
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="lote-costo"
                    className="text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    Costo por unidad
                  </label>
                  <input
                    id="lote-costo"
                    inputMode="decimal"
                    value={batchCost}
                    onChange={(e) => setBatchCost(e.target.value)}
                    className="h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-ring dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="lote-vence"
                    className="text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    Vencimiento (opcional)
                  </label>
                  <input
                    id="lote-vence"
                    type="date"
                    value={batchExpiry}
                    onChange={(e) => setBatchExpiry(e.target.value)}
                    className="h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-ring dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400 sm:col-span-2">
                  Esta entrada crea un lote nuevo. Dos compras a distinto costo no se promedian: quedan
                  separadas, y por eso el costo de cada venta se puede calcular de verdad.
                </p>
              </div>
            ) : salida === null ? (
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Este producto trabaja con lotes: {formatNumber(stockLotes)} unidades repartidas en sus
                tandas.
              </p>
            ) : !salida.ok ? (
              <p className="mt-1.5 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-800 dark:bg-red-950/50 dark:text-red-300">
                Stock insuficiente. Disponible: {formatNumber(salida.available)}. Solicitado:{' '}
                {formatNumber(salida.requested)}.
              </p>
            ) : (
              <>
                {loteSugerido && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Lote sugerido: {loteSugerido.code}
                    </span>
                    <BatchStatusBadge status={batchStatus(loteSugerido, alertDays, new Date())} />
                    {loteSugerido.expiresAt && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {formatDate(loteSugerido.expiresAt)} · {describeExpiry(loteSugerido, alertDays, new Date())}
                      </span>
                    )}
                  </div>
                )}
                <ul className="mt-2 space-y-1 text-xs">
                  {salida.lines.map((line) => (
                    <li
                      key={line.batchId}
                      className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-800/60"
                    >
                      <span className="text-slate-700 dark:text-slate-300">
                        {formatNumber(line.quantity)} × lote {line.batchCode}
                      </span>
                      <span className="tabular-nums text-slate-500 dark:text-slate-400">
                        {money(line.unitCost)} c/u
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                  Costo real de esta salida:{' '}
                  <strong className="tabular-nums">{money(salida.totalCost)}</strong>
                </p>
              </>
            )}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="note" className="text-sm font-medium text-slate-700 dark:text-slate-300">
            Nota (opcional)
          </label>
          <input
            id="note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={120}
            placeholder="Ej: pedido del proveedor"
            className="h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-ring dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        {history.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Últimos movimientos
            </p>
            <ul className="space-y-1.5">
              {history.map((m) => (
                <li
                  key={m.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800/60"
                >
                  <span className="text-slate-600 dark:text-slate-300">
                    <strong className="capitalize">{m.type}</strong> · {formatNumber(m.previousStock)} →{' '}
                    {formatNumber(m.resultingStock)}
                  </span>
                  <span className="shrink-0 text-slate-400 dark:text-slate-500">{formatDateTime(m.date)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </Modal>
  );
}
