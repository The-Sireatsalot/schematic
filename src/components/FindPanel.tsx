import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { getNodeTitle, NODE_DEFS } from '../nodes';
import { useActiveGraph, useActiveProject, useAppStore } from '../store';

interface Props {
  onClose: () => void;
}

/** Find a node by title, category or configured value and centre it on the canvas. */
export function FindPanel({ onClose }: Props) {
  const graph = useActiveGraph();
  const project = useActiveProject();
  const focusNode = useAppStore((s) => s.focusNode);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return graph.nodes
      .filter((node) => {
        if (!q) return true;
        const def = NODE_DEFS[node.type];
        const hay = `${getNodeTitle(node, graph, project.graphs)} ${def.label} ${def.category} ${def.description} ${JSON.stringify(node.data.params)}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 40);
  }, [graph, project.graphs, query]);

  useEffect(() => {
    setIndex(0);
  }, [query]);

  const choose = (nodeId: string | undefined) => {
    if (!nodeId) return;
    focusNode(nodeId);
    onClose();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setIndex((i) => Math.min(matches.length - 1, i + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(matches[index]?.id);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div className="overlay-root" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="find-panel" role="dialog" aria-label="Find node" onMouseDown={(event) => event.stopPropagation()}>
        <div className="context-search-head">
          <Search size={14} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Find a node…"
            aria-label="Find node"
          />
          <button className="context-close" onClick={onClose} aria-label="Close find">
            <X size={13} />
          </button>
        </div>
        <div className="context-results find-results">
          {matches.length === 0 && <div className="context-empty"><span>No matching nodes.</span></div>}
          {matches.map((node, itemIndex) => (
            <button
              key={node.id}
              data-index={itemIndex}
              className={`context-item ${itemIndex === index ? 'selected' : ''}`}
              onMouseEnter={() => setIndex(itemIndex)}
              onClick={() => choose(node.id)}
            >
              <span className="context-item-text">
                <span>{getNodeTitle(node, graph, project.graphs)}</span>
                <small>{NODE_DEFS[node.type].category}</small>
              </span>
            </button>
          ))}
        </div>
        <div className="context-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
          <span><kbd>↵</kbd> centre</span>
          <span><kbd>esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}
