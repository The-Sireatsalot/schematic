import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Search, X } from 'lucide-react';
import type { GraphNode, NodeType } from '../types';
import { NODE_DEFS, getNodePins, paletteGroups } from '../nodes';
import { useActiveGraph, useActiveProject, useAppStore } from '../store';
import { canConnect } from '../compiler/ir';
import { deepClone } from '../util';
import { NODE_ICONS } from './icons';

interface Props {
  screen: { x: number; y: number };
  flow: { x: number; y: number };
  source?: { nodeId: string; handle: string };
  onPick: (type: NodeType) => void;
  onClose: () => void;
}

function compatibleTypes(
  source: { nodeId: string; handle: string } | undefined,
  graph: ReturnType<typeof useActiveGraph>,
  graphs: ReturnType<typeof useActiveProject>['graphs'],
  groups: Array<{ category: string; types: NodeType[] }>
): Set<NodeType> | null {
  if (!source) return null;
  const sourceNode = graph.nodes.find((n) => n.id === source.nodeId);
  if (!sourceNode) return null;
  const sourcePin = getNodePins(sourceNode, graph, graphs).outputs.find((p) => p.id === source.handle);
  if (!sourcePin) return null;
  const result = new Set<NodeType>();
  for (const group of groups) {
    for (const type of group.types) {
      if (type === 'return' && graph.kind === 'main') continue;
      if ((type === 'setVar' || type === 'getVar') && !graph.variables.length) continue;
      if (type === 'call' && !graphs.some((g) => g.kind === 'function')) continue;
      const params = deepClone(NODE_DEFS[type].defaults);
      if ((type === 'setVar' || type === 'getVar') && graph.variables[0]) params.variableId = graph.variables[0].id;
      if (type === 'call') {
        const fn = graphs.find((g) => g.kind === 'function');
        if (fn) params.functionId = fn.id;
      }
      const dummy: GraphNode = { id: 'dummy', type, position: { x: 0, y: 0 }, data: { params } };
      const pins = getNodePins(dummy, graph, graphs);
      if (sourcePin.kind === 'exec') {
        if (pins.inputs.some((p) => p.kind === 'exec')) result.add(type);
      } else if (pins.inputs.some((p) => p.kind === 'data' && canConnect(sourcePin.type, p.type))) {
        result.add(type);
      }
    }
  }
  return result;
}

export function ContextSearch({ screen, flow, source, onPick, onClose }: Props) {
  const graph = useActiveGraph();
  const project = useActiveProject();
  const disabledPacks = useAppStore((s) => s.disabledPacks);
  const availableGroups = useMemo(() => paletteGroups(disabledPacks), [disabledPacks]);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const compatible = useMemo(
    () => compatibleTypes(source, graph, project.graphs, availableGroups),
    [source, graph, project.graphs, availableGroups]
  );
  const sourceNode = source ? graph.nodes.find((n) => n.id === source.nodeId) : undefined;
  const sourcePin = source && sourceNode ? getNodePins(sourceNode, graph, project.graphs).outputs.find((p) => p.id === source.handle) : undefined;

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return availableGroups.map((group) => ({
      ...group,
      types: group.types.filter((type) => {
        if (compatible && !compatible.has(type)) return false;
        if (type === 'return' && graph.kind === 'main') return false;
        if ((type === 'setVar' || type === 'getVar') && !graph.variables.length) return false;
        if (type === 'call' && !project.graphs.some((g) => g.kind === 'function')) return false;
        if (!q) return true;
        const def = NODE_DEFS[type];
        return `${def.label} ${def.category} ${def.description}`.toLowerCase().includes(q);
      }),
    })).filter((g) => g.types.length);
  }, [compatible, graph.kind, graph.variables.length, project.graphs, query, availableGroups]);

  const flat = groups.flatMap((g) => g.types);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    setIndex(0);
  }, [query]);
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const choose = (type: NodeType | undefined) => {
    if (!type) return;
    onPick(type);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIndex((i) => Math.min(flat.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(flat[index]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const width = 340;
  const left = Math.max(12, Math.min(screen.x, window.innerWidth - width - 16));
  const top = Math.max(12, Math.min(screen.y, window.innerHeight - 480));
  let itemIndex = 0;

  return (
    <div className="overlay-root" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="context-search" style={{ left, top, width }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="context-search-head">
          <Search size={14} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={sourcePin ? `Connect ${sourcePin.label || 'exec'} to…` : 'Search nodes…'}
            aria-label="Search nodes"
          />
          <button className="context-close" onClick={onClose} aria-label="Close search">
            <X size={13} />
          </button>
        </div>
        {sourcePin && (
          <div className="context-source-banner">
            <span className={`source-dot ${sourcePin.kind}`} />
            <span>Connecting from <strong>{sourceNode ? NODE_DEFS[sourceNode.type].label : 'pin'}</strong></span>
            <span className="source-pin-label">{sourcePin.label || 'Exec'}</span>
          </div>
        )}
        <div className="context-results" ref={listRef}>
          {flat.length === 0 && (
            <div className="context-empty">
              <span>No matching nodes.</span>
              {compatible && <small>Try another pin or clear the search.</small>}
            </div>
          )}
          {groups.map((group) => (
            <div className="context-group" key={group.category}>
              <div className="context-group-label">{group.category}</div>
              {group.types.map((type) => {
                const def = NODE_DEFS[type];
                const Icon = NODE_ICONS[type];
                const thisIndex = itemIndex++;
                return (
                  <button
                    key={type}
                    data-index={thisIndex}
                    className={`context-item ${index === thisIndex ? 'selected' : ''}`}
                    onMouseEnter={() => setIndex(thisIndex)}
                    onClick={() => choose(type)}
                  >
                    <span className="context-item-icon">
                      <Icon size={14} />
                    </span>
                    <span className="context-item-text">
                      <span>{def.label}</span>
                      <small>{def.description}</small>
                    </span>
                    <ChevronRight size={12} className="context-item-arrow" />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div className="context-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
          <span><kbd>↵</kbd> add</span>
          <span><kbd>esc</kbd> close</span>
        </div>
        <div className="context-anchor-hint">Adds at {Math.round(flow.x)}, {Math.round(flow.y)}</div>
      </div>
    </div>
  );
}
