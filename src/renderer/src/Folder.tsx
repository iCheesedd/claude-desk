import { useEffect, useState } from 'react'
import { below, Menu, type MenuPoint } from './Menu'
import type { Node } from './Sidebar'
import { api, openTerminal, startNew, toast, useStore } from './store'

export interface FolderContext {
  /** Conversations by the folder they run in. */
  tree: Map<string, Node[]>
  searching: boolean
  /** Folder of an open conversation that has no messages yet. */
  newIn?: string
  item: (n: Node, indent: number) => React.ReactNode
}

export const isInside = (dir: string, parent: string): boolean =>
  dir !== parent && dir.startsWith(parent.endsWith('/') ? parent : `${parent}/`)

const baseName = (dir: string): string => dir.split('/').filter(Boolean).pop() ?? dir

// Only folders you opened or closed by hand are remembered.
const toggled: Record<string, boolean> = JSON.parse(localStorage.getItem('folders') ?? '{}')

/** The folder directly inside `parent` on the way to `dir`. */
const stepTowards = (dir: string, parent: string): string => {
  const base = parent.endsWith('/') ? parent : `${parent}/`
  return base + dir.slice(base.length).split('/')[0]
}

export function Folder({ dir, depth, ctx }: { dir: string; depth: number; ctx: FolderContext }): React.JSX.Element {
  const { rows } = useStore()
  const conversations = ctx.tree.get(dir) ?? []
  const used = [...ctx.tree.keys()].filter((d) => isInside(d, dir)).map((d) => stepTowards(d, dir))
  const [choice, setChoice] = useState<boolean | undefined>(toggled[dir])
  const [listed, setListed] = useState<string[]>()
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null)
  const expanded = ctx.searching || (choice ?? (conversations.length > 0 || used.length > 0))

  // `rows` is replaced whenever something changes, so folders Claude creates show up too.
  useEffect(() => {
    if (!expanded || ctx.searching) return
    let stale = false
    void api.subfolders(dir).then((d) => !stale && setListed(d))
    return () => {
      stale = true
    }
  }, [dir, expanded, ctx.searching, rows])

  const folders = [...new Set([...used, ...(ctx.searching ? [] : (listed ?? []))])].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  )
  const toggle = (): void => {
    toggled[dir] = !expanded
    localStorage.setItem('folders', JSON.stringify(toggled))
    setChoice(!expanded)
  }
  const indent = 6 + Math.min(depth, 8) * 14

  return (
    <li>
      <div
        className={`folder ${conversations.length ? 'has-conversations' : ''} ${ctx.newIn === dir ? 'current' : ''}`}
        style={{ paddingLeft: indent }}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenuAt({ x: e.clientX, y: e.clientY })
        }}
      >
        <button className="folder-main" title={dir} aria-expanded={expanded} onClick={toggle}>
          <span className="chevron" aria-hidden>▶</span>
          <span>{baseName(dir)}</span>
        </button>
        <button className="row-action" title={`New conversation in ${dir} (Ctrl+click opens it beside)`} aria-label={`New conversation in ${dir}`} onClick={(e) => startNew(dir, '', e.ctrlKey)}>+</button>
        <button
          className="row-action"
          title="More"
          aria-label={`Menu for ${dir}`}
          aria-haspopup="menu"
          aria-expanded={!!menuAt}
          onClick={(e) => setMenuAt(below(e.currentTarget))}
        >
          ⋯
        </button>
      </div>
      {menuAt && (
        <Menu
          at={menuAt}
          close={() => setMenuAt(null)}
          items={[
            { label: 'New conversation here', run: () => startNew(dir) },
            { label: 'New conversation beside', run: () => startNew(dir, '', true) },
            { label: 'Open terminal here', run: () => openTerminal(dir) },
            { label: 'Show in file manager', run: () => api.showFolder(dir) },
            {
              label: 'Copy path',
              run: async () => {
                await api.copy(dir)
                toast('Path copied.')
              }
            }
          ]}
        />
      )}
      {expanded && (
        <ul>
          {conversations.map((n) => ctx.item(n, indent + 15))}
          {folders.map((d) => <Folder key={d} dir={d} depth={depth + 1} ctx={ctx} />)}
          {listed && !folders.length && !conversations.length && <li className="muted small" style={{ paddingLeft: indent + 15 }}>No subfolders</li>}
        </ul>
      )}
    </li>
  )
}
