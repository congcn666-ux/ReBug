import { computeCnIdCheckChar, computeLuhnCheckDigit } from './validators.js';

export type PrivacyCategory =
  | 'phone'
  | 'idCard'
  | 'bankCard'
  | 'email'
  | 'jwt'
  | 'token'
  | 'cookie'
  | 'password'
  | 'secret'
  | (string & {});

/**
 * Ephemeral in-memory mapping table that guarantees consistency-preserving pseudonymization
 * within a single export session: identical raw values always map to the exact same synthetic,
 * format-valid replacement across inputs, URLs, headers, JSON bodies, and storage.
 */
export class PseudonymTable {
  private readonly mappings = new Map<string, string>();
  private readonly generatedValues = new Set<string>();
  private readonly counters = new Map<string, number>();

  private nextIndex(category: string): number {
    const next = (this.counters.get(category) ?? 0) + 1;
    this.counters.set(category, next);
    return next;
  }

  hasGenerated(value: string): boolean {
    return this.generatedValues.has(value);
  }

  getOrCreate(
    category: PrivacyCategory,
    rawValue: string,
    customFormatter?: (index: number, raw: string) => string,
  ): string {
    if (this.generatedValues.has(rawValue)) {
      return rawValue;
    }
    const normalizedRaw = category === 'idCard' ? rawValue.toUpperCase() : rawValue;
    const key = `${category}\u0000${normalizedRaw}`;
    const existing = this.mappings.get(key);
    if (existing !== undefined) {
      return existing;
    }

    const index = this.nextIndex(category);
    const replacement = customFormatter
      ? customFormatter(index, rawValue)
      : this.formatBuiltin(category, index, rawValue);
    this.mappings.set(key, replacement);
    this.generatedValues.add(replacement);
    return replacement;
  }

  private formatBuiltin(category: PrivacyCategory, index: number, raw: string): string {
    const pad3 = String(index).padStart(3, '0');
    switch (category) {
      case 'phone': {
        // Synthetic valid 11-digit Mainland China mobile number: 13800000001
        return `138${String(index).padStart(8, '0')}`;
      }
      case 'idCard': {
        // Synthetic valid GB 11643-1999 18-char ID card
        const serial = String(index % 1000).padStart(3, '0');
        const prefix17 = `11010119900101${serial}`;
        return `${prefix17}${computeCnIdCheckChar(prefix17)}`;
      }
      case 'bankCard': {
        // Synthetic valid Luhn 16-digit UnionPay card
        const serial = String(index % 10000).padStart(4, '0');
        const prefix15 = `62220200000${serial}`;
        return `${prefix15}${computeLuhnCheckDigit(prefix15)}`;
      }
      case 'email': {
        return `user_${pad3}@rebug.invalid`;
      }
      case 'jwt': {
        // Structurally valid 3-segment JWT placeholder
        return `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJyZWJ1Z18${pad3}In0.rebug_sig_${pad3}`;
      }
      case 'token': {
        if (/^Bearer\s+/i.test(raw)) {
          return `Bearer rebug_token_${pad3}`;
        }
        if (/^Basic\s+/i.test(raw)) {
          return `Basic cmVidWdf${pad3}`;
        }
        return `rebug_token_${pad3}`;
      }
      case 'cookie': {
        return `rebug_cookie_${pad3}`;
      }
      case 'password': {
        return `rebug_pwd_${pad3}`;
      }
      default: {
        return `rebug_${category}_${pad3}`;
      }
    }
  }
}
