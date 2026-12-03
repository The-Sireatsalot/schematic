import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  MarkerType,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useReactFlow,
  useViewport,
  type Connection,
  type Edge,
  type Node,
  type NodeTypes,
} from '@xyflow/react';
import { Grid3x3, Map as MapIcon, Maximize2, Minus, MousePointer2, Plus } from 'lucide-react';
import type { NodeType } from '../types';
import { connectionAllowed, getNodePins, PIN_COLORS } from '../nodes';
import { useActiveGraph, useActiveProject, useAppStore } from '../store';
import { BlueprintNode, type SchematicFlowNode } from './BlueprintNode';
import { ContextSearch } from './ContextSearch';
import { FindPanel } from './FindPanel';
import { NodeMenu } from './NodeMenu';
import '@xyflow/react/style.css';

const nodeTypes: NodeTypes = { schematic: BlueprintNode };

type SearchMenu = {
  kind: 'search';
  screen: { x: number; y: number };
  flow: { x: number; y: number };
  source?: { nodeId: string; handle: string };
};
type NodeCtxMenu = {
  kind: 'node';
  screen: { x: number; y: number };
  nodeId: string;
};
type MenuState = SearchMenu | NodeCtxMenu | null;

function ZoomControls() {
  const { zoom } = useViewport();
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const snapToGrid = useAppStore((s) => s.snapToGrid);
  const showMinimap = useAppStore((s) => s.showMinimap);
  const toggleSnapToGrid = useAppStore((s) => s.toggleSnapToGrid);
  const toggleMinimap = useAppStore((s) => s.toggleMinimap);
  return (
    <Panel position="bottom-left" className="zoom-panel">
      <div className="zoom-controls">
        <button className="zoom-button" title="Zoom out" onClick={() => zoomOut({ duration: 120 })}>
          <Minus size={13} />
        </button>
        <span className="zoom-value" title="Current zoom">{Math.round(zoom * 100)}%</span>
        <button className="zoom-button" title="Zoom in" onClick={() => zoomIn({ duration: 120 })}>
          <Plus size={13} />
        </button>
        <div className="zoom-sep" />
        <button className="zoom-button" title="Fit graph" onClick={() => fitView({ padding: '8%', duration: 280 })}>
          <Maximize2 size={13} />
        </button>
        <div className="zoom-sep" />
        <button
          className={`zoom-button ${snapToGrid ? 'active' : ''}`}
          title="Snap to grid (Ctrl/Cmd+Shift+G)"
          aria-label="Snap to grid"
          aria-pressed={snapToGrid}
          onClick={toggleSnapToGrid}
        >
          <Grid3x3 size={13} />
        </button>
        <button
          className={`zoom-button ${showMinimap ? 'active' : ''}`}
          title="Minimap (Ctrl/Cmd+M)"
          aria-label="Minimap"
          aria-pressed={showMinimap}
          onClick={toggleMinimap}
        >
          <MapIcon size={13} />
        </button>
      </div>
    </Panel>
  );
}

function CanvasInner() {
  const graph = useActiveGraph();
  const project = useActiveProject();
  const addNode = useAppStore((s) => s.addNode);
  const connect = useAppStore((s) => s.connect);
  const applyNodeChanges = useAppStore((s) => s.applyNodeChanges);
  const applyEdgeChanges = useAppStore((s) => s.applyEdgeChanges);
  const checkpoint = useAppStore((s) => s.checkpoint);
  const duplicateNode = useAppStore((s) => s.duplicateNode);
  const deleteNodes = useAppStore((s) => s.deleteNodes);
  const breakAllLinks = useAppStore((s) => s.breakAllLinks);
  const focusedNodeId = useAppStore((s) => s.focusedNodeId);
  const focusNonce = useAppStore((s) => s.focusNonce);
  const snapToGrid = useAppStore((s) => s.snapToGrid);
  const showMinimap = useAppStore((s) => s.showMinimap);
  const searchNonce = useAppStore((s) => s.searchNonce);
  const findNonce = useAppStore((s) => s.findNonce);
  const { screenToFlowPosition, setCenter, fitView } = useReactFlow();
  const [menu, setMenu] = useState<MenuState>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [connectStart, setConnectStart] = useState<{ nodeId: string; handle: string } | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const rfNodes: SchematicFlowNode[] = useMemo(
    () =>
      graph.nodes.map((n) => ({
        id: n.id,
        type: 'schematic' as const,
        position: n.position,
        selected: Boolean(n.selected),
        deletable: n.type !== 'onStart' && n.type !== 'functionEntry',
        data: { params: n.data.params, nodeType: n.type },
      })),
    [graph.nodes]
  );

  const rfEdges: Edge[] = useMemo(
    () =>
      graph.edges.map((e) => {
        const kind = e.data?.kind ?? 'data';
        const color = kind === 'exec' ? PIN_COLORS.exec : PIN_COLORS[e.data?.type ?? 'any'] ?? PIN_COLORS.any;
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle,
          targetHandle: e.targetHandle,
          type: 'default',
          selected: Boolean(e.selected),
          interactionWidth: 18,
          style: {
            stroke: color,
            strokeWidth: kind === 'exec' ? 2.2 : 1.9,
            filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.55))',
          },
          markerEnd: { type: MarkerType.ArrowClosed, color, width: 13, height: 13 },
        };
      }),
    [graph.edges]
  );

  useEffect(() => {
    if (!focusedNodeId) return;
    const node = graph.nodes.find((n) => n.id === focusedNodeId);
    if (!node) return;
    setCenter(node.position.x + 120, node.position.y + 70, { zoom: 1, duration: 380 });
  }, [focusNonce, focusedNodeId, graph.nodes, setCenter]);

  const graphId = graph.id;
  const fitNonce = useAppStore((s) => s.fitNonce);
  const fittedRef = useRef('');
  useEffect(() => {
    const fitKey = `${graphId}:${fitNonce}`;
    if (fittedRef.current === fitKey) return;
    let cancelled = false;
    let retry: number | undefined;
    const timer = window.setTimeout(() => {
      if (cancelled || fittedRef.current === fitKey) return;
      const entry = graph.nodes.find((n) => n.type === 'onStart' || n.type === 'functionEntry') ?? graph.nodes[0];
      if (!entry) return;
      fittedRef.current = fitKey;
      // A dense graph is unreadable when zoomed all the way out. For those, open on
      // the entry point at a working zoom; the fit button still shows the overview.
      if (graph.nodes.length > 14) {
        setCenter(entry.position.x + 300, entry.position.y + 40, { zoom: 0.72, duration: 0 });
      } else {
        fitView({ padding: '4%', duration: 0 });
        // A freshly rebuilt graph may not have been measured on the first frame.
        retry = window.setTimeout(() => {
          if (!cancelled) fitView({ padding: '4%', duration: 0 });
        }, 220);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (retry !== undefined) window.clearTimeout(retry);
    };
  }, [graphId, fitNonce, fitView, graph.nodes, setCenter]);

  const openSearch = useCallback(
    (screen: { x: number; y: number }, source?: { nodeId: string; handle: string }) => {
      setMenu({
        kind: 'search',
        screen,
        flow: screenToFlowPosition(screen),
        source,
      });
    },
    [screenToFlowPosition]
  );

  useEffect(() => {
    if (!searchNonce) return;
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    openSearch({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 3 });
  }, [searchNonce, openSearch]);

  useEffect(() => {
    if (findNonce) setFindOpen(true);
  }, [findNonce]);

  useEffect(() => {
    const handler = (event: Event) => {
      const type = (event as CustomEvent<{ type: NodeType }>).detail?.type;
      if (!type) return;
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (!rect) return;
      const screen = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      addNode(type, screenToFlowPosition(screen));
    };
    window.addEventListener('schematic:add-node', handler);
    return () => window.removeEventListener('schematic:add-node', handler);
  }, [addNode, screenToFlowPosition]);

  const onPaneContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => {
      event.preventDefault();
      const mouse = event as MouseEvent;
      const screen = { x: mouse.clientX, y: mouse.clientY };
      openSearch(screen);
    },
    [openSearch]
  );

  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: Node) => {
      event.preventDefault();
      const screen = { x: event.clientX, y: event.clientY };
      setMenu({ kind: 'node', screen, nodeId: node.id });
    },
    [screenToFlowPosition]
  );

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const type = event.dataTransfer.getData('application/schematic-node') as NodeType;
      if (!type) return;
      addNode(type, screenToFlowPosition({ x: event.clientX, y: event.clientY }));
    },
    [addNode, screenToFlowPosition]
  );

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: { isValid?: boolean | null }) => {
      const start = connectStart;
      setConnectStart(null);
      if (!start || state.isValid) return;
      const target = event.target as Element | null;
      if (target?.closest('.react-flow__handle')) return;
      const pointer = event as MouseEvent;
      const touch = event as TouchEvent;
      const clientX = typeof pointer.clientX === 'number' ? pointer.clientX : touch.changedTouches?.[0]?.clientX ?? 0;
      const clientY = typeof pointer.clientY === 'number' ? pointer.clientY : touch.changedTouches?.[0]?.clientY ?? 0;
      const screen = { x: clientX, y: clientY };
      openSearch(screen, start);
    },
    [connectStart, openSearch]
  );

  const isValidConnection = useCallback(
    (connection: Connection | Edge) => {
      if (!connection.source || !connection.target || !connection.sourceHandle || !connection.targetHandle) return false;
      const source = graph.nodes.find((n) => n.id === connection.source);
      const target = graph.nodes.find((n) => n.id === connection.target);
      if (!source || !target || source.id === target.id) return false;
      return connectionAllowed(source, connection.sourceHandle, target, connection.targetHandle, graph, project.graphs);
    },
    [graph, project.graphs]
  );

  const onBeforeDelete = useCallback(
    async ({ nodes, edges }: { nodes: SchematicFlowNode[]; edges: Edge[] }) => {
      const protectedIds = new Set(
        graph.nodes.filter((n) => n.type === 'onStart' || n.type === 'functionEntry').map((n) => n.id)
      );
      const keepNodes = nodes.filter((n) => !protectedIds.has(n.id));
      const keepEdges = edges.filter((e) => !protectedIds.has(e.source) && !protectedIds.has(e.target));
      if (!keepNodes.length && !keepEdges.length) return false;
      checkpoint();
      return { nodes: keepNodes, edges: keepEdges };
    },
    [checkpoint, graph.nodes]
  );

  const empty = graph.nodes.length <= 1;
  const noFunctions = project.graphs.every((g) => g.kind !== 'function');

  return (
    <div
      className="graph-canvas"
      ref={wrapperRef}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      }}
      onDrop={onDrop}
    >
      <ReactFlow<SchematicFlowNode, Edge>
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        onNodesChange={(changes) => applyNodeChanges(changes.toArray())}
        onEdgesChange={(changes) => applyEdgeChanges(changes.toArray())}
        onConnect={connect}
        onConnectStart={(_event, { nodeId, handleId, handleType }) => {
          setConnectStart(handleType === 'source' && nodeId && handleId ? { nodeId, handle: handleId } : null);
        }}
        onConnectEnd={onConnectEnd}
        onNodeDragStart={() => checkpoint()}
        onPaneContextMenu={onPaneContextMenu}
        onNodeContextMenu={onNodeContextMenu}
        onPaneClick={() => setMenu(null)}
        onBeforeDelete={onBeforeDelete}
        isValidConnection={isValidConnection}
        minZoom={0.08}
        maxZoom={1.8}
        selectionOnDrag
        selectionMode={SelectionMode.Partial}
        panOnDrag={[1, 2]}
        panOnScroll={false}
        zoomOnScroll
        zoomOnPinch
        zoomOnDoubleClick={false}
        multiSelectionKeyCode="Shift"
        deleteKeyCode={['Delete', 'Backspace']}
        connectionMode={ConnectionMode.Strict}
        connectionLineType={ConnectionLineType.Bezier}
        connectionLineStyle={{ stroke: '#e8e9eb', strokeWidth: 2 }}
        nodesConnectable
        nodesDraggable
        elevateNodesOnSelect
        snapToGrid={snapToGrid}
        snapGrid={[16, 16]}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1.25} color="#2a2d33" />
        <ZoomControls />
        {showMinimap && (
          <MiniMap
            className="schematic-minimap"
            pannable
            zoomable
            nodeStrokeWidth={2}
            nodeColor={() => '#5b6470'}
            maskColor="rgba(13, 15, 18, 0.72)"
            position="bottom-right"
          />
        )}
        {empty && (
          <div className="canvas-empty" onMouseDown={(e) => e.stopPropagation()}>
            <div className="canvas-empty-icon">
              <MousePointer2 size={18} />
            </div>
            <div className="canvas-empty-title">Build your first script</div>
            <p>Right-click anywhere to search nodes, or drag one in from the palette.</p>
            <div className="canvas-empty-actions">
              <button
                className="button primary compact"
                onClick={() => {
                  const rect = wrapperRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  openSearch({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
                }}
              >
                Add Node
              </button>
              {!noFunctions && (
                <span className="canvas-empty-note">Tip: drag a wire into empty space to search compatible nodes.</span>
              )}
            </div>
          </div>
        )}
      </ReactFlow>

      {menu?.kind === 'search' && (
        <ContextSearch
          screen={menu.screen}
          flow={menu.flow}
          source={menu.source}
          onClose={() => setMenu(null)}
          onPick={(type) => {
            const current = menu;
            setMenu(null);
            addNode(type, current.flow, current.source ? { source: current.source } : undefined);
          }}
        />
      )}
      {findOpen && <FindPanel onClose={() => setFindOpen(false)} />}
      {menu?.kind === 'node' && (
        <NodeMenu
          screen={menu.screen}
          onClose={() => setMenu(null)}
          onAdd={() => {
            const current = menu;
            setMenu(null);
            openSearch({ x: current.screen.x, y: current.screen.y });
          }}
          onDuplicate={() => {
            duplicateNode(menu.nodeId);
            setMenu(null);
          }}
          onBreakLinks={() => {
            breakAllLinks(menu.nodeId);
            setMenu(null);
          }}
          onDelete={() => {
            deleteNodes([menu.nodeId]);
            setMenu(null);
          }}
        />
      )}
    </div>
  );
}

export function GraphCanvas() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
}
