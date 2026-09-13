import { useMemo, useState } from 'react';
import { Boxes, PackagePlus, Pencil, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Card';
import { Button, IconButton } from '@/components/ui/Button';
import { useStore } from '@/context/StoreContext';
import { useConfirm } from '@/context/ConfirmContext';
import { useToast } from '@/context/ToastContext';
import { useCurrency } from '@/hooks/useCurrency';
import { BatchFormModal } from './BatchFormModal';
import {
  BATCH_STATUS_ICON,
  BATCH_STATUS_LABEL,
  batchInventoryValueOf,
  batchLabel,
  batchMethodOf,
  batchStatus,
  batchStockOf,
  consumptionOrder,
  describeExpiry,
  expiryAlertDaysOf,
} from '@/services/batchService';
import type { Batch, BatchStatus, Product } from '@/types';
import { formatDate, formatNumber } from '@/utils/format';

const STATUS_TONE: Record<BatchStatus, 'neutral' | 'success' | 'warning' | 'danger'> = {
  vencido: 'danger',
  'por-vencer': 'warning',
  vigente: 'success',
  'sin-vencimiento': 'neutral',
  agotado: 'neutral',
};

/** Etiqueta de estado: icono + texto, nunca sólo color. */
export function BatchStatusBadge({ status }: { status: BatchStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]}>
      <span aria-hidden>{BATCH_STATUS_ICON[status]}</span>
      {BATCH_STATUS_LABEL[status]}
    </Badge>
  );
}

interface ProductBatchesProps {
  product: Product;
  /** Se muestra dentro de un modal: los diálogos se apilan bien igual. */
  compact?: boolean;
}

/**
 * Sección de lotes de un producto.
 *
 * En móvil son tarjetas, no una tabla que obligue a scrollear a lo ancho.
 * El orden es el de consumo real según FIFO/LIFO, así el primero de la lista
 * es siempre el que va a salir primero.
 */
export function ProductBatches({ product }: ProductBatchesProps) {
  const { batches, settings, deleteBatch } = useStore();
  const { money } = useCurrency();
  const confirm = useConfirm();
  const toast = useToast();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Batch | null>(null);

  const method = batchMethodOf(settings);
  const alertDays = expiryAlertDaysOf(settings);

  const own = useMemo(() => batches.filter((b) => b.productId === product.id), [batches, product.id]);
  const ordered = useMemo(() => {
    const activos = consumptionOrder(batches, product.id, method);
    const agotados = own.filter((b) => b.availableQuantity <= 0);
    return [...activos, ...agotados];
  }, [batches, own, product.id, method]);

  const totalStock = batchStockOf(batches, product.id);
  const totalValue = batchInventoryValueOf(batches, product.id);

  const openNew = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (batch: Batch) => {
    setEditing(batch);
    setFormOpen(true);
  };

  const handleDelete = async (batch: Batch) => {
    const confirmed = await confirm({
      title: `Eliminar el lote ${batch.code}`,
      message:
        batch.availableQuantity > 0
          ? `Este lote todavía tiene ${formatNumber(batch.availableQuantity)} unidades. Al eliminarlo, el stock de ${product.name} baja de ${formatNumber(totalStock)} a ${formatNumber(totalStock - batch.availableQuantity)}.\n\nSi lo que querés es corregir la cantidad, mejor editalo.`
          : `El lote ${batch.code} ya está agotado. Se elimina sólo del historial de lotes.`,
      confirmLabel: 'Sí, eliminar',
      danger: true,
    });
    if (!confirmed) return;
    deleteBatch(batch.id);
    toast.success('Lote eliminado', `${product.name} · ${batch.code}`);
  };

  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          <Boxes className="h-3.5 w-3.5" aria-hidden />
          Lotes
          {own.length > 0 && (
            <span className="font-normal normal-case tracking-normal">
              · {formatNumber(totalStock)} en {ordered.filter((b) => b.availableQuantity > 0).length} lote
              {ordered.filter((b) => b.availableQuantity > 0).length === 1 ? '' : 's'}
            </span>
          )}
        </h3>
        <Button size="sm" variant="secondary" onClick={openNew} icon={<PackagePlus className="h-4 w-4" />}>
          Ingresar lote
        </Button>
      </div>

      {own.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 px-3 py-4 text-center text-xs leading-relaxed text-slate-500 dark:border-slate-700 dark:text-slate-400">
          Este producto todavía no usa lotes: su stock es un solo número ({formatNumber(product.stock)}).
          <br />
          Al ingresar el primer lote, el stock actual se conserva como <strong>lote inicial</strong> y a
          partir de ahí podés seguir el costo y el vencimiento de cada tanda.
        </p>
      ) : (
        <>
          <ul className="space-y-2">
            {ordered.map((batch, index) => {
              const status = batchStatus(batch, alertDays, new Date());
              const agotado = batch.availableQuantity <= 0;
              return (
                <li
                  key={batch.id}
                  className={`rounded-xl border p-3 ${
                    agotado
                      ? 'border-slate-200 bg-slate-50/60 opacity-70 dark:border-slate-800 dark:bg-slate-800/30'
                      : status === 'vencido'
                        ? 'border-red-300 bg-red-50/50 dark:border-red-900 dark:bg-red-950/20'
                        : status === 'por-vencer'
                          ? 'border-amber-300 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/20'
                          : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Lote {batch.code}
                        {!agotado && index === 0 && (
                          <Badge tone="brand">Sale primero ({method})</Badge>
                        )}
                        <BatchStatusBadge status={status} />
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-400 dark:text-slate-500">
                        {batchLabel(batch)}
                        {batch.supplierBatchNumber ? ` · prov. ${batch.supplierBatchNumber}` : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <IconButton label={`Editar lote ${batch.code}`} onClick={() => openEdit(batch)}>
                        <Pencil className="h-4 w-4" aria-hidden />
                      </IconButton>
                      <IconButton
                        label={`Eliminar lote ${batch.code}`}
                        onClick={() => void handleDelete(batch)}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </IconButton>
                    </div>
                  </div>

                  <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-4">
                    <div>
                      <dt className="text-slate-500 dark:text-slate-400">Disponible</dt>
                      <dd className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatNumber(batch.availableQuantity)}
                        <span className="font-normal text-slate-400"> de {formatNumber(batch.initialQuantity)}</span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 dark:text-slate-400">Costo</dt>
                      <dd className="tabular-nums text-slate-800 dark:text-slate-200">{money(batch.unitCost)}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 dark:text-slate-400">Recepción</dt>
                      <dd className="text-slate-800 dark:text-slate-200">{formatDate(batch.receivedAt)}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 dark:text-slate-400">Vencimiento</dt>
                      <dd className="text-slate-800 dark:text-slate-200">
                        {batch.expiresAt ? formatDate(batch.expiresAt) : '—'}
                      </dd>
                    </div>
                  </dl>

                  {!agotado && batch.expiresAt && (
                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                      {describeExpiry(batch, alertDays, new Date())}
                    </p>
                  )}
                  {batch.purchaseReference && (
                    <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">{batch.purchaseReference}</p>
                  )}
                </li>
              );
            })}
          </ul>

          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Valor real del inventario de este producto:{' '}
            <strong className="tabular-nums text-slate-700 dark:text-slate-200">{money(totalValue)}</strong>{' '}
            — cada lote a su propio costo, no a un promedio.
          </p>
        </>
      )}

      <BatchFormModal
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        product={product}
        batch={editing}
      />
    </section>
  );
}
