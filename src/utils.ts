/**
 * Parse a human-readable TTL string into milliseconds.
 *
 * Supported formats:
 *   '30m' — minutes
 *   '24h' — hours
 *   '7d'  — days
 *   '90d' — days
 *   '1w'  — weeks
 *
 * @throws if the format is unrecognized.
 */
export function parseTTL(ttl: string): number {
  const match = ttl.trim().match(/^(\d+(?:\.\d+)?)\s*(m|min|h|hr|d|day|w|wk|s|sec)s?$/i);
  if (!match) {
    throw new Error(
      `Invalid TTL format: "${ttl}". Use formats like '7d', '24h', '30m', '1w', '90s'.`
    );
  }

  const value = parseFloat(match[1]);
  const unit = match[2].toLowerCase();

  const MS_SECOND = 1_000;
  const MS_MINUTE = 60 * MS_SECOND;
  const MS_HOUR = 60 * MS_MINUTE;
  const MS_DAY = 24 * MS_HOUR;
  const MS_WEEK = 7 * MS_DAY;

  switch (unit) {
    case 's':
    case 'sec':
      return Math.floor(value * MS_SECOND);
    case 'm':
    case 'min':
      return Math.floor(value * MS_MINUTE);
    case 'h':
    case 'hr':
      return Math.floor(value * MS_HOUR);
    case 'd':
    case 'day':
      return Math.floor(value * MS_DAY);
    case 'w':
    case 'wk':
      return Math.floor(value * MS_WEEK);
    default:
      throw new Error(`Unknown TTL unit: "${unit}"`);
  }
}

/**
 * Format a duration in ms to a human-readable string.
 *
 * Examples: '2h', '3d', '45m', '10s', '2d 5h'
 */
export function formatAge(ms: number): string {
  if (ms < 0) ms = 0;

  const seconds = Math.floor(ms / 1_000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) {
    const remainingHours = hours % 24;
    return remainingHours > 0 ? `${days}d ${remainingHours}h` : `${days}d`;
  }
  if (hours > 0) {
    const remainingMinutes = minutes % 60;
    return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
  }
  if (minutes > 0) {
    return `${minutes}m`;
  }
  return `${seconds}s`;
}

/**
 * Generate a short random ID.
 */
export function generateId(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < 12; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return id;
}

/**
 * Get current time in ms. Extracted for testability.
 */
export function now(): number {
  return Date.now();
}
