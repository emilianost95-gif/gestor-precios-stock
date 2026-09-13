import type { Product } from '@/types';
import { normalizeText } from '@/utils/format';
import type { ImportError, ParsedProductRow } from './csvService';

/**
 * Planificador de importación.
 *
 * Toda importación pasa por acá ANTES de tocar un solo dato. El planificador
 * decide, fila por fila, qué va a pasar (crear / actualizar / ignorar / error)
 * y con qué stock va a quedar cada producto. La UI muestra ese plan, el
 * usuario lo confirma, y recién entonces el store lo aplica.
 *
 * Separar "decidir" de "aplicar" es lo que hace que una importación no pueda
 * dejar los datos a medio camino: si algo está mal, se ve en el plan y no se
 * escribe nada.
 */

export type ImportStrategy =
  | 'crear'
  | 'actualizar'
  | 'crear-actualizar'
  | 'conservar-stock'
  | 'sumar-stock';

export interface ImportStrategyInfo {
  value: ImportStrategy;
  label: string;
  description: string;
  /** Aviso corto que se muestra resaltado cuando la opción está elegida. */
  warning?: string;
}

export const IMPORT_STRATEGIES: ImportStrategyInfo[] = [
  {
    value: 'crear-actualizar',
    label: 'Crear y actualizar',
    description:
      'Los productos nuevos se crean y los que ya existen se actualizan con los datos del archivo, incluido el stock.',
    warning: 'El stock del archivo REEMPLAZA al stock actual de los productos que ya existen.',
  },
  {
    value: 'crear',
    label: 'Crear solamente',
    description: 'Sólo se crean los productos que todavía no existen. Los que ya existen se ignoran.',
  },
  {
    value: 'actualizar',
    label: 'Actualizar solamente',
    description: 'Sólo se actualizan los productos que ya existen. Los nuevos se ignoran.',
    warning: 'El stock del archivo REEMPLAZA al stock actual.',
  },
  {
    value: 'conservar-stock',
    label: 'No modificar stock',
    description:
      'Actualiza nombre, precios, costo, categoría, proveedor, código y demás campos, pero deja el stock exactamente como está.',
  },
  {
    value: 'sumar-stock',
    label: 'Sumar stock',
    description:
      'SUMA la cantidad del archivo al stock actual en lugar de reemplazarlo. Ideal para cargar la mercadería que acaba de llegar.',
    warning: 'Ejemplo: si tenés 10 y el archivo dice 5, el producto queda con 15.',
  },
];

export function strategyInfo(strategy: ImportStrategy): ImportStrategyInfo {
  return IMPORT_STRATEGIES.find((s) => s.value === strategy) ?? IMPORT_STRATEGIES[0];
}

export const DEFAULT_IMPORT_STRATEGY: ImportStrategy = 'crear-actualizar';

/* ------------------------------------------------------------------ */

export type PlanAction = 'crear' | 'actualizar' | 'ignorar' | 'error';

export const ACTION_LABEL: Record<PlanAction, string> = {
  crear: 'CREAR',
  actualizar: 'ACTUALIZAR',
  ignorar: 'IGNORAR',
  error: 'ERROR',
};

/** Icono textual: la acción no se distingue sólo por color. */
export const ACTION_ICON: Record<PlanAction, string> = {
  crear: '＋',
  actualizar: '↻',
  ignorar: '–',
  error: '✕',
};

export interface ImportPlanItem {
  row: ParsedProductRow;
  action: PlanAction;
  /** Por qué se ignora o por qué falla. */
  reason?: string;
  existingId?: string;
  existingName?: string;
  /** Cómo se encontró el producto existente. */
  matchedBy?: 'codigo' | 'nombre';
  currentStock?: number;
  /** Stock con el que va a quedar el producto si se aplica el plan. */
  resultingStock: number;
  /** true si esta fila cambia el stock del producto. */
  changesStock: boolean;
}

export interface ImportPlanCounts {
  total: number;
  crear: number;
  actualizar: number;
  ignorar: number;
  error: number;
}

export interface ImportPlan {
  strategy: ImportStrategy;
  items: ImportPlanItem[];
  /** Errores de lectura/validación del archivo + los detectados al planificar. */
  errors: ImportError[];
  counts: ImportPlanCounts;
  /** Productos que efectivamente se van a crear o modificar. */
  affected: number;
  /** Productos existentes cuyo stock cambia. Es el número delicado. */
  stockChanges: number;
}

interface BuildPlanArgs {
  rows: ParsedProductRow[];
  /** Errores que ya venían del parseo del archivo. */
  errors?: ImportError[];
  products: Product[];
  strategy: ImportStrategy;
}

/**
 * Busca el producto existente que corresponde a una fila.
 *
 * El código de barras manda: es un identificador único de verdad. Sólo si la
 * fila no trae código (o no coincide con ninguno) se cae al nombre. La versión
 * anterior usaba "nombre O código" indistintamente, lo que podía actualizar un
 * producto equivocado cuando dos productos distintos compartían nombre.
 */
function findExisting(
  row: ParsedProductRow,
  byBarcode: Map<string, Product>,
  byName: Map<string, Product>,
): { product: Product; matchedBy: 'codigo' | 'nombre' } | null {
  if (row.barcode) {
    const hit = byBarcode.get(normalizeText(row.barcode));
    if (hit) return { product: hit, matchedBy: 'codigo' };
  }
  const byNameHit = byName.get(normalizeText(row.name));
  if (byNameHit) return { product: byNameHit, matchedBy: 'nombre' };
  return null;
}

const MAX_QTY = 1_000_000;

/** Redondea a 3 decimales para que sumar 0.1 + 0.2 no deje 0.30000000000000004. */
function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function buildImportPlan({ rows, errors = [], products, strategy }: BuildPlanArgs): ImportPlan {
  const byBarcode = new Map<string, Product>();
  const byName = new Map<string, Product>();
  for (const p of products) {
    if (p.barcode) byBarcode.set(normalizeText(p.barcode), p);
    byName.set(normalizeText(p.name), p);
  }

  const items: ImportPlanItem[] = [];
  const planErrors: ImportError[] = [...errors];
  /** Un producto existente no puede ser tocado por dos filas del mismo archivo. */
  const claimed = new Map<string, number>();

  for (const row of rows) {
    const match = findExisting(row, byBarcode, byName);

    if (match) {
      const previousLine = claimed.get(match.product.id);
      if (previousLine !== undefined) {
        const error: ImportError = {
          line: row.line,
          code: row.barcode,
          name: row.name,
          field: 'nombre',
          value: row.name,
          message: `Esta fila apunta al mismo producto ya usado en la fila ${previousLine} ("${match.product.name}").`,
          suggestion: 'Unificá las dos filas en una sola antes de importar.',
        };
        planErrors.push(error);
        items.push({
          row,
          action: 'error',
          reason: error.message,
          existingId: match.product.id,
          existingName: match.product.name,
          matchedBy: match.matchedBy,
          currentStock: match.product.stock,
          resultingStock: match.product.stock,
          changesStock: false,
        });
        continue;
      }
    }

    /* ---------------- Producto nuevo ---------------- */
    if (!match) {
      if (strategy === 'actualizar') {
        items.push({
          row,
          action: 'ignorar',
          reason: 'No existe todavía y la estrategia es "Actualizar solamente".',
          resultingStock: row.hasStock ? row.stock : 0,
          changesStock: false,
        });
        continue;
      }
      // En cualquier otra estrategia se crea. Para un producto que no existe
      // no hay stock previo que conservar ni al que sumar: se usa el del CSV.
      const stock = row.hasStock ? roundQty(row.stock) : 0;
      items.push({
        row,
        action: 'crear',
        currentStock: 0,
        resultingStock: stock,
        changesStock: stock > 0,
      });
      continue;
    }

    /* ---------------- Producto existente ---------------- */
    const existing = match.product;

    if (strategy === 'crear') {
      items.push({
        row,
        action: 'ignorar',
        reason: `Ya existe ("${existing.name}") y la estrategia es "Crear solamente".`,
        existingId: existing.id,
        existingName: existing.name,
        matchedBy: match.matchedBy,
        currentStock: existing.stock,
        resultingStock: existing.stock,
        changesStock: false,
      });
      continue;
    }

    let resultingStock: number;
    if (strategy === 'conservar-stock') {
      resultingStock = existing.stock;
    } else if (strategy === 'sumar-stock') {
      resultingStock = row.hasStock ? roundQty(existing.stock + row.stock) : existing.stock;
    } else if (!row.hasStock) {
      // Celda de stock vacía: no se interpreta como cero. Nunca se borra stock
      // por una columna que el usuario dejó en blanco.
      resultingStock = existing.stock;
    } else {
      resultingStock = roundQty(row.stock);
    }

    if (resultingStock < 0) {
      const error: ImportError = {
        line: row.line,
        code: row.barcode,
        name: row.name,
        field: 'stock',
        value: String(row.stock),
        message: 'La operación dejaría el stock en negativo.',
        suggestion: 'Revisá la cantidad del archivo o el stock actual del producto.',
      };
      planErrors.push(error);
      items.push({
        row,
        action: 'error',
        reason: error.message,
        existingId: existing.id,
        existingName: existing.name,
        matchedBy: match.matchedBy,
        currentStock: existing.stock,
        resultingStock: existing.stock,
        changesStock: false,
      });
      continue;
    }

    if (resultingStock > MAX_QTY) {
      const error: ImportError = {
        line: row.line,
        code: row.barcode,
        name: row.name,
        field: 'stock',
        value: String(row.stock),
        message: `Sumando quedaría un stock de ${resultingStock}, por encima del máximo permitido (${MAX_QTY}).`,
        suggestion: 'Revisá la cantidad del archivo.',
      };
      planErrors.push(error);
      items.push({
        row,
        action: 'error',
        reason: error.message,
        existingId: existing.id,
        existingName: existing.name,
        matchedBy: match.matchedBy,
        currentStock: existing.stock,
        resultingStock: existing.stock,
        changesStock: false,
      });
      continue;
    }

    claimed.set(existing.id, row.line);
    items.push({
      row,
      action: 'actualizar',
      existingId: existing.id,
      existingName: existing.name,
      matchedBy: match.matchedBy,
      currentStock: existing.stock,
      resultingStock,
      changesStock: resultingStock !== existing.stock,
    });
  }

  const counts: ImportPlanCounts = {
    total: rows.length + errors.length,
    crear: items.filter((i) => i.action === 'crear').length,
    actualizar: items.filter((i) => i.action === 'actualizar').length,
    ignorar: items.filter((i) => i.action === 'ignorar').length,
    error: planErrors.length,
  };

  return {
    strategy,
    items,
    errors: planErrors,
    counts,
    affected: counts.crear + counts.actualizar,
    stockChanges: items.filter((i) => i.action === 'actualizar' && i.changesStock).length,
  };
}

/** Frase de confirmación, en las palabras del usuario. */
export function describePlanImpact(plan: ImportPlan): string {
  if (plan.affected === 0) return 'Esta operación no va a modificar ningún producto.';
  const partes: string[] = [];
  if (plan.counts.crear > 0) {
    partes.push(`crear ${plan.counts.crear} producto${plan.counts.crear === 1 ? '' : 's'}`);
  }
  if (plan.counts.actualizar > 0) {
    partes.push(`actualizar ${plan.counts.actualizar} producto${plan.counts.actualizar === 1 ? '' : 's'}`);
  }
  const base = `Esta operación va a ${partes.join(' y ')}.`;
  if (plan.stockChanges > 0) {
    return `${base} Cambia el stock de ${plan.stockChanges} producto${plan.stockChanges === 1 ? '' : 's'} que ya existía${plan.stockChanges === 1 ? '' : 'n'}.`;
  }
  return base;
}
