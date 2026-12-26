import { useRef } from 'react'

const ARROW_KEY_STEP = 30

interface DividerProps {
  label: string
  smallestBefore: number
  smallestAfter: number
  onResize: (before: number, after: number) => void
  onReset: () => void
}

/**
 * The line between two neighbouring panels. Drag it, or focus it and use the arrow keys, to share their width
 * differently. Double-click it to go back to the normal width.
 *
 * - `label`: what a screen reader calls it
 * - `smallestBefore`, `smallestAfter`: how narrow the panel on each side may get, in pixels
 * - `onResize`: receives the new width of both panels, in pixels
 * - `onReset`: puts back the normal width
 */
export function Divider({ label, smallestBefore, smallestAfter, onResize, onReset }: DividerProps): React.JSX.Element {
  const line = useRef<HTMLDivElement>(null)

  /** Moves the line `distance` pixels to the right, or to the left when negative. */
  const move = (distance: number): void => {
    const before = line.current!.previousElementSibling!.getBoundingClientRect().width
    const after = line.current!.nextElementSibling!.getBoundingClientRect().width
    const total = before + after
    if (total < smallestBefore + smallestAfter) return

    const newBefore = Math.min(Math.max(before + distance, smallestBefore), total - smallestAfter)
    onResize(newBefore, total - newBefore)
  }

  return (
    <div
      ref={line}
      className="divider"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title="Drag to resize. Double-click to reset."
      tabIndex={0}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return

        const box = event.currentTarget.getBoundingClientRect()
        move(event.clientX - (box.left + box.width / 2))
      }}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') move(-ARROW_KEY_STEP)
        if (event.key === 'ArrowRight') move(ARROW_KEY_STEP)
      }}
    />
  )
}
