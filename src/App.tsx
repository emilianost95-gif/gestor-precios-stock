import { lazy } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { StoreProvider, useStore } from '@/context/StoreContext';
import { ToastProvider } from '@/context/ToastContext';
import { ConfirmProvider } from '@/context/ConfirmContext';
import { ProductActionsProvider } from '@/context/ProductActionsContext';
import { CopilotProvider } from '@/context/CopilotContext';
import { TourProvider } from '@/context/TourContext';
import { AppLayout } from '@/layouts/AppLayout';

/*
 * Una pantalla por chunk.
 *
 * La aplicación se usa sobre todo desde el celular, muchas veces con datos
 * móviles: al entrar sólo se descarga el armazón y el panel, no las siete
 * pantallas restantes con sus modales de importación, lotes y respaldos.
 * El `Suspense` que cubre la transición vive en `AppLayout`.
 */
const DashboardPage = lazy(() =>
  import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const ProductsPage = lazy(() =>
  import('@/pages/ProductsPage').then((m) => ({ default: m.ProductsPage })),
);
const StockPage = lazy(() => import('@/pages/StockPage').then((m) => ({ default: m.StockPage })));
const FinancePage = lazy(() =>
  import('@/pages/FinancePage').then((m) => ({ default: m.FinancePage })),
);
const CategoriesPage = lazy(() =>
  import('@/pages/CategoriesPage').then((m) => ({ default: m.CategoriesPage })),
);
const SuppliersPage = lazy(() =>
  import('@/pages/SuppliersPage').then((m) => ({ default: m.SuppliersPage })),
);
const HistoryPage = lazy(() =>
  import('@/pages/HistoryPage').then((m) => ({ default: m.HistoryPage })),
);
const SettingsPage = lazy(() =>
  import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const NotFoundPage = lazy(() =>
  import('@/pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);
import { useApplyTheme } from '@/hooks/useTheme';
import { useNativeShell } from '@/native';

/** Aplica el tema guardado. Vive dentro del StoreProvider a propósito. */
function ThemeGate({ children }: { children: React.ReactNode }) {
  const { settings } = useStore();
  useApplyTheme(settings.theme);
  return <>{children}</>;
}

/**
 * Conecta la app con Android (botón atrás, barra de estado, splash).
 * En el navegador no hace nada, por eso puede estar siempre montado.
 * Vive dentro del router porque necesita saber en qué pantalla estamos.
 */
function NativeShell() {
  useNativeShell();
  return null;
}

export default function App() {
  return (
    <StoreProvider>
      <ThemeGate>
        <ToastProvider>
          <ConfirmProvider>
            <HashRouter>
              <ProductActionsProvider>
                <TourProvider>
                  <CopilotProvider>
                    <NativeShell />
                    <Routes>
                      <Route element={<AppLayout />}>
                        <Route index element={<DashboardPage />} />
                        <Route path="productos" element={<ProductsPage />} />
                        <Route path="stock" element={<StockPage />} />
                        <Route path="finanzas" element={<FinancePage />} />
                        <Route path="categorias" element={<CategoriesPage />} />
                        <Route path="proveedores" element={<SuppliersPage />} />
                        <Route path="historial" element={<HistoryPage />} />
                        <Route path="configuracion" element={<SettingsPage />} />
                        <Route path="404" element={<NotFoundPage />} />
                        <Route path="*" element={<Navigate to="/404" replace />} />
                      </Route>
                    </Routes>
                  </CopilotProvider>
                </TourProvider>
              </ProductActionsProvider>
            </HashRouter>
          </ConfirmProvider>
        </ToastProvider>
      </ThemeGate>
    </StoreProvider>
  );
}
