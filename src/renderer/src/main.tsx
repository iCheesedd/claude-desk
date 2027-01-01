import { useEffect, useState, type DragEvent, type HTMLAttributes } from 'react'
import { createRoot } from 'react-dom/client'
import { ActivityPanel } from './Activity'
import { showColours } from './appearance'
import { Catch, CaughtMessage } from './Catch'
import { Divider } from './Divider'
import { Palette } from './editor/Palette'
import { baseName } from './editor/tabs'
import { columnsOf } from './layout'
import { useDragged } from './panelDrag'
import { NORMAL_WIDTHS, setSide, setWidths, SMALLEST, smallestMiddle, useSides, useWidths, windowColumns, type Edge } from './panels'
import { Panes } from './Panes'
import { Sidebar } from './Sidebar'
import { StartScreen } from './StartScreen'
import { api, attempt, init, startNew, startNewInFolder, useStore } from './store'
import './styles.css'
import './editor/files.css'

/** Shows where the side panel being dragged would go, and puts it there when it is dropped. */
function useSideDrop(): { edge: Edge | undefined; target: HTMLAttributes<HTMLElement> } {
  const dragged = useDragged()
  const sides = useSides()
  const [edge, setEdge] = useState<Edge>()
  const panel = dragged?.kind === 'side' ? dragged.name : undefined

  /** Returns the edge that the pointer is nearest to, unless the panel is there already. */
  const edgeFor = (event: DragEvent): Edge | undefined => {
    const nearest = event.clientX < innerWidth / 2 ? 'left' : 'right'
    return panel && sides[panel] !== nearest ? nearest : undefined
  }

  return {
    edge: panel && edge,
    target: {
      onDragOver: (event) => {
        const found = edgeFor(event)
        setEdge(found)
        if (!found) return

        event.preventDefault() // allows dropping here
        event.dataTransfer.dropEffect = 'move'
      },
      onDrop: (event) => {
        const found = edgeFor(event)
        setEdge(undefined)
        if (!panel || !found) return

        event.preventDefault()
        setSide(panel, found)
      }
    }
  }
}

/** The whole window: sidebar, open panes and activity panel. */
function App(): React.JSX.Element {
  const { root, panes, showActivity, palette, toast } = useStore()
  const widths = useWidths()
  const sides = useSides()
  const sideDrop = useSideDrop()
  useEffect(init, [])
  const message = toast && <div className="toast" role="status">{toast}</div>

  if (root === undefined) return <><StartScreen />{message}</>

  const middle = smallestMiddle(columnsOf(panes).length)
  const areTogether = showActivity && sides.sidebar === sides.activity

  /** Changes the width of the sidebar. A neighbouring activity panel gives or takes the difference. */
  const resizeSidebar = (before: number, after: number): void => {
    const [sidebar, neighbour] = sides.sidebar === 'left' ? [before, after] : [after, before]
    setWidths(areTogether ? { sidebar, activity: neighbour } : { sidebar })
  }

  const besideSidebar = areTogether ? SMALLEST.activity : middle
  const [sidebarFirst, activityFirst] = [sides.sidebar === 'left', sides.activity === 'left']

  return (
    <div
      className={`app sidebar-${sides.sidebar} ${showActivity ? `activity-${sides.activity}` : ''}`}
      style={{ gridTemplateColumns: windowColumns(widths, columnsOf(panes).length, showActivity, sides) }}
      {...sideDrop.target}
    >
      <Sidebar />
      <Divider
        label="Resize sidebar"
        className="sidebar-line"
        smallestBefore={sidebarFirst ? SMALLEST.sidebar : besideSidebar}
        smallestAfter={sidebarFirst ? besideSidebar : SMALLEST.sidebar}
        onResize={resizeSidebar}
        onReset={() => setWidths({ sidebar: NORMAL_WIDTHS.sidebar })}
      />
      <Panes
        empty={
          <div className="welcome">
            <p className="muted">Pick a conversation in the sidebar, or</p>
            {root ? (
              <button className="primary" onClick={() => startNew(root)}>New chat in {baseName(root)}</button>
            ) : (
              <button className="primary" onClick={() => void attempt(startNewInFolder)}>Choose a folder to start</button>
            )}
          </div>
        }
      />
      {showActivity && (
        <>
          <Divider
            label="Resize activity"
            className="activity-line"
            smallestBefore={activityFirst ? SMALLEST.activity : middle}
            smallestAfter={activityFirst ? middle : SMALLEST.activity}
            onResize={(before, after) => setWidths({ activity: activityFirst ? before : after })}
            onReset={() => setWidths({ activity: NORMAL_WIDTHS.activity })}
          />
          <ActivityPanel />
        </>
      )}
      {sideDrop.edge && <div className={`landing at-${sideDrop.edge}`} />}
      {palette && <Palette key={palette.mode} {...palette} />}
      {message}
    </div>
  )
}

/** The app, with a message in place of a blank window if something outside the panels goes wrong. */
const safeApp = (
  <Catch
    instead={(error, again) => (
      <CaughtMessage title="Something went wrong in this window" error={error}>
        <p className="muted">Your chats go on in the background, and nothing in them is lost.</p>
        <button className="primary" onClick={again}>Show the window again</button>
      </CaughtMessage>
    )}
  >
    <App />
  </Catch>
)

// The user's own colours go on first, so that the app never appears in the wrong ones.
void attempt(async () => showColours(await api.settings())).then(() => createRoot(document.getElementById('root')!).render(safeApp))
