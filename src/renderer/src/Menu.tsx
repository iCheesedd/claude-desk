import { useEffect, useRef } from 'react'
import { Stripe } from './Stripe'
import { attempt } from './store'

export interface MenuItem {
  label: string
  keys?: string
  disabled?: boolean
  /** For a list of choices: whether this is the one in use. */
  checked?: boolean
  /** The chat colour to show beside the label. */
  colour?: string
  run: () => unknown
}
export interface MenuPoint {
  x: number
  y: number
}

export const below = (el: Element): MenuPoint => {
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.bottom + 2 }
}

export function Menu({ at, items, close }: { at: MenuPoint; items: MenuItem[]; close: () => void }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // A popover closes itself on Escape or a click elsewhere.
    const el = ref.current!
    el.showPopover()
    el.style.left = `${Math.min(at.x, innerWidth - el.offsetWidth - 8)}px`
    el.style.top = `${Math.min(at.y, innerHeight - el.offsetHeight - 8)}px`
    el.querySelector('button')?.focus()
  }, [at])
  return (
    <div
      ref={ref}
      popover="auto"
      role="menu"
      className="menu"
      onToggle={(e) => e.newState === 'closed' && close()}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const buttons = [...ref.current!.querySelectorAll<HTMLButtonElement>('button:enabled')]
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
        buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus()
      }}
    >
      {items.map((item) => (
        <button
          key={item.label}
          role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
          aria-checked={item.checked}
          disabled={item.disabled}
          onClick={() => {
            close()
            void attempt(async () => item.run())
          }}
        >
          <span className={item.colour && 'colour-choice'}>{item.colour && <Stripe colour={item.colour} on="foreground" />}{item.label}</span>
          {item.checked && <span aria-hidden="true">✓</span>}
          {item.keys && <kbd>{item.keys}</kbd>}
        </button>
      ))}
    </div>
  )
}
