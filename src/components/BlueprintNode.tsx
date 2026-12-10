import { useEffect } from 'react';
import { Handle, Position, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import type { DataType, GraphDoc, GraphNode, MathFn, NodeParams, NodeType, PrimitiveType } from '../types';
import { isListType, listElem } from '../types';
import {
  BINARY_OPS,
  BINARY_OP_LABELS,
  getNodePins,
  getNodeTitle,
  MATH_FNS,
  MATH_FN_LABELS,
  mathArity,
  NODE_DEFS,
  nodeTone,
  PIN_COLORS,
} from '../nodes';
import { useActiveGraph, useActiveProject, useAppStore } from '../store';
import { classNames } from '../util';
import { NODE_ICONS, TYPE_LABELS } from './icons';

export interface SchematicNodeData extends Record<string, unknown> {
  params: NodeParams;
  nodeType: NodeType;
}

export type SchematicFlowNode = Node<SchematicNodeData, 'schematic'>;

function toggleSafe(e: React.SyntheticEvent) {
  e.stopPropagation();
}

function PinHandle({
  nodeId,
  pinId,
  kind,
  type,
  connected,
  side,
}: {
  nodeId: string;
  pinId: string;
  kind: 'exec' | 'data';
  type?: string;
  connected: boolean;
  side: 'left' | 'right';
}) {
  const breakPinLinks = useAppStore((s) => s.breakPinLinks);
  const color = kind === 'exec' ? PIN_COLORS.exec : PIN_COLORS[type ?? 'any'] ?? PIN_COLORS.any;
  const title = `${kind === 'exec' ? 'Execution' : TYPE_LABELS[type ?? 'any'] ?? 'Data'} pin${connected ? ' · wired' : ' · drag to connect'} · Alt+click to break`;
  return (
    <Handle
      type={side === 'left' ? 'target' : 'source'}
      position={side === 'left' ? Position.Left : Position.Right}
      id={pinId}
      className={classNames('bp-handle', kind, connected ? 'connected' : 'unconnected', side)}
      style={{ top: '50%', left: side === 'left' ? 0 : 'auto', right: side === 'right' ? 0 : 'auto' } as React.CSSProperties}
      title={title}
      onClick={(e) => {
        if (!e.altKey) return;
        e.preventDefault();
        e.stopPropagation();
        breakPinLinks(nodeId, pinId);
      }}
      onPointerDown={(e) => {
        if (e.altKey) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {kind === 'exec' ? (
        <svg className="exec-glyph" viewBox="0 0 11 12" width="11" height="12" aria-hidden="true">
          <polygon points="1.5,1.2 9.8,6 1.5,10.8" />
        </svg>
      ) : (
        <span className="data-glyph" style={{ ['--pin' as string]: color }} />
      )}
    </Handle>
  );
}

const PARAM_TYPES: DataType[] = ['int', 'float', 'bool', 'string'];

function ParamsEditor({ nodeId, nodeType, params, graph }: { nodeId: string; nodeType: NodeType; params: NodeParams; graph: GraphDoc }) {
  const project = useActiveProject();
  const updateNodeParams = useAppStore((s) => s.updateNodeParams);
  const checkpoint = useAppStore((s) => s.checkpoint);
  const set = (patch: Record<string, unknown>, history = true) => updateNodeParams(nodeId, patch, history);
  const textEdit = (key: string, value: string) => set({ [key]: value }, false);
  const onFocus = () => checkpoint();

  if (nodeType === 'literal') {
    const t = (params.valueType as DataType) || 'int';
    return (
      <div className="node-params">
        <div className="param-row">
          <span className="param-label">Type</span>
          <select
            className="nodrag node-input"
            value={t}
            onChange={(e) => {
              const next = e.target.value as DataType;
              set({ valueType: next, value: next === 'bool' ? 'false' : next === 'string' ? '' : next === 'float' ? '0.0' : '0' });
            }}
            onClick={toggleSafe}
            onPointerDown={toggleSafe}
          >
            {PARAM_TYPES.map((x) => (
              <option key={x} value={x}>{TYPE_LABELS[x]}</option>
            ))}
          </select>
        </div>
        <div className="param-row">
          <span className="param-label">Value</span>
          {t === 'bool' ? (
            <select
              className="nodrag node-input"
              value={String(params.value ?? 'false')}
              onChange={(e) => set({ value: e.target.value })}
              onClick={toggleSafe}
              onPointerDown={toggleSafe}
            >
              <option value="true">true</option>
              <option value="false">false</option>
            </select>
          ) : (
            <input
              className="nodrag node-input"
              value={String(params.value ?? '')}
              placeholder={t === 'string' ? 'Text' : '0'}
              onChange={(e) => textEdit('value', e.target.value)}
              onFocus={onFocus}
              onClick={toggleSafe}
              onPointerDown={toggleSafe}
              onKeyDown={(e) => e.stopPropagation()}
            />
          )}
        </div>
      </div>
    );
  }

  if (nodeType === 'binary') {
    return (
      <div className="node-params">
        <div className="param-row">
          <span className="param-label">Operator</span>
          <select
            className="nodrag node-input"
            value={String(params.op ?? '+')}
            onChange={(e) => set({ op: e.target.value })}
            onClick={toggleSafe}
            onPointerDown={toggleSafe}
          >
            {BINARY_OPS.map((op) => (
              <option key={op} value={op}>{BINARY_OP_LABELS[op]}</option>
            ))}
          </select>
        </div>
      </div>
    );
  }

  if (nodeType === 'unary') {
    const op = params.op === 'neg' ? 'neg' : 'not';
    return (
      <div className="node-params">
        <div className="param-row">
          <span className="param-label">Operation</span>
          <select
            className="nodrag node-input"
            value={op}
            onChange={(e) => set({ op: e.target.value })}
            onClick={toggleSafe}
            onPointerDown={toggleSafe}
          >
            <option value="not">Not</option>
            <option value="neg">Negate</option>
          </select>
        </div>
        {op === 'neg' && (
          <div className="param-row">
            <span className="param-label">Number</span>
            <select
              className="nodrag node-input"
              value={(params.numType as string) || 'int'}
              onChange={(e) => set({ numType: e.target.value })}
              onClick={toggleSafe}
              onPointerDown={toggleSafe}
            >
              <option value="int">Integer</option>
              <option value="float">Float</option>
            </select>
          </div>
        )}
      </div>
    );
  }

  if (nodeType === 'math') {
    const fn = (params.fn as MathFn) || 'abs';
    return (
      <div className="node-params">
        <div className="param-row">
          <span className="param-label">Function</span>
          <select
            className="nodrag node-input"
            value={fn}
            onChange={(e) => set({ fn: e.target.value })}
            onClick={toggleSafe}
            onPointerDown={toggleSafe}
          >
            {MATH_FNS.map((f) => (
              <option key={f} value={f}>{MATH_FN_LABELS[f]}</option>
            ))}
          </select>
        </div>
        <div className="param-row">
          <span className="param-label">Type</span>
          <select
            className="nodrag node-input"
            value={(params.numType as string) || 'int'}
            onChange={(e) => set({ numType: e.target.value })}
            onClick={toggleSafe}
            onPointerDown={toggleSafe}
          >
            <option value="int">Integer</option>
            <option value="float">Float</option>
          </select>
        </div>
        <div className="param-note">{mathArity(fn)} argument{mathArity(fn) === 1 ? '' : 's'}</div>
      </div>
    );
  }

  if (nodeType === 'forLoop') {
    return (
      <div className="node-params two-col">
        <label className="param-field">
          <span className="param-label">Index</span>
          <input
            className="nodrag node-input"
            value={String(params.indexName ?? 'i')}
            onChange={(e) => textEdit('indexName', e.target.value)}
            onFocus={onFocus}
            onClick={toggleSafe}
            onPointerDown={toggleSafe}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>
        <label className="param-field">
          <span className="param-label">Step</span>
          <input
            className="nodrag node-input"
            type="number"
            min={1}
            step={1}
            value={Number(params.step ?? 1)}
            onChange={(e) => set({ step: Math.max(1, Math.trunc(Number(e.target.value) || 1)) })}
            onClick={toggleSafe}
            onPointerDown={toggleSafe}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>
      </div>
    );
  }

  if (nodeType === 'newList') {
    return (
      <div className="node-params">
        <div className="param-row">
          <span className="param-label">Element</span>
          <select
            className="nodrag node-input"
            value={String(params.elemType ?? 'int')}
            onChange={(e) => set({ elemType: e.target.value as PrimitiveType })}
            onClick={toggleSafe}
            onPointerDown={toggleSafe}
          >
            <option value="int">Integer</option>
            <option value="float">Float</option>
            <option value="bool">Boolean</option>
            <option value="string">Text</option>
          </select>
        </div>
      </div>
    );
  }

  if (nodeType === 'listPush' || nodeType === 'listSet') {
    const listVars = graph.variables.filter((v) => isListType(v.type));
    return (
      <div className="node-params">
        <div className="param-row">
          <span className="param-label">List</span>
          <select
            className="nodrag node-input"
            value={String(params.variableId ?? '')}
            onChange={(e) => set({ variableId: e.target.value })}
            onClick={toggleSafe}
            onPointerDown={toggleSafe}
          >
            {listVars.length === 0 && <option value="">No list variables</option>}
            {listVars.map((v) => (
              <option key={v.id} value={v.id}>{v.name} · {isListType(v.type) ? listElem(v.type) : v.type}</option>
            ))}
          </select>
        </div>
      </div>
    );
  }

  if (nodeType === 'forEach') {
    return (
      <div className="node-params">
        <div className="param-row">
          <span className="param-label">Item</span>
          <input
            className="nodrag node-input"
            value={String(params.itemName ?? 'item')}
            onChange={(e) => textEdit('itemName', e.target.value)}
            onFocus={onFocus}
            onClick={toggleSafe}
            onPointerDown={toggleSafe}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </div>
      </div>
    );
  }

  if (nodeType === 'setVar' || nodeType === 'getVar') {
    return (
      <div className="node-params">
        <div className="param-row">
          <span className="param-label">Variable</span>
          <select
            className="nodrag node-input"
            value={String(params.variableId ?? '')}
            onChange={(e) => set({ variableId: e.target.value })}
            onClick={toggleSafe}
            onPointerDown={toggleSafe}
          >
            {graph.variables.length === 0 && <option value="">No variables</option>}
            {graph.variables.map((v) => (
              <option key={v.id} value={v.id}>{v.name} · {v.type}</option>
            ))}
          </select>
        </div>
      </div>
    );
  }

  if (nodeType === 'call') {
    const functions = project.graphs.filter((g) => g.kind === 'function');
    return (
      <div className="node-params">
        <div className="param-row">
          <span className="param-label">Function</span>
          <select
            className="nodrag node-input"
            value={String(params.functionId ?? '')}
            onChange={(e) => set({ functionId: e.target.value })}
            onClick={toggleSafe}
            onPointerDown={toggleSafe}
          >
            {functions.length === 0 && <option value="">No functions</option>}
            {functions.map((f) => (
              <option key={f.id} value={f.id}>{f.name}()</option>
            ))}
          </select>
        </div>
      </div>
    );
  }

  return null;
}

export function BlueprintNode(props: NodeProps<SchematicFlowNode>) {
  const { id, data, selected } = props;
  const project = useActiveProject();
  const graph = useActiveGraph();
  const updateNodeInternals = useUpdateNodeInternals();
  const nodeType = data.nodeType;
  const params = data.params;
  const node: GraphNode = { id, type: nodeType, position: { x: 0, y: 0 }, data: { params } };
  const pins = getNodePins(node, graph, project.graphs);
  const title = getNodeTitle(node, graph, project.graphs);
  const tone = nodeTone(node, graph, project.graphs);
  const Icon = NODE_ICONS[nodeType];
  const def = NODE_DEFS[nodeType];
  const connected = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.source === id) connected.add(`out:${edge.sourceHandle}`);
    if (edge.target === id) connected.add(`in:${edge.targetHandle}`);
  }
  const signature = [...pins.inputs.map((p) => `i${p.id}:${p.type}`), ...pins.outputs.map((p) => `o${p.id}:${p.type}`)].join('|');
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, signature, updateNodeInternals]);
  const rows = Math.max(pins.inputs.length, pins.outputs.length);

  return (
    <div className={classNames('bp-node', `type-${nodeType}`, `tone-${tone}`, selected && 'selected')} data-node-id={id}>
      <div className={classNames('bp-node-header', `tone-${tone}`)} title={def.description}>
        <span className="bp-node-icon">
          <Icon size={13} strokeWidth={2} />
        </span>
        <span className="bp-node-title">{title}</span>
        {nodeType === 'call' && <span className="bp-node-chip">CALL</span>}
        {nodeType === 'forLoop' && <span className="bp-node-chip">LOOP</span>}
      </div>
      <div className="bp-node-body">
        <div className="bp-pins">
          {Array.from({ length: rows }, (_, index) => {
            const input = pins.inputs[index];
            const output = pins.outputs[index];
            const execRow = (input?.kind === 'exec' && !input.label) || (output?.kind === 'exec' && !output.label);
            return (
              <div className={classNames('bp-pin-row', execRow && 'exec-row')} key={`${input?.id ?? 'x'}-${output?.id ?? 'y'}`}>
                <div className="bp-pin-side left">
                  {input && (
                    <>
                      <PinHandle
                        nodeId={id}
                        pinId={input.id}
                        kind={input.kind}
                        type={input.type}
                        connected={connected.has(`in:${input.id}`)}
                        side="left"
                      />
                      {input.label && <span className={classNames('pin-label', input.kind)}>{input.label}</span>}
                    </>
                  )}
                </div>
                <div className="bp-pin-side right">
                  {output && (
                    <>
                      {output.label && <span className={classNames('pin-label', output.kind)}>{output.label}</span>}
                      <PinHandle
                        nodeId={id}
                        pinId={output.id}
                        kind={output.kind}
                        type={output.type}
                        connected={connected.has(`out:${output.id}`)}
                        side="right"
                      />
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <ParamsEditor nodeId={id} nodeType={nodeType} params={params} graph={graph} />
      </div>
    </div>
  );
}
