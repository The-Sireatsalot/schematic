import {
  ChevronRight,
  Database,
  Pencil,
  Plus,
  SquareFunction,
  Trash2,
  Waypoints,
} from 'lucide-react';
import type { DataType, NodeType } from '../types';
import { paletteGroups, PIN_COLORS, NODE_DEFS } from '../nodes';
import { useActiveGraph, useActiveProject, useAppStore } from '../store';
import { classNames } from '../util';
import { NODE_ICONS } from './icons';

const TYPE_SHORT: Record<DataType, string> = {
  int: 'int',
  float: 'float',
  bool: 'bool',
  string: 'string',
  list: 'list',
};

function PaletteItem({ type }: { type: NodeType }) {
  const def = NODE_DEFS[type];
  const Icon = NODE_ICONS[type];
  const graph = useActiveGraph();
  const project = useActiveProject();
  const needsList = type === 'listPush' || type === 'listSet';
  const needsVariable = type === 'setVar' || type === 'getVar' || needsList;
  const needsFunction = type === 'call';
  const hasVariable = needsList ? graph.variables.some((v) => v.type === 'list') : graph.variables.length > 0;
  const unavailable =
    (needsVariable && !hasVariable) ||
    (needsFunction && !project.graphs.some((g) => g.kind === 'function'));
  const onDragStart = (e: React.DragEvent) => {
    e.dataTransfer.setData('application/schematic-node', type);
    e.dataTransfer.effectAllowed = 'move';
  };
  const add = () => {
    window.dispatchEvent(new CustomEvent('schematic:add-node', { detail: { type } }));
  };
  return (
    <button
      className={classNames('palette-item', unavailable && 'needs-config')}
      draggable
      onDragStart={onDragStart}
      onClick={add}
      title={
        unavailable
          ? needsVariable
            ? needsList
              ? 'Add a list variable first'
              : 'Add a variable first'
            : 'Add a function first'
          : def.description
      }
    >
      <span className={`palette-icon tone-${type === 'call' ? 'pure' : 'neutral'}`}>
        <Icon size={13} />
      </span>
      <span className="palette-label">{def.label}</span>
      <ChevronRight size={11} className="palette-arrow" />
    </button>
  );
}

export function SidePanel() {
  const project = useActiveProject();
  const graph = useActiveGraph();
  const setActiveGraph = useAppStore((s) => s.setActiveGraph);
  const openModal = useAppStore((s) => s.openModal);
  const requestDeleteVariable = useAppStore((s) => s.requestDeleteVariable);
  const requestDeleteFunction = useAppStore((s) => s.requestDeleteFunction);
  const disabledPacks = useAppStore((s) => s.disabledPacks);
  const main = project.graphs.find((g) => g.kind === 'main')!;
  const functions = project.graphs.filter((g) => g.kind === 'function');

  return (
    <aside className="left-panel">
      <div className="panel-scroll">
        <section className="panel-section">
          <div className="section-heading">
            <span>Variables</span>
            <button className="mini-add" title="Add variable" onClick={() => openModal({ kind: 'variable' })}>
              <Plus size={12} />
            </button>
          </div>
          <div className="variable-list">
            {graph.variables.length === 0 && <div className="empty-hint">No variables in this graph yet.</div>}
            {graph.variables.map((v) => (
              <div key={v.id} className="variable-row">
                <span className="variable-type-dot" style={{ background: PIN_COLORS[v.type] }} />
                <span className="variable-name">{v.name}</span>
                <span className="variable-type">{TYPE_SHORT[v.type]}</span>
                <button className="row-action" title={`Edit ${v.name}`} onClick={() => openModal({ kind: 'variable', variableId: v.id })}>
                  <Pencil size={11} />
                </button>
                <button className="row-action danger" title={`Delete ${v.name}`} onClick={() => requestDeleteVariable(v.id)}>
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        </section>

        <section className="panel-section">
          <div className="section-heading">
            <span>Functions</span>
            <button className="mini-add" title="Add function" onClick={() => openModal({ kind: 'function' })}>
              <Plus size={12} />
            </button>
          </div>
          <div className="function-list">
            <button className={classNames('function-row', graph.kind === 'main' && 'active')} onClick={() => setActiveGraph(main.id)}>
              <Waypoints size={13} />
              <span>Main</span>
              <span className="function-badge">event</span>
            </button>
            {functions.map((f) => (
              <div key={f.id} className={classNames('function-row-wrap', graph.id === f.id && 'active')}>
                <button className="function-row" onClick={() => setActiveGraph(f.id)} onDoubleClick={() => openModal({ kind: 'function', graphId: f.id })}>
                  <SquareFunction size={13} />
                  <span>{f.name}</span>
                  <span className="function-badge">{f.returnType === 'void' ? 'void' : f.returnType}</span>
                </button>
                <button className="row-action" title={`Edit ${f.name}`} onClick={() => openModal({ kind: 'function', graphId: f.id })}>
                  <Pencil size={11} />
                </button>
                <button className="row-action danger" title={`Delete ${f.name}`} onClick={() => requestDeleteFunction(f.id)}>
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
            {functions.length === 0 && <div className="empty-hint">Add a function to build reusable logic.</div>}
          </div>
        </section>

        <section className="panel-section palette-section">
          <div className="section-heading">
            <span>Node Palette</span>
            <Database size={12} className="section-icon" />
          </div>
          {paletteGroups(disabledPacks).map((group) => (
            <div className="palette-group" key={group.category}>
              <div className="palette-group-label">{group.category}</div>
              {group.types.map((type) => (
                <PaletteItem key={type} type={type} />
              ))}
            </div>
          ))}
        </section>
      </div>
      <div className="panel-footer">
        <span>Drag a node onto the canvas</span>
        <span className="kbd-row"><kbd> RMB</kbd> search</span>
      </div>
    </aside>
  );
}
