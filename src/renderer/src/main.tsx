import { Fragment, lazy, Suspense, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { ActivityPanel } from './Activity'
import { showColours } from './appearance'
import { Chat } from './Chat'
import { Divider } from './Divider'
import { Palette } from './editor/Palette'
import { baseName } from './editor/tabs'
import { NORMAL_WIDTHS, setWidths, SMALLEST, smallestMiddle, useWidths, windowColumns } from './panels'
import { Sidebar } from './Sidebar'
import { StartScreen } from './StartScreen'
import { api, attempt, focusPane, init, resizePanes, startNew, startNewInFolder, useStore, type Pane } from './store'
import { TerminalPane } from './TerminalPane'
import './styles.css'
import './editor/files.css'

// Loaded the first time you open a file.
const EditorPane = lazy(() => import('./editor/EditorPane'))

const NAMES = { chat: 'Conversation', terminal: 'Terminal', editor: 'Editor' }

/** The line between the panes `left` and `right`. Resetting it makes the two equally wide. */
function PaneDivider({ left, right }: { left: Pane; right: Pane }): React.JSX.Element {
  const total = left.size + right.size

  return (
    <Divider
      label="Resize panes"
      smallestBefore={SMALLEST.pane}
      smallestAfter={SMALLEST.pane}
      onResize={(before, after) => {
        const sharePerPixel = total / (before + after)
        resizePanes({ [left.id]: before * sharePerPixel, [right.id]: after * sharePerPixel })
      }}
      onReset={() => resizePanes({ [left.id]: total / 2, [right.id]: total / 2 })}
    />
  )
}

/** The whole window: sidebar, open panes and activity panel. */
function App(): React.JSX.Element {
  const { root, convs, panes, focus, showActivity, palette, toast } = useStore()
  const widths = useWidths()
  useEffect(init, [])
  const message = toast && <div className="toast" role="status">{toast}</div>

  if (root === undefined) return <><StartScreen />{message}</>

  return (
    <div className="app" style={{ gridTemplateColumns: windowColumns(widths, panes.length, showActivity) }}>
      <Sidebar />
      <Divider
        label="Resize sidebar"
        smallestBefore={SMALLEST.sidebar}
        smallestAfter={smallestMiddle(panes.length)}
        onResize={(sidebar) => setWidths({ sidebar })}
        onReset={() => setWidths({ sidebar: NORMAL_WIDTHS.sidebar })}
      />
      <main className={panes.length > 1 ? 'split' : ''}>
        {panes.map((p, i) => (
          <Fragment key={p.id}>
            {i > 0 && <PaneDivider left={panes[i - 1]} right={p} />}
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
            {root ? (
              <button className="primary" onClick={() => startNew(root)}>New chat in {baseName(root)}</button>
            ) : (
              <button className="primary" onClick={() => void attempt(startNewInFolder)}>Choose a folder to start</button>
            )}
          </div>
        )}
      </main>
      {showActivity && (
        <>
          <Divider
            label="Resize activity"
            smallestBefore={smallestMiddle(panes.length)}
            smallestAfter={SMALLEST.activity}
            onResize={(_, activity) => setWidths({ activity })}
            onReset={() => setWidths({ activity: NORMAL_WIDTHS.activity })}
          />
          <ActivityPanel />
        </>
      )}
      {palette && <Palette key={palette.mode} {...palette} />}
      {message}
    </div>
  )
}

// The user's own colours go on first, so that the app never appears in the wrong ones.
void attempt(async () => showColours(await api.settings())).then(() => createRoot(document.getElementById('root')!).render(<App />))
