import type { EditorApi, EditorEvent } from './editor'
import type { Settings } from './settings'
import type { Usage } from './usage'

// What the window and the agents have in common. An agent translates its own format into this one.

/** What an agent may be able to do besides the basics. Each is a function of `Agent`, which explains it. */
export type AgentFeature =
  | 'rename' | 'archive' | 'moveChat' | 'resumeCommand' | 'editDetails'
  | 'capabilities' | 'setMode' | 'setModel' | 'reply' | 'stopTask' | 'taskOutput'

/** Who an agent is, for the window. */
export interface AgentInfo {
  id: string
  /** What to call it in a sentence, such as "Claude". */
  name: string
  /** The program that runs its chats, such as "Claude Code". */
  program: string
  /** How much it may do without asking. New chats start with the first. Empty if there is nothing to choose. */
  modes: { value: string; label: string }[]
  /** Absent if it can't be sent images. */
  images?: ImageLimits
  features: AgentFeature[]
}

export interface ForkOrigin {
  sessionId: string
  /** Last message shared with the parent, as identified in the parent. */
  messageUuid: string
  /** The same message, as identified in this fork. */
  ownMessageUuid: string
}

/** A saved chat, as its agent lists it. */
export interface ChatRow {
  id: string
  title: string
  cwd: string
  lastModified: number
  archived: boolean
  usage: Usage
  forkedFrom?: ForkOrigin
  /** Process id of another program of the agent that has this conversation open. */
  openElsewhere?: number
}

export interface SessionRow extends ChatRow {
  /** The id of the agent it belongs to. */
  agent: string
}

/** The kinds of image that can be sent. */
export type ImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

export interface ImageBlock {
  type: 'image'
  source: { type: 'base64'; media_type: ImageType; data: string }
}

/** What an agent accepts as images. Larger ones are made smaller first. */
export interface ImageLimits {
  /** How many fit in one message. */
  most: number
  /** In pixels. */
  longestSide: number
  /** Before the image is written as base64, which takes a third more. */
  mostBytes: number
}

/**
 * A part of a message. Its `type` is one of:
 *
 * - `text`, `thinking` or `image`
 * - `tool_use`: a step the agent takes. `toolSummary` and `ToolInput` know these names in `input`: `description`,
 *   `command`, `file_path`, `content`, and `old_string` with `new_string`
 * - `tool_result`: how the step `tool_use_id` went
 * - `command`: a command that the user ran, with its `output` once it has ended
 * - `notice`: something to know that nobody wrote, in `text`. With a `title` it is folded under that
 */
export interface Block {
  type: string
  source?: ImageBlock['source']
  text?: string
  thinking?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
  /** For a step that changed a file: whether `editDetails` can show the whole change. */
  hasDetails?: boolean
  tool_use_id?: string
  content?: unknown
  is_error?: boolean
  command?: string
  output?: string
  title?: string
}

export interface Msg {
  uuid: string
  role: 'user' | 'assistant' | 'notice'
  content: string | Block[]
}

export interface PermissionAsk {
  requestId: string
  sessionId: string
  /** Permission for a tool, approval of the plan in `input.plan`, or answers to `input.questions`. */
  kind: 'tool' | 'plan' | 'questions'
  toolName: string
  input: Record<string, unknown>
  title?: string
  description?: string
  reason?: string
  defaultToNo?: boolean
  /** What "always allow" would do, in words. Empty when it must not be offered. */
  always: string[]
}

export type PermissionReply =
  | { allow: true; input?: Record<string, unknown>; always?: boolean }
  | { allow: false; message?: string }

export interface SendRequest {
  sessionId: string
  /** The id of the agent to use, for a new conversation. */
  agent: string
  cwd: string
  text: string
  images: ImageBlock[]
  uuid: string
  isNew: boolean
  /** Run this in the user's shell and save the result, instead of prompting the agent. */
  command?: string
  mode: string
  model: string
}

export interface Capabilities {
  models: { value: string; displayName: string }[]
  commands: { name: string; description: string }[]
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
  /** What the agent is doing when it isn't using a tool. */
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
  /** The agent's own process for the conversation. */
  main: boolean
  /** Still running, but no longer under that process: the agent left it running on its own. */
  detached: boolean
  startedAt: number
  cpu: number
  memory: number
}

export type AppEvent =
  | EditorEvent
  | { kind: 'activity'; sessionId: string; activity: Activity }
  | { kind: 'term-data'; id: string; data: string }
  /** `wasKilled` when something else than the user or the shell itself ended it, such as the system for lack of memory. */
  | { kind: 'term-exit'; id: string; wasKilled: boolean }
  | { kind: 'sessions-changed' }
  /** The new chat `from` has got an id from its agent, which is used from now on. */
  | { kind: 'chat-id'; from: string; to: string }
  | { kind: 'message'; sessionId: string; message: Msg; supersedes?: string[] }
  | { kind: 'delta'; sessionId: string; text: string }
  /** Everything a running command has printed so far (the end of it, if long). */
  | { kind: 'shell-output'; sessionId: string; text: string }
  | { kind: 'running'; sessionId: string }
  | { kind: 'idle'; sessionId: string; error?: string }
  | { kind: 'mode'; sessionId: string; mode: string }
  | { kind: 'ask'; ask: PermissionAsk }
  | { kind: 'ask-closed'; sessionId: string; requestId: string }

/** Where a page comes from: an HTML file, or one of the commands in Settings, by its name, run in `folder`. */
export type PageSource = { file: string } | { command: string; folder: string }

export interface Api extends EditorApi {
  /** The agents to choose from. */
  agents(): Promise<AgentInfo[]>
  listSessions(): Promise<SessionRow[]>
  transcript(sessionId: string): Promise<Msg[]>
  rename(sessionId: string, title: string): Promise<void>
  archive(sessionId: string, archived: boolean): Promise<void>
  /** Moves a conversation to `folder`. Resolves to the folder it now runs in, with links resolved. */
  moveChat(sessionId: string, folder: string): Promise<string>
  /** Asks the user for a folder, starting in `startIn`. Resolves to its real path, with links resolved. */
  pickFolder(startIn?: string): Promise<string | null>
  isFolder(dir: string): Promise<boolean>
  showFolder(dir: string): Promise<void>
  /** The command that continues a conversation in a terminal, when run in its folder. */
  resumeCommand(sessionId: string): Promise<string>
  /** A file before and after one edit the agent made. */
  editDetails(sessionId: string, toolUseId: string): Promise<{ before: string; after: string }>
  capabilities(agent: string): Promise<Capabilities>
  send(req: SendRequest): Promise<void>
  interrupt(sessionId: string): Promise<void>
  setMode(sessionId: string, mode: string): Promise<void>
  setModel(sessionId: string, model: string): Promise<void>
  reply(sessionId: string, requestId: string, reply: PermissionReply): Promise<void>
  settings(): Promise<Settings>
  saveSettings(settings: Settings): Promise<void>
  /** Returns the address at which the page from `source` can be loaded in a frame, after making it if a command does that. */
  openPage(source: PageSource): Promise<string>
  /** Whether the memory of chats can be limited on this computer. */
  canLimitMemory(): Promise<boolean>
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
