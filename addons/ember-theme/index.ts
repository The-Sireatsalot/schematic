import type { AddonApi } from '../../src/addons/types';

/** Ember theme — a reference theme addon. It only sets CSS custom properties. */
export function activate(api: AddonApi): void {
  api.registerTheme({
    id: 'ember',
    label: 'Ember',
    description: 'Warm charcoal and ember-orange palette for the editor chrome.',
    colors: {
      '--bg-0': '#12100e',
      '--bg-1': '#171310',
      '--bg-2': '#1d1814',
      '--bg-3': '#241d18',
      '--border': '#3a2b22',
      '--accent': '#f2704a',
      '--accent-strong': '#ff8a5f',
      '--accent-soft': 'rgba(242, 112, 74, 0.16)',
    },
  });
}
