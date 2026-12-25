export const ALLOWED_BUILDINGS = [
  'A01',
  'A02',
  'A04',
  'A11',
  'A13',
  'C01',
  'C02',
  'C03',
  'C04',
  'C05',
  'C06',
  'C07',
  'C08',
  'C09',
] as const;

export type AllowedBuilding = (typeof ALLOWED_BUILDINGS)[number];

const ALLOWED_SET = new Set<string>(ALLOWED_BUILDINGS);

function fixOcrDigitConfusions(code: string): string {
  if (code.length < 2) return code;
  const prefix = code[0];
  if (prefix !== 'A' && prefix !== 'C') return code;
  const rest = code
    .slice(1)
    .replace(/[OQ]/g, '0')
    .replace(/[IL|]/g, '1')
    .replace(/S/g, '5');
  return `${prefix}${rest}`;
}

/**
 * Normalizes scanned/user building strings into one of the strict allowed
 * building/corridor codes: A01, A02, A04, A11, A13, and C01-C09.
 * Handles common OCR misreads (e.g. AO2 -> A02, A1l -> A11, C-O4 -> C04).
 * Returns null if the input does not match any allowed code.
 */
export function normalizeBuildingCode(raw: string | undefined | null): AllowedBuilding | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  if (!upper) return null;

  if (ALLOWED_SET.has(upper)) {
    return upper as AllowedBuilding;
  }

  // Strip common prefixes like "BLDG", "BUILDING", "BLOCK", "CORRIDOR", "ZONE", hyphens, spaces
  const compactRaw = upper
    .replace(/\b(BUILDING|BLDG|BLOCK|TOWER|CORRIDOR|CORR|ZONE|SECTOR|UNIT|WING)\b/g, '')
    .replace(/[\s\-_.:#]/g, '');

  const candidates = [compactRaw, fixOcrDigitConfusions(compactRaw)];
  for (const compact of candidates) {
    if (ALLOWED_SET.has(compact)) {
      return compact as AllowedBuilding;
    }

    // Handle single-digit forms like A1 -> A01, A2 -> A02, A4 -> A04, C1 -> C01 .. C9 -> C09
    const singleDigitMatch = compact.match(/^([AC])([1-9])$/);
    if (singleDigitMatch) {
      const padded = `${singleDigitMatch[1]}0${singleDigitMatch[2]}`;
      if (ALLOWED_SET.has(padded)) {
        return padded as AllowedBuilding;
      }
    }
  }

  // Handle "CORRIDOR 1" -> "1" .. "9" if "CORRIDOR" word was in raw string
  if (/CORR(IDOR)?/i.test(upper)) {
    const corrFixed = compactRaw.replace(/[OQ]/g, '0').replace(/[IL|]/g, '1');
    const corrNum = corrFixed.match(/^0?([1-9])$/);
    if (corrNum) {
      const padded = `C0${corrNum[1]}`;
      if (ALLOWED_SET.has(padded)) {
        return padded as AllowedBuilding;
      }
    }
  }

  // Embedded token search inside longer phrases e.g. "A11 Level 2", "Bldg AO4", "Corridor C-O4"
  const embeddedRegex = /\b([AC][\s\-_]?[0-9OILQ]{1,2})\b/g;
  let match: RegExpExecArray | null;
  while ((match = embeddedRegex.exec(upper)) !== null) {
    const rawToken = match[1].replace(/[\s\-_]/g, '');
    const fixedToken = fixOcrDigitConfusions(rawToken);
    if (ALLOWED_SET.has(fixedToken)) {
      return fixedToken as AllowedBuilding;
    }
    const padMatch = fixedToken.match(/^([AC])([1-9])$/);
    if (padMatch) {
      const padded = `${padMatch[1]}0${padMatch[2]}`;
      if (ALLOWED_SET.has(padded)) {
        return padded as AllowedBuilding;
      }
    }
  }

  return null;
}
