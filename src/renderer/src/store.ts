import { useSyncExternalStore } from 'react'
import { baseName } from './editor/tabs'
import { addColumn, movePane, newColumnSize, resizeAt, type Line, type Place, type Side } from './layout'
import { mayClosePanes, typeOf } from './paneTypes'
import { isInRoot } from './root'
import { formatShell, parseShell } from '../../shared/shell'
import type { PageCommand } from '../../shared/settings'
import type { Activity, AgentInfo, Api, AppEvent, Capabilities, ImageBlock, Msg, PageSource, PermissionAsk, SessionRow } from '../../shared/types'

declare global {
  interface Window {
    api: Api
  }
}
export const api = window.api

/** A message the user wrote. */
export interface Prompt {
  text: string
  images: ImageBlock[]
}

export interface Conv {
  id: string
  /** The id of the agent it belongs to. */
  agent: string
  cwd: string
  msgs: Msg[]
  loaded: boolean
  isNew: boolean
  running: boolean
  /** True once this app has driven the conversation, so events keep it current. */
  driven: boolean
  streaming: string
  asks: PermissionAsk[]
  queue: Prompt[]
  draft: string
  /** Images attached to the draft. */
  images: ImageBlock[]
  mode: string
  model: string
  error?: string
}

/** How a file is shown: its text, with changes since the last commit, or (for Markdown) as a page. */
export type TabView = 'code' | 'changes' | 'split' | 'preview' | 'edit'

export interface EditorTab {
  id: string
  path: string
  view: TabView
  /** For the `edit` view: one edit Claude made. */
  edit?: { session: string; tool: string }
  jump?: { line: number; column: number; tick: number }
}

export interface PaletteState {
  mode: 'files' | 'text'
  dir: string
}

export type PaneContent =
  | { kind: 'chat'; conv: string }
  | { kind: 'terminal'; cwd: string }
  | { kind: 'page'; source: PageSource }
  | { kind: 'editor'; tabs: EditorTab[]; active: string }

export type Pane = Place & PaneContent

/** The folder the sidebar is limited to, or null for all folders. */
export type Root = string | null

interface State {
  /** Missing until the user has chosen one, which they do every time the app opens. */
  root?: Root
  rows: SessionRow[]
  convs: Record<string, Conv>
  panes: Pane[]
  focus: string | null
  /** The chat you used last. Conversations open in its pane. */
  chatPane: string | null
  /** The conversation in that pane. */
  current: string | null
  activity: Record<string, Activity>
  showActivity: boolean
  /** List hidden files and folders in the sidebar. */
  showHidden: boolean
  palette?: PaletteState
  /** Goes up when files may have changed, so lists of them reload. */
  filesTick: number
  /** Goes up to put the cursor in the current chat's message box. */
  composeTick: number
  agents: AgentInfo[]
  /** By agent. Missing until the agent has answered. */
  caps: Record<string, Capabilities>
  /** The agent the user chose for new chats, if any. It may no longer be installed. */
  chosenAgent?: string
  /** The commands that make pages, from Settings. */
  pageCommands: PageCommand[]
  toast?: string
}

let state: State = {
  rows: [], convs: {}, panes: [], focus: null, chatPane: null, current: null,
  activity: {}, showActivity: localStorage.getItem('activity') === 'yes', showHidden: localStorage.getItem('hidden') === 'yes', filesTick: 0, composeTick: 0, agents: [], caps: {}, pageCommands: []
}
const listeners = new Set<() => void>()
const set = (patch: Partial<State>): void => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
export const getState = (): State => state
export const useStore = (): State =>
  useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state)

const patchConv = (id: string, patch: Partial<Conv> | ((c: Conv) => Partial<Conv>)): void => {
  const c = state.convs[id]
  if (!c) return
  set({ convs: { ...state.convs, [id]: { ...c, ...(typeof patch === 'function' ? patch(c) : patch) } } })
}

/** Returns who the agent `id` is. */
export const agentInfo = (id?: string): AgentInfo => state.agents.find((agent) => agent.id === id) ?? state.agents[0]

/** Returns the agent of the conversation `id`. */
export const agentOf = (id: string): AgentInfo => agentInfo(state.convs[id]?.agent ?? state.rows.find((row) => row.id === id)?.agent)

/** Returns the id of the agent for a chat that doesn't start from another chat. */
export const newChatAgent = (): string => agentInfo(state.chosenAgent).id

/** Makes `agent` the one that new chats use. */
export const setNewChatAgent = (agent?: string): void => set({ chosenAgent: agent })

/** Where the last choice of `setting` is saved. Agents have different modes and models; the first keeps the plain name. */
const choiceKey = (setting: 'mode' | 'model', agent: string): string => (agent === state.agents[0].id ? setting : `${setting}:${agent}`)

const newConv = (id: string, agent: string, cwd: string, extra: Partial<Conv> = {}): Conv => ({
  id, agent, cwd, msgs: [], loaded: false, isNew: false, running: false, driven: false, streaming: '', asks: [], queue: [], draft: '', images: [],
  mode: localStorage.getItem(choiceKey('mode', agent)) ?? agentInfo(agent).modes[0].value,
  model: localStorage.getItem(choiceKey('model', agent)) ?? '',
  ...extra
})

/** Returns what to tell the user about the error `e`. */
export const errorText = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '\w+': (Error: )?/, '')

/** Run something the user asked for; if it fails, say so. */
export async function attempt(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn()
  } catch (e) {
    toast(errorText(e))
  }
}

let toastTimer = 0
export function toast(text: string): void {
  set({ toast: text })
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => set({ toast: undefined }), 5000)
}

const loadedAt = new Map<string, number>()

async function refresh(): Promise<void> {
  const rows = await api.listSessions()
  set({ rows })
  // Follow along when the open conversation is being written by a terminal.
  for (const pane of state.panes) {
    if (pane.kind !== 'chat') continue
    const row = rows.find((r) => r.id === pane.conv)
    const conv = state.convs[pane.conv]
    if (row && conv?.loaded && !conv.driven && (loadedAt.get(row.id) ?? 0) < row.lastModified) await load(row.id)
  }
}

async function load(id: string): Promise<void> {
  loadedAt.set(id, state.rows.find((r) => r.id === id)?.lastModified ?? 0)
  const msgs = await api.transcript(id)
  if (!state.convs[id]?.driven) patchConv(id, { msgs, loaded: true })
}

/** Where the panes of `root` are saved. Each root has its own; those of all folders are the ones from before there were roots. */
const panesKey = (root: Root | undefined): string => (root ? `panes:${root}` : 'panes')

function layout(panes: Pane[], focus: string | null): void {
  const is = (id: string | null) => (p: Pane) => p.id === id && p.kind === 'chat'
  const chat = panes.find(is(focus)) ?? panes.find(is(state.chatPane)) ?? panes.find((p) => p.kind === 'chat')
  set({ panes, focus, chatPane: chat?.id ?? null, current: chat?.kind === 'chat' ? chat.conv : null })
  localStorage.setItem(panesKey(state.root), JSON.stringify(panes))
}

/** Opens a pane as a new column, beside the one in use. */
export function addPane(content: PaneContent): void {
  const pane: Pane = { ...content, id: crypto.randomUUID(), column: crypto.randomUUID(), size: newColumnSize(state.panes), height: 1 }
  layout(addColumn(state.panes, pane, state.focus), pane.id)
}

/** Moves the pane `id` to a `side` of the pane `target`, and goes on in it. */
export const movePaneTo = (id: string, target: string, side: Side): void => layout(movePane(state.panes, id, target, side), id)

/** Returns only where `pane` is, for putting something else there. */
const placeOf = ({ id, column, size, height }: Pane): Place => ({ id, column, size, height })

/** Put a conversation on screen. Each one is only ever in one pane. */
function show(conv: string, beside: boolean): void {
  const existing = state.panes.find((p) => p.kind === 'chat' && p.conv === conv)
  if (existing) layout(state.panes, existing.id)
  else if (beside || !state.chatPane) addPane({ kind: 'chat', conv })
  else layout(state.panes.map((p) => (p.id === state.chatPane ? { ...placeOf(p), kind: 'chat', conv } : p)), state.chatPane)
}

export function updatePane(id: string, content: PaneContent): void {
  layout(state.panes.map((p) => (p.id === id ? { ...content, ...placeOf(p) } : p)), state.focus)
}

export function focusPane(id: string): void {
  if (state.focus !== id) layout(state.panes, id)
}

/** Closes the pane `id`, unless the user wants to keep what would be lost. */
export async function closePane(id: string): Promise<void> {
  const pane = state.panes.find((p) => p.id === id)
  if (!pane || !(await mayClosePanes([pane]))) return
  await typeOf(pane)?.end?.(pane)
  removePane(id)
}

export function removePane(id: string): void {
  const i = state.panes.findIndex((p) => p.id === id)
  if (i < 0) return
  const panes = state.panes.toSpliced(i, 1)
  layout(panes, state.focus === id ? (panes[Math.min(i, panes.length - 1)]?.id ?? null) : state.focus)
}

/** Moves the line `line`, so that what is before and after it has the ratio of `before` to `after`. */
export const resizePanes = (line: Line, before: number, after: number): void => layout(resizeAt(state.panes, line, before, after), state.focus)

/** Folder of the pane in use, for things opened next to it. Without one, it's the root. */
export function currentFolder(): string | undefined {
  const pane = state.panes.find((p) => p.id === state.focus)
  const chatFolder = state.current ? state.convs[state.current]?.cwd : undefined

  return (pane && typeOf(pane)?.folder(pane, chatFolder)) ?? chatFolder ?? state.root ?? undefined
}

/** Returns the id of the agent of the chat in use, if there is one. */
export const agentInUse = (): string | undefined => (state.current ? agentOf(state.current).id : undefined)

export function setShowHidden(showHidden: boolean): void {
  localStorage.setItem('hidden', showHidden ? 'yes' : 'no')
  set({ showHidden })
}

export const showPalette = (palette?: PaletteState): void => set({ palette })

let filesTimer = 0
export function filesChanged(): void {
  filesTimer ||= window.setTimeout(() => {
    filesTimer = 0
    set({ filesTick: state.filesTick + 1 })
  }, 150)
}

/** Add to the message in the chat in use, or a new one, and go there. */
export function askClaude(text: (cwd: string) => string, folder: string): void {
  if (!state.current) startNew(folder, '', true)
  const chat = state.convs[state.current!]
  patchConv(chat.id, { draft: `${chat.draft ? `${chat.draft.trimEnd()}\n\n` : ''}${text(chat.cwd)}\n` })
  if (state.chatPane) focusPane(state.chatPane)
  set({ composeTick: state.composeTick + 1 })
}

/** Opens the page from `source` beside the pane in use. */
export const openPage = (source: PageSource): void => addPane({ kind: 'page', source })

/** Lists `pageCommands` in the menus from now on. */
export const setPageCommands = (pageCommands: PageCommand[]): void => set({ pageCommands })

export const openTerminal = (cwd: string): void => addPane({ kind: 'terminal', cwd })

export function toggleActivity(): void {
  localStorage.setItem('activity', state.showActivity ? 'no' : 'yes')
  set({ showActivity: !state.showActivity })
}

const termListeners = new Map<string, (data: string) => void>()
export function onTermData(id: string, fn: (data: string) => void): () => void {
  termListeners.set(id, fn)
  return () => termListeners.delete(id)
}

export async function open(id: string, beside = false, extra: Partial<Conv> = {}): Promise<void> {
  if (!state.convs[id]) {
    const row = state.rows.find((r) => r.id === id)
    if (!row) return
    set({ convs: { ...state.convs, [id]: newConv(id, row.agent, row.cwd, extra) } })
  }
  show(id, beside)
  if (!state.convs[id].driven && !state.convs[id].isNew) await load(id)
}

/** Opens an empty chat in the folder `cwd`. A chat that starts from another one passes on that chat's `agent`. */
export function startNew(cwd: string, draft = '', beside = false, images: ImageBlock[] = [], agent = newChatAgent()): void {
  const id = crypto.randomUUID()
  set({ convs: { ...state.convs, [id]: newConv(id, agent, cwd, { isNew: true, loaded: true, draft, images }) } })
  show(id, beside)
}

export async function startNewInFolder(): Promise<void> {
  const cwd = await api.pickFolder(state.root ?? undefined)
  if (cwd) startNew(cwd)
}

export async function fork(id: string, upTo?: string, draft = '', beside = false, images: ImageBlock[] = []): Promise<void> {
  const from = state.convs[id]
  const forkId = await api.fork(id, upTo)
  await refresh()
  await open(forkId, beside, { draft, images, mode: from?.mode, model: from?.model })
}

/**
 * Moves the chat `id` to `folder`, where Claude then works. It stays open if it was.
 *
 * Returns the folder it is in now, or nothing if it was there already.
 */
export async function moveChat(id: string, folder: string): Promise<string | undefined> {
  const row = state.rows.find((row) => row.id === id)
  if (!row || row.cwd === folder) return

  toast(`Moving “${row.title}”…`)
  const movedTo = await api.moveChat(id, folder)
  patchConv(id, { cwd: movedTo })
  await refresh()
  toast(`Moved to ${baseName(movedTo)}. ${agentOf(id).name} now uses that folder’s settings.`)

  return movedTo
}

/** The ids that agents gave to new chats, by the id each chat had before. */
const newIds = new Map<string, string>()

/** Calls the chat `from` by its new id `to` everywhere. */
function changeId(from: string, to: string): void {
  newIds.set(from, to)
  const { [from]: conv, ...convs } = state.convs
  const { [from]: activity, ...activities } = state.activity
  if (!conv) return

  set({ convs: { ...convs, [to]: { ...conv, id: to, isNew: false } }, activity: activity ? { ...activities, [to]: activity } : activities })
  layout(state.panes.map((pane) => (pane.kind === 'chat' && pane.conv === from ? { ...pane, conv: to } : pane)), state.focus)
}

export const setDraft = (id: string, draft: string): void => patchConv(id, { draft })

/** Attaches `images` to the message being written in the chat `id`. */
export const addImages = (id: string, images: ImageBlock[]): void => patchConv(id, (conv) => ({ images: [...conv.images, ...images] }))

/** Takes the image at position `index` off the message being written in the chat `id`. */
export const removeImage = (id: string, index: number): void => patchConv(id, (conv) => ({ images: conv.images.toSpliced(index, 1) }))

export const clearDraft = (id: string): void => patchConv(id, { draft: '', images: [] })

export async function send(id: string, { text, images }: Prompt): Promise<void> {
  const c = state.convs[id]
  if (!c) return
  if (c.running) {
    patchConv(id, (c) => ({ queue: [...c.queue, { text, images }] }))
    return
  }
  const uuid = crypto.randomUUID()
  const shell = parseShell(text)
  const command = shell && 'command' in shell ? shell.command : undefined
  const shown = command === undefined ? text : formatShell(command)
  const content = images.length ? [...images, { type: 'text', text: shown }] : shown
  patchConv(id, { msgs: [...c.msgs, { uuid, role: 'user', content }], running: true, driven: true, error: undefined })
  try {
    await api.send({ sessionId: id, agent: c.agent, cwd: c.cwd, text, images, command, uuid, isNew: c.isNew, mode: c.mode, model: c.model })
  } catch (e) {
    patchConv(newIds.get(id) ?? id, (c) => ({ running: false, error: errorText(e), msgs: c.msgs.filter((m) => m.uuid !== uuid), draft: c.draft || text, images: [...images, ...c.images] }))
  }
}

const takeBackQueue = (c: Conv): Partial<Conv> => ({
  queue: [],
  draft: [...c.queue.map((prompt) => prompt.text), c.draft].filter(Boolean).join('\n\n'),
  images: [...c.queue.flatMap((prompt) => prompt.images), ...c.images]
})

export async function stop(id: string): Promise<void> {
  patchConv(id, takeBackQueue) // stopping should not immediately start the next prompt
  await api.interrupt(id)
}

export function unqueue(id: string, index: number): void {
  patchConv(id, (c) => ({ queue: c.queue.filter((_, i) => i !== index) }))
}

export function setMode(id: string, mode: string): void {
  localStorage.setItem(choiceKey('mode', agentOf(id).id), mode)
  const before = state.convs[id]?.mode
  patchConv(id, { mode })
  void attempt(async () => {
    try {
      await api.setMode(id, mode)
    } catch (e) {
      patchConv(id, { mode: before })
      throw e
    }
  })
}

export function setModel(id: string, model: string): void {
  localStorage.setItem(choiceKey('model', agentOf(id).id), model)
  patchConv(id, { model })
  void attempt(() => api.setModel(id, model))
}

function onEvent(e: AppEvent): void {
  switch (e.kind) {
    case 'activity':
      set({ activity: { ...state.activity, [e.sessionId]: e.activity } })
      return
    case 'term-data':
      termListeners.get(e.id)?.(e.data)
      return
    case 'term-exit':
      removePane(e.id)
      if (e.wasKilled) toast('The system ended a terminal, probably because the computer ran out of memory.')
      return
    case 'sessions-changed':
      void attempt(refresh)
      return
    case 'chat-id':
      changeId(e.from, e.to)
      return
    case 'message':
      if (e.message.role === 'user') filesChanged() // a tool finished
      patchConv(e.sessionId, (c) => {
        const drop = new Set([...(e.supersedes ?? []), e.message.uuid])
        return {
          msgs: [...c.msgs.filter((m) => !drop.has(m.uuid)), e.message],
          ...(e.message.role === 'user' ? { streaming: '' } : {}),
          ...(e.message.role === 'assistant' ? { streaming: '', isNew: false } : {})
        }
      })
      return
    case 'delta':
      patchConv(e.sessionId, (c) => ({ streaming: c.streaming + e.text }))
      return
    case 'shell-output':
      patchConv(e.sessionId, { streaming: e.text })
      return
    case 'running':
      patchConv(e.sessionId, { running: true })
      return
    case 'idle': {
      patchConv(e.sessionId, (c) => ({
        running: false,
        streaming: '',
        asks: [],
        ...(e.error ? { error: e.error, ...takeBackQueue(c) } : { isNew: false })
      }))
      const [next, ...rest] = state.convs[e.sessionId]?.queue ?? []
      if (next) {
        patchConv(e.sessionId, { queue: rest })
        void send(e.sessionId, next)
      }
      return
    }
    case 'mode':
      patchConv(e.sessionId, { mode: e.mode })
      return
    case 'ask':
      patchConv(e.ask.sessionId, (c) => ({ asks: [...c.asks, e.ask] }))
      return
    case 'ask-closed':
      patchConv(e.sessionId, (c) => ({ asks: c.asks.filter((a) => a.requestId !== e.requestId) }))
  }
}

/**
 * Limits the sidebar to `root` and puts the panes last open there on screen, in place of the current ones.
 *
 * Chats that Claude is working in go on without a pane. Call `mayClosePanes` before this.
 */
export async function openRoot(root: Root): Promise<void> {
  await rowsLoaded // before anything changes on screen, so that it changes only once

  state.panes.forEach((pane) => void typeOf(pane)?.end?.(pane))
  const saved: (PaneContent & Partial<Place>)[] = JSON.parse(localStorage.getItem(panesKey(root)) ?? '[]')
  set({ root, panes: [], focus: null, chatPane: null, current: null, palette: undefined })

  const places: Partial<Place>[] = []
  for (const pane of saved) {
    const count = state.panes.length
    if (pane.kind !== 'chat') addPane(pane)
    else await open(pane.conv, true).catch(() => {}) // skipped if it no longer exists
    if (state.panes.length > count) places.push(pane)
  }
  // Before panes could be stacked, they were saved without a column and height.
  const placed = state.panes.map((pane, index) => {
    const { column = pane.column, size = pane.size, height = pane.height } = places[index] ?? {}
    return { ...pane, column, size, height }
  })
  layout(placed, placed[0]?.id ?? null)
  if (state.panes.length) return

  const inRoot = state.rows.filter((row) => !row.archived && isInRoot(row.cwd, root))
  const latest = inRoot.sort((one, other) => other.lastModified - one.lastModified)[0]
  if (latest) await open(latest.id)
}

/** Asks `agent` for its models and commands. Chats can be used in the meantime. */
function loadCapabilities(agent: AgentInfo): void {
  api.capabilities(agent.id).then(
    (caps) => set({ caps: { ...state.caps, [agent.id]: caps } }),
    (error) => toast(`${agent.program} could not start: ${errorText(error)}`)
  )
}

/** Ends when the list of chats is there for the first time. Reading many chats can take a moment. */
let rowsLoaded: Promise<void> = Promise.resolve()

let hasStarted = false

/** Starts listening to the main process, and loads what the window needs. Only the first call does, because the window can be drawn anew. */
export function init(): void {
  if (hasStarted) return
  hasStarted = true

  api.onEvent(onEvent)
  window.addEventListener('focus', filesChanged)
  rowsLoaded = attempt(async () => {
    const [agents, settings] = await Promise.all([api.agents(), api.settings()])
    set({ agents, chosenAgent: settings.newChatAgent, pageCommands: settings.pageCommands })
    state.agents.forEach(loadCapabilities)
    await refresh()
  })
}
