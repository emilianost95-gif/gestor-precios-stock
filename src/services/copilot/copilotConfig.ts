/**
 * Configuración del Copiloto.
 *
 * Vive en su propio módulo, separado del cliente, a propósito: el armazón de
 * la aplicación necesita saber si hay backend configurado desde el arranque,
 * pero NO necesita el motor de análisis ni el registro de herramientas. Si
 * estas dos líneas vivieran en `copilotClient`, importarlas arrastraría todo
 * eso al chunk inicial aunque nadie abriera el asistente.
 */

/**
 * URL del endpoint serverless que habla con el modelo de IA.
 *
 * Se configura como variable de entorno de build (`VITE_COPILOT_API_URL`).
 * Es una URL pública, NO un secreto: la API key del proveedor vive únicamente
 * en el servidor. Si la variable está vacía —como en el despliegue actual de
 * GitHub Pages— el Copilot funciona con el motor de análisis local.
 */
export const COPILOT_API_URL: string = import.meta.env.VITE_COPILOT_API_URL ?? '';

export function isAiBackendConfigured(): boolean {
  return COPILOT_API_URL.trim().length > 0;
}
