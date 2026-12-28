// The parts of Codex's own message format that this app uses. `codex app-server generate-ts` prints all of it.

/** What a user message holds. */
export type UserInput = { type: 'text'; text: string } | { type: 'image'; url?: string } | { type: 'localImage' | 'audio' | 'localAudio' | 'skill' | 'mention' }

/** Whether a step is going on, and how it ended. */
export type StepStatus = 'inProgress' | 'completed' | 'failed' | 'declined' | 'interrupted'

/** One file in an edit. `diff` holds the whole text for a new or deleted file, and only what changed for others. */
export interface FileChange {
  path: string
  kind: { type: 'add' } | { type: 'delete' } | { type: 'update'; move_path: string | null }
  diff: string
}

export interface CommandItem {
  type: 'commandExecution'
  id: string
  command: string
  /** `userShell` for a command the user ran with `!`. */
  source: string
  status: StepStatus
  aggregatedOutput: string | null
  exitCode: number | null
}

/** One entry in a chat: something said, thought or done. */
export type Item =
  | { type: 'userMessage'; id: string; clientId: string | null; content: UserInput[] }
  | { type: 'agentMessage' | 'plan'; id: string; text: string }
  | { type: 'reasoning'; id: string; summary: string[] }
  | CommandItem
  | { type: 'fileChange'; id: string; changes: FileChange[]; status: StepStatus }
  | {
      type: 'mcpToolCall'
      id: string
      server: string
      tool: string
      status: StepStatus
      arguments: unknown
      result: { content: unknown[] } | null
      error: { message: string } | null
    }
  | { type: 'webSearch'; id: string; query?: string }
  | { type: 'imageView'; id: string; path: string }
  | { type: 'contextCompaction'; id: string }

export interface TurnError {
  message: string
  codexErrorInfo: string | Record<string, { httpStatusCode?: number | null }> | null
}

/** One prompt and everything Codex did in response. */
export interface CodexTurn {
  id: string
  items: Item[]
  status: 'completed' | 'interrupted' | 'failed' | 'inProgress'
  error: TurnError | null
}

/** A chat, as Codex calls it. */
export interface Thread {
  id: string
  forkedFromId: string | null
  /** The first prompt. */
  preview: string
  name: string | null
  /** In seconds. */
  updatedAt: number
  /** The file it is saved in. */
  path: string | null
  cwd: string
  status: { type: 'notLoaded' | 'idle' | 'systemError' | 'active' }
  turns: CodexTurn[]
}

export interface TokenCount {
  totalTokens: number
}

/** What a notification can carry. Which parts are there depends on its method. */
export interface NotificationParams {
  threadId?: string
  turnId?: string
  turn?: CodexTurn
  item?: Item
  itemId?: string
  delta?: string
  error?: TurnError
  willRetry?: boolean
  requestId?: string | number
  plan?: { step: string; status: string }[]
  tokenUsage?: { last: TokenCount; modelContextWindow: number | null }
}

/** What a question from Codex can carry. Which parts are there depends on its method. */
export interface QuestionParams {
  threadId: string
  turnId: string | null
  itemId?: string
  reason?: string | null
  command?: string | null
  networkApprovalContext?: { host: string } | null
  availableDecisions?: (string | { acceptWithExecpolicyAmendment?: { execpolicy_amendment: string[] } })[]
  permissions?: Record<string, unknown>
  questions?: { id: string; header: string; question: string; options: { label: string; description: string }[] | null }[]
  serverName?: string
  message?: string
  requestedSchema?: { properties?: Record<string, unknown> }
}
