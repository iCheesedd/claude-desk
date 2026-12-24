import { useEffect, useMemo, useRef, useState } from 'react'
import type { SessionRow } from '../../shared/types'
import { Folder, isInside, type FolderContext } from './Folder'
import { api, attempt, closePane, currentFolder, open, openTerminal, setShowHidden, showPalette, startNew, startNewInFolder, toggleActivity, useStore } from './store'
import { UsageTotal } from './Usage'

export interface Node {
  row: SessionRow
  children: Node[]
  latest: number
}

function buildTree(rows: SessionRow[]): Map<string, Node[]> {
  const nodes = new Map(rows.map((row) => [row.id, { row, children: [], latest: row.lastModified } as Node]))
  const roots: Node[] = []
  for (const n of nodes.values()) {
    const parent = n.row.forkedFrom && nodes.get(n.row.forkedFrom.sessionId)
    if (parent) parent.children.push(n)
    else roots.push(n)
  }
  const settle = (n: Node): number => {
    n.children.sort((a, b) => a.row.lastModified - b.row.lastModified)
    return (n.latest = Math.max(n.row.lastModified, ...n.children.map(settle)))
  }
  roots.forEach(settle)
  roots.sort((a, b) => b.latest - a.latest)
  return Map.groupBy(roots, (n) => n.row.cwd)
}

export function ago(ms: number): string {
  const min = Math.floor((Date.now() - ms) / 60_000)
  if (min < 1) return 'now'
  if (min < 60) return `${min}m`
  if (min < 1440) return `${Math.floor(min / 60)}h`
  return `${Math.floor(min / 1440)}d`
}

export function Sidebar(): React.JSX.Element {
  const store = useStore()
  const { rows, convs, current, panes } = store
  const latest = useRef(store)
  latest.current = store
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return
      const { focus } = latest.current
      const cwd = currentFolder()
      if (e.key === '`' && cwd) openTerminal(cwd)
      else if (e.shiftKey && e.code === 'KeyW' && focus) void attempt(() => closePane(focus))
      else if ((e.target as Element).closest('.terminal')) return // everything else belongs to the shell
      else if (e.key === 'p' && cwd) showPalette({ mode: 'files', dir: cwd })
      else if (e.shiftKey && e.code === 'KeyF' && cwd) showPalette({ mode: 'text', dir: cwd })
      else if (e.key === 'k' && (e.target as Element).closest('.monaco-editor')) return // starts its two-key shortcuts
      else if (e.key === 'k') searchRef.current?.focus()
      else if (e.key === 'n') void attempt(startNewInFolder)
      else if (e.key === 'j') toggleActivity()
      else if (e.key === '\\' && cwd) startNew(cwd, '', true)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const archivedCount = rows.filter((r) => r.archived).length
  const tree = useMemo(() => {
    const q = search.trim().toLowerCase()
    return buildTree(rows.filter((r) => (showArchived || !r.archived) && (!q || `${r.title} ${r.cwd}`.toLowerCase().includes(q))))
  }, [rows, search, showArchived])

  // Top level: folders with conversations that aren't inside another such folder.
  const tops = [...tree.keys()].filter((cwd) => ![...tree.keys()].some((other) => isInside(cwd, other)))
  const conv = current ? convs[current] : undefined
  const files = panes.flatMap((p) => (p.kind === 'editor' ? (p.tabs.find((t) => t.id === p.active)?.path ?? []) : []))
  const ctx: FolderContext = {
    files,
    tree,
    searching: !!search.trim(),
    newIn: conv && !rows.some((r) => r.id === conv.id) ? conv.cwd : undefined,
    item: (n, indent) => <Item key={n.row.id} node={n} indent={indent} forkDepth={0} />
  }

  return (
    <nav className="sidebar" aria-label="Conversations">
      <div className="sidebar-top">
        <input ref={searchRef} type="search" placeholder="Search (Ctrl+K)" aria-label="Search conversations" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button onClick={() => void attempt(startNewInFolder)} title="New conversation in a folder (Ctrl+N)">New</button>
      </div>
      <div className="tree">
        <ul>{tops.map((dir) => <Folder key={dir} dir={dir} depth={0} ctx={ctx} />)}</ul>
        {!tree.size && <p className="muted pad">{search ? 'Nothing matches.' : 'No conversations yet.'}</p>}
      </div>
      <div className="sidebar-bottom">
        {archivedCount > 0 && (
          <label><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived ({archivedCount})</label>
        )}
        <label title="Files and folders whose names start with a dot"><input type="checkbox" checked={store.showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show hidden</label>
        <UsageTotal />
      </div>
    </nav>
  )
}

function Item({ node, indent, forkDepth }: { node: Node; indent: number; forkDepth: number }): React.JSX.Element {
  const { row, children } = node
  const { convs, current, panes } = useStore()
  const shown = panes.some((p) => p.kind === 'chat' && p.conv === row.id)
  const conv = convs[row.id]
  const status = conv?.asks.length ? 'asking' : conv?.running ? 'running' : ''
  return (
    <li>
      <div className={`row ${row.id === current ? 'current' : shown ? 'shown' : ''} ${row.archived ? 'archived' : ''}`} style={{ paddingLeft: indent + Math.min(forkDepth, 6) * 14 }}>
        <button className="row-main" onClick={(e) => void attempt(() => open(row.id, e.ctrlKey))} title={row.title} aria-current={row.id === current}>
          {forkDepth > 0 && <span className="fork-mark" aria-label="Fork">⑂</span>}
          <span className="row-title">{row.title}</span>
          {status && <span className={`dot ${status}`} title={status === 'asking' ? 'Waiting for your answer' : 'Working'} />}
          {row.openElsewhere && <span className="badge" title="Open in another Claude Code">open</span>}
          <time>{ago(row.lastModified)}</time>
        </button>
        <button className="row-action" title="Open beside (Ctrl+click)" aria-label="Open beside" onClick={() => void attempt(() => open(row.id, true))}>◫</button>
        <button
          className="row-action"
          title={row.archived ? 'Unarchive' : 'Archive (the conversation stays on disk)'}
          aria-label={row.archived ? 'Unarchive' : 'Archive'}
          onClick={() => void attempt(() => api.archive(row.id, !row.archived))}
        >
          {row.archived ? '↩' : '×'}
        </button>
      </div>
      {children.length > 0 && <ul>{children.map((c) => <Item key={c.row.id} node={c} indent={indent} forkDepth={forkDepth + 1} />)}</ul>}
    </li>
  )
}
