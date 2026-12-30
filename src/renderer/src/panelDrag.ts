import { useSyncExternalStore } from 'react'
import type { SidePanel } from './panels'

// Which panel is being dragged. Dragging starts at a `Handle`, and `Panes` and the window decide where it can land.

export type DraggedPanel = { kind: 'pane'; id: string } | { kind: 'side'; name: SidePanel }

/** Our own type, so that text boxes, editors and folders don't accept a panel. */
export const PANEL_TYPE = 'application/x-claude-desk-panel'

let dragged: DraggedPanel | undefined
const listeners = new Set<() => void>()

/** Notes that `panel` is being dragged, or nothing any more. */
export function setDragged(panel: DraggedPanel | undefined): void {
  dragged = panel
  listeners.forEach((notify) => notify())
}

/** Returns the panel being dragged, and redraws the component when that changes. */
export function useDragged(): DraggedPanel | undefined {
  return useSyncExternalStore((notify) => {
    listeners.add(notify)
    return () => listeners.delete(notify)
  }, () => dragged)
}
