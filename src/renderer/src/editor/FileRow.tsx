import { useState } from 'react'
import type { Entry } from '../../../shared/editor'
import { below, Menu, type MenuPoint } from '../Menu'
import { api, attempt, filesChanged, toast, openPage } from '../store'
import { baseName, closePath, dirName, openFile } from './tabs'

/** Type a name in place. Enter accepts, Escape or clicking away gives up. */
export function NameInput({ initial = '', label, done }: { initial?: string; label: string; done: (name?: string) => void }): React.JSX.Element {
  return (
    <input
      autoFocus
      className="name-input"
      aria-label={label}
      placeholder={label}
      defaultValue={initial}
      onFocus={(e) => e.target.setSelectionRange(0, initial.lastIndexOf('.') > 0 ? initial.lastIndexOf('.') : initial.length)}
      onBlur={() => done()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') done()
        if (e.key !== 'Enter') return
        e.preventDefault() // focus is about to move, and the line break would land there
        const name = e.currentTarget.value.trim()
        done(name && name !== initial ? name : undefined)
      }}
    />
  )
}

/** Files that can also be shown as a page. */
const IS_PAGE = /\.html?$/i

export async function moveToTrash(path: string): Promise<void> {
  if (!(await closePath(path))) return
  await api.trash(path)
  filesChanged()
  toast(`${baseName(path)} is in the trash.`)
}

export function FileRow({ entry, indent, active }: { entry: Entry; indent: number; active: boolean }): React.JSX.Element {
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null)
  const [naming, setNaming] = useState(false)
  const { path, mark } = entry

  const rename = (name?: string): void => {
    setNaming(false)
    if (!name) return
    void attempt(async () => {
      if (!(await closePath(path))) return
      const to = `${dirName(path)}/${name}`
      await api.renamePath(path, to)
      filesChanged()
      openFile(to)
    })
  }

  return (
    <li>
      <div
        className={`file ${active ? 'current' : ''} ${mark ?? ''}`}
        style={{ paddingLeft: indent }}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenuAt({ x: e.clientX, y: e.clientY })
        }}
      >
        {naming ? (
          <NameInput initial={baseName(path)} label="New name" done={rename} />
        ) : (
          <>
            <button className="file-main" title={path} onClick={(e) => openFile(path, { beside: e.ctrlKey })}>{baseName(path)}</button>
            {mark && <span className="mark" title={mark === 'new' ? 'New since the last commit' : 'Changed since the last commit'}>{mark === 'new' ? 'N' : 'M'}</span>}
            <button className="row-action" title="More" aria-label={`Menu for ${baseName(path)}`} aria-haspopup="menu" onClick={(e) => setMenuAt(below(e.currentTarget))}>⋯</button>
          </>
        )}
      </div>
      {menuAt && (
        <Menu
          at={menuAt}
          close={() => setMenuAt(null)}
          items={[
            { label: 'Open', run: () => openFile(path) },
            { label: 'Open beside', run: () => openFile(path, { beside: true }) },
            ...(IS_PAGE.test(path) ? [{ label: 'Open as page', run: () => openPage({ file: path }) }] : []),
            { label: 'See changes', disabled: !mark, run: () => openFile(path, { view: 'changes' }) },
            { label: 'Rename', run: () => setNaming(true) },
            { label: 'Move to trash', run: () => moveToTrash(path) },
            { label: 'Copy path', run: () => api.copy(path) }
          ]}
        />
      )}
    </li>
  )
}
