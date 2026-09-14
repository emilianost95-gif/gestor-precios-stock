import { describe, expect, it } from 'vitest';
import { formatMoney, formatNumber, formatPercent, parseMoneyInput } from '../format';

describe('formatMoney', () => {
  it('pone el símbolo delante y no usa decimales en CLP', () => {
    expect(formatMoney(33000, 'CLP')).toBe('$33.000');
    expect(formatMoney(1500.4, 'CLP')).toBe('$1.500');
  });

  it('pone el signo ANTES del símbolo en los montos negativos', () => {
    // Una pérdida se lee "-$1.000", nunca "$-1.000".
    expect(formatMoney(-1000, 'CLP')).toBe('-$1.000');
    expect(formatMoney(-1234.56, 'ARS')).toBe('-$1.234,56');
  });

  it('no le pone signo a lo que redondea a cero', () => {
    expect(formatMoney(-0.4, 'CLP')).toBe('$0');
    expect(formatMoney(-0.004, 'ARS')).toBe('$0,00');
    expect(formatMoney(0, 'CLP')).toBe('$0');
  });

  it('tolera valores no finitos', () => {
    expect(formatMoney(NaN, 'CLP')).toBe('$0');
    expect(formatMoney(Infinity, 'CLP')).toBe('$0');
  });

  it('respeta los decimales de cada moneda', () => {
    expect(formatMoney(1234.5, 'USD')).toBe('US$1,234.50');
    expect(formatMoney(1234.5, 'ARS')).toBe('$1.234,50');
  });
});

describe('formatPercent', () => {
  it('usa coma decimal, como el resto de los números en pantalla', () => {
    expect(formatPercent(48.333)).toBe('48,3%');
    expect(formatPercent(-12.5)).toBe('-12,5%');
  });

  it('no muestra el decimal cuando es cero', () => {
    expect(formatPercent(25)).toBe('25%');
    expect(formatPercent(100)).toBe('100%');
    expect(formatPercent(10)).toBe('10%');
  });

  it('no devuelve "-0%"', () => {
    expect(formatPercent(-0.01)).toBe('0%');
  });

  it('tolera valores no finitos', () => {
    expect(formatPercent(NaN)).toBe('0%');
  });
});

describe('formatNumber', () => {
  it('no agrega decimales a los enteros', () => {
    expect(formatNumber(1500)).toBe('1.500');
    // Un no entero sí lleva los dos decimales: es stock fraccionado (kg, litros).
    expect(formatNumber(12.5)).toBe('12,50');
  });
});

describe('parseMoneyInput', () => {
  it('entiende el punto de miles chileno', () => {
    expect(parseMoneyInput('2.500')).toBe(2500);
    expect(parseMoneyInput('$2.500')).toBe(2500);
  });

  it('entiende la coma decimal', () => {
    expect(parseMoneyInput('1.234,56')).toBe(1234.56);
    expect(parseMoneyInput('12,5')).toBe(12.5);
  });

  it('devuelve NaN con un texto vacío', () => {
    expect(Number.isNaN(parseMoneyInput(''))).toBe(true);
  });
});
