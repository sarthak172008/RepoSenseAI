import { useMemo, useState } from 'react';
import { ArrowRight, FileCode2, Layers } from 'lucide-react';
import type { ArchitectureEdge, ArchitectureNode } from '../types/repo';

interface ArchitectureDiagramProps {
  pattern: string;
  overview: string;
  dataFlowSummary: string;
  nodes: ArchitectureNode[];
  edges: ArchitectureEdge[];
  onSelectFile: (path: string) => void;
}

const LAYER_ORDER: Record<string, number> = {
  client: 0,
  frontend: 0,
  ui: 0,
  api: 1,
  gateway: 1,
  router: 1,
  service: 2,
  core: 2,
  logic: 2,
  data: 3,
  storage: 3,
  db: 3,
  config: 4,
  infra: 4,
};

function getLayerRank(layer: string): number {
  const key = layer.toLowerCase().trim();
  for (const [k, rank] of Object.entries(LAYER_ORDER)) {
    if (key.includes(k)) return rank;
  }
  return 2;
}

function getLayerAccent(layer: string): { border: string; label: string } {
  const rank = getLayerRank(layer);
  if (rank === 0) return { border: 'border-sky-500/40', label: 'text-sky-400' };
  if (rank === 1) return { border: 'border-indigo-400/40', label: 'text-indigo-300' };
  if (rank === 2) return { border: 'border-emerald-500/40', label: 'text-emerald-400' };
  if (rank === 3) return { border: 'border-amber-500/40', label: 'text-amber-300' };
  return { border: 'border-slate-600/60', label: 'text-slate-400' };
}

export function ArchitectureDiagram({
  pattern,
  overview,
  dataFlowSummary,
  nodes,
  edges,
  onSelectFile,
}: ArchitectureDiagramProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    nodes[0]?.id ?? null,
  );

  const sortedNodes = useMemo(() => {
    return [...nodes].sort((a, b) => getLayerRank(a.layer) - getLayerRank(b.layer));
  }, [nodes]);

  const selectedNode = useMemo(
    () => sortedNodes.find((n) => n.id === selectedNodeId) ?? sortedNodes[0] ?? null,
    [sortedNodes, selectedNodeId],
  );

  const connectedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return edges.filter(
      (e) => e.from === selectedNode.id || e.to === selectedNode.id,
    );
  }, [edges, selectedNode]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, ArchitectureNode>();
    for (const n of sortedNodes) map.set(n.id, n);
    return map;
  }, [sortedNodes]);

  // SVG Layout calculation for clean left-to-right topological nodes
  const svgLayout = useMemo(() => {
    const count = sortedNodes.length;
    if (count === 0) return { width: 720, height: 180, positions: new Map<string, { x: number; y: number }>() };

    const cols = Math.min(3, count);
    const rows = Math.ceil(count / cols);
    const colWidth = 250;
    const rowHeight = 112;
    const padX = 24;
    const padY = 24;
    const width = cols * colWidth + padX * 2;
    const height = rows * rowHeight + padY * 2;

    const positions = new Map<string, { x: number; y: number }>();
    sortedNodes.forEach((node, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      positions.set(node.id, {
        x: padX + col * colWidth + 105,
        y: padY + row * rowHeight + 42,
      });
    });

    return { width, height, positions };
  }, [sortedNodes]);

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <Layers className="w-3.5 h-3.5 text-sky-400" />
          <span>Architectural Pattern:</span>
          <span className="font-medium text-slate-100">{pattern}</span>
        </div>
        <p className="text-[14.5px] leading-relaxed text-slate-300">{overview}</p>
        <p className="text-[13.5px] leading-relaxed text-slate-400">
          <span className="text-slate-200 font-medium">Data Flow: </span>
          {dataFlowSummary}
        </p>
      </div>

      {sortedNodes.length > 0 && (
        <div className="border border-slate-800 rounded-lg bg-[#0B0F17] p-4 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <span className="text-xs font-medium text-slate-300">
              System Component Map
            </span>
            <span className="text-xs text-slate-500">
              Select a component to inspect connections and files
            </span>
          </div>

          <div className="overflow-x-auto">
            <svg
              viewBox={`0 0 ${svgLayout.width} ${svgLayout.height}`}
              className="w-full min-w-[540px] h-auto select-none"
              role="img"
              aria-label="Repository architecture component diagram"
            >
              <defs>
                <marker
                  id="arrow-default"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
                </marker>
                <marker
                  id="arrow-active"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#38BDF8" />
                </marker>
              </defs>

              {edges.map((edge, idx) => {
                const fromPos = svgLayout.positions.get(edge.from);
                const toPos = svgLayout.positions.get(edge.to);
                if (!fromPos || !toPos) return null;

                const isHighlighted =
                  selectedNode &&
                  (edge.from === selectedNode.id || edge.to === selectedNode.id);

                const dx = toPos.x - fromPos.x;
                const dy = toPos.y - fromPos.y;
                const dist = Math.hypot(dx, dy) || 1;
                const ux = dx / dist;
                const uy = dy / dist;

                const startX = fromPos.x + ux * 88;
                const startY = fromPos.y + uy * 26;
                const endX = toPos.x - ux * 88;
                const endY = toPos.y - uy * 26;

                const midX = (startX + endX) / 2;
                const midY = (startY + endY) / 2 - 10;

                return (
                  <g key={`${edge.from}-${edge.to}-${idx}`}>
                    <path
                      d={`M ${startX} ${startY} Q ${midX} ${midY} ${endX} ${endY}`}
                      fill="none"
                      stroke={isHighlighted ? '#38BDF8' : '#334155'}
                      strokeWidth={isHighlighted ? 2 : 1.25}
                      strokeDasharray={isHighlighted ? undefined : '4 3'}
                      markerEnd={
                        isHighlighted ? 'url(#arrow-active)' : 'url(#arrow-default)'
                      }
                    />
                  </g>
                );
              })}

              {sortedNodes.map((node) => {
                const pos = svgLayout.positions.get(node.id);
                if (!pos) return null;
                const isSelected = selectedNode?.id === node.id;
                const isRelated =
                  selectedNode &&
                  edges.some(
                    (e) =>
                      (e.from === selectedNode.id && e.to === node.id) ||
                      (e.to === selectedNode.id && e.from === node.id),
                  );

                return (
                  <g
                    key={node.id}
                    transform={`translate(${pos.x - 95}, ${pos.y - 30})`}
                    onClick={() => setSelectedNodeId(node.id)}
                    className="cursor-pointer"
                  >
                    <rect
                      width="190"
                      height="60"
                      rx="6"
                      fill={isSelected ? '#152238' : '#111827'}
                      stroke={
                        isSelected
                          ? '#38BDF8'
                          : isRelated
                            ? '#64748B'
                            : '#1E293B'
                      }
                      strokeWidth={isSelected ? 1.75 : 1}
                    />
                    <text
                      x="12"
                      y="21"
                      fill={isSelected ? '#38BDF8' : '#94A3B8'}
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {node.layer}
                    </text>
                    <text
                      x="12"
                      y="41"
                      fill="#F1F5F9"
                      fontSize="12.5"
                      fontWeight="600"
                      fontFamily="Plus Jakarta Sans, sans-serif"
                    >
                      {node.label.length > 22
                        ? `${node.label.slice(0, 21)}…`
                        : node.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {selectedNode && (
            <div className="pt-3 border-t border-slate-800/80 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs">
                  <span className={`font-mono ${getLayerAccent(selectedNode.layer).label}`}>
                    {selectedNode.layer}
                  </span>
                  <span className="text-slate-600">·</span>
                  <span className="font-semibold text-slate-100 text-sm">
                    {selectedNode.label}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-300">
                  {selectedNode.description}
                </p>

                {selectedNode.files.length > 0 && (
                  <div className="pt-2 flex flex-wrap gap-2">
                    {selectedNode.files.map((file) => (
                      <button
                        key={file}
                        type="button"
                        onClick={() => onSelectFile(file)}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-slate-900 border border-slate-800 hover:border-sky-500/60 text-[11px] font-mono text-sky-300 transition-colors"
                      >
                        <FileCode2 className="w-3 h-3" />
                        {file}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <span className="text-xs font-medium text-slate-400">
                  Component Interactions
                </span>
                {connectedEdges.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No direct edges recorded for this node.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {connectedEdges.map((edge, idx) => {
                      const fromLabel = nodeMap.get(edge.from)?.label ?? edge.from;
                      const toLabel = nodeMap.get(edge.to)?.label ?? edge.to;
                      return (
                        <div
                          key={idx}
                          className="flex items-center gap-2 text-xs text-slate-300"
                        >
                          <span className="font-medium text-slate-200">{fromLabel}</span>
                          <ArrowRight className="w-3 h-3 text-sky-400 shrink-0" />
                          <span className="font-medium text-slate-200">{toLabel}</span>
                          <span className="text-slate-500 truncate">({edge.label})</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
