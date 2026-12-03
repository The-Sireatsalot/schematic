import { Copy, Link2Off, Plus, Trash2 } from 'lucide-react';

interface Props {
  screen: { x: number; y: number };
  onClose: () => void;
  onAdd: () => void;
  onDuplicate: () => void;
  onBreakLinks: () => void;
  onDelete: () => void;
}

export function NodeMenu({ screen, onClose, onAdd, onDuplicate, onBreakLinks, onDelete }: Props) {
  const left = Math.max(12, Math.min(screen.x, window.innerWidth - 220));
  const top = Math.max(12, Math.min(screen.y, window.innerHeight - 190));
  return (
    <div className="overlay-root" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="node-menu popover" style={{ left, top }} onMouseDown={(e) => e.stopPropagation()}>
        <button className="menu-row" onClick={onAdd}>
          <Plus size={14} /> Add node…
        </button>
        <button className="menu-row" onClick={onDuplicate}>
          <Copy size={14} /> Duplicate node
        </button>
        <button className="menu-row" onClick={onBreakLinks}>
          <Link2Off size={14} /> Break all links
        </button>
        <div className="popover-sep" />
        <button className="menu-row danger" onClick={onDelete}>
          <Trash2 size={14} /> Delete node
        </button>
      </div>
    </div>
  );
}
