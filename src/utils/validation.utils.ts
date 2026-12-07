const STRICT_DECIMAL_REGEX = /^\d+(?:\.\d+)?$/;
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseStrictDecimal(
  raw: string | null | undefined,
  options?: { min?: number; max?: number; maxDecimals?: number; allowZero?: boolean },
): { valid: true; value: number } | { valid: false; reason: string } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'Value is required' };
  }
  if (!STRICT_DECIMAL_REGEX.test(trimmed)) {
    return { valid: false, reason: 'Enter a valid numeric value' };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    return { valid: false, reason: 'Enter a valid numeric value' };
  }
  if (options?.maxDecimals !== undefined) {
    const parts = trimmed.split('.');
    if (parts.length === 2 && parts[1] && parts[1].length > options.maxDecimals) {
      return {
        valid: false,
        reason: `Must have at most ${options.maxDecimals} decimal place${options.maxDecimals === 1 ? '' : 's'}`,
      };
    }
  }
  if (options?.allowZero === false && value <= 0) {
    return { valid: false, reason: 'Value must be greater than 0' };
  }
  if (options?.min !== undefined && value < options.min) {
    return { valid: false, reason: `Value must be at least ${options.min}` };
  }
  if (options?.max !== undefined && value > options.max) {
    return { valid: false, reason: `Value must not exceed ${options.max}` };
  }
  return { valid: true, value };
}

export function isValidIsoCalendarDate(raw: string | null | undefined): boolean {
  const trimmed = String(raw ?? '').trim();
  const match = trimmed.match(ISO_DATE_REGEX);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

export function isValidPhoneNumber(raw: string | null | undefined): boolean {
  const trimmed = String(raw ?? '').trim();
  return trimmed.length >= 7 && trimmed.length <= 20;
}

export function parseStrictSalaryInput(
  raw: string | null | undefined,
): { valid: true; value: number | null } | { valid: false; reason: string } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { valid: true, value: null };
  }
  // Allow optional leading ₹ and commas as formatting, but reject any letters or multiple dots
  const normalized = trimmed.replace(/^₹\s*/, '').replace(/,/g, '');
  const parsed = parseStrictDecimal(normalized, { min: 0, max: 10000000, maxDecimals: 2 });
  if (!parsed.valid) {
    return { valid: false, reason: 'Enter a valid monthly salary (0 to 10,000,000, up to 2 decimals)' };
  }
  return { valid: true, value: parsed.value };
}
