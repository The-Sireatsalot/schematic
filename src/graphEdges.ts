import type { GraphDoc, GraphNode, Project } from './types';
import { canConnect } from './compiler/ir';
import { getNodePins } from './nodes';
import { uid } from './util';

/** Remove nodes while preserving the execution chain they sat on. */
export function deleteGraphNodes(graph: GraphDoc, ids: Iterable<string>): void {
  for (const id of ids) {
    if (!graph.nodes.some((node) => node.id === id)) continue;
    const incoming = graph.edges.find((edge) => edge.target === id && edge.data?.kind === 'exec');
    const outgoing = graph.edges.find((edge) => edge.source === id && edge.data?.kind === 'exec');
    if (incoming && outgoing && incoming.source !== outgoing.target) {
      const exists = graph.edges.some(
        (edge) =>
          edge.source === incoming.source &&
          edge.sourceHandle === incoming.sourceHandle &&
          edge.target === outgoing.target &&
          edge.targetHandle === outgoing.targetHandle &&
          edge.data?.kind === 'exec'
      );
      if (!exists) {
        graph.edges.push({
          id: uid('e'),
          source: incoming.source,
          sourceHandle: incoming.sourceHandle,
          target: outgoing.target,
          targetHandle: outgoing.targetHandle,
          data: { kind: 'exec' },
        });
      }
    }
    graph.edges = graph.edges.filter((edge) => edge.source !== id && edge.target !== id);
    graph.nodes = graph.nodes.filter((node) => node.id !== id);
  }
}

/**
 * Drop wires that no longer match a node's pins after its parameters change.
 * When both sides of an execution wire disappear, bridge the predecessor to the
 * successor so changing a signature or deleting a node cannot silently stop the
 * rest of the chain from running.
 */
export function reconcileNodeEdges(
  draft: Project,
  graph: GraphDoc,
  node: GraphNode,
  options: { bridgeExec?: boolean } = {}
): void {
  const pins = getNodePins(node, graph, draft.graphs);
  const incomingExec = graph.edges.find(
    (edge) => edge.target === node.id && edge.targetHandle === 'in' && edge.data?.kind === 'exec'
  );
  const outgoingExec = graph.edges.find(
    (edge) => edge.source === node.id && edge.sourceHandle === 'out' && edge.data?.kind === 'exec'
  );
  let removedIncomingExec = false;
  let removedOutgoingExec = false;

  graph.edges = graph.edges.filter((edge) => {
    const kind = edge.data?.kind;
    if (!kind) return true;
    if (edge.source === node.id) {
      const pin = pins.outputs.find((candidate) => candidate.id === edge.sourceHandle);
      if (!pin || pin.kind !== kind) {
        if (kind === 'exec') removedOutgoingExec = true;
        return false;
      }
      if (kind === 'data') {
        const target = graph.nodes.find((candidate) => candidate.id === edge.target);
        const targetPin = target
          ? getNodePins(target, graph, draft.graphs).inputs.find(
              (candidate) => candidate.id === edge.targetHandle
            )
          : undefined;
        if (!targetPin || !canConnect(pin.type, targetPin.type)) return false;
      }
    }
    if (edge.target === node.id) {
      const pin = pins.inputs.find((candidate) => candidate.id === edge.targetHandle);
      if (!pin || pin.kind !== kind) {
        if (kind === 'exec') removedIncomingExec = true;
        return false;
      }
      if (kind === 'data') {
        const source = graph.nodes.find((candidate) => candidate.id === edge.source);
        const sourcePin = source
          ? getNodePins(source, graph, draft.graphs).outputs.find(
              (candidate) => candidate.id === edge.sourceHandle
            )
          : undefined;
        if (!sourcePin || !canConnect(sourcePin.type, pin.type)) return false;
      }
    }
    return true;
  });

  if (options.bridgeExec === false) return;
  if (!removedIncomingExec || !removedOutgoingExec || !incomingExec || !outgoingExec) return;
  if (incomingExec.source === outgoingExec.target) return;
  const exists = graph.edges.some(
    (edge) =>
      edge.source === incomingExec.source &&
      edge.sourceHandle === incomingExec.sourceHandle &&
      edge.target === outgoingExec.target &&
      edge.targetHandle === outgoingExec.targetHandle &&
      edge.data?.kind === 'exec'
  );
  if (!exists) {
    graph.edges.push({
      id: uid('e'),
      source: incomingExec.source,
      sourceHandle: incomingExec.sourceHandle,
      target: outgoingExec.target,
      targetHandle: outgoingExec.targetHandle,
      data: { kind: 'exec' },
    });
  }
}
