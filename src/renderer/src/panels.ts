import { useSyncExternalStore } from 'react'

/** The narrowest each kind of panel may get, and the lowest a pane may get, in pixels. */
export const SMALLEST = { sidebar: 200, pane: 280, paneHeight: 160, activity: 240, markdownHalf: 120 }

/** Matches the width of `.divider` in `styles.css`. */
export const DIVIDER_WIDTH = 7

const STORAGE_KEY = 'widths'

/** Widths of the side panels in pixels, and the share of a Markdown split that the text gets, from 0 to 1. */
export const NORMAL_WIDTHS = { sidebar: 280, activity: 320, markdownText: 0.5 }

type Widths = typeof NORMAL_WIDTHS

let widths = readSavedWidths()
const listeners = new Set<() => void>()

/** Reads the widths from the last time the app ran, using the normal width for any that are missing or damaged. */
function readSavedWidths(): Widths {
  const result = { ...NORMAL_WIDTHS }

  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')

    for (const name of Object.keys(result) as (keyof Widths)[]) {
      if (saved[name] > 0) result[name] = Number(saved[name])
    }
  } catch {
    // A damaged entry only costs the user their chosen widths.
  }

  return result
}

/** Changes and remembers the widths given in `changes`, leaving the others alone. */
export function setWidths(changes: Partial<Widths>): void {
  widths = { ...widths, ...changes }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(widths))
  listeners.forEach((notify) => notify())
}

/** Returns the chosen widths, and redraws the component when they change. */
export function useWidths(): Widths {
  return useSyncExternalStore((notify) => {
    listeners.add(notify)
    return () => listeners.delete(notify)
  }, () => widths)
}

/** The panels at the edges of the window. */
export type SidePanel = 'sidebar' | 'activity'

export type Edge = 'left' | 'right'

const SIDES_KEY = 'sides'

let sides = readSavedSides()

/** Reads which side each panel was on the last time. The sidebar is normally on the left, and activity on the right. */
function readSavedSides(): Record<SidePanel, Edge> {
  try {
    const saved = JSON.parse(localStorage.getItem(SIDES_KEY) ?? '{}')
    return { sidebar: saved.sidebar === 'right' ? 'right' : 'left', activity: saved.activity === 'left' ? 'left' : 'right' }
  } catch {
    return { sidebar: 'left', activity: 'right' }
  }
}

/** Puts `panel` at the `edge` of the window, and remembers it. */
export function setSide(panel: SidePanel, edge: Edge): void {
  sides = { ...sides, [panel]: edge }
  localStorage.setItem(SIDES_KEY, JSON.stringify(sides))
  listeners.forEach((notify) => notify())
}

/** Returns which side each panel is on, and redraws the component when that changes. */
export function useSides(): Record<SidePanel, Edge> {
  return useSyncExternalStore((notify) => {
    listeners.add(notify)
    return () => listeners.delete(notify)
  }, () => sides)
}

/** Returns the menu entries that move `panel` to either side. */
export const sideMoves = (panel: SidePanel): { label: string; disabled: boolean; run: () => void }[] => [
  { label: 'Move to the left side', disabled: sides[panel] === 'left', run: () => setSide(panel, 'left') },
  { label: 'Move to the right side', disabled: sides[panel] === 'right', run: () => setSide(panel, 'right') }
]

/** Returns the width that `columnCount` columns of panes need, in pixels. An empty middle needs as much as one. */
export function smallestMiddle(columnCount: number): number {
  const count = Math.max(columnCount, 1)

  return count * SMALLEST.pane + (count - 1) * DIVIDER_WIDTH
}

/**
 * Returns the `grid-template-columns` value for the whole window.
 *
 * The chosen widths are upper limits. In a small window the side panels shrink first, and they grow back with it.
 * If the panes still don't fit, the middle scrolls sideways.
 *
 * - `chosen`: the widths the user picked
 * - `columnCount`: how many columns of panes there are
 * - `showActivity`: whether the activity panel is open
 * - `sides`: which side each panel is on. If both are on one side, the sidebar is at the edge.
 */
export function windowColumns(chosen: Widths, columnCount: number, showActivity: boolean, sides: Record<SidePanel, Edge>): string {
  const smallestSides = SMALLEST.sidebar + DIVIDER_WIDTH + (showActivity ? DIVIDER_WIDTH + SMALLEST.activity : 0)
  const line = 'auto'
  const sidebar = `minmax(${SMALLEST.sidebar}px, ${chosen.sidebar}px)`
  const middle = `minmax(min(${smallestMiddle(columnCount)}px, 100vw - ${smallestSides}px), 1fr)`
  const activity = `minmax(${SMALLEST.activity}px, ${chosen.activity}px)`

  // The same order as in `styles.css`.
  return [
    ...(sides.sidebar === 'left' ? [sidebar, line] : []),
    ...(showActivity && sides.activity === 'left' ? [activity, line] : []),
    middle,
    ...(showActivity && sides.activity === 'right' ? [line, activity] : []),
    ...(sides.sidebar === 'right' ? [line, sidebar] : [])
  ].join(' ')
}
