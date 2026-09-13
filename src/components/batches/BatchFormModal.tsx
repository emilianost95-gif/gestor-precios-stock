import { useEffect, useState } from 'react';
import { PackagePlus } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import { useStore } from '@/context/StoreContext';
import { useToast } from '@/context/ToastContext';
import { useCurrency } from '@/hooks/useCurrency';
import { batchLabel } from '@/services/batchService';
import { parseMoneyInput } from '@/utils/format';
import type { Batch, Product } from '@/types';

interface BatchFormModalProps {
  open: boolean;
  onClose: () => void;
  product: Product | null;
  /** Si viene, se edita ese lote en vez de crear uno nuevo. */
  batch?: Batch | null;
}

/** Fecha de hoy en el formato que espera <input type="date">. */
function todayInput(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function toDateInput(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Fin del día local: un lote que vence hoy vale hasta el final de hoy. */
function fromDateInput(value: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(`${value}T23:59:59`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function BatchFormModal({ open, onClose, product, batch }: BatchFormModalProps) {
  const { createBatch, updateBatch } = useStore();
  const toast = useToast();
  const { money } = useCurrency();
  const editing = Boolean(batch);

  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [receivedAt, setReceivedAt] = useState(todayInput());
  const [expiresAt, setExpiresAt] = useState('');
  const [supplierBatchNumber, setSupplierBatchNumber] = useState('');
  const [purchaseReference, setPurchaseReference] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    if (batch) {
      setQuantity(String(batch.availableQuantity));
      setUnitCost(String(batch.unitCost));
      setReceivedAt(toDateInput(batch.receivedAt));
      setExpiresAt(toDateInput(batch.expiresAt));
      setSupplierBatchNumber(batch.supplierBatchNumber ?? '');
      setPurchaseReference(batch.purchaseReference ?? '');
    } else {
      setQuantity('');
      setUnitCost(product ? String(product.purchasePrice) : '');
      setReceivedAt(todayInput());
      setExpiresAt('');
      setSupplierBatchNumber('');
      setPurchaseReference('');
    }
    setErrors({});
  }, [open, batch, product]);

  if (!product) return null;

  const parsedQuantity = Number(quantity.replace(',', '.'));
  const parsedCost = parseMoneyInput(unitCost);
  const totalPreview =
    Number.isFinite(parsedQuantity) && Number.isFinite(parsedCost) && parsedQuantity > 0
      ? parsedQuantity * parsedCost
      : 0;

  const validate = (): boolean => {
    const next: Record<string, string> = {};
    if (!quantity.trim()) next.quantity = 'La cantidad es obligatoria.';
    else if (!Number.isFinite(parsedQuantity) || parsedQuantity < 0) next.quantity = 'Ingresá una cantidad válida.';
    else if (!editing && parsedQuantity <= 0) next.quantity = 'La cantidad debe ser mayor a 0.';
    else if (parsedQuantity > 1_000_000) next.quantity = 'La cantidad es demasiado alta.';

    if (!unitCost.trim()) next.unitCost = 'El costo es obligatorio.';
    else if (!Number.isFinite(parsedCost) || parsedCost < 0) next.unitCost = 'Ingresá un costo válido.';
    else if (parsedCost > 99_999_999) next.unitCost = 'El costo es demasiado alto.';

    if (!receivedAt) next.receivedAt = 'La fecha de recepción es obligatoria.';
    if (expiresAt && receivedAt && expiresAt < receivedAt) {
      next.expiresAt = 'El vencimiento no puede ser anterior a la recepción.';
    }

    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!validate()) return;

    if (editing && batch) {
      updateBatch(batch.id, {
        availableQuantity: parsedQuantity,
        unitCost: parsedCost,
        receivedAt: fromDateInput(receivedAt) ?? batch.receivedAt,
        expiresAt: fromDateInput(expiresAt),
        supplierBatchNumber: supplierBatchNumber.trim() || undefined,
        purchaseReference: purchaseReference.trim() || undefined,
      });
      toast.success('Lote actualizado', `${product.name} · ${batch.code}`);
      onClose();
      return;
    }

    const created = createBatch({
      productId: product.id,
      quantity: parsedQuantity,
      unitCost: parsedCost,
      receivedAt: fromDateInput(receivedAt),
      expiresAt: fromDateInput(expiresAt),
      supplierBatchNumber: supplierBatchNumber.trim() || undefined,
      purchaseReference: purchaseReference.trim() || undefined,
      supplierId: product.supplierId,
    });

    if (!created) {
      toast.error('No se pudo crear el lote', 'Revisá la cantidad ingresada.');
      return;
    }
    toast.success(
      `Lote ${created.code} creado`,
      `${product.name}: entraron ${created.initialQuantity} a ${money(created.unitCost)} c/u.`,
    );
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={editing ? `Editar lote ${batch?.code}` : 'Ingresar lote'}
      description={
        editing
          ? 'Corregí los datos del lote. El stock del producto se recalcula solo.'
          : `${product.name} — cada ingreso queda como un lote aparte, con su propio costo.`
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            onClick={(e) => handleSubmit(e as unknown as React.FormEvent)}
            icon={<PackagePlus className="h-4 w-4" />}
          >
            {editing ? 'Guardar cambios' : 'Ingresar lote'}
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={editing ? 'Cantidad disponible' : 'Cantidad que ingresa'}
            inputMode="decimal"
            required
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            error={errors.quantity}
            placeholder="Ej: 24"
          />
          <TextField
            label="Costo por unidad"
            inputMode="decimal"
            required
            value={unitCost}
            onChange={(e) => setUnitCost(e.target.value)}
            error={errors.unitCost}
            hint={editing ? undefined : 'Se propone el costo actual del producto.'}
            placeholder="Ej: 1000"
          />
          <TextField
            label="Fecha de recepción"
            type="date"
            required
            value={receivedAt}
            onChange={(e) => setReceivedAt(e.target.value)}
            error={errors.receivedAt}
            hint="Es la que define el orden FIFO/LIFO."
          />
          <TextField
            label="Vencimiento (opcional)"
            type="date"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
            error={errors.expiresAt}
            hint="Dejalo vacío si el producto no vence."
          />
          <TextField
            label="N° de lote del proveedor (opcional)"
            value={supplierBatchNumber}
            onChange={(e) => setSupplierBatchNumber(e.target.value)}
            placeholder="El que viene impreso"
          />
          <TextField
            label="Referencia de compra (opcional)"
            value={purchaseReference}
            onChange={(e) => setPurchaseReference(e.target.value)}
            placeholder="Factura, guía, pedido…"
          />
        </div>

        {totalPreview > 0 && (
          <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
            Valor de este lote:{' '}
            <strong className="tabular-nums">{money(totalPreview)}</strong>
          </p>
        )}

        {editing && batch && (
          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Etiqueta interna: <code className="font-mono">{batchLabel(batch)}</code> · Entró con{' '}
            {batch.initialQuantity} unidades.
          </p>
        )}

        <button type="submit" className="sr-only">
          Guardar
        </button>
      </form>
    </Modal>
  );
}
