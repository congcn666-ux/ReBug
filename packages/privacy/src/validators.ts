const CN_ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2] as const;
const CN_ID_CHECK_CHARS = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'] as const;

export function isValidCnMobile(value: string): boolean {
  return /^1[3-9]\d{9}$/.test(value);
}

/**
 * Validates an 18-character Mainland China Resident ID card number against GB 11643-1999 checksum.
 */
export function isValidCnIdCard(value: string): boolean {
  if (!/^[1-8]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(value)) {
    return false;
  }
  const year = Number(value.slice(6, 10));
  const month = Number(value.slice(10, 12));
  const day = Number(value.slice(12, 14));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    return false;
  }

  let sum = 0;
  for (let i = 0; i < 17; i++) {
    sum += Number(value[i]) * CN_ID_WEIGHTS[i]!;
  }
  const expected = CN_ID_CHECK_CHARS[sum % 11]!;
  return value[17]!.toUpperCase() === expected;
}

/**
 * Computes the GB 11643-1999 check digit for a 17-digit ID prefix.
 */
export function computeCnIdCheckChar(prefix17: string): string {
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    sum += Number(prefix17[i]) * CN_ID_WEIGHTS[i]!;
  }
  return CN_ID_CHECK_CHARS[sum % 11]!;
}

/**
 * Validates a 13..19 digit bank/payment card number using the Luhn checksum algorithm.
 */
export function isValidBankCardLuhn(value: string): boolean {
  if (!/^\d{13,19}$/.test(value)) return false;
  // Require realistic payment card prefixes (Visa 4, MC 5/2, Amex 3, UnionPay 62, Discover 6)
  if (!/^(?:4|5[1-5]|2[2-7]|3[47]|62|6011|65)/.test(value)) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = value.length - 1; i >= 0; i--) {
    let digit = Number(value[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/**
 * Computes a Luhn check digit for a numeric prefix (without the final check digit).
 */
export function computeLuhnCheckDigit(prefix: string): string {
  let sum = 0;
  let shouldDouble = true;
  for (let i = prefix.length - 1; i >= 0; i--) {
    let digit = Number(prefix[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return String((10 - (sum % 10)) % 10);
}

export function isValidEmail(value: string): boolean {
  return /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value);
}

export function isValidJwt(value: string): boolean {
  return /^eyJ[A-Za-z0-9_-]{6,}\.eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}$/.test(value);
}
