# Informe técnico — Entrega 2: Inventario por lotes (Fase 6)

**Rama:** `feat/import-export-pro` · commit `fafffc1` (el segundo, sobre `57af3d3`)
**Decisión de arquitectura tomada:** híbrido gradual
**Estado:** build limpio, 87 tests verdes, verificado en navegador a 320/375/414 px sin scroll horizontal ni errores de consola.

---

## 1. El modelo de datos elegido

### La decisión y por qué

El punto 6.18 pedía una sola fuente de verdad. Elegiste **híbrido gradual**, y así quedó implementado:

```
Producto SIN lotes  →  product.stock manda. Nada cambia para él.
Producto CON lotes  →  manda suma(lote.availableQuantity), y product.stock
                       se recalcula desde ahí en cada operación.
```

`product.stock` sigue existiendo y persistiéndose, pero en los productos con lotes **nunca se escribe a mano**: es siempre el resultado de `batchStockOf()`. Eso da una sola fuente de verdad donde importa, sin obligar a migrar nada ni a reescribir los caminos de los productos que no usan lotes.

Para que esa regla no se rompa por descuido hay una función que la vigila: `findStockMismatches()` compara producto contra lotes y Configuración muestra el resultado. Si algún día aparece un descuadre, es un bug de código, no algo que el usuario tenga que arreglar a mano — y la pantalla lo dice con esas palabras.

### El tipo `Batch`

```ts
interface Batch extends BaseEntity {
  productId: string;
  code: string;                  // correlativo por producto: #001, #002…
  initialQuantity: number;       // con cuánto entró. No cambia nunca.
  availableQuantity: number;     // lo que queda. Es lo que se descuenta.
  unitCost: number;              // costo de ESTA tanda
  receivedAt: string;            // ISO. Es la que ordena FIFO/LIFO.
  expiresAt?: string;            // opcional: hay productos que no vencen
  supplierBatchNumber?: string;  // el que trae impreso el proveedor
  purchaseReference?: string;    // factura, guía, pedido
  supplierId: string | null;
  isInitial?: boolean;           // true si nació de la migración
}
```

Adapté los nombres a los que ya usa el proyecto (`Product`, `StockMovement` en inglés, campos en camelCase) en vez de copiar los del enunciado.

### `StockMovement` extendido, no duplicado

No creé un modelo de movimientos nuevo. Extendí el que ya existía:

```ts
batchLines?: MovementBatchLine[];  // { batchId, batchCode, quantity, unitCost }
totalCost?: number;                // costo real de la mercadería movida
```

Los dos son opcionales, así que **los movimientos históricos sin lote siguen siendo válidos** y el Historial los muestra igual que antes.

Una salida que toca varios lotes genera **un solo movimiento** con el desglose adentro, no uno por lote. Así una venta sigue siendo una línea en el historial (que es como la piensa el usuario) y el detalle por lote queda disponible para la parte financiera.

### Esquema v1 → v2

`SCHEMA_VERSION` pasó de 1 a 2. La migración es **puramente aditiva**: una clave nueva, `gps:batches`. Un espacio guardado con v1 no la tiene, se lee como lista vacía y todo sigue funcionando. Nadie pierde datos por abrir la versión nueva, y no hace falta ningún script de migración al arrancar.

---

## 2. Lógica FIFO / LIFO

Todo vive en `src/services/batchService.ts`, en funciones **puras**: no tocan el store ni el almacenamiento, calculan y devuelven. Quien aplica es `StoreContext`.

### El orden

```ts
sortForConsumption(batches, method)
```

FIFO ordena por `receivedAt` ascendente, LIFO descendente. Cuando dos lotes entraron el mismo día desempata por correlativo, para que el resultado sea siempre el mismo y no dependa del orden en que estén en la lista.

### Planificar antes de aplicar

Ésta es la pieza que responde al punto 6.16 (atomicidad):

```ts
planConsumption(batches, productId, cantidad, method) → {
  lines,       // de qué lote sale cada parte
  totalCost,   // costo real
  shortfall,   // lo que no se pudo cubrir
  available, requested, ok
}
```

Se calcula la operación **completa** antes de escribir nada. Si falta stock, `ok` es `false`, `lines` viene vacío y el llamador no aplica nada. **Nunca puede quedar "lote A descontado, lote B sin descontar"**, porque la escritura es un solo `applyConsumption()` que recibe un plan ya validado y devuelve una lista nueva de lotes.

### Los números del enunciado, verificados

Con lote A (10 × $1.000, más viejo) y lote B (10 × $1.200, más nuevo), vendiendo 12:

| Método | Consume | Queda | Costo |
|---|---|---|---|
| FIFO | 10 de A + 2 de B | A=0, B=8 | **$12.400** |
| LIFO | 10 de B + 2 de A | B=0, A=8 | **$14.000** |

Los dos coinciden exactamente con lo que pediste, y están verificados por tests **y** en el navegador real.

### Costo de salida y utilidad

Cada salida deja registrado `cantidad · costo unitario · costo total · lote origen`. `grossProfitFrom(lines, precioVenta)` devuelve ingreso, costo real de la mercadería, utilidad y margen. Es el puente directo a la Fase 4: cuando exista el módulo de ventas, la venta trae su `batchLines` y el costo de mercadería vendida sale de ahí, sin estimar nada.

---

## 3. Migración segura

Es **opt-in**, desde Configuración → Inventario por lotes.

```
previewMigration()  → cuántos productos, cuántas unidades, cuántos sin costo
       ↓
confirmación con el detalle + recordatorio de bajar un respaldo
       ↓
buildInitialBatches()  → un lote "#001" con el stock y el costo actuales
       ↓
findStockMismatches()  → ¿el total coincide?
       ↓
   sí → se aplica        no → NO se aplica NADA y se muestra el error
```

El lote inicial lleva la fecha de la migración, no una fecha de recepción inventada: es lo único que sabemos con certeza, y mentir ahí ensuciaría el FIFO.

Verificado en el navegador: con "Fideos sin lotes" (35 unidades, costo 400), después de migrar el stock quedó en 35 y apareció un lote `#001:35@400`. Los productos que ya tenían lotes se saltean.

También hay una migración implícita más chica: si creás el primer lote de un producto que ya tenía stock, ese stock previo se conserva automáticamente como lote inicial. No desaparece por activar lotes.

---

## 4. El lector de código de barras

Tres caminos, todos desde el buscador global:

1. **Código del producto** (`7801111111111`) → encuentra el producto y muestra debajo el **lote sugerido** según FIFO/LIFO, con disponible, costo y estado de vencimiento.
2. **Etiqueta interna de lote** (`LOT-20260911-001`) → resuelve el lote y abre directamente su producto, mostrando **ese** lote y no el sugerido.
3. **Número de lote del proveedor** → si lo cargaste, también matchea.

El formato de la etiqueta interna es `LOT-AAAAMMDD-NNN`, generado desde la fecha de recepción y el correlativo. `looksLikeBatchLabel()` lo distingue de un código de barras normal, así que no hay ambigüedad.

Verificado en el navegador con los dos casos. Salida real del escaneo de `LOT-20260911-001`:

```
Arroz 1 kg · $2.000 · Stock 20 · 7801111111111
⚠ Por vencer  Lote #001 · 10 disp. · $1.000 c/u · Vence en 3 días
```

Y con el código del producto, la misma línea dice `Lote sugerido #001 (FIFO)`.

---

## 5. Vencimientos y alertas

- `expiresAt` es **opcional**. Un producto sin vencimiento no genera ninguna alerta y se muestra como "Sin vencimiento".
- El período de aviso es configurable (`expiryAlertDays`, por defecto 7).
- Estados: `⛔ Vencido`, `⚠ Por vencer`, `✓ Vigente`, `– Sin vencimiento`, `∅ Agotado`. **Siempre icono + texto**, nunca sólo color.
- Un lote agotado no alerta aunque esté vencido: no hay nada que tirar.
- En Stock aparece una tarjeta "Lotes por vencimiento" con los 12 más urgentes; al tocar cada uno se abre la ficha del producto.

---

## 6. Seguridad del stock

- **Nunca stock negativo.** Si pedís 20 y hay 12: `Stock insuficiente. Disponible: 12. Solicitado: 20.` y no se ejecuta nada, ni parcialmente.
- El error viene del **store**, no de una validación de pantalla: aunque alguien llame a `registerMovement()` desde otro lado (el Copilot, por ejemplo), la protección actúa igual.
- Verificado en el navegador: tras un intento de vender 25 sobre 20, los productos, los lotes y el historial quedaron **exactamente** como estaban (0 movimientos registrados).
- Tope de 1.000.000 por lote y redondeo a 3 decimales, para que sumar 0.1 + 0.2 no deje 0.30000000000000004.

---

## 7. Devoluciones

La arquitectura quedó lista, sin inventar un módulo de ventas que todavía no existe:

- Si se conoce el lote original, la mercadería vuelve a **ese** lote y recupera **su** costo. Es lo que hace que la utilidad quede bien calculada.
- Si no se conoce, se crea un lote de devolución con el costo actual del producto, en vez de inventar un costo que nunca existió.

---

## 8. Archivos

### Nuevos (4)

| Archivo | Propósito |
|---|---|
| `src/services/batchService.ts` | Toda la lógica de lotes, en funciones puras: FIFO/LIFO, plan de consumo, vencimientos, migración, integridad, utilidad bruta, etiquetas. |
| `src/components/batches/ProductBatches.tsx` | Sección de lotes de un producto, en tarjetas. Incluye `BatchStatusBadge`, reutilizado en Stock y en el buscador. |
| `src/components/batches/BatchFormModal.tsx` | Alta y edición de un lote: cantidad, costo, recepción, vencimiento, número del proveedor, referencia. |
| `src/services/__tests__/batchService.test.ts` | 31 tests: los 8 casos obligatorios más integridad, ingresos, devoluciones, utilidad y decimales. |

### Modificados (14)

| Archivo | Qué cambió | Por qué |
|---|---|---|
| `src/types/index.ts` | `Batch`, `BatchMethod`, `BatchStatus`, `MovementBatchLine`; `StockMovement` con `batchLines`/`totalCost`; `Settings` con `batchMethod`/`expiryAlertDays`; `DatabaseSnapshot` con `batches`; nuevos `ActivityKind` de lotes. | El modelo. Todo lo agregado es opcional o tiene default. |
| `src/storage/adapter.ts` | Clave `gps:batches`; `SCHEMA_VERSION` 1 → 2 con la nota de migración. | Persistencia aditiva. |
| `src/storage/dataSource.ts` | `saveBatches()`, lectura con `?? []`. | Un espacio v1 se lee sin lotes y sigue andando. |
| `src/context/StoreContext.tsx` | `registerMovement()` reescrito con el camino de lotes (planificar → aplicar); `createBatch`, `updateBatch`, `deleteBatch`, `migrateToBatches`; devuelve `MovementResult` en vez de `void`. | Es el único lugar que escribe. La atomicidad vive acá. |
| `src/services/backupService.ts` | Valida y sanea lotes del respaldo; avisa si no cuadran con el stock; la fusión lleva los lotes del producto que "gana" y nunca los suma de los dos lados. | Un respaldo con lotes tiene que poder restaurarse y fusionarse sin duplicar stock. |
| `src/components/products/ProductDetailModal.tsx` | Sección de lotes; el stock aclara que sale de la suma. | Punto 6.10. |
| `src/components/stock/StockMovementModal.tsx` | Panel de lotes: sugerido, desglose y costo real; el error de stock insuficiente viene del store. | Puntos 6.5 y 6.15. |
| `src/components/GlobalSearch.tsx` | Lote sugerido en cada resultado; escaneo de etiqueta interna y de número del proveedor. | Puntos 6.12 a 6.14. |
| `src/pages/StockPage.tsx` | Tarjeta de lotes vencidos y por vencer. | Punto 6.9. |
| `src/pages/SettingsPage.tsx` | FIFO/LIFO, días de aviso, estado, descuadres y migración. | Puntos 6.11 y 6.20. |
| `src/components/ui/Card.tsx` | `min-w-0` en la tarjeta y `shrink-0` en la acción del encabezado. | **Bug encontrado**, ver abajo. |
| `src/data/defaults.ts` | `batchMethod: 'FIFO'`, `expiryAlertDays: 7`. | FIFO por defecto: es el comportamiento natural y no genera regresión. |
| `src/data/demoData.ts` | Lotes de demostración generados desde el stock real de cada producto. | La demo muestra la función, y por construcción no puede quedar descuadrada. |
| `src/services/__tests__/backupService.test.ts` | Snapshot de prueba con `batches`. | — |

---

## 9. Pruebas

### Automáticas — 87 tests, todos verdes

```
✓ batchService.test.ts    (31 tests)
✓ csvService.test.ts      (29 tests)
✓ importPlanner.test.ts   (17 tests)
✓ backupService.test.ts   (10 tests)
```

Los 8 casos obligatorios:

| Caso | Resultado |
|---|---|
| 1 — Un lote: 10 − 3 | queda 7 ✅ |
| 2 — FIFO, venta 12 | A=0, B=8, costo **$12.400** ✅ |
| 3 — LIFO, venta 12 | B=0, A=8, costo **$14.000** ✅ |
| 4 — Vencimiento | vencido / por vencer / vigente, con período configurable ✅ |
| 5 — Stock insuficiente | operación impedida, nada modificado ✅ |
| 6 — Producto sin lotes | sigue funcionando, no pierde stock, migra conservando las unidades ✅ |
| 7 — Código de barras | lote sugerido correcto por método; etiqueta `LOT-` resuelta ✅ |
| 8 — Múltiples lotes | orden y costo correctos en FIFO y LIFO, con desempate estable ✅ |

### En navegador real (Chromium, app compilada)

Todo esto lo hice de verdad, no en teoría:

- **FIFO, venta de 12 sobre 10+10** → `venta 12 · 20→8 · costo=12400 · lotes=#001x10+#002x2`, lotes `#001:0@1000`, `#002:8@1200`.
- **LIFO, misma venta** → `costo=14000 · lotes=#002x10+#001x2`, lotes `#001:8@1000`, `#002:0@1200`.
- **Stock insuficiente (25 sobre 20)** → mensaje correcto y **cero** cambios: productos, lotes y movimientos idénticos.
- **Alertas** → `⛔ Vencido · Venció hace 1 día` y `⚠ Por vencer · Vence en 3 días`, con producto, lote y unidades.
- **Migración** → confirmación con el detalle; después, `Fideos sin lotes` sigue en 35 y aparece `#001:35@400`.
- **Escaneo** → etiqueta `LOT-20260911-001` abre su lote; código de producto muestra el lote sugerido.
- **Responsive 320 / 375 / 414 px** → sin scroll horizontal en ninguna pantalla, incluida la ficha con lotes.
- **Errores de consola: ninguno**, en todo el recorrido.

### Regresión sobre la Entrega 1

Volví a correr el recorrido completo de CSV después de todos estos cambios: import con "Sumar stock" (10 + 20 = 30), export con BOM y `;`, detección de `.xlsx`, fusión de respaldos. Todo sigue igual, sin errores.

---

## 10. Un bug que encontré de paso

Durante la verificación a 320 px apareció **scroll horizontal en el panel** (356 px de ancho en una pantalla de 320).

No lo había detectado en la Entrega 1 porque la auditoría anterior corrió con el catálogo vacío: sin datos, la tarjeta que lo causaba no se renderizaba.

**Causa:** el componente `Card` no podía encogerse. Dentro de una grilla, el ancho mínimo intrínseco del contenido de la tarjeta "Actividad reciente" (340 px, por títulos con `truncate`, que implica `white-space: nowrap`) estiraba la columna, y como en móvil todas las tarjetas comparten la misma columna, arrastraba a las demás.

**Corrección:** `min-w-0` en `Card` y `shrink-0` en la acción del encabezado. Es un arreglo de una línea que cubre esta clase de bug en toda la aplicación, no sólo en el panel.

Verificado después: `scrollWidth` = 320 y cero elementos fuera de pantalla.

---

## 11. Qué queda preparado para la Fase 4

```
VENTA  →  batchLines[]  →  costo real de mercadería  →  utilidad bruta  →  caja
```

- `grossProfitFrom(lines, precioVenta)` ya existe y está testeado: da ingreso, costo, utilidad y margen.
- Cada movimiento ya guarda `totalCost` y el desglose por lote. Cuando exista el módulo de ventas, el costo de mercadería vendida no hay que estimarlo: está registrado.
- El patrón **plan → confirmar → aplicar** es el mismo que va a necesitar una venta que toca stock, caja e ingreso a la vez.
- `batchInventoryValueOf()` da el dinero inmovilizado en stock **a costo real por lote**, que es una de las preguntas que querés que responda el Copilot.
- Los movimientos con `batchLines` permiten responder "¿cuánto gané realmente esta semana?" recorriendo el historial, sin modelo nuevo.

---

## 12. Limitaciones que siguen abiertas

Honesto, sin maquillar:

1. **No probé en Excel real ni en un celular real.** Sigue pendiente de la Entrega 1 y ahora también aplica a esto: el APK de Capacitor no lo puedo compilar acá.
2. **`updateProduct` todavía puede escribir `stock` directo** en un producto con lotes si alguien edita el producto desde el formulario. El campo debería quedar en sólo lectura para esos productos. Hoy `findStockMismatches()` lo detectaría y Configuración lo mostraría, pero es un agujero que conviene cerrar. **Es lo primero que arreglaría en la próxima vuelta.**
3. **La devolución desde la interfaz no permite elegir el lote original todavía.** La lógica está y testeada (`planReturn` con `originalBatchId`), pero el modal de movimiento no expone el selector: una devolución hoy crea un lote de devolución al costo actual.
4. **El ingreso rápido desde "Agregar stock" usa el costo actual del producto.** Para cargar un costo o un vencimiento distintos hay que usar "Ingresar lote" desde la ficha. Está explicado en pantalla, pero es un paso extra.
5. **No hay vista global de lotes** (una pantalla que los liste todos, filtrable). Hoy se ven por producto y por la alerta de vencimientos.
6. **El bundle sigue creciendo**: ~509 kB antes de esta entrega, y esto suma. Sigue en un solo chunk. `React.lazy` en los modales sería la próxima mejora.
7. **Sin ESLint**, como en la entrega anterior.
8. **La Fase 4 no está implementada**, sólo preparada.
