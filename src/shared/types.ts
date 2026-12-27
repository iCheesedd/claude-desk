import type { EditorApi, EditorEvent } from './editor'
import type { Settings } from './settings'
import type { Usage } from './usage'
import type { ModelInfo, PermissionMode, PermissionUpdate, SlashCommand } from '@anthropic-ai/claude-agent-sdk'

export type Mode = Exclude<PermissionMode, 'bypassPermissions' | 'dontAsk'>

export interface ForkOrigin {
  sessionId: string
  /** Last message shared with the parent, as identified in the parent. */
  messageUuid: string
  /** The same message, as identified in this fork. */
  ownMessageUuid: string
}

export interface SessionRow {
  id: string
  title: string
  cwd: string
  lastModified: number
  archived: boolean
  usage: Usage
  forkedFrom?: ForkOrigin
  /** Pid of another Claude Code process that has this conversation open. */
  openElsewhere?: number
}

/** The kinds of image Claude can read. */
export type ImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

export interface ImageBlock {
  type: 'image'
  source: { type: 'base64'; media_type: ImageType; data: string }
}

export interface Block {
  type: string
  source?: ImageBlock['source']
  text?: string
  thinking?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
  tool_use_id?: string
  content?: unknown
  is_error?: boolean
}

export interface Msg {
  uuid: string
  role: 'user' | 'assistant' | 'notice'
  content: string | Block[]
}

export interface PermissionAsk {
  requestId: string
  sessionId: string
  toolName: string
  input: Record<string, unknown>
  title?: string
  description?: string
  reason?: string
  defaultToNo?: boolean
  /** Empty when a lasting "always allow" must not be offered. */
  suggestions: PermissionUpdate[]
}

export type PermissionReply =
  | { allow: true; input?: Record<string, unknown>; always?: boolean }
  | { allow: false; message?: string }

export interface SendRequest {
  sessionId: string
  cwd: string
  text: string
  images: ImageBlock[]
  uuid: string
  isNew: boolean
  /** Run this in the user's shell and save the result, instead of prompting Claude. */
  command?: string
  mode: Mode
  model: string
}

export interface Capabilities {
  models: ModelInfo[]
  commands: SlashCommand[]
}

export interface Task {
  id: string
  toolUseId?: string
  description: string
  /** Kind of sub-agent; absent for background commands. */
  agent?: string
  background: boolean
  status: 'running' | 'completed' | 'failed' | 'stopped'
  startedAt: number
  endedAt?: number
  tokens?: number
  summary?: string
  /** What a sub-agent has done, oldest first. */
  steps: string[]
  hasOutput: boolean
}

export interface Activity {
  /** What Claude is doing when it isn't using a tool. */
  doing?: string
  steps: { id: string; name: string; summary: string; startedAt: number }[]
  tasks: Task[]
  hooks: { id: string; name: string; event: string; outcome?: string }[]
  retry?: string
  context?: { used: number; max: number }
}

export interface Proc {
  pid: number
  parent: number
  command: string
  /** The conversation's own Claude Code process. */
  main: boolean
  /** Still running, but no longer under that process: Claude left it running on its own. */
  detached: boolean
  startedAt: number
  cpu: number
  memory: number
}

export type AppEvent =
  | EditorEvent
  | { kind: 'activity'; sessionId: string; activity: Activity }
  | { kind: 'term-data'; id: string; data: string }
  | { kind: 'term-exit'; id: string }
  | { kind: 'sessions-changed' }
  | { kind: 'message'; sessionId: string; message: Msg; supersedes?: string[] }
  | { kind: 'delta'; sessionId: string; text: string }
  /** Everything a running command has printed so far (the end of it, if long). */
  | { kind: 'shell-output'; sessionId: string; text: string }
  | { kind: 'running'; sessionId: string }
  | { kind: 'idle'; sessionId: string; error?: string }
  | { kind: 'mode'; sessionId: string; mode: string }
  | { kind: 'ask'; ask: PermissionAsk }
  | { kind: 'ask-closed'; sessionId: string; requestId: string }

export interface Api extends EditorApi {
  listSessions(): Promise<SessionRow[]>
  transcript(sessionId: string): Promise<Msg[]>
  fork(sessionId: string, upTo?: string): Promise<string>
  rename(sessionId: string, title: string): Promise<void>
  archive(sessionId: string, archived: boolean): Promise<void>
  /** Moves a conversation to `folder`. Resolves to the folder it now runs in, with links resolved. */
  moveChat(sessionId: string, folder: string): Promise<string>
  /** Asks the user for a folder, starting in `startIn`. Resolves to its real path, with links resolved. */
  pickFolder(startIn?: string): Promise<string | null>
  isFolder(dir: string): Promise<boolean>
  showFolder(dir: string): Promise<void>
  capabilities(): Promise<Capabilities>
  send(req: SendRequest): Promise<void>
  interrupt(sessionId: string): Promise<void>
  setMode(sessionId: string, mode: Mode): Promise<void>
  setModel(sessionId: string, model: string): Promise<void>
  reply(requestId: string, reply: PermissionReply): Promise<void>
  settings(): Promise<Settings>
  saveSettings(settings: Settings): Promise<void>
  copy(text: string): Promise<void>
  clipboard(): Promise<string>
  stopTask(sessionId: string, taskId: string): Promise<void>
  /** The end of what a background command has printed so far. */
  taskOutput(sessionId: string, taskId: string): Promise<string>
  /** Processes per open conversation. */
  processes(): Promise<Record<string, Proc[]>>
  endProcess(sessionId: string, pid: number): Promise<void>
  termOpen(id: string, cwd: string, cols: number, rows: number): Promise<void>
  termWrite(id: string, data: string): Promise<void>
  termDrawn(id: string, chars: number): Promise<void>
  termResize(id: string, cols: number, rows: number): Promise<void>
  /** Asks first if any of these terminals is running something. Resolves false if the user wants to keep them. */
  termMayClose(ids: string[]): Promise<boolean>
  termClose(id: string): Promise<void>
  onEvent(fn: (e: AppEvent) => void): () => void
}
