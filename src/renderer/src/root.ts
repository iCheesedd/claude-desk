import { useSyncExternalStore } from 'react'
import { baseName, mayCloseEditors } from './editor/tabs'
import { api, getState, mayCloseTerminals, openRoot, type Root } from './store'
import { isInside, setOpen } from './tree'

// The folder the sidebar is limited to. It's chosen every time the app opens, and lasts until it quits.

const STORAGE_KEY = 'roots'
const MOST_RECENT_ROOTS = 8

/** Ends when the root chosen last is on screen. */
let switching: Promise<void> = Promise.resolve()
let recentRoots: string[] = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
const listeners = new Set<() => void>()

/** Replaces the list of recent roots with `roots`, newest first, and saves it. */
function saveRecentRoots(roots: string[]): void {
  recentRoots = roots.slice(0, MOST_RECENT_ROOTS)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(recentRoots))
  listeners.forEach((listener) => listener())
}

/** Returns the folders used as a root lately, newest first. */
export const useRecentRoots = (): string[] =>
  useSyncExternalStore((listener) => (listeners.add(listener), () => listeners.delete(listener)), () => recentRoots)

/** Takes `folder` off the list of recent roots. The folder itself isn't touched. */
export const forgetRoot = (folder: string): void => saveRecentRoots(recentRoots.filter((recent) => recent !== folder))

/** Returns whether `folder` is `root` or somewhere inside it. Everything is inside "All folders". */
export const isInRoot = (folder: string, root: Root): boolean => !root || folder === root || isInside(folder, root)

/** Returns a short name for `root`: its last part, or its whole path if another recent root has the same name. */
export function rootLabel(root: Root): string {
  if (!root) return 'All folders'

  const name = baseName(root)
  const isShared = recentRoots.some((recent) => recent !== root && baseName(recent) === name)

  return isShared ? root : name
}

/**
 * Limits the sidebar to `root`, and brings back the panes last open in it.
 *
 * Nothing changes if the user cancels a question about unsaved files or busy terminals.
 */
export function chooseRoot(root: Root): Promise<void> {
  // One at a time, or the panes of two roots would get mixed up.
  const turn = switching.then(() => switchTo(root))
  switching = turn.catch(() => {}) // a failed switch must not block the next

  return turn
}

/** Does the work of `chooseRoot`. */
async function switchTo(root: Root): Promise<void> {
  if (root === getState().root) return // such as after a double click
  if (root && !(await api.isFolder(root))) throw new Error(`The folder ${root} no longer exists.`)

  // Terminals first: once the files are answered for, their unsaved edits are let go.
  if (!(await mayCloseTerminals()) || !(await mayCloseEditors())) return

  if (root) {
    saveRecentRoots([root, ...recentRoots.filter((recent) => recent !== root)])
    setOpen(root, true)
  }
  await openRoot(root)
}

/** Asks for a folder and makes it the root. Cancelling changes nothing. */
export async function chooseOtherRoot(): Promise<void> {
  const folder = await api.pickFolder(getState().root ?? undefined)
  if (folder) await chooseRoot(folder)
}
