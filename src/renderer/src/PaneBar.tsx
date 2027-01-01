import { useState, type ReactNode } from 'react'
import { Handle } from './Handle'
import { movesFor } from './layout'
import { below, Menu, type MenuItem, type MenuPoint } from './Menu'
import { paneStarts, typeOf } from './paneTypes'
import { agentInUse, attempt, closePane, currentFolder, focusPane, getState, movePaneTo } from './store'

interface PaneBarProps {
  id: string
  className: string
  /** Entries for the end of the Split menu that only this pane has. */
  more?: MenuItem[]
  children: ReactNode
}

/** The bar at the top of the pane `id`, which moves it, opens things next to it and closes it. */
export function PaneBar({ id, className, more = [], children }: PaneBarProps): React.JSX.Element {
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null)
  const pane = getState().panes.find((other) => other.id === id)
  const closeNote = pane && typeOf(pane)?.closeNote

  const moves = (): MenuItem[] =>
    movesFor(getState().panes, id).map(({ label, target, side }) => ({ label, disabled: !target, run: () => target && movePaneTo(id, target, side) }))

  const starts = (): MenuItem[] => {
    const folder = currentFolder()
    return paneStarts().map(({ besideLabel, keys, open }) => ({ label: besideLabel, keys, disabled: !folder, run: () => folder && open(folder, agentInUse()) }))
  }

  return (
    <Handle panel={{ kind: 'pane', id }} className={className} moves={moves}>
      {children}
      <button
        className="split-button"
        aria-label="Split"
        aria-haspopup="menu"
        aria-expanded={!!menuAt}
        title="Open something next to this, and more"
        onClick={(event) => {
          focusPane(id) // the folder and agent are those of the pane in use
          setMenuAt(below(event.currentTarget))
        }}
      >
        <span className="split-word">Split </span>▾
      </button>
      <button className="icon" title={`Close this panel (Ctrl+Shift+W). ${closeNote ?? ''}`.trim()} aria-label="Close panel" onClick={() => void attempt(() => closePane(id))}>×</button>
      {menuAt && <Menu at={menuAt} close={() => setMenuAt(null)} items={[...starts(), ...more]} />}
    </Handle>
  )
}

/** The name of a pane in its bar, with a `detail` such as its folder below it. */
export function PaneTitle({ title, detail }: { title: string; detail?: string }): React.JSX.Element {
  return (
    <div className="titles">
      <h1>{title}</h1>
      {detail && <div className="muted small" title={detail}>{detail}</div>}
    </div>
  )
}
