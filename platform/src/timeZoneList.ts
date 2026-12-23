// The install's time zones from CUBEBI_TIME_ZONES: a comma-separated list of zone names, UTC always included.
const MAX_TIME_ZONES = 16;
const MESSAGE = 'invalid CUBEBI_TIME_ZONES';

function invalid(): Error {
  return new Error(MESSAGE);
}

/** An offset written as a zone, such as +02:00 or GMT+02:00. Etc/GMT±n is a zone name, not an offset. */
function isOffset(name: string): boolean {
  return /[+-]\d/.test(name) && !/^Etc\/GMT[+-]\d{1,2}$/.test(name);
}

export function timeZoneList(raw?: string): string[] {
  if (raw === undefined) return ['UTC'];
  if (typeof raw !== 'string') throw invalid();
  const zones = raw.split(',');
  if (zones.length > MAX_TIME_ZONES) throw invalid();
  const seen = new Set<string>();
  for (const zone of zones) {
    if (
      zone === '' ||
      /\s/.test(zone) ||
      !/^[A-Za-z]/.test(zone) ||
      zone.includes(':') ||
      isOffset(zone) ||
      (zone !== 'UTC' && !/^[A-Z][A-Za-z_]*\/[A-Z]/.test(zone))
    ) {
      throw invalid();
    }

    let resolved: string | undefined;
    try {
      resolved = new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
    } catch {
      throw invalid();
    }
    if (!resolved || seen.has(resolved) || (resolved.toLowerCase() === zone.toLowerCase() && resolved !== zone))
      throw invalid();
    seen.add(resolved);
  }
  if (!zones.includes('UTC')) throw invalid();
  return zones;
}
