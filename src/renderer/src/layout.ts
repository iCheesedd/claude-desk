import { DIVIDER_WIDTH, SMALLEST } from './panels'

// Works out where panes go. Panes stand in columns, and a column can hold several, one above the other.
// The list of panes has the columns from left to right, and the panes of each from top to bottom.

/** Where a pane belongs. */
export interface Place {
  id: string
  /** The column it is in. Panes of one column are next to each other in the list. */
  column: string
  /** Its column's share of the width. It's the same for every pane of the column. */
  size: number
  /** Its share of the column's height. */
  height: number
}

export type Side = 'left' | 'right' | 'above' | 'below'

/** A rectangle, in pixels from the top left of the area that holds the panes. */
export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** The line between two columns, or between two panes of a column. */
export interface Line {
  /** Whether it is between columns, or between the panes of one. */
  between: 'columns' | 'rows'
  box: Box
  /** The pane before it. For a line between columns, any pane of that column. */
  before: string
  after: string
}

export interface Arrangement {
  boxes: Map<string, Box>
  lines: Line[]
}

/** Returns the panes of each column. */
export const columnsOf = <Pane extends Place>(panes: Pane[]): Pane[][] => [...Map.groupBy(panes, (pane) => pane.column).values()]

const sum = (numbers: number[]): number => numbers.reduce((total, number) => total + number, 0)

/** Returns the average, or 1 if there is nothing yet. */
const average = (numbers: number[]): number => (numbers.length ? sum(numbers) / numbers.length : 1)

/** Returns the width that a new column gets: as much as the present ones have on average. */
export const newColumnSize = (panes: Place[]): number => average(columnsOf(panes).map(([first]) => first.size))

/** Returns `panes` with `pane` as a column of its own, to the right of the column that holds `neighbour`, or at the end. */
export function addColumn<Pane extends Place>(panes: Pane[], pane: Pane, neighbour: string | null): Pane[] {
  const column = panes.find(({ id }) => id === neighbour)?.column
  const last = panes.findLastIndex((other) => other.column === column)

  return panes.toSpliced(last < 0 ? panes.length : last + 1, 0, pane)
}

/**
 * Returns `panes` with one of them moved.
 *
 * - `id`: the pane to move
 * - `target`: the pane it goes next to
 * - `side`: `left` and `right` make a column beside the target's column, `above` and `below` share the target's column
 */
export function movePane<Pane extends Place>(panes: Pane[], id: string, target: string, side: Side): Pane[] {
  const moving = panes.find((pane) => pane.id === id)
  const goal = panes.find((pane) => pane.id === target)
  if (!moving || !goal || id === target) return panes

  const others = panes.filter((pane) => pane !== moving)
  const goalColumn = others.filter((pane) => pane.column === goal.column)

  if (side === 'above' || side === 'below') {
    const height = average(goalColumn.map((pane) => pane.height))
    const placed = { ...moving, column: goal.column, size: goal.size, height }
    return others.toSpliced(others.indexOf(goal) + (side === 'below' ? 1 : 0), 0, placed)
  }

  // A pane that had a column to itself takes the width along.
  const wasAlone = !others.some((pane) => pane.column === moving.column)
  const placed = { ...moving, column: crypto.randomUUID(), size: wasAlone ? moving.size : newColumnSize(others), height: 1 }
  const edge = side === 'left' ? goalColumn[0] : goalColumn.at(-1)!
  return others.toSpliced(others.indexOf(edge) + (side === 'right' ? 1 : 0), 0, placed)
}

/** A move that can be made without dragging. */
export interface Move {
  label: string
  /** The pane to go next to. Missing if this move would do nothing. */
  target?: string
  side: Side
}

/** Returns the moves that the menu of the pane `id` offers. */
export function movesFor(panes: Place[], id: string): Move[] {
  const columns = columnsOf(panes)
  const index = columns.findIndex((column) => column.some((pane) => pane.id === id))
  if (index < 0) return []

  const column = columns[index]
  const row = column.findIndex((pane) => pane.id === id)
  const [before, after] = [columns[index - 1], columns[index + 1]]
  if (column.length === 1) {
    // Going up or down needs a column to share, so it joins its neighbour.
    const neighbour = before ?? after
    const where = before ? 'left' : 'right'
    return [
      { label: 'Move left', target: before?.[0].id, side: 'left' },
      { label: 'Move right', target: after?.[0].id, side: 'right' },
      { label: `Move above the panel on the ${where}`, target: neighbour?.[0].id, side: 'above' },
      { label: `Move below the panel on the ${where}`, target: neighbour?.at(-1)!.id, side: 'below' }
    ]
  }

  const sibling = column[row === 0 ? 1 : 0].id
  return [
    { label: 'Move left', target: sibling, side: 'left' },
    { label: 'Move right', target: sibling, side: 'right' },
    { label: 'Move up', target: column[row - 1]?.id, side: 'above' },
    { label: 'Move down', target: column[row + 1]?.id, side: 'below' }
  ]
}

/** Divides `total` pixels by `shares`, giving nobody less than `smallest`. */
function divide(total: number, shares: number[], smallest: number): number[] {
  const isSmall = shares.map(() => false)

  for (;;) {
    const free = total - smallest * isSmall.filter(Boolean).length
    const freeShares = sum(shares.filter((_, index) => !isSmall[index]))
    const parts = shares.map((share, index) => (isSmall[index] ? smallest : (free * share) / freeShares))
    const tooSmall = parts.map((part, index) => !isSmall[index] && part < smallest)
    if (!tooSmall.includes(true)) return parts

    tooSmall.forEach((is, index) => (isSmall[index] ||= is))
  }
}

/** Returns the pixels that `count` things need, with the lines between them. */
const needed = (count: number, smallest: number): number => count * smallest + (count - 1) * DIVIDER_WIDTH

/**
 * Returns where every pane and line goes.
 *
 * - `width`, `height`: the room there is. If the panes don't fit at their smallest, they take more, and the area scrolls.
 */
export function arrange(panes: Place[], width: number, height: number): Arrangement {
  const boxes = new Map<string, Box>()
  const lines: Line[] = []
  const columns = columnsOf(panes)
  if (!columns.length) return { boxes, lines }

  const fullWidth = Math.max(width, needed(columns.length, SMALLEST.pane))
  const fullHeight = Math.max(height, needed(Math.max(...columns.map((column) => column.length)), SMALLEST.paneHeight))
  const widths = divide(fullWidth - (columns.length - 1) * DIVIDER_WIDTH, columns.map(([first]) => first.size), SMALLEST.pane)
  let left = 0

  columns.forEach((column, columnIndex) => {
    const columnWidth = widths[columnIndex]
    if (columnIndex > 0) {
      const box = { left: left - DIVIDER_WIDTH, top: 0, width: DIVIDER_WIDTH, height: fullHeight }
      lines.push({ between: 'columns', box, before: columns[columnIndex - 1][0].id, after: column[0].id })
    }

    const heights = divide(fullHeight - (column.length - 1) * DIVIDER_WIDTH, column.map((pane) => pane.height), SMALLEST.paneHeight)
    let top = 0
    column.forEach((pane, row) => {
      if (row > 0) {
        const box = { left, top: top - DIVIDER_WIDTH, width: columnWidth, height: DIVIDER_WIDTH }
        lines.push({ between: 'rows', box, before: column[row - 1].id, after: pane.id })
      }
      boxes.set(pane.id, { left, top, width: columnWidth, height: heights[row] })
      top += heights[row] + DIVIDER_WIDTH
    })
    left += columnWidth + DIVIDER_WIDTH
  })

  return { boxes, lines }
}

/** Returns `panes` after the line `line` has moved, so that what is before and after it has the ratio of `before` to `after`. */
export function resizeAt<Pane extends Place>(panes: Pane[], line: Line, before: number, after: number): Pane[] {
  const first = panes.find(({ id }) => id === line.before)
  const second = panes.find(({ id }) => id === line.after)
  if (!first || !second) return panes

  if (line.between === 'rows') {
    const perPixel = (first.height + second.height) / (before + after)
    return panes.map((pane) => (pane === first ? { ...pane, height: before * perPixel } : pane === second ? { ...pane, height: after * perPixel } : pane))
  }

  const perPixel = (first.size + second.size) / (before + after)
  return panes.map((pane) =>
    pane.column === first.column ? { ...pane, size: before * perPixel } : pane.column === second.column ? { ...pane, size: after * perPixel } : pane
  )
}

/** Where a dragged pane would land. */
export interface Landing {
  target: string
  side: Side
  /** What to highlight. */
  box: Box
}

/** Returns where the pane `id` lands when it is dropped at `x`, `y`, or nothing if that doesn't move it. */
export function landingAt(panes: Place[], { boxes }: Arrangement, id: string, x: number, y: number): Landing | undefined {
  const found = [...boxes].find(([, box]) => x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height)
  if (!found || found[0] === id) return undefined

  const [target, box] = found
  const across = (x - box.left) / box.width
  const down = (y - box.top) / box.height
  const distances: [Side, number][] = [['left', across], ['right', 1 - across], ['above', down], ['below', 1 - down]]
  const [side] = distances.reduce((nearest, other) => (other[1] < nearest[1] ? other : nearest))

  if (side === 'above' || side === 'below') {
    const half = box.height / 2
    return { target, side, box: { ...box, top: box.top + (side === 'below' ? half : 0), height: half } }
  }

  // A new column is as high as the window, whatever is stacked here.
  const column = panes.find((pane) => pane.id === target)!.column
  const bottom = Math.max(...panes.filter((pane) => pane.column === column).map((pane) => boxes.get(pane.id)!).map((member) => member.top + member.height))
  const half = box.width / 2
  return { target, side, box: { left: box.left + (side === 'right' ? half : 0), top: 0, width: half, height: bottom } }
}
