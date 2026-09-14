import {
  ClipboardList,
  History,
  LayoutDashboard,
  Package,
  Settings,
  Tags,
  Truck,
  Wallet,
} from 'lucide-react';
import type { ComponentType } from 'react';

export interface NavItem {
  to: string;
  label: string;
  shortLabel: string;
  icon: ComponentType<{ className?: string }>;
  /** Se muestra en la barra inferior del móvil. */
  primary: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Inicio', shortLabel: 'Inicio', icon: LayoutDashboard, primary: true },
  { to: '/productos', label: 'Productos', shortLabel: 'Productos', icon: Package, primary: true },
  { to: '/stock', label: 'Stock y alertas', shortLabel: 'Stock', icon: ClipboardList, primary: true },
  /*
   * Finanzas no es `primary` a propósito: la barra inferior es una grilla de
   * cinco columnas (dos accesos, el botón de agregar, un acceso más y "Más").
   * Un cuarto acceso primario la rompe. Además es una pantalla que se consulta
   * cada tanto, no en cada venta, así que vive bien en "Más secciones" y en la
   * barra lateral del escritorio.
   */
  { to: '/finanzas', label: 'Finanzas', shortLabel: 'Finanzas', icon: Wallet, primary: false },
  { to: '/categorias', label: 'Categorías', shortLabel: 'Categorías', icon: Tags, primary: false },
  { to: '/proveedores', label: 'Proveedores', shortLabel: 'Proveedores', icon: Truck, primary: false },
  { to: '/historial', label: 'Historial', shortLabel: 'Historial', icon: History, primary: false },
  { to: '/configuracion', label: 'Configuración', shortLabel: 'Ajustes', icon: Settings, primary: false },
];
