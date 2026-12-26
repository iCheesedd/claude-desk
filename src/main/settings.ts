import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { app, nativeTheme } from 'electron'
import { NORMAL_SETTINGS, STYLES, type Settings } from '../shared/settings'

const settingsFile = (): string => path.join(app.getPath('userData'), 'settings.json')

/** Returns the saved settings, with the normal value for any that are missing or damaged. */
export function readSettings(): Settings {
  let saved: Partial<Settings> | null = null

  try {
    saved = JSON.parse(readFileSync(settingsFile(), 'utf8'))
  } catch {
    // Nothing has been saved yet, or the file is damaged.
  }

  return { style: STYLES.find((style) => style === saved?.style) ?? NORMAL_SETTINGS.style }
}

/**
 * Puts `settings` into effect.
 *
 * Electron tells the page which style to use, so the editor, terminals and colours all follow by themselves.
 */
export function applySettings(settings: Settings): void {
  nativeTheme.themeSource = settings.style
}

/** Remembers `settings` and puts them into effect. */
export function saveSettings(settings: Settings): void {
  writeFileSync(settingsFile(), JSON.stringify(settings, null, 2))
  applySettings(settings)
}
