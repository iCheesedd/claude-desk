import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { app, nativeTheme } from 'electron'
import { setChatMemory } from './memory'
import { CHAT_MEMORY_CHOICES, isDarkColour, NORMAL_COLOURS, NORMAL_SETTINGS, STYLES, type Colours, type PageCommand, type Settings } from '../shared/settings'

const settingsFile = (): string => path.join(app.getPath('userData'), 'settings.json')

/** Returns `saved` if it holds every colour, correctly written. */
function readColours(saved: Partial<Colours> | undefined): Colours | undefined {
  const names = Object.keys(NORMAL_COLOURS.light) as (keyof Colours)[]
  const isComplete = names.every((name) => /^#[0-9a-f]{6}$/i.test(String(saved?.[name])))

  return isComplete ? (saved as Colours) : undefined
}

/** Returns the commands in `saved` that have a name of their own and something to run. */
function readPageCommands(saved: unknown): PageCommand[] {
  const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
  const complete = (Array.isArray(saved) ? saved : []).filter((one): one is PageCommand => isText(one?.name) && isText(one?.command))

  return complete.filter(({ name }, index) => complete.findIndex((other) => other.name === name) === index).map(({ name, command }) => ({ name, command }))
}

/** Returns the saved settings, with the normal value for any that are missing or damaged. */
export function readSettings(): Settings {
  let saved: Partial<Settings> | null = null

  try {
    saved = JSON.parse(readFileSync(settingsFile(), 'utf8'))
  } catch {
    // Nothing has been saved yet, or the file is damaged.
  }

  const colours = readColours(saved?.colours)
  const style = STYLES.find((name) => name === saved?.style) ?? NORMAL_SETTINGS.style

  return {
    style: style === 'custom' && !colours ? NORMAL_SETTINGS.style : style,
    colours,
    startedFrom: saved?.startedFrom === 'light' || saved?.startedFrom === 'dark' ? saved.startedFrom : undefined,
    newChatAgent: typeof saved?.newChatAgent === 'string' ? saved.newChatAgent : undefined,
    chatMemory: CHAT_MEMORY_CHOICES.find((choice) => choice === saved?.chatMemory) ?? NORMAL_SETTINGS.chatMemory,
    pageCommands: readPageCommands(saved?.pageCommands)
  }
}

/**
 * Puts `settings` into effect.
 *
 * Electron tells the page whether it is light or dark, so the editor, terminals and colours all follow by themselves.
 * A custom style counts as whichever suits its background.
 */
export function applySettings({ style, colours, chatMemory }: Settings): void {
  setChatMemory(chatMemory)
  if (style !== 'custom') nativeTheme.themeSource = style
  else if (colours) nativeTheme.themeSource = isDarkColour(colours.background) ? 'dark' : 'light'
}

/** Remembers `settings` and puts them into effect. */
export function saveSettings(settings: Settings): void {
  writeFileSync(settingsFile(), JSON.stringify(settings, null, 2))
  applySettings(settings)
}

/** Returns the colour of the window before its page is drawn. It matches the page, so that nothing flashes. */
export function firstWindowColour(): string {
  const { style, colours } = readSettings()
  if (style === 'custom' && colours) return colours.background

  return NORMAL_COLOURS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'].background
}
