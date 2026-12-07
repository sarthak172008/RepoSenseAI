import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileCode2, Folder, FolderOpen, Search, Sparkles } from 'lucide-react';
import type { TreeEntry } from '../types/repo';

interface FolderTreeProps {
  entries: TreeEntry[];
  sampledPaths: string[];
  selectedFilePath: string | null;
  onSelectFile: (path: string) => void;
}

interface TreeNode {
  name: string;
  path: string;
  type: 'tree' | 'blob';
  size?: number;
  children: TreeNode[];
}

function buildHierarchy(entries: TreeEntry[]): TreeNode[] {
  const root: TreeNode[] = [];
  const dirMap = new Map<string, TreeNode>();

  const ensureDir = (dirPath: string): TreeNode => {
    const existing = dirMap.get(dirPath);
    if (existing) return existing;

    const parts = dirPath.split('/');
    const name = parts[parts.length - 1];
    const node: TreeNode = {
      name,
      path: dirPath,
      type: 'tree',
      children: [],
    };
    dirMap.set(dirPath, node);

    if (parts.length === 1) {
      root.push(node);
    } else {
      const parentPath = parts.slice(0, -1).join('/');
      const parent = ensureDir(parentPath);
      parent.children.push(node);
    }
    return node;
  };

  for (const entry of entries) {
    if (entry.type === 'tree') {
      ensureDir(entry.path);
    } else {
      const parts = entry.path.split('/');
      const name = parts[parts.length - 1];
      const fileNode: TreeNode = {
        name,
        path: entry.path,
        type: 'blob',
        size: entry.size,
        children: [],
      };
      if (parts.length === 1) {
        root.push(fileNode);
      } else {
        const parentPath = parts.slice(0, -1).join('/');
        const parent = ensureDir(parentPath);
        parent.children.push(fileNode);
      }
    }
  }

  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'tree' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const n of nodes) {
      if (n.children.length > 0) sortNodes(n.children);
    }
  };

  sortNodes(root);
  return root;
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FolderTree({
  entries,
  sampledPaths,
  selectedFilePath,
  onSelectFile,
}: FolderTreeProps) {
  const [query, setQuery] = useState('');
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    for (const entry of entries) {
      if (entry.type === 'tree' && !entry.path.includes('/')) {
        initial.add(entry.path);
      }
    }
    return initial;
  });

  const sampledSet = useMemo(() => new Set(sampledPaths), [sampledPaths]);

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) => e.type === 'blob' && e.path.toLowerCase().includes(q),
    );
  }, [entries, query]);

  const hierarchy = useMemo(
    () => buildHierarchy(filteredEntries),
    [filteredEntries],
  );

  const toggleDir = (dirPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const isFiltering = query.trim().length > 0;

  const renderNode = (node: TreeNode, depth: number) => {
    if (node.type === 'tree') {
      const isOpen = isFiltering || expandedDirs.has(node.path);
      return (
        <div key={node.path}>
          <button
            type="button"
            onClick={() => toggleDir(node.path)}
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            className="w-full flex items-center gap-2 py-1.5 pr-2 text-left text-[12.5px] text-slate-300 hover:bg-slate-800/60 hover:text-slate-100 rounded transition-colors"
          >
            {isOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            {isOpen ? (
              <FolderOpen className="w-3.5 h-3.5 text-sky-400/80 shrink-0" />
            ) : (
              <Folder className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
            <span className="truncate font-medium">{node.name}</span>
          </button>
          {isOpen && node.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    const isSelected = selectedFilePath === node.path;
    const isSampled = sampledSet.has(node.path);

    return (
      <button
        key={node.path}
        type="button"
        onClick={() => onSelectFile(node.path)}
        style={{ paddingLeft: `${depth * 14 + 24}px` }}
        className={`w-full flex items-center justify-between gap-2 py-1.5 pr-2 text-left text-[12.5px] rounded transition-colors ${
          isSelected
            ? 'bg-sky-500/15 text-sky-200'
            : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100'
        }`}
        title={node.path}
      >
        <span className="flex items-center gap-2 min-w-0">
          <FileCode2
            className={`w-3.5 h-3.5 shrink-0 ${
              isSelected ? 'text-sky-400' : 'text-slate-500'
            }`}
          />
          <span className="truncate font-mono text-[12px]">{node.name}</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          {isSampled && (
            <span
              title="Included in AI analysis context"
              className="text-[10px] font-mono text-emerald-400"
            >
              AI
            </span>
          )}
          {node.size !== undefined && (
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              {formatBytes(node.size)}
            </span>
          )}
        </span>
      </button>
    );
  };

  return (
    <div className="flex flex-col h-full">
      <div className="p-3 border-b border-slate-800/80">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <h3 className="text-xs font-semibold text-slate-200 tracking-wide">
            Repository Files
          </h3>
          <span className="text-[11px] font-mono tabular-nums text-slate-400 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-emerald-400" />
            {sampledPaths.length} sampled
          </span>
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter files by path..."
            className="w-full bg-[#0B0F17] border border-slate-800 rounded-md pl-8 pr-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-sky-500/70"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-0.5 max-h-[540px] lg:max-h-[calc(100vh-280px)]">
        {hierarchy.length === 0 ? (
          <div className="py-8 px-3 text-center text-xs text-slate-500">
            No matching files found for "{query}".
          </div>
        ) : (
          hierarchy.map((node) => renderNode(node, 0))
        )}
      </div>

      <div className="px-3 py-2 border-t border-slate-800/80 text-[11px] text-slate-500">
        Click any file to view source and generate a file explanation.
      </div>
    </div>
  );
}
