const ALWAYS_REDACTED_KEYS = new Set([
  'password',
  'currentpassword',
  'newpassword',
  'passwordhash',
  'codehash',
  'tokenhash',
  'refreshtoken',
  'accesstoken',
  'secret',
  'authorization',
  'cookie',
]);

export function sanitizeAuditValue(
  value: unknown,
  options?: { redactAuthCode?: boolean },
): unknown {
  if (value === null || value === undefined) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditValue(item, options));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const lower = key.toLowerCase();
      if (ALWAYS_REDACTED_KEYS.has(lower)) {
        out[key] = '[REDACTED]';
      } else if (options?.redactAuthCode && lower === 'code') {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeAuditValue(entry, options);
      }
    }
    return out;
  }

  return value;
}
