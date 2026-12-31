import type { Colours, Settings } from '../../shared/settings'
import { showChatColours } from './chatColours'

const darkScheme = matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()
let custom: Colours | undefined

/** Says whether the app is in its dark version. A custom style counts as whichever suits its background. */
export const isDark = (): boolean => darkScheme.matches

/** Returns the user's own colours while the custom style is in use. */
export const customColours = (): Colours | undefined => custom

/**
 * Calls `listener` whenever the app's colours change, and returns a function that stops this.
 *
 * Only needed by parts that can't use the colours in `styles.css`, such as the editor and terminals.
 */
export function onAppearanceChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const tellListeners = (): void => listeners.forEach((listener) => listener())
darkScheme.addEventListener('change', tellListeners)

/** Shows the colours of `settings` on the page. The main process takes care of light and dark. */
export function showColours({ style, colours }: Settings): void {
  const page = document.documentElement
  custom = style === 'custom' ? colours : undefined
  page.classList.toggle('custom-style', !!custom)

  for (const [name, colour] of Object.entries(custom ?? {})) page.style.setProperty(`--custom-${name}`, colour)
  showChatColours(custom)
  tellListeners()
}
