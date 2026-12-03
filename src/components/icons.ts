import {
  Calculator,
  CornerUpLeft,
  Download,
  FlipHorizontal2,
  GitBranch,
  ListOrdered,
  Play,
  RefreshCw,
  Repeat,
  Ruler,
  Sigma,
  SquareFunction,
  Terminal,
  Type,
  Upload,
  Waypoints,
  type LucideIcon,
} from 'lucide-react';
import type { NodeType } from '../types';

export const NODE_ICONS: Record<NodeType, LucideIcon> = {
  onStart: Play,
  functionEntry: Waypoints,
  branch: GitBranch,
  sequence: ListOrdered,
  forLoop: Repeat,
  whileLoop: RefreshCw,
  print: Terminal,
  literal: Type,
  binary: Calculator,
  unary: FlipHorizontal2,
  math: Sigma,
  stringLength: Ruler,
  setVar: Download,
  getVar: Upload,
  call: SquareFunction,
  return: CornerUpLeft,
};

export const TYPE_LABELS: Record<string, string> = {
  int: 'Integer',
  float: 'Float',
  bool: 'Boolean',
  string: 'String',
  any: 'Wildcard',
  void: 'Void',
};
