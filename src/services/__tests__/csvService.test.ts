import { describe, expect, it } from 'vitest';
import type { Category, Product, Supplier } from '@/types';
import {
  CSV_BOM,
  CSV_DELIMITER,
  CSV_HEADERS,
  analyzeCsv,
  autoDetectMapping,
  csvTemplate,
  detectDelimiter,
  detectUnsupportedFile,
  errorsToCSV,
  escapeCsvValue,
  mapAndValidateRows,
  missingRequiredFields,
  parseProductsCSV,
  productsToCSV,
  serializeCsvNumber,
} from '../csvService';

const now = '2026-09-12T12:00:00.000Z';

function product(over: Partial<Product> = {}): Product {
  return {
    id: 'p1',
    name: 'Arroz 1 kg',
    barcode: '7801234567890',
    categoryId: 'cat1',
    supplierId: 'sup1',
    purchasePrice: 1000,
    salePrice: 1450,
    stock: 20,
    minStock: 5,
    unit: 'unidad',
    description: '',
    createdAt: now,
    updatedAt: now,
    ...over,
  };
}

const categories: Category[] = [
  { id: 'cat1', name: 'Almacén', color: '#000', createdAt: now, updatedAt: now },
];
const suppliers: Supplier[] = [{ id: 'sup1', name: 'Distribuidora Ñandú', createdAt: now, updatedAt: now }];

describe('escapeCsvValue', () => {
  it('deja los valores simples tal cual', () => {
    expect(escapeCsvValue('Arroz')).toBe('Arroz');
    expect(escapeCsvValue(1450)).toBe('1450');
    expect(escapeCsvValue(undefined)).toBe('');
    expect(escapeCsvValue(null)).toBe('');
  });

  it('entrecomilla cuando aparece el delimitador', () => {
    expect(escapeCsvValue('Pack 2; oferta', ';')).toBe('"Pack 2; oferta"');
    // Con `;` como delimitador una coma NO necesita comillas.
    expect(escapeCsvValue('1,5 litros', ';')).toBe('1,5 litros');
    expect(escapeCsvValue('1,5 litros', ',')).toBe('"1,5 litros"');
  });

  it('duplica las comillas internas', () => {
    expect(escapeCsvValue('Bebida "Cola"')).toBe('"Bebida ""Cola"""');
  });

  it('entrecomilla los saltos de línea y los espacios de los bordes', () => {
    expect(escapeCsvValue('linea1\nlinea2')).toBe('"linea1\nlinea2"');
    expect(escapeCsvValue('  con espacios  ')).toBe('"  con espacios  "');
  });
});

describe('serializeCsvNumber', () => {
  it('escribe los enteros sin separadores de miles', () => {
    expect(serializeCsvNumber(1450000, ';')).toBe('1450000');
  });

  it('usa coma decimal con `;` y punto con `,`', () => {
    expect(serializeCsvNumber(1.5, ';')).toBe('1,5');
    expect(serializeCsvNumber(1.5, ',')).toBe('1.5');
  });
});

describe('exportación', () => {
  const csv = productsToCSV([product()], categories, suppliers);

  it('usa punto y coma como separador principal', () => {
    expect(csv.split('\r\n')[0].startsWith(CSV_HEADERS.join(';'))).toBe(true);
    expect(csv).toContain(';');
  });

  it('conserva los acentos y la ñ', () => {
    expect(csv).toContain('Almacén');
    expect(csv).toContain('Distribuidora Ñandú');
  });

  it('agrega las columnas informativas de fecha en ISO', () => {
    expect(csv.split('\r\n')[0]).toContain('creado;actualizado');
    expect(csv).toContain(now);
  });

  it('escapa productos con punto y coma, comas, comillas y saltos de línea', () => {
    const raro = product({
      name: 'Pack 2; combo',
      description: 'Trae 1,5 L\ny un "regalo"',
    });
    const out = productsToCSV([raro], categories, suppliers);
    expect(out).toContain('"Pack 2; combo"');
    expect(out).toContain('"Trae 1,5 L\ny un ""regalo"""');
  });
});

describe('plantilla', () => {
  it('tiene exactamente los encabezados importables y se puede parsear', () => {
    const tpl = csvTemplate();
    expect(tpl.split('\r\n')[0]).toBe(CSV_HEADERS.join(';'));
    const result = parseProductsCSV(tpl);
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].name).toBe('Bebida Cola 1.5 L');
  });
});

describe('detección de separador', () => {
  it('elige `;` cuando manda el punto y coma', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
  });

  it('elige `,` cuando manda la coma', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
  });

  it('no se confunde con comas dentro de comillas', () => {
    expect(detectDelimiter('nombre;precio\n"Bebida 1,5 L";1200\n"Otra, cosa";900')).toBe(';');
  });
});

describe('lectura', () => {
  it('quita el BOM y lo reporta', () => {
    const analysis = analyzeCsv(`${CSV_BOM}nombre;precio_venta\nArroz;1200`);
    expect(analysis.hadBOM).toBe(true);
    expect(analysis.headers).toEqual(['nombre', 'precio_venta']);
    expect(analysis.rows).toEqual([['Arroz', '1200']]);
  });

  it('soporta saltos de línea dentro de un campo entrecomillado', () => {
    const analysis = analyzeCsv('nombre;descripcion\n"Arroz";"linea1\nlinea2"');
    expect(analysis.rows).toHaveLength(1);
    expect(analysis.rows[0][1]).toBe('linea1\nlinea2');
  });

  it('descarta las filas vacías que agrega Excel al final', () => {
    const analysis = analyzeCsv('nombre;precio_venta\nArroz;1200\n;;\n\n');
    expect(analysis.rows).toHaveLength(1);
  });

  it('avisa cuando el archivo está vacío', () => {
    expect(analyzeCsv('   ').fatal).toBeTruthy();
  });
});

describe('mapeo automático', () => {
  it('reconoce encabezados alternativos', () => {
    const analysis = analyzeCsv('producto;precio_venta;costo_compra;existencias;codigo\nArroz;1200;900;10;123456');
    const mapping = autoDetectMapping(analysis.headers);
    expect(missingRequiredFields(mapping)).toEqual([]);
    expect(mapping.nombre).toBe(0);
    expect(mapping.precio_venta).toBe(1);
    expect(mapping.precio_compra).toBe(2);
    expect(mapping.stock).toBe(3);
    expect(mapping.codigo_barras).toBe(4);
  });

  it('reporta las columnas obligatorias que faltan en vez de fallar', () => {
    const result = parseProductsCSV('columna_rara;otra\n1;2');
    expect(result.rows).toHaveLength(0);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0].message).toContain('nombre');
  });
});

describe('validación de filas', () => {
  const parse = (csv: string) => {
    const analysis = analyzeCsv(csv);
    return mapAndValidateRows(analysis, autoDetectMapping(analysis.headers));
  };

  it('rechaza un precio no numérico con campo, valor y sugerencia', () => {
    const { rows, errors } = parse('nombre;precio_venta\nArroz;ABC');
    expect(rows).toHaveLength(0);
    expect(errors[0]).toMatchObject({
      line: 2,
      name: 'Arroz',
      field: 'precio_venta',
      value: 'ABC',
    });
    expect(errors[0].message).toContain('numérico');
    expect(errors[0].suggestion).toContain('1290');
  });

  it('distingue stock vacío de stock cero', () => {
    const { rows } = parse('nombre;precio_venta;stock\nA;100;\nB;100;0');
    expect(rows[0].hasStock).toBe(false);
    expect(rows[1].hasStock).toBe(true);
    expect(rows[1].stock).toBe(0);
  });

  it('entiende precios con separador de miles y con coma decimal', () => {
    const { rows } = parse('nombre;precio_venta;stock\nA;1.450;2,5');
    expect(rows[0].salePrice).toBe(1450);
    expect(rows[0].stock).toBe(2.5);
  });

  it('detecta nombres y códigos repetidos dentro del mismo archivo', () => {
    const { rows, errors } = parse('nombre;precio_venta;codigo_barras\nA;100;111111\nA;200;222222');
    expect(rows).toHaveLength(1);
    expect(errors[0].message).toContain('fila 2');
  });

  it('rechaza stock negativo', () => {
    const { errors } = parse('nombre;precio_venta;stock\nA;100;-3');
    expect(errors[0].field).toBe('stock');
  });
});

describe('round-trip exportar → importar', () => {
  it('devuelve exactamente los mismos datos', () => {
    const originales = [
      product({ id: 'p1', name: 'Arroz Ñ 1 kg', purchasePrice: 1000, salePrice: 1450, stock: 20 }),
      product({
        id: 'p2',
        name: 'Pack 2; combo',
        barcode: '7809999999999',
        description: 'Trae 1,5 L\ny un "regalo"',
        purchasePrice: 1.5,
        salePrice: 2500.75,
        stock: 3.25,
        minStock: 1,
      }),
    ];

    const csv = productsToCSV(originales, categories, suppliers);
    const result = parseProductsCSV(csv);

    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(2);

    originales.forEach((original, i) => {
      const row = result.rows[i];
      expect(row.name).toBe(original.name);
      expect(row.barcode).toBe(original.barcode);
      expect(row.categoryName).toBe('Almacén');
      expect(row.supplierName).toBe('Distribuidora Ñandú');
      expect(row.purchasePrice).toBe(original.purchasePrice);
      expect(row.salePrice).toBe(original.salePrice);
      expect(row.stock).toBe(original.stock);
      expect(row.minStock).toBe(original.minStock);
      expect(row.unit).toBe(original.unit);
      expect(row.description).toBe(original.description ?? '');
    });
  });

  it('también cierra el círculo con el CSV estándar de comas', () => {
    const csv = productsToCSV([product({ name: 'Bebida 1,5 L' })], categories, suppliers, ',');
    const result = parseProductsCSV(csv);
    expect(result.errors).toEqual([]);
    expect(result.rows[0].name).toBe('Bebida 1,5 L');
    expect(result.rows[0].salePrice).toBe(1450);
  });
});

describe('registro de errores', () => {
  it('exporta las columnas pedidas con el separador principal', () => {
    const csv = errorsToCSV([
      {
        line: 27,
        code: '123',
        name: 'Arroz',
        field: 'precio',
        value: 'ABC',
        message: 'El precio debe ser numérico',
        suggestion: 'utiliza un valor como 1290',
      },
    ]);
    const [header, row] = csv.split('\r\n');
    expect(header).toBe(['fila', 'codigo', 'nombre', 'campo', 'valor', 'error', 'sugerencia'].join(CSV_DELIMITER));
    expect(row).toContain('27;123;Arroz;precio;ABC;');
  });
});

describe('archivos que no son CSV', () => {
  const fakeFile = (name: string) => new File(['x'], name);

  it('reconoce Excel y no intenta parsearlo', () => {
    expect(detectUnsupportedFile(fakeFile('catalogo.xlsx'))).toBe('xlsx');
    expect(detectUnsupportedFile(fakeFile('catalogo.csv'))).toBeNull();
    expect(detectUnsupportedFile(fakeFile('respaldo.json'))).toBe('json');
  });
});
