import { Suspense, lazy } from 'react';
import { useCopilot } from '@/context/CopilotContext';
import { useTour } from '@/context/TourContext';

/**
 * Anfitriones perezosos.
 *
 * El Copiloto y la guía visual son de las piezas más pesadas de la aplicación
 * y la mayoría de las sesiones no las abre nunca. Estos envoltorios leen el
 * estado desde el contexto y sólo entonces piden el código: hasta que el
 * usuario no toca el botón, ese chunk no se descarga.
 *
 * El `fallback` es `null` a propósito: no hay nada que mostrar mientras carga
 * un panel que todavía no se abrió, y un spinner ahí sería ruido.
 */

const CopilotPanel = lazy(() =>
  import('@/components/copilot/CopilotPanel').then((m) => ({ default: m.CopilotPanel })),
);

const TourOverlay = lazy(() =>
  import('@/components/tour/TourOverlay').then((m) => ({ default: m.TourOverlay })),
);

export function CopilotPanelHost() {
  const { open } = useCopilot();
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <CopilotPanel />
    </Suspense>
  );
}

export function TourOverlayHost() {
  const { lesson, singleSpotlight } = useTour();
  if (!lesson && !singleSpotlight) return null;
  return (
    <Suspense fallback={null}>
      <TourOverlay />
    </Suspense>
  );
}
