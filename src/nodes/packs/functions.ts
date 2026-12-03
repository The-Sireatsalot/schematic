import type { NodePack } from '../types';

export const functionsPack: NodePack = {
  id: 'functions',
  label: 'Functions',
  category: 'Functions',
  description: 'Call another graph and return a value.',
  inPalette: true,
  nodes: {
  call: {
    type: 'call',
    label: 'Call Function',
    category: 'Functions',
    description: 'Call another function graph. Value-returning calls are pure nodes.',
    icon: 'FunctionSquare',
    defaults: { functionId: '' },
    inPalette: true,
  },
  return: {
    type: 'return',
    label: 'Return',
    category: 'Functions',
    description: 'Return from the current function with an optional value.',
    icon: 'CornerUpLeft',
    defaults: {},
    inPalette: true,
  },
  },
};
