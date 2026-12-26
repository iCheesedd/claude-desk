import { useEffect, useState } from 'react'
import type { Entry } from '../../shared/editor'
import type { SessionRow } from '../../shared/types'
import { FileRow, moveToTrash, NameInput } from './editor/FileRow'
import { baseName, openFile, reviewChanges } from './editor/tabs'
import { useChatDrop } from './chatDrag'
import { below, Menu, type MenuItem, type MenuPoint } from './Menu'
import type { Node } from './Sidebar'
import { api, attempt, filesChanged, openTerminal, showPalette, startNew, toast } from './store'
import { foldersIn, isOpen, setOpen, stopNaming, useTree, type Shape } from './tree'

// Passed down instead of read from the store, which changes with every word Claude writes.
export interface FolderContext {
  /** Conversations by the folder they run in. */
  tree: Map<string, Node[]>
  shape: Shape
  searching: boolean
  showHidden: boolean
  /** Replaced whenever folders should be read again. */
  rows: SessionRow[]
  filesTick: number
  /** Files showing in an editor. */
  files: string[]
  /** Folder of an open conversation that has no messages yet. */
  newIn?: string
  item: (n: Node, indent: number) => React.ReactNode
  /** Menu entries for adding something to a folder. */
  adding: (dir: string) => MenuItem[]
}

const MAX_FILES = 300

export function Folder({ dir, depth, ctx, mark }: { dir: string; depth: number; ctx: FolderContext; mark?: Entry['mark'] }): React.JSX.Element {
  const { hide, naming } = useTree()
  const { searching, showHidden, rows, filesTick, shape } = ctx
  const [listed, setListed] = useState<Entry[]>()
  const [menu, setMenu] = useState<{ at: MenuPoint; kind: 'add' | 'more' } | null>(null)
  const drop = useChatDrop(dir)
  const expanded = searching || isOpen(dir, shape)
  const conversations = ctx.tree.get(dir) ?? []

  useEffect(() => {
    if (!expanded || searching) return
    let stale = false
    void api.listFolder(dir, showHidden).then((d) => !stale && setListed((old) => (JSON.stringify(old) === JSON.stringify(d) ? old : d)))
    return () => {
      stale = true
    }
  }, [dir, expanded, searching, rows, filesTick, showHidden])

  const entries = searching ? [] : (listed ?? [])
  const folders = expanded ? foldersIn(dir, entries, shape) : []
  const files = hide.includes('files') ? [] : entries.filter((e) => !e.folder)
  const chats = hide.includes('chats') && !searching ? [] : conversations
  const adding = naming?.dir === dir ? naming.kind : undefined
  const create = (name?: string): void => {
    stopNaming()
    if (!name) return
    void attempt(async () => {
      const path = `${dir}/${name}`
      await (adding === 'file' ? api.createFile(path) : api.createFolder(path))
      filesChanged()
      if (adding === 'file') openFile(path)
    })
  }
  const indent = 6 + Math.min(depth, 8) * 14

  return (
    <li>
      <div
        className={`folder ${mark ?? ''} ${conversations.length ? 'has-conversations' : ''} ${ctx.newIn === dir ? 'current' : ''} ${drop.isOver ? 'drop-target' : ''}`}
        style={{ paddingLeft: indent }}
        {...drop.target}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ at: { x: e.clientX, y: e.clientY }, kind: 'more' })
        }}
      >
        <button className="folder-main" title={dir} aria-expanded={expanded} onClick={() => setOpen(dir, !expanded)}>
          <span className="chevron" aria-hidden>▶</span>
          <span>{baseName(dir)}</span>
        </button>
        <button
          className="row-action"
          title="Add a chat, file or folder here (Ctrl+click starts a chat beside)"
          aria-label={`Add to ${dir}`}
          aria-haspopup="menu"
          aria-expanded={menu?.kind === 'add'}
          onClick={(e) => (e.ctrlKey ? startNew(dir, '', true) : setMenu({ at: below(e.currentTarget), kind: 'add' }))}
        >
          +
        </button>
        <button
          className="row-action"
          title="More"
          aria-label={`Menu for ${dir}`}
          aria-haspopup="menu"
          aria-expanded={menu?.kind === 'more'}
          onClick={(e) => setMenu({ at: below(e.currentTarget), kind: 'more' })}
        >
          ⋯
        </button>
      </div>
      {menu && (
        <Menu
          at={menu.at}
          close={() => setMenu(null)}
          items={menu.kind === 'add' ? ctx.adding(dir) : [
            ...ctx.adding(dir),
            { label: 'New chat beside', run: () => startNew(dir, '', true) },
            { label: 'Open terminal here', run: () => openTerminal(dir) },
            { label: 'Search in this folder', run: () => showPalette({ mode: 'text', dir }) },
            { label: 'Review changes', run: () => reviewChanges(dir) },
            { label: 'Show in file manager', run: () => api.showFolder(dir) },
            {
              label: 'Copy path',
              run: async () => {
                await api.copy(dir)
                toast('Path copied.')
              }
            },
            { label: 'Move to trash', disabled: depth === 0, run: () => moveToTrash(dir) }
          ]}
        />
      )}
      {expanded && (
        <ul>
          {chats.map((n) => ctx.item(n, indent + 15))}
          {adding && <li className="file" style={{ paddingLeft: indent }}><NameInput label={adding === 'file' ? 'File name' : 'Folder name'} done={create} /></li>}
          {folders.map((d) => <Folder key={d} dir={d} depth={depth + 1} ctx={ctx} mark={listed?.find((e) => e.path === d)?.mark} />)}
          {files.slice(0, MAX_FILES).map((f) => <FileRow key={f.path} entry={f} indent={indent} active={ctx.files.includes(f.path)} />)}
          {files.length > MAX_FILES && <li className="muted small" style={{ paddingLeft: indent + 15 }}>{files.length - MAX_FILES} more files. Press Ctrl+P to find one.</li>}
          {listed && !listed.length && !folders.length && !conversations.length && !adding && <li className="muted small" style={{ paddingLeft: indent + 15 }}>Empty</li>}
        </ul>
      )}
    </li>
  )
}
