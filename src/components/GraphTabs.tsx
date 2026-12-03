import { GitBranch, Plus, SquareFunction, Waypoints, X } from 'lucide-react';
import { useActiveGraph, useActiveProject, useAppStore } from '../store';
import { classNames } from '../util';

export function GraphTabs() {
  const project = useActiveProject();
  const active = useActiveGraph();
  const setActiveGraph = useAppStore((s) => s.setActiveGraph);
  const openModal = useAppStore((s) => s.openModal);
  const requestDeleteFunction = useAppStore((s) => s.requestDeleteFunction);
  const functions = project.graphs.filter((g) => g.kind === 'function');

  return (
    <div className="graph-tabs">
      <div className="graph-tabs-list" role="tablist" aria-label="Graphs">
        <button
          className={classNames('graph-tab main', active.kind === 'main' && 'active')}
          onClick={() => setActiveGraph(project.graphs.find((g) => g.kind === 'main')!.id)}
          role="tab"
          aria-selected={active.kind === 'main'}
        >
          <Waypoints size={13} />
          <span>Main</span>
        </button>
        {functions.map((graph) => (
          <div key={graph.id} className={classNames('graph-tab-wrap', active.id === graph.id && 'active')}>
            <button
              className={classNames('graph-tab', active.id === graph.id && 'active')}
              onClick={() => setActiveGraph(graph.id)}
              onDoubleClick={() => openModal({ kind: 'function', graphId: graph.id })}
              role="tab"
              aria-selected={active.id === graph.id}
              title="Double-click to edit this function"
            >
              <SquareFunction size={13} />
              <span>{graph.name}</span>
              {graph.returnType !== 'void' && <span className="tab-return">{graph.returnType}</span>}
            </button>
            <button
              className="tab-close"
              title={`Delete ${graph.name}`}
              aria-label={`Delete ${graph.name}`}
              onClick={(e) => {
                e.stopPropagation();
                requestDeleteFunction(graph.id);
              }}
            >
              <X size={11} />
            </button>
          </div>
        ))}
        <button className="tab-add" title="Add function" onClick={() => openModal({ kind: 'function' })}>
          <Plus size={14} />
        </button>
      </div>
      <div className="graph-breadcrumb" title={`${project.name} / ${active.name}`}>
        <GitBranch size={12} />
        <span className="crumb-project">{project.name}</span>
        <span className="crumb-sep">/</span>
        <span className="crumb-current">{active.name}</span>
        <span className="graph-count">{active.nodes.length} nodes</span>
      </div>
    </div>
  );
}
