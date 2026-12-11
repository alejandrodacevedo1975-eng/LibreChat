/** Utilidades de formato del panel admin (puras, sin React). */
const usd = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 });
const cop = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const int = new Intl.NumberFormat('es-CO');

export function formatUsd(microUsd: number | null | undefined): string {
  return microUsd == null ? 'Sin dato' : usd.format(microUsd / 1000000);
}

export function formatCop(value: number | null | undefined): string {
  return value == null ? 'Sin tasa COP' : cop.format(value);
}

export function copFromMicro(microUsd: number | null | undefined, copPerUsd: number | null): string {
  if (microUsd == null || copPerUsd == null) return 'Sin tasa COP';
  return cop.format(Math.round((microUsd * copPerUsd) / 1000000));
}

export function formatInt(value: number | null | undefined): string {
  return value == null ? 'Sin dato' : int.format(value);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return 'Sin dato';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? 'Sin dato' : date.toLocaleString('es-CO', { timeZone: 'America/Bogota' });
}

/** USD con decimales (texto del formulario) a micro-USD entero; null si es inválido. */
export function usdToMicro(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,6})?$/.test(normalized)) return null;
  const value = Math.round(Number(normalized) * 1000000);
  return Number.isSafeInteger(value) ? value : null;
}

export function microToUsdText(microUsd: number): string {
  return String(microUsd / 1000000);
}

export function shortId(id: string | undefined): string {
  return id ? '…' + id.slice(-6) : 'Sin dato';
}

export function errorText(error: unknown): string {
  const response = (error as { response?: { status?: number; data?: { message?: string } } } | null)?.response;
  if (response?.data?.message) return response.data.message;
  if (response?.status === 404) return 'El panel administrativo no está habilitado en este servidor (HIGHLANDER_ADMIN_PANEL).';
  if (response?.status === 403) return 'No tienes permiso para esta acción.';
  return 'No se pudo completar la solicitud. Inténtalo de nuevo.';
}
