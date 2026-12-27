import { useState } from 'react'
import { below, Menu, type MenuPoint } from './Menu'
import { chooseOtherRoot, chooseRoot, isInRoot, rootLabel, useRecentRoots } from './root'
import { useStore } from './store'

/** Shows which folder the sidebar is limited to, with a menu to switch to another. */
export function RootButton(): React.JSX.Element {
  const { root = null, convs } = useStore()
  const recentRoots = useRecentRoots()
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null)

  // Claude goes on working in chats of other roots, and may need an answer there.
  const waiting = Object.values(convs).filter((conv) => conv.asks.length > 0 && !isInRoot(conv.cwd, root))
  const otherRoots = recentRoots.filter((folder) => folder !== root)

  return (
    <>
      <button
        className="root-button"
        title={root ? `Showing only ${root}` : 'Showing all folders'}
        aria-haspopup="menu"
        aria-expanded={!!menuAt}
        onClick={(event) => setMenuAt(below(event.currentTarget))}
      >
        <span className="root-name">{rootLabel(root)}</span>
        {waiting.length > 0 && <span className="dot asking" title={`Waiting for your answer in ${waiting[0].cwd}`} />}
        <span aria-hidden>▾</span>
      </button>
      {menuAt && (
        <Menu
          at={menuAt}
          close={() => setMenuAt(null)}
          items={[
            ...otherRoots.map((folder) => ({ label: rootLabel(folder), run: () => chooseRoot(folder) })),
            { label: 'Choose a folder…', run: chooseOtherRoot },
            ...(root ? [{ label: 'All folders', run: () => chooseRoot(null) }] : [])
          ]}
        />
      )}
    </>
  )
}
