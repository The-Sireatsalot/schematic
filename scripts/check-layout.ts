import { buildSeedProject } from '../src/seed';
import { layoutNodeSize } from '../src/compiler/importProgram';

const project = buildSeedProject();
let totalOverlaps = 0;

for (const graph of project.graphs) {
  const boxes = graph.nodes.map((node) => {
    const size = layoutNodeSize(node, graph, project.graphs);
    return {
      id: node.id,
      type: node.type,
      x: node.position.x,
      y: node.position.y,
      ...size,
    };
  });
  const overlaps: string[] = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const pad = 8;
      if (a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad) {
        overlaps.push(`${a.type}(${a.id}) <-> ${b.type}(${b.id})`);
      }
    }
  }
  const minX = Math.min(...boxes.map((b) => b.x));
  const maxX = Math.max(...boxes.map((b) => b.x + b.w));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxY = Math.max(...boxes.map((b) => b.y + b.h));
  console.log(
    `${graph.name}: ${boxes.length} nodes, ${overlaps.length} overlaps, bounds ${Math.round(maxX - minX)}x${Math.round(maxY - minY)}`
  );
  for (const overlap of overlaps.slice(0, 20)) console.log(`  ${overlap}`);
  totalOverlaps += overlaps.length;
}

console.log(totalOverlaps === 0 ? 'NO OVERLAPS' : `${totalOverlaps} OVERLAP(S)`);
process.exit(totalOverlaps === 0 ? 0 : 1);
