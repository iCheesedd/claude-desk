import { useSyncExternalStore } from 'react'
import { isDarkColour, type Colours } from '../../shared/settings'
import type { SessionRow } from '../../shared/types'

/** What a colour is drawn on: the page itself, or the sidebar and boxes. The names are those of a custom style. */
export type Surface = 'background' | 'foreground'

/**
 * The colours a chat can have, each with a version for the light and for the dark style.
 *
 * Folders get them in this order, so neighbours in the list look as different as possible.
 */
export const CHAT_COLOURS = [
  { id: 'blue', name: 'Blue', light: '#096acb', dark: '#7ab4fe' },
  { id: 'orange', name: 'Orange', light: '#b85f05', dark: '#fd923e' },
  { id: 'green', name: 'Green', light: '#048233', dark: '#5fcc74' },
  { id: 'pink', name: 'Pink', light: '#b8217c', dark: '#fe7fc0' },
  { id: 'purple', name: 'Purple', light: '#8044cb', dark: '#bf9bfe' },
  { id: 'yellow', name: 'Yellow', light: '#8a7304', dark: '#f0cf4c' },
  { id: 'teal', name: 'Teal', light: '#027c7c', dark: '#31c8c9' },
  { id: 'red', name: 'Red', light: '#c51d28', dark: '#fc5855' },
  { id: 'lime', name: 'Lime', light: '#607602', dark: '#9fc12c' },
  { id: 'grey', name: 'Grey', light: '#6f6b64', dark: '#b2ada6' }
]

const FOLDERS_KEY = 'folderColours'
const CHATS_KEY = 'chatColours'

type SavedColours = Record<string, string>

/** Colours by folder, given automatically. */
const folderColours = readSaved(FOLDERS_KEY)

/** Colours by chat id, only for chats whose colour the user chose. */
let chosenColours = readSaved(CHATS_KEY)

const listeners = new Set<() => void>()

/** Reads the colours saved under `key`, leaving out any that no longer exist. */
function readSaved(key: string): SavedColours {
  try {
    const saved: SavedColours = JSON.parse(localStorage.getItem(key) ?? '{}')
    return Object.fromEntries(Object.entries(saved).filter(([, colour]) => CHAT_COLOURS.some(({ id }) => id === colour)))
  } catch {
    return {} // a damaged entry only costs the user their colours
  }
}

/** Returns the colour of `folder`. The first time, it gets the colour that the fewest folders have. */
function colourOfFolder(folder: string): string {
  if (!folderColours[folder]) {
    const used = Object.values(folderColours)
    const timesUsed = (colour: string): number => used.filter((other) => other === colour).length
    const leastUsed = CHAT_COLOURS.reduce((best, colour) => (timesUsed(colour.id) < timesUsed(best.id) ? colour : best))

    folderColours[folder] = leastUsed.id
    localStorage.setItem(FOLDERS_KEY, JSON.stringify(folderColours))
  }

  return folderColours[folder]
}

/** Returns the colour that the user chose for the chat `id`, if any. */
export const chosenColour = (id: string): string | undefined => chosenColours[id]

/** Gives the chat `id` a `colour`, or its automatic one again if there is none. */
export function chooseColour(id: string, colour?: string): void {
  const { [id]: _, ...others } = chosenColours
  chosenColours = colour ? { ...others, [id]: colour } : others

  localStorage.setItem(CHATS_KEY, JSON.stringify(chosenColours))
  listeners.forEach((notify) => notify())
}

/**
 * Returns the colour of the chat `id` in `folder`, and redraws the component when the user chooses another.
 *
 * It is the one chosen for the chat, or else for the nearest chat in `rows` that it was forked from, or else the folder's.
 */
export function useChatColour(id: string, folder: string, rows: SessionRow[]): string {
  const chosen = useSyncExternalStore((notify) => {
    listeners.add(notify)
    return () => listeners.delete(notify)
  }, () => chosenColours)

  const seen = new Set<string>() // damaged files could name each other as the original
  let chat: string | undefined = id
  while (chat && !seen.has(chat)) {
    if (chosen[chat]) return chosen[chat]

    seen.add(chat)
    chat = rows.find((row) => row.id === chat)?.forkedFrom?.sessionId
  }

  return colourOfFolder(folder)
}

/** Returns how to write the chat colour `id` in a style, in the version that stands out on `surface`. */
export const colourOn = (surface: Surface, id: string): string => `var(--chat-${id}-on-${surface})`

/** Puts the chat colours on the page, adjusted to the colours of a `custom` style if there is one. */
export function showChatColours(custom?: Colours): void {
  const { style } = document.documentElement

  for (const { id, light, dark } of CHAT_COLOURS) {
    for (const surface of ['background', 'foreground'] as const) {
      const adjusted = custom && standingOut(isDarkColour(custom[surface]) ? dark : light, surfaceColours(custom, surface))
      style.setProperty(`--chat-${id}-on-${surface}`, adjusted ?? `light-dark(${light}, ${dark})`)
    }
  }
}

/** Red, green and blue, from 0 to 255. */
type Rgb = number[]

const BLACK: Rgb = [0, 0, 0]
const WHITE: Rgb = [255, 255, 255]

/** The least contrast that lines and shapes need to be seen well, according to the WCAG guidelines. */
const ENOUGH_CONTRAST = 3

/** How much text colour is mixed into the row of the chat in use. Matches `--selected` in `styles.css`. */
const SELECTED_SHARE = 0.16

/** Reads a colour written like `#1d1c1a`. */
const toRgb = (colour: string): Rgb => [1, 3, 5].map((start) => parseInt(colour.slice(start, start + 2), 16))

/** Returns `colour` with a `share` of `other` mixed in, from 0 to 1. */
const mix = (colour: Rgb, other: Rgb, share: number): Rgb => colour.map((part, index) => Math.round(part + (other[index] - part) * share))

/** Returns how bright a colour looks, from 0 to 1, as WCAG defines it. */
function luminance(colour: Rgb): number {
  const [red, green, blue] = colour.map((part) => (part <= 10 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

/** Returns the contrast between two colours, from 1 to 21. */
function contrast(one: Rgb, other: Rgb): number {
  const [darker, lighter] = [luminance(one), luminance(other)].sort((first, second) => first - second)
  return (lighter + 0.05) / (darker + 0.05)
}

/** Returns the colours that a chat colour is drawn on in a `custom` style, the most important first. */
function surfaceColours(custom: Colours, surface: Surface): Rgb[] {
  const plain = toRgb(custom[surface])
  return surface === 'background' ? [plain] : [plain, mix(plain, toRgb(custom.text), SELECTED_SHARE)]
}

/** Returns `colour`, made only as much lighter or darker as it takes to stand out from all `surfaces`, or at least the first. */
function standingOut(colour: string, surfaces: Rgb[]): string {
  const steps = Array.from({ length: 21 }, (_, step) => step / 20)
  const versions = steps.flatMap((share) => [mix(toRgb(colour), BLACK, share), mix(toRgb(colour), WHITE, share)])
  const standsOut = (version: Rgb, surface: Rgb): boolean => contrast(version, surface) >= ENOUGH_CONTRAST

  // Black or white always stands out from a single colour, but not always from two.
  const best = versions.find((version) => surfaces.every((surface) => standsOut(version, surface))) ?? versions.find((version) => standsOut(version, surfaces[0]))!

  return `rgb(${best.join(' ')})`
}
