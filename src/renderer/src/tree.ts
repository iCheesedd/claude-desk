import { useSyncExternalStore } from 'react'
import type { Entry } from '../../shared/editor'
import { dirName } from './editor/tabs'
import { api, getState, toast } from './store'

// Which folders are open in the sidebar, what kinds of rows it lists, and what is being added.

export type Kind = 'chats' | 'folders' | 'files'

/** Where the tree starts, and the folders that hold chats. */
export interface Shape {
  tops: string[]
  chatDirs: string[]
}

interface TreeState {
  /** Only folders that were opened or closed on purpose. The rest are open if they lead to a chat. */
  open: Record<string, boolean>
  hide: Kind[]
  /** Asking for the name of something new in this folder. */
  naming?: { dir: string; kind: 'file' | 'folder' }
}

let state: TreeState = {
  open: JSON.parse(localStorage.getItem('folders') ?? '{}'),
  hide: JSON.parse(localStorage.getItem('hiddenKinds') ?? '[]')
}
const listeners = new Set<() => void>()
function set(patch: Partial<TreeState>): void {
  state = { ...state, ...patch }
  if (patch.open) localStorage.setItem('folders', JSON.stringify(state.open))
  if (patch.hide) localStorage.setItem('hiddenKinds', JSON.stringify(state.hide))
  listeners.forEach((l) => l())
}
export const useTree = (): TreeState => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state)

export const isInside = (dir: string, parent: string): boolean =>
  dir !== parent && dir.startsWith(parent.endsWith('/') ? parent : `${parent}/`)

/** Works out where the tree starts for these folders with chats: at `root`, or else at the outermost of them. */
export function shapeOf(chatDirs: string[], root?: string | null): Shape {
  if (root) return { chatDirs, tops: [root] }

  return { chatDirs, tops: chatDirs.filter((d) => !chatDirs.some((other) => isInside(d, other))) }
}

const leadsToChat = (dir: string, { chatDirs }: Shape): boolean => chatDirs.some((d) => d === dir || isInside(d, dir))
export const isOpen = (dir: string, shape: Shape): boolean => state.open[dir] ?? (shape.tops.includes(dir) || leadsToChat(dir, shape))

/** The folders to list inside `dir`. Those on the way to a chat are always there, even hidden ones. */
export function foldersIn(dir: string, listed: Entry[], shape: Shape): string[] {
  const base = dir.endsWith('/') ? dir : `${dir}/`
  const toChats = shape.chatDirs.filter((d) => isInside(d, dir)).map((d) => base + d.slice(base.length).split('/')[0])
  const others = state.hide.includes('folders') ? [] : listed.filter((e) => e.folder).map((e) => e.path)
  return [...new Set([...toChats, ...others])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

export const setOpen = (dir: string, open: boolean): void => set({ open: { ...state.open, [dir]: open } })

export function toggleKind(kind: Kind): void {
  set({ hide: state.hide.includes(kind) ? state.hide.filter((k) => k !== kind) : [...state.hide, kind] })
}
export function showKind(kind: Kind): void {
  if (state.hide.includes(kind)) toggleKind(kind)
}

/** `dir` and the folders above it, up to where the tree starts. */
function pathTo(dir: string, { tops }: Shape): string[] {
  const path = [dir]
  while (!tops.includes(path[0]) && path[0] !== '/') path.unshift(dirName(path[0]))
  return path
}

export function startNaming(dir: string, kind: 'file' | 'folder', shape: Shape): void {
  showKind(kind === 'file' ? 'files' : 'folders')
  set({ naming: { dir, kind }, open: { ...state.open, ...Object.fromEntries(pathTo(dir, shape).map((d) => [d, true])) } })
}
export const stopNaming = (): void => set({ naming: undefined })

export const collapseAll = (shape: Shape): void =>
  set({ open: Object.fromEntries(shape.chatDirs.flatMap((d) => pathTo(d, shape)).map((d) => [d, false])) })

/** A home folder can hold thousands of folders, and showing them all would freeze the sidebar. */
const MAX_OPEN = 500

/** Open the closed folders that are showing, or with `all` every folder below them too. Nearest first. */
export async function expand(shape: Shape, all: boolean): Promise<void> {
  const lists = new Map<string, Promise<string[]>>()
  const inside = (dir: string): Promise<string[]> => {
    if (!lists.has(dir)) lists.set(dir, api.listFolder(dir, getState().showHidden).then((l) => foldersIn(dir, l, shape)))
    return lists.get(dir)!
  }
  let room = MAX_OPEN
  for (let level = shape.tops; level.length; ) {
    const open = level.filter((d) => isOpen(d, shape))
    room -= open.length
    level = (await Promise.all(open.map(inside))).flat()
  }

  const changes: Record<string, boolean> = {}
  let stopped = false
  // `showing`: on screen before this. `opens`: this may open it.
  for (let level = shape.tops.map((dir) => ({ dir, showing: true, opens: true })); level.length; ) {
    const next: Promise<typeof level>[] = []
    for (const { dir, showing, opens } of level) {
      const was = isOpen(dir, shape)
      if (!was && !opens) continue
      if (!was || !showing) {
        if (room <= 0) {
          stopped = true
          if (was) changes[dir] = false // left open inside a closed folder
          continue
        }
        room--
        changes[dir] = true
      }
      const reached = showing && was
      next.push(inside(dir).then((dirs) => dirs.map((d) => ({ dir: d, showing: reached, opens: all || reached }))))
    }
    level = (await Promise.all(next)).flat()
  }
  set({ open: { ...state.open, ...changes } })
  if (stopped) toast(`Stopped at ${MAX_OPEN} open folders. Open others by hand, or collapse some first.`)
}
