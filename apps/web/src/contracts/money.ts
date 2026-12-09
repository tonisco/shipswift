const CURRENCY_MINOR_DIGITS: Readonly<Record<string, number>> = {
  BHD: 3,
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  IQD: 3,
  ISK: 0,
  JOD: 3,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  PYG: 0,
  RWF: 0,
  TND: 3,
  UGX: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
}

export function getCurrencyMinorDigits(currency: string): number {
  return CURRENCY_MINOR_DIGITS[currency.trim().toUpperCase()] ?? 2
}

export function getCurrencyMajorStep(currency: string): string {
  const digits = getCurrencyMinorDigits(currency)
  if (digits === 0) return "1"
  return `0.${"0".repeat(digits - 1)}1`
}

export function formatMinorAmount(currency: string, minor: number): string {
  const code = currency.trim().toUpperCase() || "USD"
  const digits = getCurrencyMinorDigits(code)
  const factor = 10 ** digits
  const sign = minor < 0 ? "-" : ""
  return `${sign}${code} ${(Math.abs(minor) / factor).toFixed(digits)}`
}

export function minorToMajorInput(currency: string, minor: number): string {
  const digits = getCurrencyMinorDigits(currency)
  const factor = 10 ** digits
  return (minor / factor).toFixed(digits)
}

export function parseMajorInputToMinor(raw: string, currency: string): number {
  const num = Number(raw)
  if (!Number.isFinite(num) || num < 0) return NaN
  const factor = 10 ** getCurrencyMinorDigits(currency)
  return Math.round(num * factor)
}
