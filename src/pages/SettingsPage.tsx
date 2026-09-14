import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FlaskConical,
  LogOut,
  Monitor,
  Moon,
  Palette,
  Sparkles,
  Store,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField, TextField, ToggleField } from '@/components/ui/Field';
import { ImportCSVModal } from '@/components/products/ImportCSVModal';
import { ExportCSVModal } from '@/components/products/ExportCSVModal';
import { useStore } from '@/context/StoreContext';
import { useCopilot } from '@/context/CopilotContext';
import { COPILOT_API_URL } from '@/services/copilot/copilotConfig';
import { useToast } from '@/context/ToastContext';
import { useConfirm } from '@/context/ConfirmContext';
import {
  analyzeMerge,
  snapshotToJSON,
  validateBackup,
  type BackupValidationResult,
  type MergeConflictPolicy,
} from '@/services/backupService';
import {
  describeSaveOutcome,
  downloadTextFile,
  readFileAsText,
  timestampedFilename,
} from '@/utils/file';
import {
  BATCH_METHODS,
  CURRENCIES,
  type BatchMethod,
  type CurrencyCode,
  type ThemeMode,
} from '@/types';
import { findStockMismatches, previewMigration } from '@/services/batchService';
import { formatDateTime } from '@/utils/format';

const THEMES: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Claro', icon: Sun },
  { value: 'dark', label: 'Oscuro', icon: Moon },
  { value: 'system', label: 'Sistema', icon: Monitor },
];

export function SettingsPage() {
  const {
    settings,
    updateSettings,
    products,
    categories,
    suppliers,
    movements,
    batches,
    migrateToBatches,
    getSnapshot,
    restoreSnapshot,
    mergeSnapshot,
    enterDemoMode,
    exitDemoMode,
    resetDemoData,
    clearAllData,
    demoMode,
  } = useStore();
  const toast = useToast();
  const confirm = useConfirm();
  const { aiEnabled, openCopilot } = useCopilot();

  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [restoreResult, setRestoreResult] = useState<BackupValidationResult | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreMode, setRestoreMode] = useState<'reemplazar' | 'fusionar'>('fusionar');
  const [conflictPolicy, setConflictPolicy] = useState<MergeConflictPolicy>('usar-respaldo');
  const backupInputRef = useRef<HTMLInputElement>(null);

  /** Estado del inventario por lotes. Se calcula sin tocar nada. */
  const batchOverview = useMemo(() => {
    const conLotes = new Set(batches.map((b) => b.productId));
    return {
      migration: previewMigration(products, batches),
      withBatches: products.filter((p) => conLotes.has(p.id)).length,
      mismatches: findStockMismatches(products, batches),
    };
  }, [products, batches]);

  const handleMigrateBatches = async () => {
    const { migration } = batchOverview;
    if (migration.toMigrate === 0) {
      toast.info('No hay nada que migrar', 'Todos los productos con stock ya tienen lotes.');
      return;
    }
    const confirmed = await confirm({
      title: 'Activar lotes en el catálogo',
      message: [
        `Se va a crear un lote inicial en ${migration.toMigrate} producto${migration.toMigrate === 1 ? '' : 's'}, con las ${migration.totalUnits} unidades que ya tenés y su costo de compra actual.`,
        migration.withoutCost > 0
          ? `\n${migration.withoutCost} producto${migration.withoutCost === 1 ? '' : 's'} no tiene${migration.withoutCost === 1 ? '' : 'n'} costo de compra cargado: su lote inicial va a quedar con costo 0 y lo vas a poder corregir después.`
          : '',
        '\nNo se pierde stock: si las cantidades no cuadraran, la migración se cancela sola y no se modifica nada.',
        '\n\nAntes de seguir, descargá un respaldo desde esta misma pantalla.',
      ]
        .filter(Boolean)
        .join(''),
      confirmLabel: `Sí, activar en ${migration.toMigrate}`,
    });
    if (!confirmed) return;

    const result = migrateToBatches();
    if (!result.ok) {
      toast.error('Migración cancelada', result.error ?? 'No se modificó nada.');
      return;
    }
    toast.success(
      'Lotes activados',
      `${result.created} producto${result.created === 1 ? '' : 's'} · ${result.units} unidades migradas.`,
    );
  };

  /** Qué pasaría al fusionar. Se calcula sin tocar nada. */
  const mergePreview = useMemo(() => {
    if (!restoreResult?.ok || !restoreResult.snapshot) return null;
    return analyzeMerge(getSnapshot(), restoreResult.snapshot);
  }, [restoreResult, getSnapshot]);

  const handleExportBackup = async () => {
    try {
      const outcome = await downloadTextFile(
        timestampedFilename('respaldo_gestor', 'json'),
        snapshotToJSON(getSnapshot()),
        'application/json',
      );
      toast.success(
        'Respaldo generado',
        `${products.length} productos incluidos. ${describeSaveOutcome(outcome)}`,
      );
    } catch {
      toast.error('No se pudo guardar el respaldo');
    }
  };

  const handleBackupFile = async (file: File) => {
    try {
      const content = await readFileAsText(file);
      const result = validateBackup(content);
      setRestoreResult(result);
      setRestoreOpen(true);
    } catch {
      toast.error('No se pudo leer el archivo');
    } finally {
      if (backupInputRef.current) backupInputRef.current.value = '';
    }
  };

  const handleApplyBackup = async () => {
    if (!restoreResult?.ok || !restoreResult.snapshot) return;
    const snapshot = restoreResult.snapshot;

    if (restoreMode === 'reemplazar') {
      const confirmed = await confirm({
        title: 'Reemplazar todo',
        message: `Se van a reemplazar TODOS los datos actuales (${products.length} productos, ${movements.length} movimientos) por los del respaldo (${snapshot.products.length} productos).\n\nLo que tengas ahora y no esté en el respaldo se pierde. Esta acción no se puede deshacer.`,
        confirmLabel: 'Sí, reemplazar todo',
        danger: true,
      });
      if (!confirmed) return;
      restoreSnapshot(snapshot);
      setRestoreOpen(false);
      setRestoreResult(null);
      toast.success('Respaldo restaurado', 'Los datos se reemplazaron correctamente.');
      return;
    }

    const preview = mergePreview;
    const confirmed = await confirm({
      title: 'Fusionar respaldo',
      message: `Se ${(preview?.newProducts ?? 0) === 1 ? 'va a agregar 1 producto nuevo' : `van a agregar ${preview?.newProducts ?? 0} productos nuevos`}.\n${
        preview?.matches
          ? conflictPolicy === 'usar-respaldo'
            ? `${preview.matches === 1 ? 'El producto que coincide se actualiza' : `Los ${preview.matches} productos que coinciden se actualizan`} con los datos del respaldo (incluido el stock).`
            : `${preview.matches === 1 ? 'El producto que coincide queda' : `Los ${preview.matches} productos que coinciden quedan`} como está${preview.matches === 1 ? '' : 'n'} ahora.`
          : 'No hay productos repetidos.'
      }\n\nNo se borra nada.`,
      confirmLabel: 'Sí, fusionar',
      danger: conflictPolicy === 'usar-respaldo' && (preview?.matches ?? 0) > 0,
    });
    if (!confirmed) return;
    const summary = mergeSnapshot(snapshot, conflictPolicy);
    setRestoreOpen(false);
    setRestoreResult(null);
    toast.success(
      'Respaldo fusionado',
      `${summary.created} productos nuevos · ${summary.updated} actualizados · ${summary.kept} sin cambios`,
    );
  };

  const handleEnterDemo = () => {
    enterDemoMode();
    toast.success('Entraste al modo demostración', 'Tus datos reales quedaron guardados aparte.');
  };

  const handleExitDemo = () => {
    exitDemoMode();
    toast.success('Volviste a tus datos', 'Nada de la demo se copió a tu negocio.');
  };

  const handleResetDemo = async () => {
    const confirmed = await confirm({
      title: 'Reiniciar la demostración',
      message: 'Se vuelve al catálogo ficticio original. Sólo afecta a la demo.',
      confirmLabel: 'Reiniciar demo',
      danger: true,
    });
    if (!confirmed) return;
    resetDemoData();
    toast.success('Demo reiniciada');
  };

  const handleClear = async () => {
    const confirmed = await confirm({
      title: demoMode ? 'Vaciar la demostración' : 'Borrar todos los datos',
      message: demoMode
        ? 'Se vacía el catálogo de la demo. Tus datos reales no se tocan.'
        : 'Se eliminan todos los productos, movimientos e historial de este dispositivo. Las categorías base se mantienen. Esta acción no se puede deshacer.',
      confirmLabel: 'Sí, limpiar',
      danger: true,
    });
    if (!confirmed) return;
    clearAllData();
    toast.success('Datos limpiados', 'Ya podés empezar a cargar tus productos.');
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 sm:text-2xl">
          Configuración
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Datos del negocio, apariencia y respaldos
        </p>
      </div>

      <Card>
        <CardHeader
          title="Datos del negocio"
          subtitle="Aparecen en el encabezado de la aplicación"
          icon={<Store className="h-4 w-4" aria-hidden />}
        />
        <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
          <TextField
            label="Nombre del negocio"
            value={settings.businessName}
            onChange={(e) => updateSettings({ businessName: e.target.value })}
            placeholder="Ej: Almacén Doña Rosa"
          />
          <TextField
            label="Teléfono"
            type="tel"
            value={settings.businessPhone ?? ''}
            onChange={(e) => updateSettings({ businessPhone: e.target.value })}
            placeholder="Opcional"
          />
          <TextField
            label="Dirección"
            value={settings.businessAddress ?? ''}
            onChange={(e) => updateSettings({ businessAddress: e.target.value })}
            placeholder="Opcional"
          />
          <TextField
            label="Email"
            type="email"
            value={settings.businessEmail ?? ''}
            onChange={(e) => updateSettings({ businessEmail: e.target.value })}
            placeholder="Opcional"
          />
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Apariencia y moneda"
          icon={<Palette className="h-4 w-4" aria-hidden />}
        />
        <div className="space-y-4 p-4 sm:p-5">
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-300">Tema</legend>
            <div className="grid grid-cols-3 gap-2">
              {THEMES.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => updateSettings({ theme: t.value })}
                  aria-pressed={settings.theme === t.value}
                  className={`flex h-11 items-center justify-center gap-2 rounded-xl border text-sm font-medium transition focus-ring ${
                    settings.theme === t.value
                      ? 'border-brand-600 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-950/60 dark:text-brand-300'
                      : 'border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <t.icon className="h-4 w-4" aria-hidden />
                  {t.label}
                </button>
              ))}
            </div>
          </fieldset>

          <SelectField
            label="Moneda"
            value={settings.currency}
            onChange={(e) => updateSettings({ currency: e.target.value as CurrencyCode })}
            hint="Cambia cómo se muestran todos los precios de la aplicación."
          >
            {Object.values(CURRENCIES).map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} · {c.symbol}
              </option>
            ))}
          </SelectField>
        </div>
      </Card>

      <Card>
        <CardHeader title="Preferencias de stock" icon={<AlertTriangle className="h-4 w-4" aria-hidden />} />
        <div className="space-y-4 p-4 sm:p-5">
          <TextField
            label="Stock mínimo por defecto"
            inputMode="numeric"
            value={String(settings.defaultMinStock)}
            onChange={(e) => {
              const value = Number(e.target.value.replace(/[^\d]/g, ''));
              updateSettings({ defaultMinStock: Number.isFinite(value) ? value : 0 });
            }}
            hint="Se usa como valor inicial al crear un producto nuevo."
          />
          <ToggleField
            label="Mostrar alertas de stock bajo"
            description="Resalta en el panel los productos por debajo del mínimo."
            checked={settings.lowStockAlerts}
            onChange={(checked) => updateSettings({ lowStockAlerts: checked })}
          />
          <ToggleField
            label="Confirmar antes de eliminar"
            description="Pide confirmación al borrar productos, categorías o proveedores."
            checked={settings.confirmBeforeDelete}
            onChange={(checked) => updateSettings({ confirmBeforeDelete: checked })}
          />
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Stock Copilot"
          subtitle="El asistente que analiza tu inventario"
          icon={<Sparkles className="h-4 w-4" aria-hidden />}
        />
        <div className="space-y-3 p-4 sm:p-5">
          <div className="flex items-start gap-3 rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-800/60">
            <span
              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${aiEnabled ? 'bg-emerald-500' : 'bg-amber-500'}`}
              aria-hidden
            />
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {aiEnabled ? 'Conectado al servicio de IA' : 'Funcionando con análisis local'}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {aiEnabled ? (
                  <>
                    Las preguntas se procesan en tu backend (<code className="font-mono">{COPILOT_API_URL}</code>
                    ). La clave de la API vive únicamente en el servidor: nunca viaja al navegador.
                  </>
                ) : (
                  <>
                    El Copilot responde con el motor de análisis que corre en este dispositivo: no
                    necesita internet ni servidor, y tus datos no salen de acá. Para sumar respuestas
                    en lenguaje natural más flexibles, desplegá la función serverless incluida en el
                    proyecto y configurá <code className="font-mono">VITE_COPILOT_API_URL</code>.
                  </>
                )}
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            onClick={() => openCopilot('Resumen del inventario')}
            icon={<Sparkles className="h-4 w-4" />}
          >
            Abrir el Copilot
          </Button>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Inventario por lotes"
          subtitle={
            batchOverview.withBatches > 0
              ? `${batchOverview.withBatches} de ${products.length} productos trabajan con lotes`
              : 'Seguí el costo y el vencimiento de cada tanda que entra'
          }
          icon={<Boxes className="h-4 w-4" aria-hidden />}
        />
        <div className="space-y-4 p-4 sm:p-5">
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Un lote es una tanda concreta que entró a un costo concreto. Con lotes, la aplicación sabe
            de dónde sale cada unidad que vendés y cuánto te costó de verdad. Es opcional y se activa
            producto por producto: los que no usan lotes siguen funcionando exactamente igual que antes.
          </p>

          <fieldset>
            <legend className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-300">
              Método de salida de inventario
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {BATCH_METHODS.map((m) => {
                const active = settings.batchMethod === m.value;
                return (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => updateSettings({ batchMethod: m.value as BatchMethod })}
                    aria-pressed={active}
                    className={`rounded-xl border p-3 text-left transition focus-ring ${
                      active
                        ? 'border-brand-600 bg-brand-50 dark:border-brand-500 dark:bg-brand-950/50'
                        : 'border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <span
                        aria-hidden
                        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                          active ? 'border-brand-600 dark:border-brand-400' : 'border-slate-400 dark:border-slate-600'
                        }`}
                      >
                        {active && <span className="h-2 w-2 rounded-full bg-brand-600 dark:bg-brand-400" />}
                      </span>
                      {m.label}
                    </span>
                    <span className="mt-1 block text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      {m.help}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Cambiar el método no modifica los lotes que ya existen: sólo cambia el orden en que van a
              salir de acá en adelante.
            </p>
          </fieldset>

          <TextField
            label="Avisar cuando a un lote le falten"
            inputMode="numeric"
            value={String(settings.expiryAlertDays)}
            onChange={(e) => {
              const value = Number(e.target.value.replace(/[^\d]/g, ''));
              updateSettings({ expiryAlertDays: Number.isFinite(value) ? Math.min(365, value) : 7 });
            }}
            hint="Días de anticipación para marcar un lote como «por vencer». Los productos sin fecha de vencimiento no generan avisos."
          />

          {batchOverview.mismatches.length > 0 && (
            <div className="rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-300">
              <p className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                {batchOverview.mismatches.length} producto
                {batchOverview.mismatches.length === 1 ? '' : 's'} con el stock descuadrado
              </p>
              <ul className="mt-1.5 space-y-0.5 text-xs">
                {batchOverview.mismatches.slice(0, 5).map((m) => (
                  <li key={m.productId}>
                    {m.productName}: producto {m.productStock} vs lotes {m.batchStock}
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-xs">
                Contame esto: es un problema que hay que corregir en el código, no algo que tengas que
                arreglar a mano.
              </p>
            </div>
          )}

          <div className="rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-800/60">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              Activar lotes sobre el stock que ya tenés
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {batchOverview.migration.toMigrate > 0 ? (
                <>
                  {batchOverview.migration.toMigrate} producto
                  {batchOverview.migration.toMigrate === 1 ? '' : 's'} con stock ({batchOverview.migration.totalUnits}{' '}
                  unidades) recibirían un <strong>lote inicial</strong> con su costo actual. Se valida que
                  las cantidades coincidan antes y después: si algo no cuadra, no se migra nada.
                </>
              ) : (
                'Todos los productos con stock ya tienen lotes. No queda nada por migrar.'
              )}
            </p>
            <Button
              className="mt-3"
              variant="secondary"
              disabled={batchOverview.migration.toMigrate === 0}
              onClick={() => void handleMigrateBatches()}
              icon={<Boxes className="h-4 w-4" />}
            >
              Activar lotes en todo el catálogo
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Importar y exportar"
          subtitle="Mové tu catálogo desde y hacia una planilla"
          icon={<FileSpreadsheet className="h-4 w-4" aria-hidden />}
        />
        <div className="space-y-3 p-4 sm:p-5">
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Los archivos salen en UTF-8 con BOM y separador <code className="font-mono text-xs">;</code>,
            que es el formato que Excel en español abre bien repartido en columnas y con las tildes
            intactas. Al importar aceptamos igual coma o punto y coma: lo detectamos solos.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button
              variant="secondary"
              onClick={() => setExportOpen(true)}
              icon={<Download className="h-4 w-4" />}
            >
              Exportar a CSV
            </Button>
            <Button
              variant="secondary"
              onClick={() => setImportOpen(true)}
              icon={<Upload className="h-4 w-4" />}
            >
              Importar productos desde CSV
            </Button>
            <Button
              variant="ghost"
              onClick={() => setExportOpen(true)}
              icon={<FileSpreadsheet className="h-4 w-4" />}
            >
              Descargar plantilla
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Respaldo y restauración"
          subtitle={`${products.length} productos · ${categories.length} categorías · ${suppliers.length} proveedores · ${movements.length} movimientos`}
          icon={<Database className="h-4 w-4" aria-hidden />}
        />
        <div className="space-y-3 p-4 sm:p-5">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Los datos se guardan en este dispositivo. Descargá un respaldo cada cierto tiempo y guardalo en tu
            correo o en la nube: es tu seguro ante un cambio de celular o el borrado del navegador.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={handleExportBackup} icon={<Download className="h-4 w-4" />}>
              Exportar respaldo (JSON)
            </Button>
            <input
              ref={backupInputRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              id="backup-input"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleBackupFile(file);
              }}
            />
            <Button
              variant="secondary"
              onClick={() => backupInputRef.current?.click()}
              icon={<Upload className="h-4 w-4" />}
            >
              Restaurar respaldo
            </Button>
          </div>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            Última modificación de la configuración: {formatDateTime(settings.updatedAt)}
          </p>
        </div>
      </Card>

      <Card className="border-brand-200 dark:border-brand-900/60">
        <CardHeader
          title="Modo demostración"
          subtitle={
            demoMode
              ? 'Estás trabajando sobre el catálogo ficticio'
              : 'Un catálogo ficticio para probar sin riesgo'
          }
          icon={<FlaskConical className="h-4 w-4" aria-hidden />}
        />
        <div className="space-y-3 p-4 sm:p-5">
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            La demo vive en un espacio de almacenamiento separado (<code className="font-mono text-xs">gps:demo:*</code>
            ). Podés cambiar precios, mover stock y borrar productos ahí adentro sin que nada de eso
            toque los datos reales de tu negocio, que quedan intactos en{' '}
            <code className="font-mono text-xs">gps:*</code>.
          </p>
          <div className="flex flex-wrap gap-2">
            {demoMode ? (
              <>
                <Button onClick={handleExitDemo} icon={<LogOut className="h-4 w-4" />}>
                  Salir del modo demostración
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => void handleResetDemo()}
                  icon={<Sparkles className="h-4 w-4" />}
                >
                  Reiniciar la demo
                </Button>
              </>
            ) : (
              <Button onClick={handleEnterDemo} icon={<FlaskConical className="h-4 w-4" />}>
                Entrar al modo demostración
              </Button>
            )}
            <Button variant="danger" onClick={() => void handleClear()} icon={<Trash2 className="h-4 w-4" />}>
              {demoMode ? 'Vaciar la demo' : 'Borrar todos los datos'}
            </Button>
          </div>
        </div>
      </Card>

      <ImportCSVModal open={importOpen} onClose={() => setImportOpen(false)} />
      <ExportCSVModal open={exportOpen} onClose={() => setExportOpen(false)} />

      <Modal
        open={restoreOpen}
        onClose={() => setRestoreOpen(false)}
        size="md"
        title="Revisar respaldo"
        description="Validamos el archivo y te mostramos qué va a pasar antes de tocar nada."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRestoreOpen(false)}>
              Cancelar
            </Button>
            <Button
              variant={restoreMode === 'reemplazar' ? 'danger' : 'primary'}
              onClick={() => void handleApplyBackup()}
              disabled={!restoreResult?.ok}
            >
              {restoreMode === 'reemplazar' ? 'Reemplazar todo' : 'Fusionar con mis datos'}
            </Button>
          </>
        }
      >
        {restoreResult?.ok && restoreResult.summary ? (
          <div className="space-y-3">
            <p className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
              Archivo válido.
            </p>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Productos</dt>
                <dd className="font-semibold text-slate-900 dark:text-slate-100">
                  {restoreResult.summary.products}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Categorías</dt>
                <dd className="font-semibold text-slate-900 dark:text-slate-100">
                  {restoreResult.summary.categories}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Proveedores</dt>
                <dd className="font-semibold text-slate-900 dark:text-slate-100">
                  {restoreResult.summary.suppliers}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Movimientos</dt>
                <dd className="font-semibold text-slate-900 dark:text-slate-100">
                  {restoreResult.summary.movements}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-slate-500 dark:text-slate-400">Exportado el</dt>
                <dd className="text-slate-700 dark:text-slate-300">
                  {formatDateTime(restoreResult.summary.exportedAt)}
                </dd>
              </div>
            </dl>
            {restoreResult.warnings.length > 0 && (
              <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                <p className="font-medium">Avisos</p>
                <ul className="mt-1 space-y-0.5">
                  {restoreResult.warnings.slice(0, 8).map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <fieldset>
              <legend className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                ¿Qué querés hacer con este respaldo?
              </legend>
              <div className="space-y-2">
                {(
                  [
                    {
                      value: 'fusionar' as const,
                      title: 'Fusionar',
                      detail:
                        'Integra el contenido del respaldo con lo que ya tenés. No se borra nada: se agregan los productos que faltan y vos decidís qué pasa con los repetidos.',
                    },
                    {
                      value: 'reemplazar' as const,
                      title: 'Reemplazar todo',
                      detail:
                        'Borra todo lo que hay ahora y deja exactamente el contenido del respaldo. Lo que no esté en el archivo se pierde.',
                    },
                  ] satisfies { value: 'fusionar' | 'reemplazar'; title: string; detail: string }[]
                ).map((option) => {
                  const active = restoreMode === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setRestoreMode(option.value)}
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
                          active
                            ? 'border-brand-600 dark:border-brand-400'
                            : 'border-slate-400 dark:border-slate-600'
                        }`}
                      >
                        {active && <span className="h-2 w-2 rounded-full bg-brand-600 dark:bg-brand-400" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {option.title}
                        </span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                          {option.detail}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {restoreMode === 'fusionar' && mergePreview && (
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Qué va a pasar al fusionar
                </p>
                <ul className="mt-2 space-y-1 text-sm text-slate-700 dark:text-slate-300">
                  <li>Productos actuales: {mergePreview.currentProducts}</li>
                  <li>Productos del respaldo: {mergePreview.backupProducts}</li>
                  <li>Coincidencias: {mergePreview.matches}</li>
                  <li>Nuevos: {mergePreview.newProducts}</li>
                  {mergePreview.newCategories > 0 && <li>Categorías nuevas: {mergePreview.newCategories}</li>}
                  {mergePreview.newSuppliers > 0 && <li>Proveedores nuevos: {mergePreview.newSuppliers}</li>}
                  {mergePreview.newMovements > 0 && (
                    <li>Movimientos que se suman al historial: {mergePreview.newMovements}</li>
                  )}
                </ul>
                {mergePreview.sampleMatches.length > 0 && (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Repetidos, por ejemplo: {mergePreview.sampleMatches.join(', ')}
                    {mergePreview.matches > mergePreview.sampleMatches.length ? '…' : ''}
                  </p>
                )}

                {mergePreview.matches > 0 && (
                  <fieldset className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-800">
                    <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      {mergePreview.matches === 1
                        ? '¿Qué hago con el producto repetido?'
                        : `¿Qué hago con los ${mergePreview.matches} repetidos?`}
                    </legend>
                    <div className="space-y-1.5">
                      {(
                        [
                          {
                            value: 'usar-respaldo' as const,
                            label: 'Usar los datos del respaldo',
                            detail: 'Pisa precio, costo y stock con lo que dice el archivo.',
                          },
                          {
                            value: 'mantener-actuales' as const,
                            label: 'Mantener lo que tengo ahora',
                            detail: 'El respaldo sólo aporta los productos que faltan.',
                          },
                        ] satisfies { value: MergeConflictPolicy; label: string; detail: string }[]
                      ).map((option) => (
                        <label
                          key={option.value}
                          className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition ${
                            conflictPolicy === option.value
                              ? 'border-brand-500 bg-brand-50 dark:border-brand-500 dark:bg-brand-950/40'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <input
                            type="radio"
                            name="merge-policy"
                            value={option.value}
                            checked={conflictPolicy === option.value}
                            onChange={() => setConflictPolicy(option.value)}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-brand-600"
                          />
                          <span className="min-w-0">
                            <span className="block text-sm text-slate-800 dark:text-slate-200">
                              {option.label}
                            </span>
                            <span className="block text-xs text-slate-500 dark:text-slate-400">
                              {option.detail}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
              </div>
            )}

            {restoreMode === 'reemplazar' && (
              <p className="flex items-start gap-2 rounded-xl bg-red-50 px-3 py-2.5 text-sm leading-relaxed text-red-800 dark:bg-red-950/50 dark:text-red-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                Vas a perder los {products.length} productos y {movements.length} movimientos que tenés
                ahora. Si no estás seguro, elegí "Fusionar".
              </p>
            )}
          </div>
        ) : (
          <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-300">
            <p className="flex items-center gap-2 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
              El archivo no se puede restaurar
            </p>
            <ul className="mt-1.5 space-y-0.5 text-xs">
              {restoreResult?.errors.map((e, i) => <li key={i}>{e}</li>)}
            </ul>
          </div>
        )}
      </Modal>
    </div>
  );
}
