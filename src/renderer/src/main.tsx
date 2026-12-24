import { Fragment, lazy, Suspense, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { ActivityPanel } from './Activity'
import { Chat } from './Chat'
import { Palette } from './editor/Palette'
import { Sidebar } from './Sidebar'
import { attempt, focusPane, init, resizePanes, startNewInFolder, useStore, type Pane } from './store'
import { TerminalPane } from './TerminalPane'
import './styles.css'
import './editor/files.css'

// Loaded the first time you open a file.
const EditorPane = lazy(() => import('./editor/EditorPane'))

const NAMES = { chat: 'Conversation', terminal: 'Terminal', editor: 'Editor' }

const MIN_WIDTH = 280

/** Drag, or focus and use the arrow keys, to share the width between two panes. */
function Divider({ left, right }: { left: Pane; right: Pane }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const move = (by: number): void => {
    const a = ref.current!.previousElementSibling!.clientWidth
    const b = ref.current!.nextElementSibling!.clientWidth
    const width = Math.min(Math.max(a + by, MIN_WIDTH), a + b - MIN_WIDTH)
    if (a + b < 2 * MIN_WIDTH) return
    const total = left.size + right.size
    resizePanes({ [left.id]: (total * width) / (a + b), [right.id]: (total * (a + b - width)) / (a + b) })
  }
  return (
    <div
      ref={ref}
      className="divider"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize panes"
      tabIndex={0}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
        const r = e.currentTarget.getBoundingClientRect()
        move(e.clientX - (r.left + r.width / 2))
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') move(-30)
        if (e.key === 'ArrowRight') move(30)
      }}
    />
  )
}

function App(): React.JSX.Element {
  const { convs, panes, focus, showActivity, palette, toast } = useStore()
  useEffect(init, [])
  return (
    <div className={`app ${showActivity ? 'with-activity' : ''}`}>
      <Sidebar />
      <main className={panes.length > 1 ? 'split' : ''}>
        {panes.map((p, i) => (
          <Fragment key={p.id}>
            {i > 0 && <Divider left={panes[i - 1]} right={p} />}
            <section
              className={`pane ${p.id === focus ? 'focused' : ''}`}
              style={{ flexGrow: p.size }}
              aria-label={NAMES[p.kind]}
              onPointerDownCapture={() => focusPane(p.id)}
              onFocusCapture={() => focusPane(p.id)}
            >
              {p.kind === 'terminal' ? (
                <TerminalPane id={p.id} cwd={p.cwd} focused={p.id === focus} />
              ) : p.kind === 'editor' ? (
                <Suspense fallback={<p className="muted pad">Opening…</p>}><EditorPane pane={p} focused={p.id === focus} /></Suspense>
              ) : (
                convs[p.conv] && <Chat conv={convs[p.conv]} pane={p.id} focused={p.id === focus} />
              )}
            </section>
          </Fragment>
        ))}
        {!panes.length && (
          <div className="welcome">
            <p className="muted">Pick a conversation on the left, or</p>
            <button className="primary" onClick={() => void attempt(startNewInFolder)}>Choose a folder to start</button>
          </div>
        )}
      </main>
      {showActivity && <ActivityPanel />}
      {palette && <Palette key={palette.mode} {...palette} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
