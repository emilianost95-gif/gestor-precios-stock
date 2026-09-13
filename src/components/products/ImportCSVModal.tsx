import { useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Columns3,
  Download,
  FileSpreadsheet,
  FileWarning,
  Upload,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useStore } from '@/context/StoreContext';
import { useToast } from '@/context/ToastContext';
import { useConfirm } from '@/context/ConfirmContext';
import { useCurrency } from '@/hooks/useCurrency';
import {
  CSV_DELIMITER,
  PRODUCT_CSV_COLUMNS,
  analyzeCsv,
  autoDetectMapping,
  columnFor,
  csvTemplate,
  describeUnsupportedFile,
  detectUnsupportedFile,
  emptyMapping,
  errorsToCSV,
  mapAndValidateRows,
  missingRequiredFields,
  unmappedHeaders,
  type ColumnMapping,
  type CsvAnalysis,
} from '@/services/csvService';
import {
  ACTION_ICON,
  ACTION_LABEL,
  DEFAULT_IMPORT_STRATEGY,
  IMPORT_STRATEGIES,
  buildImportPlan,
  describePlanImpact,
  strategyInfo,
  type ImportStrategy,
  type PlanAction,
} from '@/services/importPlanner';
import { downloadTextFile, readFileAsText, timestampedFilename } from '@/utils/file';
import { formatNumber } from '@/utils/format';

interface ImportCSVModalProps {
  open: boolean;
  onClose: () => void;
}

const ACTION_STYLE: Record<PlanAction, string> = {
  crear: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  actualizar: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300',
  ignorar: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  error: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
};

/** Etiqueta accesible: icono + texto, nunca sólo color. */
function ActionBadge({ action }: { action: PlanAction }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${ACTION_STYLE[action]}`}
    >
      <span aria-hidden>{ACTION_ICON[action]}</span>
      {ACTION_LABEL[action]}
    </span>
  );
}

const PREVIEW_STEP = 40;
const ERROR_STEP = 10;

export function ImportCSVModal({ open, onClose }: ImportCSVModalProps) {
  const { products, applyImportPlan } = useStore();
  const toast = useToast();
  const confirm = useConfirm();
  const { money } = useCurrency();
  const inputRef = useRef<HTMLInputElement>(null);

  const [fileName, setFileName] = useState('');
  const [analysis, setAnalysis] = useState<CsvAnalysis | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>(() => emptyMapping());
  const [strategy, setStrategy] = useState<ImportStrategy>(DEFAULT_IMPORT_STRATEGY);
  const [reading, setReading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [showMapping, setShowMapping] = useState(false);
  const [previewLimit, setPreviewLimit] = useState(PREVIEW_STEP);
  const [errorLimit, setErrorLimit] = useState(ERROR_STEP);

  const reset = useCallback(() => {
    setFileName('');
    setAnalysis(null);
    setMapping(emptyMapping());
    setStrategy(DEFAULT_IMPORT_STRATEGY);
    setFileNotice(null);
    setShowMapping(false);
    setPreviewLimit(PREVIEW_STEP);
    setErrorLimit(ERROR_STEP);
    setDragging(false);
    if (inputRef.current) inputRef.current.value = '';
  }, []);

  const handleClose = useCallback(() => {
    if (applying) return;
    reset();
    onClose();
  }, [applying, reset, onClose]);

  const handleFile = useCallback(
    async (file: File) => {
      setFileNotice(null);
      const unsupported = detectUnsupportedFile(file);
      if (unsupported) {
        // No se intenta leer un .xlsx como texto: eso produce basura o rompe.
        setAnalysis(null);
        setFileName(file.name);
        setFileNotice(describeUnsupportedFile(unsupported));
        return;
      }

      setReading(true);
      try {
        const content = await readFileAsText(file);
        const result = analyzeCsv(content);
        const detected = result.fatal ? emptyMapping() : autoDetectMapping(result.headers);
        setFileName(file.name);
        setAnalysis(result);
        setMapping(detected);
        setPreviewLimit(PREVIEW_STEP);
        setErrorLimit(ERROR_STEP);
        // El mapeo se abre solo cuando hace falta la mano del usuario.
        setShowMapping(!result.fatal && missingRequiredFields(detected).length > 0);
      } catch {
        toast.error('No se pudo leer el archivo', 'Probá con otro archivo CSV.');
      } finally {
        setReading(false);
      }
    },
    [toast],
  );

  /* ---------------- Derivados ---------------- */

  const missing = useMemo(() => missingRequiredFields(mapping), [mapping]);

  const validation = useMemo(() => {
    if (!analysis || analysis.fatal || missing.length > 0) return { rows: [], errors: [] };
    return mapAndValidateRows(analysis, mapping);
  }, [analysis, mapping, missing.length]);

  const plan = useMemo(
    () => buildImportPlan({ rows: validation.rows, errors: validation.errors, products, strategy }),
    [validation, products, strategy],
  );

  const ignoredHeaders = useMemo(
    () => (analysis ? unmappedHeaders(analysis.headers, mapping) : []),
    [analysis, mapping],
  );

  const ready = Boolean(analysis) && !analysis?.fatal && missing.length === 0 && plan.affected > 0;

  /* ---------------- Acciones ---------------- */

  const handleExportErrors = async () => {
    if (plan.errors.length === 0) return;
    try {
      await downloadTextFile(
        timestampedFilename('errores_importacion', 'csv'),
        errorsToCSV(plan.errors, CSV_DELIMITER),
        'text/csv',
        true,
      );
      toast.success('Registro de errores generado', `${plan.errors.length} filas con problemas.`);
    } catch {
      toast.error('No se pudo guardar el registro');
    }
  };

  const handleImport = async () => {
    if (!ready) return;
    const confirmed = await confirm({
      title: 'Confirmar importación',
      message: `${describePlanImpact(plan)}\n\nEstrategia: ${strategyInfo(strategy).label}.\nEsta acción no se puede deshacer: si tenés dudas, descargá antes un respaldo desde Configuración.`,
      confirmLabel: `Sí, importar ${plan.affected}`,
      danger: plan.stockChanges > 0,
    });
    if (!confirmed) return;

    setApplying(true);
    try {
      const summary = applyImportPlan(plan);
      toast.success(
        'Importación completada',
        [
          `${summary.created} creados`,
          `${summary.updated} actualizados`,
          summary.ignored ? `${summary.ignored} ignorados` : '',
          summary.errors ? `${summary.errors} con errores` : '',
          summary.categoriesCreated ? `${summary.categoriesCreated} categorías nuevas` : '',
          summary.suppliersCreated ? `${summary.suppliersCreated} proveedores nuevos` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      );
      reset();
      onClose();
    } finally {
      setApplying(false);
    }
  };

  /* ---------------- Render ---------------- */

  const counts = plan.counts;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      size="lg"
      title="Importar productos desde CSV"
      description="Revisá el resumen antes de aplicar. No se modifica nada hasta que confirmes."
      footer={
        <>
          <Button variant="secondary" onClick={handleClose} disabled={applying}>
            Cancelar
          </Button>
          <Button
            onClick={() => void handleImport()}
            disabled={!ready}
            loading={applying}
            icon={<Upload className="h-4 w-4" />}
          >
            {ready ? `Importar ${plan.affected} producto${plan.affected === 1 ? '' : 's'}` : 'Importar'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {/* ---------- 1. Archivo ---------- */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleFile(file);
          }}
          className={`rounded-xl border-2 border-dashed p-5 text-center transition ${
            dragging
              ? 'border-brand-500 bg-brand-50 dark:border-brand-400 dark:bg-brand-950/40'
              : 'border-slate-300 dark:border-slate-700'
          }`}
        >
          <FileSpreadsheet className="mx-auto h-8 w-8 text-slate-400" aria-hidden />
          {fileName ? (
            <p className="mt-2 break-all text-sm text-slate-700 dark:text-slate-200">
              Archivo cargado: <strong>{fileName}</strong>
            </p>
          ) : (
            <>
              <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-200">
                Arrastrá tu CSV acá
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">O seleccioná un archivo</p>
            </>
          )}

          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv,text/plain"
            className="sr-only"
            id="csv-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
            }}
          />
          <div className="mt-3 flex flex-col justify-center gap-2 sm:flex-row">
            <Button
              variant="secondary"
              loading={reading}
              onClick={() => inputRef.current?.click()}
              icon={<Upload className="h-4 w-4" />}
            >
              {fileName ? 'Elegir otro archivo' : 'Seleccionar archivo'}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                void downloadTextFile('plantilla_productos.csv', csvTemplate(), 'text/csv', true);
              }}
              icon={<Download className="h-4 w-4" />}
            >
              Descargar plantilla
            </Button>
          </div>
        </div>

        {fileNotice && (
          <div className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-3 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
            <FileWarning className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p className="leading-relaxed">{fileNotice}</p>
          </div>
        )}

        {analysis?.fatal && (
          <div className="flex items-start gap-2 rounded-xl bg-red-50 px-3 py-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>{analysis.fatal}</p>
          </div>
        )}

        {analysis && !analysis.fatal && (
          <>
            <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
              Detectamos separador{' '}
              <code className="font-mono font-semibold">
                {analysis.delimiter === '\t' ? 'tabulación' : analysis.delimiter}
              </code>
              {analysis.hadBOM ? ', BOM UTF-8' : ''}, {analysis.headers.length} columnas y{' '}
              {analysis.rows.length} fila{analysis.rows.length === 1 ? '' : 's'} de datos.
            </p>

            {/* ---------- 2. Mapeo de columnas ---------- */}
            {missing.length > 0 && (
              <div className="flex items-start gap-2 rounded-xl bg-red-50 px-3 py-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <div>
                  <p className="font-medium">
                    Falta{missing.length === 1 ? '' : 'n'} {missing.length} columna
                    {missing.length === 1 ? '' : 's'} obligatoria{missing.length === 1 ? '' : 's'}:{' '}
                    {missing.map((f) => columnFor(f).label).join(', ')}
                  </p>
                  <p className="mt-1 text-xs">
                    Indicá abajo cuál de tus columnas corresponde a cada una.
                  </p>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowMapping((v) => !v)}
                aria-expanded={showMapping}
                className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left focus-ring"
              >
                <span className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <Columns3 className="h-4 w-4 text-slate-400" aria-hidden />
                  Mapear columnas
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {showMapping ? 'Ocultar' : ignoredHeaders.length > 0 ? `${ignoredHeaders.length} sin usar` : 'Automático'}
                </span>
              </button>

              {showMapping && (
                <div className="space-y-2 border-t border-slate-200 px-4 py-3 dark:border-slate-800">
                  <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    A la izquierda, los campos de la aplicación. A la derecha, la columna de tu archivo
                    que le corresponde.
                  </p>
                  {PRODUCT_CSV_COLUMNS.map((column) => (
                    <div key={column.field} className="flex flex-wrap items-center gap-2">
                      <label
                        htmlFor={`map-${column.field}`}
                        className="flex min-w-[9rem] flex-1 items-center gap-1.5 text-sm text-slate-700 dark:text-slate-300"
                      >
                        {column.label}
                        {column.required && (
                          <span className="text-red-500" aria-label="obligatoria">
                            *
                          </span>
                        )}
                      </label>
                      <ArrowRight className="hidden h-3.5 w-3.5 shrink-0 text-slate-400 sm:block" aria-hidden />
                      <select
                        id={`map-${column.field}`}
                        value={mapping[column.field]}
                        onChange={(e) =>
                          setMapping((prev) => ({
                            ...prev,
                            [column.field]: Number(e.target.value),
                          }))
                        }
                        className={`h-10 min-w-[10rem] flex-1 rounded-lg border bg-white px-2.5 text-sm focus-ring dark:bg-slate-900 dark:text-slate-100 ${
                          column.required && mapping[column.field] === -1
                            ? 'border-red-400 dark:border-red-600'
                            : 'border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        <option value={-1}>— sin asignar —</option>
                        {analysis.headers.map((h, i) => (
                          <option key={`${h}-${i}`} value={i}>
                            {h || `(columna ${i + 1})`}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setMapping(autoDetectMapping(analysis.headers))}
                    >
                      Volver a detectar
                    </Button>
                    {ignoredHeaders.length > 0 && (
                      <p className="self-center text-xs text-slate-500 dark:text-slate-400">
                        Sin usar: {ignoredHeaders.join(', ')}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* ---------- 3. Estrategia ---------- */}
            <fieldset>
              <legend className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                Estrategia de importación
              </legend>
              <div className="space-y-2">
                {IMPORT_STRATEGIES.map((s) => {
                  const active = strategy === s.value;
                  return (
                    <button
                      key={s.value}
                      type="button"
                      onClick={() => setStrategy(s.value)}
                      aria-pressed={active}
                      className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition focus-ring ${
                        active
                          ? 'border-brand-600 bg-brand-50 dark:border-brand-500 dark:bg-brand-950/50'
                          : 'border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span
                        aria-hidden
                        className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                          active ? 'border-brand-600 dark:border-brand-400' : 'border-slate-400 dark:border-slate-600'
                        }`}
                      >
                        {active && <span className="h-2 w-2 rounded-full bg-brand-600 dark:bg-brand-400" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {s.label}
                        </span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                          {s.description}
                        </span>
                        {active && s.warning && (
                          <span className="mt-1.5 block rounded-lg bg-amber-100 px-2 py-1 text-xs font-medium leading-relaxed text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                            ⚠ {s.warning}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* ---------- 4. Resumen ---------- */}
            {missing.length === 0 && (
              <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {counts.total} fila{counts.total === 1 ? '' : 's'} analizada{counts.total === 1 ? '' : 's'}
                </p>
                <ul className="mt-2 space-y-1 text-sm">
                  <li className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <ActionBadge action="crear" /> {counts.crear} crearán productos
                  </li>
                  <li className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <ActionBadge action="actualizar" /> {counts.actualizar} actualizarán productos
                  </li>
                  <li className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <ActionBadge action="ignorar" /> {counts.ignorar} serán ignoradas
                  </li>
                  <li className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <ActionBadge action="error" /> {counts.error} contienen errores
                  </li>
                </ul>
                <p
                  className={`mt-3 rounded-lg px-3 py-2 text-sm font-medium leading-relaxed ${
                    plan.stockChanges > 0
                      ? 'bg-amber-50 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
                      : 'bg-slate-50 text-slate-700 dark:bg-slate-800/60 dark:text-slate-300'
                  }`}
                >
                  {describePlanImpact(plan)}
                </p>
              </div>
            )}

            {/* ---------- 5. Errores ---------- */}
            {plan.errors.length > 0 && (
              <div className="rounded-xl bg-red-50 p-3 dark:bg-red-950/40">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-2 text-sm font-semibold text-red-800 dark:text-red-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                    {plan.errors.length} fila{plan.errors.length === 1 ? '' : 's'} con problemas (se omiten)
                  </p>
                  <Button size="sm" variant="secondary" onClick={() => void handleExportErrors()}>
                    Exportar errores
                  </Button>
                </div>
                <ul className="mt-2 space-y-1.5 text-xs text-red-900 dark:text-red-200">
                  {plan.errors.slice(0, errorLimit).map((err, i) => (
                    <li key={`${err.line}-${err.field}-${i}`} className="rounded-lg bg-white/70 px-2.5 py-1.5 dark:bg-red-950/60">
                      <span className="font-semibold">Fila {err.line}</span>
                      {err.name ? ` · ${err.name}` : ''} · campo <span className="font-mono">{err.field}</span>
                      {err.value ? (
                        <>
                          {' '}
                          · valor <span className="font-mono">“{err.value}”</span>
                        </>
                      ) : null}
                      <br />
                      {err.message}
                      {err.suggestion && (
                        <span className="mt-0.5 block opacity-80">Sugerencia: {err.suggestion}</span>
                      )}
                    </li>
                  ))}
                </ul>
                {plan.errors.length > errorLimit && (
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setErrorLimit((n) => n + ERROR_STEP)}>
                      Ver 10 más
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setErrorLimit(plan.errors.length)}>
                      Mostrar todos ({plan.errors.length})
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* ---------- 6. Vista previa ---------- */}
            {plan.items.length > 0 && (
              <div>
                <p className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Vista previa
                </p>

                {/* Móvil: tarjetas */}
                <ul className="space-y-2 md:hidden">
                  {plan.items.slice(0, previewLimit).map((item) => (
                    <li
                      key={`m-${item.row.line}`}
                      className="rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                          {item.row.name}
                        </p>
                        <ActionBadge action={item.action} />
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Fila {item.row.line}
                        {item.row.barcode ? ` · ${item.row.barcode}` : ''}
                        {item.row.categoryName ? ` · ${item.row.categoryName}` : ''}
                        {item.row.supplierName ? ` · ${item.row.supplierName}` : ''}
                      </p>
                      <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">Costo</dt>
                          <dd className="tabular-nums text-slate-800 dark:text-slate-200">
                            {money(item.row.purchasePrice)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">Precio</dt>
                          <dd className="tabular-nums text-slate-800 dark:text-slate-200">
                            {money(item.row.salePrice)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">Stock</dt>
                          <dd className="tabular-nums text-slate-800 dark:text-slate-200">
                            {item.currentStock !== undefined && item.action === 'actualizar'
                              ? `${formatNumber(item.currentStock)} → ${formatNumber(item.resultingStock)}`
                              : formatNumber(item.resultingStock)}
                          </dd>
                        </div>
                      </dl>
                      {item.reason && (
                        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{item.reason}</p>
                      )}
                    </li>
                  ))}
                </ul>

                {/* Tablet y escritorio: tabla */}
                <div className="hidden max-h-72 overflow-auto rounded-xl border border-slate-200 md:block dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                      <tr>
                        <th scope="col" className="px-2 py-2 font-medium">Fila</th>
                        <th scope="col" className="px-2 py-2 font-medium">Código</th>
                        <th scope="col" className="px-2 py-2 font-medium">Nombre</th>
                        <th scope="col" className="px-2 py-2 font-medium">Categoría</th>
                        <th scope="col" className="px-2 py-2 font-medium">Proveedor</th>
                        <th scope="col" className="px-2 py-2 text-right font-medium">Costo</th>
                        <th scope="col" className="px-2 py-2 text-right font-medium">Precio</th>
                        <th scope="col" className="px-2 py-2 text-right font-medium">Stock</th>
                        <th scope="col" className="px-2 py-2 font-medium">Acción</th>
                        <th scope="col" className="px-2 py-2 font-medium">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {plan.items.slice(0, previewLimit).map((item) => (
                        <tr key={`d-${item.row.line}`}>
                          <td className="px-2 py-1.5 tabular-nums text-slate-500">{item.row.line}</td>
                          <td className="px-2 py-1.5 font-mono text-slate-600 dark:text-slate-300">
                            {item.row.barcode || '—'}
                          </td>
                          <td className="max-w-[12rem] truncate px-2 py-1.5 text-slate-800 dark:text-slate-200">
                            {item.row.name}
                          </td>
                          <td className="px-2 py-1.5 text-slate-600 dark:text-slate-300">
                            {item.row.categoryName || '—'}
                          </td>
                          <td className="px-2 py-1.5 text-slate-600 dark:text-slate-300">
                            {item.row.supplierName || '—'}
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {money(item.row.purchasePrice)}
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {money(item.row.salePrice)}
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {item.currentStock !== undefined && item.action === 'actualizar'
                              ? `${formatNumber(item.currentStock)} → ${formatNumber(item.resultingStock)}`
                              : formatNumber(item.resultingStock)}
                          </td>
                          <td className="px-2 py-1.5">
                            <ActionBadge action={item.action} />
                          </td>
                          <td className="max-w-[14rem] px-2 py-1.5 text-slate-500 dark:text-slate-400">
                            {item.reason ??
                              (item.action === 'actualizar'
                                ? `Coincide por ${item.matchedBy === 'codigo' ? 'código de barras' : 'nombre'}`
                                : 'Producto nuevo')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {plan.items.length > previewLimit && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="mt-2"
                    onClick={() => setPreviewLimit((n) => n + PREVIEW_STEP)}
                  >
                    Ver {Math.min(PREVIEW_STEP, plan.items.length - previewLimit)} filas más (
                    {previewLimit} de {plan.items.length})
                  </Button>
                )}
              </div>
            )}

            {missing.length === 0 && plan.affected === 0 && plan.items.length > 0 && (
              <p className="flex items-start gap-2 rounded-xl bg-slate-100 px-3 py-2.5 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                Con esta estrategia no queda nada por aplicar. Probá con otra estrategia o revisá el
                archivo.
              </p>
            )}
          </>
        )}

        {!analysis && !fileNotice && (
          <div className="rounded-xl bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
            <p className="font-semibold">Columnas reconocidas</p>
            <p className="mt-1">
              {PRODUCT_CSV_COLUMNS.map((c) => `${c.header}${c.required ? ' (obligatoria)' : ''}`).join(', ')}
              . Detectamos solos el separador (<code className="font-mono">;</code> o{' '}
              <code className="font-mono">,</code>), el BOM y los nombres de columna parecidos. Si algo no
              coincide, podés mapear las columnas a mano.
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}

