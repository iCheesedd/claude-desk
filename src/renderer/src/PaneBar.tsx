import type { ReactNode } from 'react'
import { Handle } from './Handle'
import { movesFor } from './layout'
import type { MenuItem } from './Menu'
import { getState, movePaneTo } from './store'

/** The bar at the top of the pane `id`, which moves it. */
export function PaneBar({ id, className, children }: { id: string; className: string; children: ReactNode }): React.JSX.Element {
  const moves = (): MenuItem[] =>
    movesFor(getState().panes, id).map(({ label, target, side }) => ({ label, disabled: !target, run: () => target && movePaneTo(id, target, side) }))

  return <Handle panel={{ kind: 'pane', id }} className={className} moves={moves}>{children}</Handle>
}
