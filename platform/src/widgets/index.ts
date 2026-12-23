// The widget types, one file per package that switches them on. This list is complete and is not edited for that; a type
// without a file here, or with two, fails platform/test/dashboardFormat.test.ts.
import type { WidgetType } from '../dashboardFormat.js';
import * as chart from './chart.js';
import * as filter from './filter.js';
import * as group from './group.js';
import * as switchers from './switchers.js';
import * as tabs from './tabs.js';
import * as text from './text.js';

export interface WidgetFlag {
  readonly types: readonly WidgetType[];
  readonly on: boolean;
}

export const WIDGET_FLAGS: readonly WidgetFlag[] = [chart, text, group, tabs, filter, switchers];
