import { useRef, type CSSProperties } from 'react'

const ARROW_KEY_STEP = 30

interface DividerProps {
  label: string
  className?: string
  style?: CSSProperties
  isLevel?: boolean
  smallestBefore: number
  smallestAfter: number
  onResize: (before: number, after: number) => void
  onReset: () => void
}

/** How far the edge of a panel may be from the line that it touches, in pixels. */
const TOUCHING = 1

/** Returns how large the panel on each side of `line` is, across the line. The order in the page says nothing about it. */
function sizesBeside(line: HTMLElement, isLevel: boolean): { before: number; after: number } | undefined {
  const box = line.getBoundingClientRect()
  const others = [...line.parentElement!.children].filter((other) => other !== line && !other.matches('.divider')).map((other) => other.getBoundingClientRect())
  const isClose = (one: number, other: number): boolean => Math.abs(one - other) <= TOUCHING

  if (isLevel) {
    const above = others.find((other) => isClose(other.bottom, box.top) && isClose(other.left, box.left))
    const below = others.find((other) => isClose(other.top, box.bottom) && isClose(other.left, box.left))
    return above && below && { before: above.height, after: below.height }
  }

  const left = others.find((other) => isClose(other.right, box.left))
  const right = others.find((other) => isClose(other.left, box.right))
  return left && right && { before: left.width, after: right.width }
}

/**
 * The line between two neighbouring panels. Drag it, or focus it and use the arrow keys, to share their width or
 * height differently. Double-click it to go back to the normal size.
 *
 * - `label`: what a screen reader calls it
 * - `isLevel`: whether it lies between a panel and the one below it, instead of side by side
 * - `smallestBefore`, `smallestAfter`: how small the panel on each side may get, in pixels
 * - `onResize`: receives the new size of both panels, in pixels
 * - `onReset`: puts back the normal size
 */
export function Divider({ label, className = '', style, isLevel = false, smallestBefore, smallestAfter, onResize, onReset }: DividerProps): React.JSX.Element {
  const line = useRef<HTMLDivElement>(null)

  /** Moves the line `distance` pixels to the right or down, or the other way when negative. */
  const move = (distance: number): void => {
    const sizes = sizesBeside(line.current!, isLevel)
    if (!sizes) return

    const { before, after } = sizes
    const total = before + after
    if (total < smallestBefore + smallestAfter) return

    const newBefore = Math.min(Math.max(before + distance, smallestBefore), total - smallestAfter)
    onResize(newBefore, total - newBefore)
  }

  return (
    <div
      ref={line}
      className={`divider ${isLevel ? 'level' : ''} ${className}`}
      style={style}
      role="separator"
      aria-orientation={isLevel ? 'horizontal' : 'vertical'}
      aria-label={label}
      title="Drag to resize. Double-click to reset."
      tabIndex={0}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return

        const box = event.currentTarget.getBoundingClientRect()
        move(isLevel ? event.clientY - (box.top + box.height / 2) : event.clientX - (box.left + box.width / 2))
      }}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        if (event.key === (isLevel ? 'ArrowUp' : 'ArrowLeft')) move(-ARROW_KEY_STEP)
        if (event.key === (isLevel ? 'ArrowDown' : 'ArrowRight')) move(ARROW_KEY_STEP)
      }}
    />
  )
}
