import { useState } from 'react';
import { Download, FileSpreadsheet, Filter, Layers } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/context/ToastContext';
import { useStore } from '@/context/StoreContext';
import {
  CSV_DELIMITER,
  CSV_STANDARD_DELIMITER,
  csvTemplate,
  productsToCSV,
  type CsvDelimiter,
} from '@/services/csvService';
import { describeSaveOutcome, downloadTextFile, timestampedFilename } from '@/utils/file';
import type { Product } from '@/types';

interface ExportCSVModalProps {
  open: boolean;
  onClose: () => void;
  /** Productos que cumplen los filtros aplicados en la pantalla que abre el diálogo. */
  visibleProducts?: Product[];
  /** Texto corto que describe el filtro activo, para que quede clarísimo qué se exporta. */
  visibleLabel?: string;
}

const FORMATS: { value: CsvDelimiter; title: string; detail: string }[] = [
  {
    value: CSV_DELIMITER,
    title: 'Excel (recomendado)',
    detail: 'Separador punto y coma (;) y UTF-8 con BOM. Se abre en columnas y con las tildes bien.',
  },
  {
    value: CSV_STANDARD_DELIMITER,
    title: 'CSV estándar',
    detail: 'Separador coma (,). Para programas que lo pidan así. Excel en español suele mostrarlo mal.',
  },
];

export function ExportCSVModal({ open, onClose, visibleProducts, visibleLabel }: ExportCSVModalProps) {
  const { products, categories, suppliers } = useStore();
  const toast = useToast();
  const [delimiter, setDelimiter] = useState<CsvDelimiter>(CSV_DELIMITER);
  const [working, setWorking] = useState<string | null>(null);

  const visible = visibleProducts ?? products;
  const filtered = visible.length !== products.length;

  const run = async (key: string, filename: string, content: string, count: number, what: string) => {
    setWorking(key);
    try {
      const outcome = await downloadTextFile(filename, content, 'text/csv', true);
      toast.success(
        'Archivo generado',
        `${count > 0 ? `${count} ${what}. ` : ''}${describeSaveOutcome(outcome)}`,
      );
      onClose();
    } catch {
      toast.error('No se pudo guardar el archivo', 'Probá de nuevo o revisá el espacio disponible.');
    } finally {
      setWorking(null);
    }
  };

  const exportAll = () =>
    run(
      'todo',
      timestampedFilename('productos_todos', 'csv'),
      productsToCSV(products, categories, suppliers, delimiter),
      products.length,
      'productos exportados',
    );

  const exportVisible = () =>
    run(
      'visibles',
      timestampedFilename('productos_filtrados', 'csv'),
      productsToCSV(visible, categories, suppliers, delimiter),
      visible.length,
      'productos exportados',
    );

  const exportTemplate = () =>
    run('plantilla', 'plantilla_productos.csv', csvTemplate(delimiter), 0, '');

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title="Exportar a planilla"
      description="Elegí qué querés bajar. Todos los archivos salen en UTF-8 con BOM."
      footer={
        <Button variant="secondary" onClick={onClose}>
          Cerrar
        </Button>
      }
    >
      <div className="space-y-4">
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-300">Formato</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {FORMATS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => setDelimiter(f.value)}
                aria-pressed={delimiter === f.value}
                className={`rounded-xl border p-3 text-left transition focus-ring ${
                  delimiter === f.value
                    ? 'border-brand-600 bg-brand-50 dark:border-brand-500 dark:bg-brand-950/50'
                    : 'border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <span
                    aria-hidden
                    className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                      delimiter === f.value
                        ? 'border-brand-600 dark:border-brand-400'
                        : 'border-slate-400 dark:border-slate-600'
                    }`}
                  >
                    {delimiter === f.value && (
                      <span className="h-2 w-2 rounded-full bg-brand-600 dark:bg-brand-400" />
                    )}
                  </span>
                  {f.title}
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {f.detail}
                </span>
              </button>
            ))}
          </div>
        </fieldset>

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => void exportAll()}
            disabled={products.length === 0 || working !== null}
            className="flex w-full items-start gap-3 rounded-xl border border-slate-300 p-4 text-left transition hover:bg-slate-50 focus-ring disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <Layers className="mt-0.5 h-5 w-5 shrink-0 text-brand-600 dark:text-brand-400" aria-hidden />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                Exportar todo
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Los {products.length} producto{products.length === 1 ? '' : 's'} del catálogo completo,
                sin importar los filtros que tengas puestos.
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => void exportVisible()}
            disabled={visible.length === 0 || working !== null}
            className="flex w-full items-start gap-3 rounded-xl border border-slate-300 p-4 text-left transition hover:bg-slate-50 focus-ring disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <Filter className="mt-0.5 h-5 w-5 shrink-0 text-brand-600 dark:text-brand-400" aria-hidden />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                Exportar productos visibles
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Sólo los {visible.length} producto{visible.length === 1 ? '' : 's'} que se ven ahora en
                pantalla con los filtros y la búsqueda aplicados
                {visibleLabel ? ` (${visibleLabel})` : ''}.
                {!filtered && ' Ahora mismo no hay filtros activos, así que coincide con "Exportar todo".'}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => void exportTemplate()}
            disabled={working !== null}
            className="flex w-full items-start gap-3 rounded-xl border border-dashed border-slate-300 p-4 text-left transition hover:bg-slate-50 focus-ring disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <FileSpreadsheet className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" aria-hidden />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                Descargar plantilla vacía
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Las mismas columnas y el mismo formato que la exportación, con una fila de ejemplo para
                que sepas qué escribir.
              </span>
            </span>
          </button>
        </div>

        <p className="flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-xs leading-relaxed text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
          <Download className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          El archivo exportado se puede volver a importar tal cual: los datos vuelven iguales.
        </p>
      </div>
    </Modal>
  );
}
