export const REBUG_SCHEMA_VERSION = '1.0.0' as const;

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
}

const SEMVER_REGEX = /^(\d+)\.(\d+)\.(\d+)$/;

export function parseSchemaVersion(version: string): ParsedSemver | null {
  const match = SEMVER_REGEX.exec(version.trim());
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  return { major, minor, patch };
}

/**
 * Checks whether a bundle's schemaVersion is compatible with this protocol reader.
 * Major version must match; minor version must not exceed the supported minor version.
 */
export function isCompatibleSchemaVersion(
  bundleVersion: string,
  supportedVersion: string = REBUG_SCHEMA_VERSION,
): boolean {
  const parsedBundle = parseSchemaVersion(bundleVersion);
  const parsedSupported = parseSchemaVersion(supportedVersion);
  if (!parsedBundle || !parsedSupported) return false;
  if (parsedBundle.major !== parsedSupported.major) return false;
  return parsedBundle.minor <= parsedSupported.minor;
}
