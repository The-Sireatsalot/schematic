import type { NodeParams, NodeType } from '../types';

export type NodeCategory = 'Events' | 'Flow Control' | 'Variables' | 'Data' | 'Lists' | 'Functions';

export interface NodeDefinition {
  type: NodeType;
  label: string;
  category: NodeCategory;
  description: string;
  icon: string;
  defaults: NodeParams;
  inPalette: boolean;
  width?: number;
}

/**
 * A pack groups node definitions so the palette, search and settings can enable
 * or disable a feature area without touching the node registry itself.
 */
export interface NodePack {
  id: string;
  label: string;
  category: NodeCategory;
  description: string;
  inPalette: boolean;
  nodes: Partial<Record<NodeType, NodeDefinition>>;
}
