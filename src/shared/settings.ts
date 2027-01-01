/** The styles that can be chosen. `system` follows the computer, and `custom` uses the user's own colours. */
export const STYLES = ['light', 'dark', 'system', 'custom'] as const

export type Style = (typeof STYLES)[number]

/** The colours of a custom style, each written like `#1d1c1a`. */
export interface Colours {
  borders: string
  background: string
  text: string
  /** What sits on the background: the sidebar, boxes, menus and buttons. */
  foreground: string
}

/** The app's own colours, the same as in `styles.css`. A custom style starts from one of these. */
export const NORMAL_COLOURS: Record<'light' | 'dark', Colours> = {
  light: { borders: '#dedad0', background: '#fbfaf7', text: '#24221f', foreground: '#ffffff' },
  dark: { borders: '#3a3733', background: '#1d1c1a', text: '#ebe7df', foreground: '#282624' }
}

/** How many gigabytes each chat can be limited to. 0 is no limit. */
export const CHAT_MEMORY_CHOICES = [2, 4, 8, 16, 0]

/** A command of the user's that makes an HTML page about the folder it runs in. It writes the page to `$PAGE`. */
export interface PageCommand {
  /** What the menus call it. No two have the same name. */
  name: string
  command: string
}

/** Everything the user can change in the Settings window. */
export interface Settings {
  style: Style
  /** Kept when another style is chosen. Missing until the custom style has been used. */
  colours?: Colours
  /** The colours the custom style started from, and goes back to when it is reset. */
  startedFrom?: 'light' | 'dark'
  /** The id of the agent that new chats use. Without it, or if that agent isn't there, it's the first. */
  newChatAgent?: string
  /** One of `CHAT_MEMORY_CHOICES`. */
  chatMemory: number
  pageCommands: PageCommand[]
}

export const NORMAL_SETTINGS: Settings = { style: 'system', chatMemory: 4, pageCommands: [] }

const DARK_BELOW = 128

/** Says whether `colour`, written like `#1d1c1a`, is dark enough to need light text. */
export function isDarkColour(colour: string): boolean {
  const [red, green, blue] = [1, 3, 5].map((start) => parseInt(colour.slice(start, start + 2), 16))

  // The eye finds green the brightest and blue the darkest.
  return 0.299 * red + 0.587 * green + 0.114 * blue < DARK_BELOW
}
