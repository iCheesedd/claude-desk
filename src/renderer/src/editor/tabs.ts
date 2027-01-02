import type { EditorTab, TabView } from '../store'
import { addPane, api, askAgent, focusPane, getState, removePane, updatePane } from '../store'

// Opening and closing files. Doesn't load the editor itself, so the rest of the app can use it freely.

export interface OpenOptions {
  view?: TabView
  at?: { line: number; column: number }
  /** In a new editor pane, instead of the one in use. */
  beside?: boolean
  /** Add the tab without switching to it. */
  background?: boolean
  /** For the `edit` view: which edit of the agent's to show. */
  edit?: { session: string; tool: string }
}

export const baseName = (p: string): string => p.split('/').filter(Boolean).pop() ?? p
export const dirName = (p: string): string => p.slice(0, p.lastIndexOf('/')) || '/'

let lastPane: string | null = null
const editorPanes = () => getState().panes.filter((p) => p.kind === 'editor')

export function openFile(path: string, { view, at, beside, background, edit }: OpenOptions = {}): void {
  const id = edit ? `edit:${edit.tool}` : path
  const jump = at && { ...at, tick: Date.now() }
  const panes = editorPanes()
  const focused = panes.find((p) => p.id === getState().focus)
  const target = focused ?? panes.find((p) => p.tabs.some((t) => t.id === id)) ?? panes.find((p) => p.id === lastPane) ?? panes[0]
  const tab: EditorTab = { id, path, view: edit ? 'edit' : (view ?? 'code'), edit, jump }
  if (!target || beside) {
    addPane({ kind: 'editor', tabs: [tab], active: id })
    lastPane = getState().focus
    return
  }
  lastPane = target.id
  const existing = target.tabs.find((t) => t.id === id)
  const tabs = existing
    ? target.tabs.map((t) => (t.id === id ? { ...t, view: view ?? (at && t.view === 'preview' ? 'code' : t.view), jump: jump ?? t.jump } : t))
    : target.tabs.toSpliced(target.tabs.findIndex((t) => t.id === target.active) + 1, 0, tab)
  updatePane(target.id, { ...target, tabs, active: background ? target.active : id })
  if (!background) focusPane(target.id)
}

export function selectTab(pane: string, id: string): void {
  const p = editorPanes().find((p) => p.id === pane)
  if (p) updatePane(pane, { ...p, active: id })
}

export function setView(pane: string, id: string, view: TabView): void {
  const p = editorPanes().find((p) => p.id === pane)
  if (p) updatePane(pane, { ...p, tabs: p.tabs.map((t) => (t.id === id ? { ...t, view } : t)) })
}

/** Whether any other tab still shows this file's contents. */
export const isOpenElsewhere = (path: string, except: string[]): boolean =>
  editorPanes().some((p) => p.tabs.some((t) => t.path === path && t.view !== 'edit' && !except.includes(`${p.id}/${t.id}`)))

// The document store fills this in once it loads. Until then nothing can be unsaved.
let mayClose: (paths: string[]) => Promise<boolean> = async () => true
export const setCloseCheck = (fn: typeof mayClose): void => void (mayClose = fn)

export async function closeTabs(pane: string, ids: string[]): Promise<boolean> {
  const find = () => editorPanes().find((p) => p.id === pane)
  const closing = find()?.tabs.filter((t) => ids.includes(t.id)) ?? []
  const keys = closing.map((t) => `${pane}/${t.id}`)
  const paths = closing.filter((t) => t.view !== 'edit' && !isOpenElsewhere(t.path, keys)).map((t) => t.path)
  if (!(await mayClose(paths))) return false
  const p = find()
  if (!p) return true
  const at = p.tabs.findIndex((t) => t.id === p.active)
  const tabs = p.tabs.filter((t) => !ids.includes(t.id))
  if (!tabs.length) removePane(pane)
  else updatePane(pane, { ...p, tabs, active: tabs.some((t) => t.id === p.active) ? p.active : tabs[Math.min(at, tabs.length - 1)].id })
  return true
}

/** Asks about unsaved edits that only `closing` shows, or every editor. Returns false if the user cancels, and otherwise they must close now. */
export async function mayCloseEditors(closing = editorPanes()): Promise<boolean> {
  const keys = closing.flatMap((pane) => pane.tabs.map((tab) => `${pane.id}/${tab.id}`))
  const openTabs = closing.flatMap((pane) => pane.tabs)
  const paths = openTabs.filter((tab) => tab.view !== 'edit' && !isOpenElsewhere(tab.path, keys)).map((tab) => tab.path)

  // A file can be open in two editors, but should only be asked about once.
  return mayClose([...new Set(paths)])
}

/** Close every tab in every editor, side by side ones too. If the user cancels, nothing closes. */
export async function closeAllEditors(): Promise<void> {
  if (!(await mayCloseEditors())) return

  editorPanes().forEach((pane) => removePane(pane.id))
}

/** Close every tab showing something at or below this path. */
export async function closePath(path: string): Promise<boolean> {
  for (const p of editorPanes()) {
    const ids = p.tabs.filter((t) => t.path === path || t.path.startsWith(`${path}/`)).map((t) => t.id)
    if (ids.length && !(await closeTabs(p.id, ids))) return false
  }
  return true
}

const MAX_REVIEW = 30
export async function reviewChanges(dir: string): Promise<void> {
  const files = await api.gitChanges(dir)
  if (!files.length) throw new Error('No changes since the last commit.')
  files.slice(0, MAX_REVIEW).forEach((f, i) => openFile(f, { view: 'changes', background: i > 0 }))
  if (files.length > MAX_REVIEW) throw new Error(`Opened the first ${MAX_REVIEW} of ${files.length} changed files.`)
}

/** Put a piece of a file in the message box of the chat in use. */
export function quoteInChat(path: string, language: string, from: number, to: number, text: string): void {
  const fence = text.includes('```') ? '````' : '```'
  const lines = from === to ? `line ${from}` : `lines ${from}-${to}`
  askAgent((cwd) => {
    const name = path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path
    return `\`${name}\` ${lines}:\n${fence}${language}\n${text}\n${fence}\n`
  }, dirName(path))
}
