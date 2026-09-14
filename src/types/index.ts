/**
 * Modelo de dominio de la aplicación.
 * Todos los tipos viven acá para que la capa de datos, los servicios y la UI
 * hablen exactamente el mismo idioma.
 */

/** Unidades de medida soportadas por el MVP. */
export type UnitOfMeasure = 'unidad' | 'kg' | 'g' | 'litro' | 'ml' | 'paquete' | 'caja' | 'docena';

export const UNITS: { value: UnitOfMeasure; label: string; short: string }[] = [
  { value: 'unidad', label: 'Unidad', short: 'un' },
  { value: 'kg', label: 'Kilogramo', short: 'kg' },
  { value: 'g', label: 'Gramo', short: 'g' },
  { value: 'litro', label: 'Litro', short: 'L' },
  { value: 'ml', label: 'Mililitro', short: 'ml' },
  { value: 'paquete', label: 'Paquete', short: 'paq' },
  { value: 'caja', label: 'Caja', short: 'caja' },
  { value: 'docena', label: 'Docena', short: 'doc' },
];

/** Entidad base: todo lo persistido tiene id y marcas de tiempo. */
export interface BaseEntity {
  id: string;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

export interface Category extends BaseEntity {
  name: string;
  color: string; // hex, para chips y gráficos
  description?: string;
}

export interface Supplier extends BaseEntity {
  name: string;
  company?: string;
  phone?: string;
  email?: string;
  notes?: string;
}

export interface Product extends BaseEntity {
  name: string;
  barcode?: string;
  categoryId: string | null;
  purchasePrice: number;
  salePrice: number;
  stock: number;
  minStock: number;
  unit: UnitOfMeasure;
  supplierId: string | null;
  description?: string;
  imageUrl?: string;
}

/** Tipos de movimiento de inventario. */
export type MovementType = 'entrada' | 'venta' | 'ajuste' | 'devolucion';

export const MOVEMENT_TYPES: { value: MovementType; label: string; sign: 1 | -1 | 0 }[] = [
  { value: 'entrada', label: 'Entrada', sign: 1 },
  { value: 'venta', label: 'Venta', sign: -1 },
  { value: 'ajuste', label: 'Ajuste', sign: 0 },
  { value: 'devolucion', label: 'Devolución', sign: 1 },
];

/**
 * Lote de mercadería.
 *
 * Un lote es una tanda concreta que entró al inventario a un costo concreto.
 * Es opcional: un producto puede no tener lotes y funcionar exactamente como
 * antes. Cuando SÍ los tiene, `Product.stock` pasa a ser el reflejo de la suma
 * de sus lotes disponibles (ver `docs` de `batchService`).
 */
export interface Batch extends BaseEntity {
  productId: string;
  /** Correlativo legible dentro del producto: "#001", "#002"… */
  code: string;
  /** Cantidad con la que entró el lote. No cambia nunca. */
  initialQuantity: number;
  /** Cantidad que todavía queda. Es lo que se descuenta al vender. */
  availableQuantity: number;
  /** Costo de adquisición de ESTA tanda. */
  unitCost: number;
  /** Fecha de ingreso al inventario. Es la que ordena FIFO/LIFO. */
  receivedAt: string; // ISO 8601
  /** Opcional: hay productos que no vencen. */
  expiresAt?: string; // ISO 8601
  /** Número de lote que viene impreso del proveedor, si lo hay. */
  supplierBatchNumber?: string;
  /** Factura, guía o referencia de la compra que originó el lote. */
  purchaseReference?: string;
  supplierId: string | null;
  /** true cuando el lote se creó al migrar stock que ya existía sin lotes. */
  isInitial?: boolean;
}

/** Método de consumo de lotes. */
export type BatchMethod = 'FIFO' | 'LIFO';

export const BATCH_METHODS: { value: BatchMethod; label: string; help: string }[] = [
  { value: 'FIFO', label: 'FIFO', help: 'Sale primero el stock más antiguo.' },
  { value: 'LIFO', label: 'LIFO', help: 'Sale primero el stock más reciente.' },
];

/** Estado de un lote respecto de su vencimiento. */
export type BatchStatus = 'vencido' | 'por-vencer' | 'vigente' | 'sin-vencimiento' | 'agotado';

/** De qué lote salió (o entró) cada unidad de un movimiento. */
export interface MovementBatchLine {
  batchId: string;
  batchCode: string;
  quantity: number;
  unitCost: number;
}

/**
 * De dónde salió el costo de la mercadería de un movimiento.
 *
 * La diferencia importa: `lote` es el costo REAL de las unidades que salieron,
 * porque cada tanda guarda lo que se pagó por ella. `costo-actual` es una
 * aproximación tomada del `purchasePrice` del producto en ese momento, que es
 * lo mejor disponible cuando el producto no trabaja con lotes. Un informe que
 * mezcle los dos sin avisar miente, así que el dato viaja con el movimiento.
 */
export type CostBasis = 'lote' | 'costo-actual';

export interface StockMovement extends BaseEntity {
  productId: string;
  productName: string; // desnormalizado: el historial sobrevive al borrado del producto
  type: MovementType;
  quantity: number; // siempre positivo; el tipo define el signo
  previousStock: number;
  resultingStock: number;
  note?: string;
  date: string; // ISO 8601
  /**
   * Lotes afectados por este movimiento. Ausente en los movimientos previos a
   * la existencia de lotes y en los productos que no los usan: esos siguen
   * siendo válidos y se muestran igual.
   */
  batchLines?: MovementBatchLine[];
  /** Costo de la mercadería movida. Ver `costBasis` para saber qué tan exacto es. */
  totalCost?: number;
  /**
   * Precio unitario aplicado en el momento del movimiento.
   *
   * En una venta es el precio al que se vendió de verdad — que no siempre es
   * el precio de lista, y que además cambia con el tiempo. Guardarlo acá es lo
   * que permite responder "cuánto facturé el mes pasado" sin recalcular con
   * los precios de hoy. En una entrada es el costo unitario de esa compra.
   */
  unitPrice?: number;
  /** Dinero que entró por este movimiento. Sólo en ventas. */
  totalRevenue?: number;
  /** Origen del costo: lotes reales o costo actual del producto. */
  costBasis?: CostBasis;
}

export interface PriceChange extends BaseEntity {
  productId: string;
  productName: string;
  previousPrice: number;
  newPrice: number;
  date: string; // ISO 8601
}

/** Registro legible de actividad para la sección Historial. */
export type ActivityKind =
  | 'producto.creado'
  | 'producto.editado'
  | 'producto.eliminado'
  | 'producto.duplicado'
  | 'precio.modificado'
  | 'stock.movimiento'
  | 'categoria.creada'
  | 'categoria.editada'
  | 'categoria.eliminada'
  | 'proveedor.creado'
  | 'proveedor.editado'
  | 'proveedor.eliminado'
  | 'datos.importados'
  | 'datos.restaurados'
  | 'datos.limpiados'
  | 'datos.demo'
  | 'lote.creado'
  | 'lote.editado'
  | 'lote.eliminado'
  | 'lote.consumido'
  | 'lotes.migrados';

export interface ActivityLog extends BaseEntity {
  kind: ActivityKind;
  message: string;
  entityId?: string;
  date: string; // ISO 8601
}

export type CurrencyCode = 'CLP' | 'ARS' | 'USD' | 'EUR' | 'MXN' | 'PEN' | 'COP';

export interface CurrencyConfig {
  code: CurrencyCode;
  symbol: string;
  locale: string;
  decimals: number;
}

export const CURRENCIES: Record<CurrencyCode, CurrencyConfig> = {
  CLP: { code: 'CLP', symbol: '$', locale: 'es-CL', decimals: 0 },
  ARS: { code: 'ARS', symbol: '$', locale: 'es-AR', decimals: 2 },
  USD: { code: 'USD', symbol: 'US$', locale: 'en-US', decimals: 2 },
  EUR: { code: 'EUR', symbol: '€', locale: 'es-ES', decimals: 2 },
  MXN: { code: 'MXN', symbol: '$', locale: 'es-MX', decimals: 2 },
  PEN: { code: 'PEN', symbol: 'S/', locale: 'es-PE', decimals: 2 },
  COP: { code: 'COP', symbol: '$', locale: 'es-CO', decimals: 0 },
};

export type ThemeMode = 'light' | 'dark' | 'system';

export interface Settings {
  businessName: string;
  businessPhone?: string;
  businessAddress?: string;
  businessEmail?: string;
  currency: CurrencyCode;
  theme: ThemeMode;
  defaultMinStock: number;
  lowStockAlerts: boolean;
  confirmBeforeDelete: boolean;
  /** Orden en que salen los lotes. Ver BATCH_METHODS. */
  batchMethod: BatchMethod;
  /** Con cuántos días de anticipación avisar que un lote vence. */
  expiryAlertDays: number;
  updatedAt: string;
}

/** Snapshot completo — es lo que se exporta e importa como respaldo. */
export interface DatabaseSnapshot {
  version: number;
  exportedAt: string;
  products: Product[];
  categories: Category[];
  suppliers: Supplier[];
  /** Vacío en respaldos anteriores a la v2. La app lo tolera. */
  batches: Batch[];
  movements: StockMovement[];
  priceChanges: PriceChange[];
  activity: ActivityLog[];
  settings: Settings;
}

/* ------------------------------------------------------------------ */
/* Tipos auxiliares de UI                                              */
/* ------------------------------------------------------------------ */

export type StockFilter = 'todos' | 'bajo' | 'sin-stock' | 'con-stock';
export type SortField = 'name' | 'salePrice' | 'stock' | 'updatedAt' | 'inventoryValue';
export type SortDirection = 'asc' | 'desc';

export interface ProductFilters {
  search: string;
  categoryId: string | 'todas';
  stock: StockFilter;
  sortBy: SortField;
  sortDir: SortDirection;
}

/** Producto con datos calculados/resueltos para mostrar en pantalla. */
export interface ProductView extends Product {
  categoryName: string;
  categoryColor: string;
  supplierName: string;
  inventoryValue: number;
  margin: number;
  marginPercent: number;
  isLowStock: boolean;
  isOutOfStock: boolean;
}

/** Actividad: los lotes también dejan rastro. */


export interface DashboardStats {
  totalProducts: number;
  inventoryValue: number;
  potentialSalesValue: number;
  lowStockCount: number;
  outOfStockCount: number;
  categoriesCount: number;
  suppliersCount: number;
  movementsToday: number;
}
