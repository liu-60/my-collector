import { Buffer } from "node:buffer";

const legacyMojibakePattern = /(?:[\u00c2-\u00f4][\u0080-\u00bf])+/;

export function hasLegacyMojibake(value: string): boolean {
  return value.includes("\uFFFD") || legacyMojibakePattern.test(value);
}

export function normalizeLegacyMojibake(value: string): string {
  if (!hasLegacyMojibake(value)) return value;

  let normalized = value;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const decoded = Buffer.from(normalized, "latin1").toString("utf8");
    if (decoded.includes("\uFFFD") || decoded === normalized) return normalized;
    normalized = decoded;
    if (!hasLegacyMojibake(normalized)) return normalized;
  }
  return normalized;
}
