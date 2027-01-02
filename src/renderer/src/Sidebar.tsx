import { useEffect, useMemo, useRef, useState } from 'react'
import type { SessionRow } from '../../shared/types'
import { CHAT_COLOURS, chooseColour, chosenColour, useChatColour } from './chatColours'
import { draggableChat, moveChatAndShow } from './chatDrag'
import { baseName } from './editor/tabs'
import { Folder, type FolderContext } from './Folder'
import { Handle } from './Handle'
import { below, Menu, type MenuItem, type MenuPoint } from './Menu'
import { sideMoves } from './panels'
import { isInRoot } from './root'
import { RootButton } from './RootButton'
import { SettingsWindow } from './Settings'
import { agentInfo, agentOf, api, attempt, can, closePane, currentFolder, getState, open, openTerminal, setShowHidden, showPalette, startNew, startNewInFolder, toggleActivity, useStore } from './store'
import { Stripe } from './Stripe'
import { shapeOf, showKind, startNaming, type Shape } from './tree'
import { TreeBar } from './TreeBar'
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
    // A fork moved to another folder, or left behind by its parent, is listed where it runs.
    if (parent && parent.row.cwd === n.row.cwd) parent.children.push(n)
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
  const { root = null, rows, convs, current, panes, showHidden, filesTick } = store
  const latest = useRef(store)
  latest.current = store
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [newMenu, setNewMenu] = useState<MenuPoint | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return
      const { focus } = latest.current
      const cwd = currentFolder()
      if (e.key === '`' && cwd) openTerminal(cwd)
      else if (e.key === ',') setShowSettings(true)
      else if (e.shiftKey && e.code === 'KeyW' && focus) void attempt(() => closePane(focus))
      else if ((e.target as Element).closest('.terminal')) return // everything else belongs to the shell
      else if (e.key === 'p' && cwd) showPalette({ mode: 'files', dir: cwd })
      else if (e.shiftKey && e.code === 'KeyF' && cwd) showPalette({ mode: 'text', dir: cwd })
      else if (e.key === 'k' && (e.target as Element).closest('.monaco-editor')) return // starts its two-key shortcuts
      else if (e.key === 'k') searchRef.current?.focus()
      else if (e.key === 'n') void attempt(startNewInFolder)
      else if (e.key === 'j') toggleActivity()
      else if (e.key === '\\' && cwd) startNew(cwd, '', true, [], latest.current.current ? agentOf(latest.current.current).id : undefined)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const archivedCount = rows.filter((r) => r.archived && isInRoot(r.cwd, root)).length
  const conv = current ? convs[current] : undefined
  const isNew = !!conv && !rows.some((r) => r.id === conv.id)
  useEffect(() => {
    if (isNew) showKind('chats')
  }, [isNew, conv?.id])

  const searching = !!search.trim()
  const here = conv?.cwd ?? root ?? undefined
  const openFiles = panes.flatMap((p) => (p.kind === 'editor' ? (p.tabs.find((t) => t.id === p.active)?.path ?? []) : [])).join('\n')
  // Everything the tree needs, replaced only when one of these changes, so it isn't drawn again for every word an agent writes.
  const [ctx, shape] = useMemo((): [FolderContext, Shape] => {
    const listed = rows.filter((r) => (showArchived || !r.archived) && isInRoot(r.cwd, root))
    // The chat in use has a place in the tree even before its first message.
    const whole = shapeOf([...new Set([...listed.map((r) => r.cwd), ...(here && isInRoot(here, root) ? [here] : [])])], root)
    const q = search.trim().toLowerCase()
    const tree = buildTree(listed.filter((r) => !q || `${r.title} ${r.cwd}`.toLowerCase().includes(q)))
    const name = (dir: string, kind: 'file' | 'folder'): void => {
      setSearch('') // a search lists only chats
      startNaming(dir, kind, whole)
    }
    const adding = (dir: string): MenuItem[] => [
      ...getState().agents.map(({ id, name }, _, all) => ({ label: all.length > 1 ? `New ${name} chat` : 'New chat', run: () => startNew(dir, '', false, [], id) })),
      { label: 'New file', run: () => name(dir, 'file') },
      { label: 'New folder', run: () => name(dir, 'folder') }
    ]
    return [
      {
        tree,
        shape: q ? shapeOf([...tree.keys()]) : whole,
        searching: !!q,
        showHidden,
        rows,
        filesTick,
        files: openFiles.split('\n'),
        newIn: isNew ? here : undefined,
        item: (n, indent) => <Item key={n.row.id} node={n} indent={indent} forkDepth={0} />,
        adding
      },
      whole
    ]
  }, [root, rows, showArchived, search, here, isNew, showHidden, filesTick, openFiles])
  const folders = useMemo(() => <ul>{ctx.shape.tops.map((dir) => <Folder key={dir} dir={dir} depth={0} ctx={ctx} />)}</ul>, [ctx])

  return (
    <nav className="sidebar" aria-label="Conversations">
      <Handle panel={{ kind: 'side', name: 'sidebar' }} className="root-bar" moves={() => sideMoves('sidebar')}><RootButton /></Handle>
      <div className="sidebar-top">
        <input ref={searchRef} type="search" placeholder="Search (Ctrl+K)" aria-label="Search conversations" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button aria-haspopup="menu" aria-expanded={!!newMenu} title="Add a chat, file or folder" onClick={(e) => setNewMenu(below(e.currentTarget))}>New</button>
      </div>
      {newMenu && (
        <Menu
          at={newMenu}
          close={() => setNewMenu(null)}
          items={[
            ...(here ? ctx.adding(here).map((i) => ({ ...i, label: `${i.label} in ${baseName(here)}` })) : []),
            { label: 'New chat in another folder…', keys: 'Ctrl+N', run: startNewInFolder }
          ]}
        />
      )}
      <TreeBar shape={shape} />
      <div className="tree">
        {folders}
        {!ctx.shape.tops.length && <p className="muted pad">{searching ? 'Nothing matches.' : 'No conversations yet.'}</p>}
      </div>
      <div className="sidebar-bottom">
        {archivedCount > 0 && (
          <label><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived ({archivedCount})</label>
        )}
        <label title="Files and folders whose names start with a dot"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show hidden</label>
        <div className="sidebar-foot">
          <UsageTotal />
          <button className="settings-button" aria-haspopup="dialog" title="Settings (Ctrl+,)" onClick={() => setShowSettings(true)}>Settings</button>
        </div>
      </div>
      {showSettings && <SettingsWindow close={() => setShowSettings(false)} />}
    </nav>
  )
}

function Item({ node, indent, forkDepth }: { node: Node; indent: number; forkDepth: number }): React.JSX.Element {
  const { row, children } = node
  const { agents, convs, current, panes, rows } = useStore()
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null)
  const [coloursAt, setColoursAt] = useState<MenuPoint | null>(null)
  const colour = useChatColour(row.id, row.cwd, rows)
  const shown = panes.some((p) => p.kind === 'chat' && p.conv === row.id)
  const conv = convs[row.id]
  const agent = agentInfo(row.agent)
  const status = conv?.asks.length ? 'asking' : conv?.running ? 'running' : ''

  /** Asks where to move this chat, and moves it there. */
  const chooseFolder = async (): Promise<void> => {
    const folder = await api.pickFolder(getState().root ?? undefined)
    if (folder) await moveChatAndShow(row.id, folder)
  }

  return (
    <li>
      <div
        className={`row ${row.id === current ? 'current' : shown ? 'shown' : ''} ${row.archived ? 'archived' : ''}`}
        style={{ paddingLeft: indent + Math.min(forkDepth, 6) * 14 }}
        {...(can(agent, 'moveChat') ? draggableChat(row) : {})}
        onContextMenu={(event) => {
          event.preventDefault()
          setMenuAt({ x: event.clientX, y: event.clientY })
        }}
      >
        <Stripe colour={colour} on="foreground" />
        <button className="row-main" onClick={(e) => void attempt(() => open(row.id, e.ctrlKey))} title={row.title} aria-current={row.id === current}>
          {forkDepth > 0 && <span className="fork-mark" aria-label="Fork">⑂</span>}
          <span className="row-title">{row.title}</span>
          {status && <span className={`dot ${status}`} title={status === 'asking' ? 'Waiting for your answer' : 'Working'} />}
          {agent !== agents[0] && <span className="badge">{agent.name}</span>}
          {row.openElsewhere && <span className="badge" title={`Open in another ${agent.program}`}>open</span>}
          <time>{ago(row.lastModified)}</time>
        </button>
        <button className="row-action" title="Open beside (Ctrl+click)" aria-label="Open beside" onClick={() => void attempt(() => open(row.id, true))}>◫</button>
        {can(agent, 'archive') && (
          <button
            className="row-action"
            title={row.archived ? 'Unarchive' : 'Archive (the conversation stays on disk)'}
            aria-label={row.archived ? 'Unarchive' : 'Archive'}
            onClick={() => void attempt(() => api.archive(row.id, !row.archived))}
          >
            {row.archived ? '↩' : '×'}
          </button>
        )}
      </div>
      {menuAt && (
        <Menu
          at={menuAt}
          close={() => setMenuAt(null)}
          items={[
            { label: 'Open', run: () => open(row.id) },
            { label: 'Open beside', keys: 'Ctrl+click', run: () => open(row.id, true) },
            { label: 'Colour…', run: () => setColoursAt(menuAt) },
            ...(can(agent, 'moveChat') ? [{ label: 'Move to another folder…', run: chooseFolder }] : []),
            ...(can(agent, 'archive') ? [{ label: row.archived ? 'Unarchive' : 'Archive', run: () => api.archive(row.id, !row.archived) }] : [])
          ]}
        />
      )}
      {coloursAt && (
        <Menu
          at={coloursAt}
          close={() => setColoursAt(null)}
          items={[
            { label: 'Automatic', checked: !chosenColour(row.id), run: () => chooseColour(row.id) },
            ...CHAT_COLOURS.map(({ id, name }) => ({ label: name, colour: id, checked: chosenColour(row.id) === id, run: () => chooseColour(row.id, id) }))
          ]}
        />
      )}
      {children.length > 0 && <ul>{children.map((c) => <Item key={c.row.id} node={c} indent={indent} forkDepth={forkDepth + 1} />)}</ul>}
    </li>
  )
}
