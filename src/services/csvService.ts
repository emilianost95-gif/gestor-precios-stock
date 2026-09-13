import type { Category, Product, Supplier, UnitOfMeasure } from '@/types';
import { UNITS } from '@/types';
import { normalizeText, parseMoneyInput } from '@/utils/format';

/**
 * Servicio CSV.
 *
 * Formato principal: UTF-8 con BOM y delimitador `;`.
 * Es el único combo que Excel en español (Chile, Argentina, España…) abre
 * repartido en columnas y con los acentos intactos. El BOM lo agrega
 * `downloadTextFile(..., withBOM = true)` al momento de guardar; acá se
 * expone `CSV_BOM` para quien necesite armar el archivo por su cuenta.
 *
 * El separador `,` sigue disponible como *exportación estándar* (secundaria),
 * y la importación acepta cualquiera de los dos: se detecta solo.
 */

/* ================================================================== */
/* Primitivas                                                          */
/* ================================================================== */

export type CsvDelimiter = ';' | ',' | '\t' | '|';

/** Delimitador principal: el que entiende Excel en configuración regional LATAM. */
export const CSV_DELIMITER: CsvDelimiter = ';';
/** Delimitador del CSV "estándar" (RFC 4180), secundario. */
export const CSV_STANDARD_DELIMITER: CsvDelimiter = ',';
/** Marca de orden de bytes UTF-8. Sin esto Excel rompe las tildes y la ñ. */
export const CSV_BOM = '﻿';
/** Excel corta las líneas con CRLF; Windows lo agradece y el resto lo tolera. */
export const CSV_EOL = '\r\n';

/**
 * Escapa un valor para que sobreviva a cualquier delimitador.
 *
 * Se entrecomilla si el valor contiene el delimitador, comillas, saltos de
 * línea, o espacios al principio/final (que Excel se comería). Las comillas
 * internas se duplican, como manda RFC 4180.
 */
export function escapeCsvValue(value: unknown, delimiter: CsvDelimiter = CSV_DELIMITER): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str === '') return '';
  const needsQuotes =
    str.includes(delimiter) ||
    str.includes('"') ||
    str.includes('\n') ||
    str.includes('\r') ||
    str !== str.trim();
  if (!needsQuotes) return str;
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Serializa un número para la planilla.
 *
 * Con `;` (Excel LATAM) los decimales van con coma, que es lo que espera esa
 * configuración regional; con `,` (CSV estándar) van con punto. Nunca se usan
 * separadores de miles: romperían la re-importación.
 */
export function serializeCsvNumber(value: number, delimiter: CsvDelimiter = CSV_DELIMITER): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  if (Number.isInteger(value)) return String(value);
  const fixed = String(Math.round(value * 1e6) / 1e6);
  return delimiter === ',' ? fixed : fixed.replace('.', ',');
}

/** Fechas siempre en ISO 8601: no dependen del idioma de quien abra el archivo. */
export function serializeCsvDate(iso: string | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

/** Arma una fila ya escapada. */
export function buildCsvRow(values: unknown[], delimiter: CsvDelimiter = CSV_DELIMITER): string {
  return values.map((v) => escapeCsvValue(v, delimiter)).join(delimiter);
}

/** Arma un documento completo (sin BOM: lo agrega la capa de descarga). */
export function buildCsvContent(rows: unknown[][], delimiter: CsvDelimiter = CSV_DELIMITER): string {
  return rows.map((row) => buildCsvRow(row, delimiter)).join(CSV_EOL);
}

/* ================================================================== */
/* Definición de columnas                                              */
/* ================================================================== */

export type ProductCsvField =
  | 'nombre'
  | 'codigo_barras'
  | 'categoria'
  | 'precio_compra'
  | 'precio_venta'
  | 'stock'
  | 'stock_minimo'
  | 'unidad'
  | 'proveedor'
  | 'descripcion'
  | 'imagen_url';

export interface ProductCsvColumn {
  field: ProductCsvField;
  /** Encabezado exacto que se escribe al exportar y en la plantilla. */
  header: string;
  label: string;
  required: boolean;
  /** Nombres alternativos aceptados al importar (ya normalizados). */
  aliases: string[];
  example: string;
}

/**
 * Columnas del CSV de productos.
 * Cada una corresponde a un campo REAL del modelo `Product`; no hay inventos.
 */
export const PRODUCT_CSV_COLUMNS: ProductCsvColumn[] = [
  {
    field: 'nombre',
    header: 'nombre',
    label: 'Nombre',
    required: true,
    aliases: ['nombre', 'producto', 'articulo', 'descripcion_producto', 'name', 'product', 'item'],
    example: 'Bebida Cola 1.5 L',
  },
  {
    field: 'codigo_barras',
    header: 'codigo_barras',
    label: 'Código de barras',
    required: false,
    aliases: ['codigo_barras', 'codigo', 'cod', 'cod_barras', 'barcode', 'ean', 'sku', 'upc'],
    example: '7800000000011',
  },
  {
    field: 'categoria',
    header: 'categoria',
    label: 'Categoría',
    required: false,
    aliases: ['categoria', 'rubro', 'familia', 'linea', 'category'],
    example: 'Bebidas',
  },
  {
    field: 'precio_compra',
    header: 'precio_compra',
    label: 'Precio de compra (costo)',
    required: false,
    aliases: ['precio_compra', 'costo', 'costo_compra', 'costo_unitario', 'purchase_price', 'cost'],
    example: '1450',
  },
  {
    field: 'precio_venta',
    header: 'precio_venta',
    label: 'Precio de venta',
    required: true,
    aliases: ['precio_venta', 'precio', 'venta', 'pvp', 'sale_price', 'price'],
    example: '2500',
  },
  {
    field: 'stock',
    header: 'stock',
    label: 'Stock',
    required: false,
    aliases: ['stock', 'cantidad', 'existencia', 'existencias', 'qty', 'quantity'],
    example: '12',
  },
  {
    field: 'stock_minimo',
    header: 'stock_minimo',
    label: 'Stock mínimo',
    required: false,
    aliases: ['stock_minimo', 'minimo', 'min_stock', 'stock_min', 'minimum'],
    example: '6',
  },
  {
    field: 'unidad',
    header: 'unidad',
    label: 'Unidad de medida',
    required: false,
    aliases: ['unidad', 'unidad_medida', 'medida', 'unit', 'uom'],
    example: 'unidad',
  },
  {
    field: 'proveedor',
    header: 'proveedor',
    label: 'Proveedor',
    required: false,
    aliases: ['proveedor', 'distribuidor', 'supplier', 'vendor'],
    example: 'Distribuidora Norte',
  },
  {
    field: 'descripcion',
    header: 'descripcion',
    label: 'Descripción',
    required: false,
    aliases: ['descripcion', 'detalle', 'observacion', 'observaciones', 'nota', 'description'],
    example: 'Botella retornable',
  },
  {
    field: 'imagen_url',
    header: 'imagen_url',
    label: 'URL de imagen',
    required: false,
    aliases: ['imagen_url', 'imagen', 'foto', 'image', 'image_url'],
    example: '',
  },
];

export const REQUIRED_CSV_FIELDS: ProductCsvField[] = PRODUCT_CSV_COLUMNS.filter((c) => c.required).map(
  (c) => c.field,
);

/** Encabezados de la plantilla y de las columnas importables de la exportación. */
export const CSV_HEADERS = PRODUCT_CSV_COLUMNS.map((c) => c.header);

/**
 * Columnas informativas que se agregan SÓLO al exportar.
 * El importador las reconoce y las ignora, así el ciclo
 * exportar → editar en Excel → importar no se rompe.
 */
export const CSV_EXPORT_ONLY_HEADERS = ['creado', 'actualizado'] as const;
const EXPORT_ONLY_ALIASES = ['creado', 'actualizado', 'created_at', 'updated_at', 'fecha_creacion'];

export function columnFor(field: ProductCsvField): ProductCsvColumn {
  const found = PRODUCT_CSV_COLUMNS.find((c) => c.field === field);
  if (!found) throw new Error(`Columna CSV desconocida: ${field}`);
  return found;
}

/* ================================================================== */
/* Exportación                                                         */
/* ================================================================== */

/** Convierte una lista de productos a CSV. Usada por "exportar todo" y "exportar visibles". */
export function productsToCSV(
  products: Product[],
  categories: Category[],
  suppliers: Supplier[],
  delimiter: CsvDelimiter = CSV_DELIMITER,
): string {
  const categoryById = new Map(categories.map((c) => [c.id, c.name]));
  const supplierById = new Map(suppliers.map((s) => [s.id, s.name]));

  const rows: unknown[][] = [[...CSV_HEADERS, ...CSV_EXPORT_ONLY_HEADERS]];
  for (const p of products) {
    rows.push([
      p.name,
      p.barcode ?? '',
      p.categoryId ? (categoryById.get(p.categoryId) ?? '') : '',
      serializeCsvNumber(p.purchasePrice, delimiter),
      serializeCsvNumber(p.salePrice, delimiter),
      serializeCsvNumber(p.stock, delimiter),
      serializeCsvNumber(p.minStock, delimiter),
      p.unit,
      p.supplierId ? (supplierById.get(p.supplierId) ?? '') : '',
      p.description ?? '',
      p.imageUrl ?? '',
      serializeCsvDate(p.createdAt),
      serializeCsvDate(p.updatedAt),
    ]);
  }
  return buildCsvContent(rows, delimiter);
}

/**
 * Plantilla vacía con una fila de ejemplo.
 * Mismo encoding y mismo delimitador que la exportación, para que quien
 * descarga la plantilla y quien re-importa una exportación vean lo mismo.
 */
export function csvTemplate(delimiter: CsvDelimiter = CSV_DELIMITER): string {
  return buildCsvContent(
    [CSV_HEADERS, PRODUCT_CSV_COLUMNS.map((c) => c.example)],
    delimiter,
  );
}

/* ================================================================== */
/* Lectura de bajo nivel                                               */
/* ================================================================== */

export interface CsvAnalysis {
  /** Delimitador detectado en el archivo. */
  delimiter: CsvDelimiter;
  /** true si el archivo traía BOM (lo quitamos antes de parsear). */
  hadBOM: boolean;
  /** Encabezados tal cual vienen en el archivo. */
  headers: string[];
  /** Filas de datos, ya despedazadas en celdas. */
  rows: string[][];
  /** Número de línea física de cada fila, para poder señalar errores. */
  lineNumbers: number[];
  /** Error fatal de lectura (archivo vacío, sin encabezados…). */
  fatal?: string;
}

const DELIMITER_CANDIDATES: CsvDelimiter[] = [';', ',', '\t', '|'];

/**
 * Detecta el separador contando ocurrencias FUERA de comillas en las primeras
 * líneas. Contar a lo bruto se equivoca con descripciones que llevan comas.
 */
export function detectDelimiter(content: string): CsvDelimiter {
  const sample = content.split(/\r?\n/).slice(0, 10).join('\n');
  let best: CsvDelimiter = CSV_DELIMITER;
  let bestCount = 0;
  for (const candidate of DELIMITER_CANDIDATES) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < sample.length; i += 1) {
      const char = sample[i];
      if (char === '"') {
        if (inQuotes && sample[i + 1] === '"') i += 1;
        else inQuotes = !inQuotes;
      } else if (char === candidate && !inQuotes) {
        count += 1;
      }
    }
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return bestCount === 0 ? CSV_DELIMITER : best;
}

/**
 * Parser completo, con máquina de estados.
 *
 * A diferencia de partir por líneas y después por comas, éste soporta saltos
 * de línea DENTRO de un campo entrecomillado — que es exactamente lo que
 * genera nuestra propia exportación cuando una descripción tiene un enter.
 */
export function parseCsvContent(content: string, delimiter: CsvDelimiter): { rows: string[][]; lineNumbers: number[] } {
  const rows: string[][] = [];
  const lineNumbers: number[] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let line = 1;
  let rowStartLine = 1;
  let rowHasContent = false;

  const pushCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  const pushRow = () => {
    pushCell();
    // Se descartan las filas totalmente vacías (Excel agrega varias al final).
    if (rowHasContent && row.some((c) => c !== '')) {
      rows.push(row);
      lineNumbers.push(rowStartLine);
    }
    row = [];
    rowHasContent = false;
    rowStartLine = line;
  };

  for (let i = 0; i < content.length; i += 1) {
    const char = content[i];

    if (inQuotes) {
      if (char === '"') {
        if (content[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === '\n') line += 1;
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      rowHasContent = true;
    } else if (char === delimiter) {
      rowHasContent = true;
      pushCell();
    } else if (char === '\r') {
      // Se ignora: el \n que viene después cierra la fila.
    } else if (char === '\n') {
      line += 1;
      pushRow();
      rowStartLine = line;
    } else {
      if (char.trim() !== '') rowHasContent = true;
      cell += char;
    }
  }
  if (cell !== '' || row.length > 0) pushRow();

  return { rows, lineNumbers };
}

/** Normaliza un encabezado para poder compararlo con los alias. */
export function normalizeHeader(raw: string): string {
  return normalizeText(raw)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Primer paso de la importación: leer el archivo sin interpretarlo todavía. */
export function analyzeCsv(content: string): CsvAnalysis {
  const hadBOM = content.charCodeAt(0) === 0xfeff;
  const clean = (hadBOM ? content.slice(1) : content).replace(/\s+$/, '');

  if (!clean.trim()) {
    return {
      delimiter: CSV_DELIMITER,
      hadBOM,
      headers: [],
      rows: [],
      lineNumbers: [],
      fatal: 'El archivo está vacío.',
    };
  }

  const delimiter = detectDelimiter(clean);
  const { rows: allRows, lineNumbers: allLines } = parseCsvContent(clean, delimiter);

  if (allRows.length === 0) {
    return {
      delimiter,
      hadBOM,
      headers: [],
      rows: [],
      lineNumbers: [],
      fatal: 'No se encontró ninguna fila en el archivo.',
    };
  }

  const headers = allRows[0];
  return {
    delimiter,
    hadBOM,
    headers,
    rows: allRows.slice(1),
    lineNumbers: allLines.slice(1),
  };
}

/* ================================================================== */
/* Mapeo de columnas                                                   */
/* ================================================================== */

/** Campo de la app → índice de columna en el archivo. `-1` = sin mapear. */
export type ColumnMapping = Record<ProductCsvField, number>;

export function emptyMapping(): ColumnMapping {
  return PRODUCT_CSV_COLUMNS.reduce((acc, c) => {
    acc[c.field] = -1;
    return acc;
  }, {} as ColumnMapping);
}

/**
 * Adivina el mapeo mirando los encabezados.
 * Primero busca coincidencia exacta con un alias; si no hay, prueba con
 * "contiene" para tolerar cosas como "precio de venta (IVA incl.)".
 */
export function autoDetectMapping(headers: string[]): ColumnMapping {
  const normalized = headers.map(normalizeHeader);
  const mapping = emptyMapping();
  const taken = new Set<number>();

  for (const column of PRODUCT_CSV_COLUMNS) {
    const exact = normalized.findIndex((h, i) => !taken.has(i) && column.aliases.includes(h));
    if (exact !== -1) {
      mapping[column.field] = exact;
      taken.add(exact);
    }
  }
  for (const column of PRODUCT_CSV_COLUMNS) {
    if (mapping[column.field] !== -1) continue;
    const partial = normalized.findIndex(
      (h, i) => !taken.has(i) && h !== '' && column.aliases.some((a) => h.includes(a) || a.includes(h)),
    );
    if (partial !== -1) {
      mapping[column.field] = partial;
      taken.add(partial);
    }
  }
  return mapping;
}

/** Columnas del archivo que no se usaron (para avisarle al usuario). */
export function unmappedHeaders(headers: string[], mapping: ColumnMapping): string[] {
  const used = new Set(Object.values(mapping).filter((i) => i >= 0));
  return headers
    .map((h, i) => ({ h, i }))
    .filter(({ h, i }) => !used.has(i) && h.trim() !== '' && !EXPORT_ONLY_ALIASES.includes(normalizeHeader(h)))
    .map(({ h }) => h);
}

export function missingRequiredFields(mapping: ColumnMapping): ProductCsvField[] {
  return REQUIRED_CSV_FIELDS.filter((f) => mapping[f] === -1);
}

/* ================================================================== */
/* Validación fila por fila                                            */
/* ================================================================== */

export interface ParsedProductRow {
  line: number;
  name: string;
  barcode: string;
  categoryName: string;
  purchasePrice: number;
  salePrice: number;
  /** Puede venir vacío: en ese caso `hasStock` es false y no se toca el stock. */
  stock: number;
  hasStock: boolean;
  minStock: number;
  hasMinStock: boolean;
  unit: UnitOfMeasure;
  supplierName: string;
  description: string;
  imageUrl: string;
}

export interface ImportError {
  line: number;
  code: string;
  name: string;
  field: string;
  value: string;
  message: string;
  suggestion: string;
}

export interface CSVImportResult {
  rows: ParsedProductRow[];
  errors: ImportError[];
  totalLines: number;
  analysis: CsvAnalysis;
  mapping: ColumnMapping;
}

function resolveUnit(raw: string): UnitOfMeasure {
  const value = normalizeText(raw);
  if (!value) return 'unidad';
  const found = UNITS.find(
    (u) =>
      normalizeText(u.value) === value ||
      normalizeText(u.label) === value ||
      normalizeText(u.short) === value,
  );
  return found?.value ?? 'unidad';
}

/**
 * Convierte un texto de cantidad a número usando la misma lógica que los
 * precios: entiende "1.450", "1450,5" y "1450.5" sin confundir el separador
 * de miles con el decimal.
 */
export function parseQuantity(raw: string): number {
  return parseMoneyInput(raw);
}

const MAX_MONEY = 99_999_999;
const MAX_QTY = 1_000_000;

/** Segundo paso: aplicar el mapeo y validar cada celda. */
export function mapAndValidateRows(
  analysis: CsvAnalysis,
  mapping: ColumnMapping,
): { rows: ParsedProductRow[]; errors: ImportError[] } {
  const rows: ParsedProductRow[] = [];
  const errors: ImportError[] = [];
  const seenNames = new Map<string, number>();
  const seenBarcodes = new Map<string, number>();

  analysis.rows.forEach((cells, index) => {
    const line = analysis.lineNumbers[index] ?? index + 2;
    const get = (field: ProductCsvField): string => {
      const i = mapping[field];
      return i >= 0 ? (cells[i] ?? '').trim() : '';
    };

    const name = get('nombre');
    const barcode = get('codigo_barras');
    const fail = (field: string, value: string, message: string, suggestion: string) => {
      errors.push({ line, code: barcode, name, field, value, message, suggestion });
    };

    if (!name) {
      fail('nombre', '', 'El nombre del producto es obligatorio.', 'Escribí el nombre, por ejemplo "Arroz 1 kg".');
      return;
    }
    if (name.length > 80) {
      fail('nombre', name, 'El nombre supera los 80 caracteres.', 'Acortalo a 80 caracteres o menos.');
      return;
    }

    const nameKey = normalizeText(name);
    const firstName = seenNames.get(nameKey);
    if (firstName !== undefined) {
      fail(
        'nombre',
        name,
        `"${name}" ya aparece en la fila ${firstName} de este mismo archivo.`,
        'Dejá una sola fila por producto y sumá las cantidades a mano.',
      );
      return;
    }

    if (barcode) {
      if (!/^[0-9A-Za-z-]{3,20}$/.test(barcode)) {
        fail(
          'codigo_barras',
          barcode,
          'El código debe tener entre 3 y 20 caracteres (números, letras o guiones).',
          'Usá un valor como 7800000000011.',
        );
        return;
      }
      const firstBarcode = seenBarcodes.get(normalizeText(barcode));
      if (firstBarcode !== undefined) {
        fail(
          'codigo_barras',
          barcode,
          `El código ${barcode} ya aparece en la fila ${firstBarcode} de este mismo archivo.`,
          'Cada producto necesita un código de barras distinto.',
        );
        return;
      }
    }

    const saleRaw = get('precio_venta');
    if (!saleRaw) {
      fail('precio_venta', '', 'El precio de venta es obligatorio.', 'Escribí un valor como 1290.');
      return;
    }
    const salePrice = parseMoneyInput(saleRaw);
    if (!Number.isFinite(salePrice)) {
      fail('precio_venta', saleRaw, 'El precio de venta debe ser numérico.', 'Utilizá un valor como 1290.');
      return;
    }
    if (salePrice < 0) {
      fail('precio_venta', saleRaw, 'El precio de venta no puede ser negativo.', 'Utilizá un valor como 1290.');
      return;
    }
    if (salePrice > MAX_MONEY) {
      fail('precio_venta', saleRaw, 'El precio de venta es demasiado alto.', `Máximo ${MAX_MONEY}.`);
      return;
    }

    const purchaseRaw = get('precio_compra');
    let purchasePrice = 0;
    if (purchaseRaw) {
      purchasePrice = parseMoneyInput(purchaseRaw);
      if (!Number.isFinite(purchasePrice)) {
        fail('precio_compra', purchaseRaw, 'El precio de compra debe ser numérico.', 'Utilizá un valor como 890.');
        return;
      }
      if (purchasePrice < 0) {
        fail('precio_compra', purchaseRaw, 'El precio de compra no puede ser negativo.', 'Utilizá un valor como 890.');
        return;
      }
      if (purchasePrice > MAX_MONEY) {
        fail('precio_compra', purchaseRaw, 'El precio de compra es demasiado alto.', `Máximo ${MAX_MONEY}.`);
        return;
      }
    }

    const stockRaw = get('stock');
    const hasStock = stockRaw !== '';
    let stock = 0;
    if (hasStock) {
      stock = parseQuantity(stockRaw);
      if (!Number.isFinite(stock)) {
        fail('stock', stockRaw, 'El stock debe ser numérico.', 'Utilizá un valor como 12. Dejalo vacío si no querés tocarlo.');
        return;
      }
      if (stock < 0) {
        fail('stock', stockRaw, 'El stock no puede ser negativo.', 'Usá 0 si el producto está agotado.');
        return;
      }
      if (stock > MAX_QTY) {
        fail('stock', stockRaw, 'El stock es demasiado alto.', `Máximo ${MAX_QTY}.`);
        return;
      }
    }

    const minRaw = get('stock_minimo');
    const hasMinStock = minRaw !== '';
    let minStock = 0;
    if (hasMinStock) {
      minStock = parseQuantity(minRaw);
      if (!Number.isFinite(minStock) || minStock < 0) {
        fail('stock_minimo', minRaw, 'El stock mínimo debe ser un número mayor o igual a 0.', 'Utilizá un valor como 5.');
        return;
      }
      if (minStock > MAX_QTY) {
        fail('stock_minimo', minRaw, 'El stock mínimo es demasiado alto.', `Máximo ${MAX_QTY}.`);
        return;
      }
    }

    const imageUrl = get('imagen_url');
    if (imageUrl && !/^https?:\/\/.+/i.test(imageUrl)) {
      fail('imagen_url', imageUrl, 'La URL de la imagen debe empezar con http:// o https://', 'Dejala vacía si no tenés foto.');
      return;
    }

    const description = get('descripcion');
    if (description.length > 500) {
      fail('descripcion', description.slice(0, 40) + '…', 'La descripción supera los 500 caracteres.', 'Acortala a 500 caracteres.');
      return;
    }

    seenNames.set(nameKey, line);
    if (barcode) seenBarcodes.set(normalizeText(barcode), line);

    rows.push({
      line,
      name,
      barcode,
      categoryName: get('categoria'),
      purchasePrice,
      salePrice,
      stock,
      hasStock,
      minStock,
      hasMinStock,
      unit: resolveUnit(get('unidad')),
      supplierName: get('proveedor'),
      description,
      imageUrl,
    });
  });

  return { rows, errors };
}

/**
 * Atajo de una sola llamada: analizar + auto-mapear + validar.
 * Se mantiene el nombre histórico para no romper a quien ya lo usaba.
 */
export function parseProductsCSV(content: string): CSVImportResult {
  const analysis = analyzeCsv(content);
  if (analysis.fatal) {
    return {
      rows: [],
      errors: [
        {
          line: 0,
          code: '',
          name: '',
          field: 'archivo',
          value: '',
          message: analysis.fatal,
          suggestion: 'Descargá la plantilla desde Configuración y usala como base.',
        },
      ],
      totalLines: 0,
      analysis,
      mapping: emptyMapping(),
    };
  }

  const mapping = autoDetectMapping(analysis.headers);
  const missing = missingRequiredFields(mapping);
  if (missing.length > 0) {
    return {
      rows: [],
      errors: missing.map((field) => ({
        line: 1,
        code: '',
        name: '',
        field,
        value: analysis.headers.join(' | '),
        message: `No se encontró la columna obligatoria "${columnFor(field).header}".`,
        suggestion: 'Usá "Mapear columnas" para indicar cuál de tus columnas corresponde, o descargá la plantilla.',
      })),
      totalLines: analysis.rows.length,
      analysis,
      mapping,
    };
  }

  const { rows, errors } = mapAndValidateRows(analysis, mapping);
  return { rows, errors, totalLines: analysis.rows.length, analysis, mapping };
}

/* ================================================================== */
/* Registro de errores exportable                                      */
/* ================================================================== */

export const ERROR_CSV_HEADERS = ['fila', 'codigo', 'nombre', 'campo', 'valor', 'error', 'sugerencia'];

export function errorsToCSV(errors: ImportError[], delimiter: CsvDelimiter = CSV_DELIMITER): string {
  const rows: unknown[][] = [ERROR_CSV_HEADERS];
  for (const e of errors) {
    rows.push([e.line, e.code, e.name, e.field, e.value, e.message, e.suggestion]);
  }
  return buildCsvContent(rows, delimiter);
}

/* ================================================================== */
/* Detección de archivos que no son CSV                                */
/* ================================================================== */

export type UnsupportedFileKind = 'xlsx' | 'xls' | 'ods' | 'pdf' | 'json' | 'desconocido' | null;

/** Reconoce el tipo por extensión para poder dar un mensaje útil en vez de romper. */
export function detectUnsupportedFile(file: File): UnsupportedFileKind {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) return null;
  if (name.endsWith('.xlsx')) return 'xlsx';
  if (name.endsWith('.xls')) return 'xls';
  if (name.endsWith('.ods')) return 'ods';
  if (name.endsWith('.pdf')) return 'pdf';
  if (name.endsWith('.json')) return 'json';
  return 'desconocido';
}

export function describeUnsupportedFile(kind: Exclude<UnsupportedFileKind, null>): string {
  switch (kind) {
    case 'xlsx':
    case 'xls':
      return 'El archivo parece ser Excel (.xlsx). Actualmente puedes convertirlo a CSV (Archivo → Guardar como → CSV UTF-8 delimitado por punto y coma) o podemos agregar soporte XLSX.';
    case 'ods':
      return 'El archivo parece ser una planilla de LibreOffice (.ods). Guardala como CSV y volvé a intentar.';
    case 'pdf':
      return 'Los PDF no se pueden importar. Necesitás una planilla en formato CSV.';
    case 'json':
      return 'Para restaurar un respaldo JSON usá Configuración → Respaldo y restauración.';
    default:
      return 'El archivo no parece ser un CSV. Elegí un archivo con extensión .csv.';
  }
}
