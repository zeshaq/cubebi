// The settings of a dashboard that not every release or install accepts, one file each. This list is complete and is not
// edited when one is switched on; a setting without a file here fails platform/test/dashboardFormat.test.ts. (dateRange has
// none: every release takes it.)
import type { DashboardSettings } from '../dashboardFormat.js';
import * as crossFilter from './crossFilter.js';
import * as refresh from './refresh.js';
import * as timeZone from './timeZone.js';

/** What the caller knows about the install. */
export interface Install {
  /** The time zones a dashboard may be saved with. */
  readonly timeZones: readonly string[];
}

export interface SettingFlag {
  readonly key: keyof DashboardSettings;
  /** Whether a dashboard may be saved with this value, which the format has already checked. */
  accepts(value: unknown, install: Install): boolean;
}

export const SETTING_FLAGS: readonly SettingFlag[] = [crossFilter, refresh, timeZone];
