import type { DailyPoint } from '@/services/financeService';

interface ProfitChartProps {
  data: DailyPoint[];
  money: (value: number) => string;
}

/**
 * Ingreso y utilidad por día.
 *
 * Dos barras finas por día en vez de una apilada: apilar costo sobre utilidad
 * se lee mal cuando la utilidad es negativa, y un día vendido por debajo del
 * costo es justamente el que hay que poder ver de un vistazo. La barra roja
 * hacia abajo dice eso sin leer un número.
 *
 * No se rellenan los días sin movimiento — en un almacén chico eso sería un
 * bosque de ceros. Cada barra es un día en que pasó algo.
 */
export function ProfitChart({ data, money }: ProfitChartProps) {
  if (data.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
        No hubo ventas en este período.
      </p>
    );
  }

  const escala = Math.max(...data.flatMap((d) => [Math.abs(d.revenue), Math.abs(d.profit)]), 1);
  const hayNegativos = data.some((d) => d.profit < 0);
  // Últimos 60 días como máximo: más barras que eso no se distinguen en un celular.
  const puntos = data.slice(-60);

  const alto = (valor: number) => `${Math.max(valor === 0 ? 0 : 3, (Math.abs(valor) / escala) * 100)}%`;
  const etiqueta = (day: string) => {
    const [, mes, dia] = day.split('-');
    return `${dia}/${mes}`;
  };

  return (
    <div className="min-w-0">
      <div
        className="flex items-stretch gap-px overflow-hidden"
        role="img"
        aria-label={`Ingreso y utilidad por día. ${puntos.length} días con ventas.`}
      >
        {puntos.map((p) => (
          <div key={p.day} className="flex min-w-0 flex-1 flex-col items-center">
            {/* Mitad de arriba: ingreso y utilidad positiva. */}
            <div className="flex h-24 w-full items-end justify-center gap-px">
              <div
                title={`${etiqueta(p.day)} · ingreso ${money(p.revenue)}`}
                className="w-1/2 max-w-[10px] rounded-t bg-brand-400 dark:bg-brand-600"
                style={{ height: alto(Math.max(0, p.revenue)) }}
              />
              <div
                title={`${etiqueta(p.day)} · utilidad ${money(p.profit)}`}
                className="w-1/2 max-w-[10px] rounded-t bg-emerald-500"
                style={{ height: alto(Math.max(0, p.profit)) }}
              />
            </div>
            {/* Mitad de abajo: sólo aparece si algún día dio pérdida. */}
            {hayNegativos && (
              <div className="flex h-10 w-full items-start justify-center gap-px border-t border-dashed border-slate-300 dark:border-slate-700">
                <span className="w-1/2 max-w-[10px]" aria-hidden />
                <div
                  title={`${etiqueta(p.day)} · pérdida ${money(p.profit)}`}
                  className="w-1/2 max-w-[10px] rounded-b bg-red-500"
                  style={{ height: alto(Math.min(0, p.profit)) }}
                />
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <span className="truncate">{etiqueta(puntos[0].day)}</span>
        {puntos.length > 1 && (
          <span className="truncate">{etiqueta(puntos[puntos.length - 1].day)}</span>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-brand-400 dark:bg-brand-600" aria-hidden />
          Ingreso
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
          Utilidad
        </span>
        {hayNegativos && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-red-500" aria-hidden />
            Pérdida
          </span>
        )}
      </div>
    </div>
  );
}
