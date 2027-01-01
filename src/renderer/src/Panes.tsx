import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type HTMLAttributes, type ReactNode } from 'react'
import { Catch, CaughtMessage } from './Catch'
import { Chat } from './Chat'
import { Divider } from './Divider'
import { arrange, landingAt, type Landing, type Line } from './layout'
import { useDragged } from './panelDrag'
import { SMALLEST } from './panels'
import { attempt, closePane, focusPane, movePaneTo, resizePanes, useStore, type Pane } from './store'
import { TerminalPane } from './TerminalPane'

// Loaded the first time you open a file.
const EditorPane = lazy(() =>
  import('./editor/EditorPane').catch((error) => {
    console.error(error)
    throw new Error('The editor could not be loaded. Claude Desk was probably updated while it was open. Quit and reopen it, and files will open again.')
  })
)

const NAMES = { chat: 'Conversation', terminal: 'Terminal', editor: 'Editor' }

/** What is inside a pane. */
function Content({ pane, focused }: { pane: Pane; focused: boolean }): React.JSX.Element | undefined {
  const { convs } = useStore()

  if (pane.kind === 'terminal') return <TerminalPane id={pane.id} cwd={pane.cwd} focused={focused} />
  if (pane.kind === 'editor') return <Suspense fallback={<p className="muted pad">Opening…</p>}><EditorPane pane={pane} focused={focused} /></Suspense>

  return convs[pane.conv] && <Chat conv={convs[pane.conv]} pane={pane.id} focused={focused} />
}

/** The line `line` between panes. Resetting it makes both sides equally large. */
function PaneDivider({ line }: { line: Line }): React.JSX.Element {
  const isBetweenColumns = line.between === 'columns'
  const smallest = isBetweenColumns ? SMALLEST.pane : SMALLEST.paneHeight

  return (
    <Divider
      label={isBetweenColumns ? 'Resize panes' : 'Resize stacked panes'}
      isLevel={!isBetweenColumns}
      style={line.box}
      smallestBefore={smallest}
      smallestAfter={smallest}
      onResize={(before, after) => resizePanes(line, before, after)}
      onReset={() => resizePanes(line, 1, 1)}
    />
  )
}

/** Returns the size of an element, once it is known and whenever it changes, and what to give the element as its `ref`. */
function useSize(): [React.RefObject<HTMLElement | null>, { width: number; height: number } | undefined] {
  const element = useRef<HTMLElement>(null)
  const [size, setSize] = useState<{ width: number; height: number }>()

  useLayoutEffect(() => {
    const measure = (): void => {
      const { offsetWidth, clientWidth, offsetHeight, clientHeight } = element.current!
      const { width, height } = element.current!.getBoundingClientRect() // exact, with any scroll bars
      setSize({ width: width - (offsetWidth - clientWidth), height: height - (offsetHeight - clientHeight) })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element.current!)

    return () => observer.disconnect()
  }, [])

  return [element, size]
}

/**
 * The chats, terminals and editors in the middle of the window.
 *
 * Moving a pane only changes its position. In the page it stays where it is, because taking it out and putting it back
 * would lose what its terminal printed and how far it was scrolled.
 */
export function Panes({ empty }: { empty: ReactNode }): React.JSX.Element {
  const { panes, focus } = useStore()
  const dragged = useDragged()
  const [landing, setLanding] = useState<Landing>()
  const [area, size] = useSize()
  const arrangement = useMemo(() => arrange(panes, size?.width ?? 0, size?.height ?? 0), [panes, size])
  const inFixedOrder = useMemo(() => panes.toSorted((one, other) => one.id.localeCompare(other.id)), [panes])

  const moving = dragged?.kind === 'pane' ? dragged.id : undefined
  const highlighted = moving ? landing?.box : undefined

  /** Returns where the dragged pane would land now. */
  const landingFor = (event: DragEvent): Landing | undefined => {
    if (!moving) return undefined

    const { left, top } = area.current!.getBoundingClientRect()
    return landingAt(panes, arrangement, moving, event.clientX - left + area.current!.scrollLeft, event.clientY - top + area.current!.scrollTop)
  }

  const dropTarget: HTMLAttributes<HTMLElement> = {
    onDragOver: (event) => {
      const found = landingFor(event)
      setLanding(found)
      if (!found) return

      event.preventDefault() // allows dropping here
      event.dataTransfer.dropEffect = 'move'
    },
    onDragLeave: () => setLanding(undefined),
    onDrop: (event) => {
      const found = landingFor(event)
      setLanding(undefined)
      if (!moving || !found) return

      event.preventDefault()
      movePaneTo(moving, found.target, found.side)
    }
  }

  return (
    <main ref={area} className={`${panes.length > 1 ? 'split' : ''} ${moving ? 'moving' : ''}`} {...dropTarget}>
      {size && inFixedOrder.map((pane) => (
        <section
          key={pane.id}
          className={`pane ${pane.id === focus ? 'focused' : ''} ${pane.id === moving ? 'dragged' : ''}`}
          // Tab follows the order on the screen. It is text because React would add `px` to a number.
          style={{ ...arrangement.boxes.get(pane.id), readingOrder: String(panes.indexOf(pane)) } as React.CSSProperties}
          aria-label={NAMES[pane.kind]}
          onPointerDownCapture={() => focusPane(pane.id)}
          onFocusCapture={() => focusPane(pane.id)}
        >
          <Catch
            contents={pane.kind === 'chat' ? pane.conv : pane.kind === 'editor' ? pane.active : undefined}
            instead={(error) => (
              <CaughtMessage title="This panel can’t be shown" error={error}>
                <button onClick={() => void attempt(() => closePane(pane.id))}>Close this panel</button>
              </CaughtMessage>
            )}
          >
            <Content pane={pane} focused={pane.id === focus} />
          </Catch>
        </section>
      ))}
      {arrangement.lines.map((line) => <PaneDivider key={`${line.before} ${line.after}`} line={line} />)}
      {highlighted && <div className="landing" style={highlighted} />}
      {!panes.length && empty}
    </main>
  )
}
