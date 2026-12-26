import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { app, nativeTheme } from 'electron'

const DARK_ICON = 'claude-desk'
const LIGHT_ICON = 'claude-desk-light'

/**
 * Makes the launcher entry show the icon that goes with the style in use.
 *
 * Linux desktops take the icon in the dock and app menu from this entry, not from the window. Does nothing if
 * `scripts/install-launcher.sh` hasn't installed the entry and the icon, or if the entry starts another copy of the app.
 */
function updateLauncherIcon(): void {
  const dataFolder = process.env.XDG_DATA_HOME || path.join(homedir(), '.local/share')
  const launcher = path.join(dataFolder, 'applications/claude-desk.desktop')
  const icon = nativeTheme.shouldUseDarkColors ? DARK_ICON : LIGHT_ICON
  if (!existsSync(launcher) || !existsSync(path.join(dataFolder, `icons/hicolor/scalable/apps/${icon}.svg`))) return

  const entry = readFileSync(launcher, 'utf8')
  if (!entry.includes(`"${app.getAppPath()}"`)) return

  const updated = entry.replace(/^Icon=.*$/m, `Icon=${icon}`)
  if (updated === entry) return

  // Renamed into place, because the desktop watches this file and could read it half written.
  const unfinished = `${launcher}.new`
  writeFileSync(unfinished, updated)
  renameSync(unfinished, launcher)
}

/** Keeps the launcher's icon in step with the style, now and whenever the style changes. */
export function keepLauncherIconInStyle(): void {
  /** Updates the icon. A failure only leaves the old icon, so it must not stop the app. */
  const update = (): void => {
    try {
      updateLauncherIcon()
    } catch (error) {
      console.error('The launcher icon could not be changed.', error)
    }
  }

  update()
  nativeTheme.on('updated', update)
}
