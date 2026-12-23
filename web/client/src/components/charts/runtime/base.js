import { init, use } from 'echarts/core';
import { TooltipComponent, LegendComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { LabelLayout, LegacyGridContainLabel } from 'echarts/features';

use([SVGRenderer, TooltipComponent, LegendComponent, LabelLayout, LegacyGridContainLabel]);
export { init };
