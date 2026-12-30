import { useState, type ReactNode } from 'react'
import { Menu, type MenuItem, type MenuPoint } from './Menu'
import { PANEL_TYPE, setDragged, type DraggedPanel } from './panelDrag'

interface HandleProps {
  panel: DraggedPanel
  className: string
  /** Returns the menu for moving the panel without dragging. */
  moves: () => MenuItem[]
  children: ReactNode
}

/** The bar at the top of a panel. Drag it to move the panel, or right-click it for a menu that does the same. */
export function Handle({ panel, className, moves, children }: HandleProps): React.JSX.Element {
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null)

  return (
    <header
      className={`handle ${className}`}
      draggable
      // Dragging in a text field selects its text.
      onPointerDownCapture={(event) => (event.currentTarget.draggable = !(event.target as Element).closest('input'))}
      onDragStart={(event) => {
        event.dataTransfer.setData(PANEL_TYPE, 'panel')
        event.dataTransfer.effectAllowed = 'move'
        // Changing the page while the drag starts would end it.
        setTimeout(() => setDragged(panel))
      }}
      onDragEnd={() => setTimeout(() => setDragged(undefined))}
      onContextMenu={(event) => {
        // The menu itself is inside this bar, and text fields have a menu of their own.
        if ((event.target as Element).closest('input, .menu')) return

        event.preventDefault()
        setMenuAt({ x: event.clientX, y: event.clientY })
      }}
    >
      {children}
      {menuAt && <Menu at={menuAt} close={() => setMenuAt(null)} items={moves()} />}
    </header>
  )
}
