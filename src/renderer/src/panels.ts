import { useSyncExternalStore } from 'react'

/** The narrowest each kind of panel may get, in pixels. */
export const SMALLEST = { sidebar: 200, pane: 280, activity: 240, markdownHalf: 120 }

/** Matches the width of `.divider` in `styles.css`. */
const DIVIDER_WIDTH = 7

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

/** Returns the width that `paneCount` panes side by side need, in pixels. An empty middle needs as much as one pane. */
export function smallestMiddle(paneCount: number): number {
  const count = Math.max(paneCount, 1)

  return count * SMALLEST.pane + (count - 1) * DIVIDER_WIDTH
}

/**
 * Returns the `grid-template-columns` value for the whole window.
 *
 * The chosen widths are upper limits. In a small window the side panels shrink first, and they grow back with it.
 * If the panes still don't fit, the middle scrolls sideways.
 *
 * - `chosen`: the widths the user picked
 * - `paneCount`: how many panes are open side by side
 * - `showActivity`: whether the activity panel is open
 */
export function windowColumns(chosen: Widths, paneCount: number, showActivity: boolean): string {
  const smallestSides = SMALLEST.sidebar + DIVIDER_WIDTH + (showActivity ? DIVIDER_WIDTH + SMALLEST.activity : 0)
  const sidebar = `minmax(${SMALLEST.sidebar}px, ${chosen.sidebar}px) auto`
  const middle = `minmax(min(${smallestMiddle(paneCount)}px, 100vw - ${smallestSides}px), 1fr)`
  const activity = showActivity ? `auto minmax(${SMALLEST.activity}px, ${chosen.activity}px)` : ''

  return `${sidebar} ${middle} ${activity}`
}
