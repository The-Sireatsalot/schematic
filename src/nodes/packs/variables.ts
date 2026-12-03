import type { NodePack } from '../types';

export const variablesPack: NodePack = {
  id: 'variables',
  label: 'Variables',
  category: 'Variables',
  description: 'Read and write graph-local variables.',
  inPalette: true,
  nodes: {
  setVar: {
    type: 'setVar',
    label: 'Set Variable',
    category: 'Variables',
    description: 'Assign a value to a graph-local variable.',
    icon: 'Download',
    defaults: { variableId: '' },
    inPalette: true,
  },
  getVar: {
    type: 'getVar',
    label: 'Get Variable',
    category: 'Variables',
    description: 'Read a graph-local variable.',
    icon: 'Upload',
    defaults: { variableId: '' },
    inPalette: true,
  },
  },
};
