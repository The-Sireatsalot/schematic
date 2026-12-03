import type { NodePack } from '../types';

export const eventPack: NodePack = {
  id: 'events',
  label: 'Events',
  category: 'Events',
  description: 'Entry points that start a graph or a function.',
  inPalette: false,
  nodes: {
  onStart: {
    type: 'onStart',
    label: 'On Start',
    category: 'Events',
    description: 'Program entry point. Runs once when the program starts.',
    icon: 'Play',
    defaults: {},
    inPalette: false,
  },
  functionEntry: {
    type: 'functionEntry',
    label: 'Function Entry',
    category: 'Events',
    description: 'Entry point for this function graph.',
    icon: 'Waypoints',
    defaults: {},
    inPalette: false,
  },
  },
};
