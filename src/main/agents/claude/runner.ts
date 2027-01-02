import { spawn } from 'node:child_process'
import { randomUUID, type UUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { stripVTControlCharacters } from 'node:util'
import { query, type HookCallback, type PermissionMode, type PermissionResult, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { commandBlock } from '../../../shared/shell'
import type { AppEvent, Block, Capabilities, PermissionReply, SendRequest } from '../../../shared/types'
import { ActivityTracker } from './activity'
import { moveChat } from './move'
import { askKind, describeUpdate } from './permissions'
import { claudeEnded, withoutWrapper } from './processes'
import { formatShell, messageFrom } from './translate'
import { canLimitMemory, limitForAgent, MemoryGroup, noteForAgent } from '../../memory'
import { runShell, type ShellRun } from '../../shell'

/** An async iterable we can push prompts into for as long as the session lives. */
class PromptStream implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = []
  private wake?: () => void
  private ended = false
  push(m: SDKUserMessage): void {
    this.items.push(m)
    this.wake?.()
  }
  end(): void {
    this.ended = true
    this.wake?.()
  }
  async *[Symbol.asyncIterator](): AsyncGenerator<SDKUserMessage> {
    for (;;) {
      while (this.items.length) yield this.items.shift()!
      if (this.ended) return
      await new Promise<void>((r) => (this.wake = r))
    }
  }
}

/** Returns what Claude receives. Images go first, which is how it reads them best, and empty text is refused. */
function promptContent({ text, images }: SendRequest): SDKUserMessage['message']['content'] {
  if (!images.length) return text

  return text ? [...images, { type: 'text', text }] : images
}

/** How long a Claude Code process gets to end by itself, and then to end when told to. */
const CLOSING_TIME_MS = 5_000

interface Live {
  query: Query
  prompts: PromptStream
  running: boolean
  pendingText: string
  timer?: NodeJS.Timeout
  /** Limits the memory of Claude Code and everything it runs. */
  group: MemoryGroup
}

export class Runner {
  private live = new Map<string, Live>()
  private shells = new Map<string, ShellRun>()
  private trackers = new Map<string, ActivityTracker>()
  /** Conversations being moved, with the folder each will be in. */
  private moves = new Map<string, Promise<string>>()
  private asks = new Map<string, (r: PermissionReply) => void>()

  constructor(private emit: (e: AppEvent) => void) {}

  owns = (id: string): boolean => this.live.has(id) || this.shells.has(id) || this.moves.has(id)
  anyRunning = (): boolean => this.shells.size > 0 || [...this.live.values()].some((l) => l.running) || [...this.trackers.values()].some((t) => t.hasRunningTasks())
  liveIds = (): string[] => [...this.live.keys()]

  private tracker(id: string): ActivityTracker {
    let t = this.trackers.get(id)
    if (!t) this.trackers.set(id, (t = new ActivityTracker((activity) => this.emit({ kind: 'activity', sessionId: id, activity }))))
    return t
  }

  async send(req: SendRequest): Promise<void> {
    const isLimited = await canLimitMemory()
    const move = this.moves.get(req.sessionId)
    if (move) return this.send({ ...req, cwd: await move.catch(() => req.cwd) })

    if (!existsSync(req.cwd)) throw new Error(`The folder ${req.cwd} no longer exists.`)
    if (req.command === undefined) return this.push(req, isLimited)

    const run = runShell(req.command, req.cwd, (text) => this.emit({ kind: 'shell-output', sessionId: req.sessionId, text }))
    this.shells.set(req.sessionId, run)
    try {
      const result = await run.done
      this.emit({ kind: 'message', sessionId: req.sessionId, message: { uuid: req.uuid, role: 'user', content: [commandBlock(req.command, result)] } })
      this.push({ ...req, text: formatShell(req.command, result) }, isLimited, false)
    } finally {
      this.shells.delete(req.sessionId)
    }
  }

  /** With `reply` false the message is only saved; Claude sees it with the next prompt. */
  private push(req: SendRequest, isLimited: boolean, reply = true): void {
    const live = this.live.get(req.sessionId) ?? this.start(req, isLimited)
    this.setRunning(req.sessionId, live)
    live.prompts.push({
      type: 'user',
      uuid: req.uuid as UUID,
      message: { role: 'user', content: promptContent(req) },
      parent_tool_use_id: null,
      ...(reply ? {} : { shouldQuery: false })
    })
  }

  private start(req: SendRequest, isLimited: boolean): Live {
    const prompts = new PromptStream()
    let stderr = ''
    const addToStderr = (text: string): void => {
      stderr = (stderr + text).slice(-2000)
    }

    /** What was stopped for lack of memory that Claude doesn't know yet. */
    let untold: string[] = []
    const group = new MemoryGroup({
      readableCommand: withoutWrapper,
      onStopped: (reason) => {
        untold.push(reason)
        this.notice(req.sessionId, randomUUID(), `${reason} The chat goes on. You can change the limit in Settings.`)
      }
    })
    /** Tells Claude what was stopped, together with the results of its commands or the next message. */
    const tellClaude: HookCallback = async ({ hook_event_name }) => {
      group.look() // the command may have been stopped only just now
      const reasons = untold.join(' ')
      untold = []
      if (!reasons || (hook_event_name !== 'PostToolBatch' && hook_event_name !== 'UserPromptSubmit')) return {}

      return { hookSpecificOutput: { hookEventName: hook_event_name, additionalContext: noteForAgent(reasons) } }
    }

    const q = query({
      prompt: prompts,
      options: {
        cwd: req.cwd,
        ...(req.isNew ? { sessionId: req.sessionId } : { resume: req.sessionId }),
        permissionMode: req.mode as PermissionMode,
        ...(req.model ? { model: req.model } : {}),
        systemPrompt: { type: 'preset', preset: 'claude_code', append: limitForAgent() },
        includePartialMessages: true,
        includeHookEvents: true,
        // The Activity panel can stop tasks one by one, so Stop ends the reply but not background work.
        perTaskStopAffordance: true,
        stderr: addToStderr,
        ...(isLimited && {
          hooks: { PostToolBatch: [{ hooks: [tellClaude] }], UserPromptSubmit: [{ hooks: [tellClaude] }] },
          spawnClaudeCodeProcess: ({ command, args, cwd, env, signal }) => {
            const claude = spawn(...group.wrap(command, args), { cwd, env, signal, stdio: 'pipe' })
            claude.stderr.setEncoding('utf8').on('data', addToStderr) // the SDK only does this for processes it starts itself
            group.watch(claude)

            return claude
          }
        }),
        canUseTool: (toolName, input, o) =>
          new Promise<PermissionResult>((resolve) => {
            const requestId = randomUUID()
            const suggestions = o.suppressAlwaysAllowRule ? [] : (o.suggestions ?? [])
            const settle = (r: PermissionReply): void => {
              if (!this.asks.delete(requestId)) return
              this.emit({ kind: 'ask-closed', sessionId: req.sessionId, requestId })
              resolve(
                r.allow
                  ? {
                      behavior: 'allow',
                      updatedInput: r.input ?? input,
                      ...(r.always ? { updatedPermissions: suggestions } : {}),
                      decisionClassification: r.always ? 'user_permanent' : 'user_temporary'
                    }
                  : {
                      behavior: 'deny',
                      message: r.message || 'The user declined this action.',
                      decisionClassification: 'user_reject'
                    }
              )
            }
            this.asks.set(requestId, settle)
            o.signal.addEventListener('abort', () => settle({ allow: false, message: 'Cancelled.' }), { once: true })
            this.emit({
              kind: 'ask',
              ask: {
                requestId,
                sessionId: req.sessionId,
                kind: askKind(toolName),
                toolName,
                input,
                title: o.title,
                description: o.description,
                reason: o.decisionReason,
                defaultToNo: o.defaultToNo,
                always: suggestions.map(describeUpdate)
              }
            })
          })
      }
    })
    const live: Live = { query: q, prompts, running: false, pendingText: '', group }
    this.live.set(req.sessionId, live)
    void this.consume(req.sessionId, live, () => stderr)
    return live
  }

  private async consume(id: string, live: Live, stderr: () => string): Promise<void> {
    let error: string | undefined
    try {
      for await (const m of live.query) this.handle(id, live, m)
      if (live.running) error = 'Claude Code stopped unexpectedly.'
    } catch (e) {
      const reason = live.group.whyItEnded()
      error = reason
        ? `Claude Code was stopped, because ${reason}. Send a message to go on.`
        : [e instanceof Error ? e.message : String(e), stderr().trim()].filter(Boolean).join('\n')
    }
    this.dropText(live)
    this.tracker(id).closed()
    live.prompts.end()
    this.live.delete(id)
    this.emit({ kind: 'idle', sessionId: id, error })
  }

  private handle(id: string, live: Live, m: SDKMessage): void {
    this.tracker(id).handle(m)
    if ('parent_tool_use_id' in m && m.parent_tool_use_id) return // sub-agents show in the activity panel
    switch (m.type) {
      case 'stream_event': {
        this.setRunning(id, live)
        const e = m.event
        if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') {
          live.pendingText += e.delta.text
          live.timer ??= setTimeout(() => {
            const text = live.pendingText
            this.dropText(live)
            this.emit({ kind: 'delta', sessionId: id, text })
          }, 40)
        }
        return
      }
      case 'assistant':
        this.setRunning(id, live)
        this.dropText(live) // the full block replaces whatever was streamed
        this.emit({
          kind: 'message',
          sessionId: id,
          supersedes: m.supersedes,
          message: messageFrom(m.uuid, 'assistant', m.message.content as unknown as Block[])
        })
        return
      case 'user':
        if (!m.uuid) return
        this.emit({
          kind: 'message',
          sessionId: id,
          message: messageFrom(m.uuid, 'user', m.message.content as string | Block[])
        })
        return
      case 'result': {
        live.running = false
        this.tracker(id).turnEnded()
        live.query.getContextUsage({ detail: 'summary' }).then(
          (u) => this.tracker(id).setContext(u.totalTokens, u.maxTokens),
          () => {} // the session closed first
        )
        const interrupted = m.terminal_reason?.startsWith('aborted')
        const error = !m.is_error || interrupted ? undefined : m.subtype === 'success' ? m.result : m.errors.join('\n')
        this.emit({ kind: 'idle', sessionId: id, error: error || undefined })
        return
      }
      case 'system':
        if (m.subtype === 'local_command_output') this.notice(id, m.uuid, m.content)
        else if (m.subtype === 'informational') this.notice(id, m.uuid, m.content)
        else if (m.subtype === 'permission_denied') this.notice(id, m.uuid, `Blocked ${m.tool_name}: ${m.message}`)
        else if (m.subtype === 'compact_boundary') this.notice(id, m.uuid, 'Earlier conversation was summarized to free up context.')
        else if (m.subtype === 'status' && m.permissionMode) this.emit({ kind: 'mode', sessionId: id, mode: m.permissionMode })
    }
  }

  private notice(sessionId: string, uuid: string, content: string): void {
    this.emit({ kind: 'message', sessionId, message: { uuid, role: 'notice', content } })
  }

  private setRunning(id: string, live: Live): void {
    if (live.running) return
    live.running = true
    this.emit({ kind: 'running', sessionId: id })
  }

  private dropText(live: Live): void {
    clearTimeout(live.timer)
    live.timer = undefined
    live.pendingText = ''
  }

  /** Moves the conversation `id` to `folder`, unless something is still running in it. Returns the folder it ends up in. */
  async move(id: string, folder: string): Promise<string> {
    if (this.moves.has(id)) throw new Error('This chat is already being moved.')
    if (this.live.get(id)?.running || this.shells.has(id)) throw new Error('Claude is still working in this chat. Wait until it is done, or stop it, then move it.')
    if (this.trackers.get(id)?.hasRunningTasks()) throw new Error('This chat still has background work running. Stop it in the Activity panel, or wait, then move it.')

    const move = moveChat(id, folder, () => this.close(id)).finally(() => this.moves.delete(id))
    this.moves.set(id, move)

    return move
  }

  /** Ends the idle Claude Code process of the conversation `id`. The next message starts a new one. */
  private async close(id: string): Promise<void> {
    const live = this.live.get(id)
    if (!live) return

    live.prompts.end()
    if (await claudeEnded(id, CLOSING_TIME_MS)) return

    live.query.close()
    if (!(await claudeEnded(id, CLOSING_TIME_MS))) throw new Error('Claude Code did not close this chat, so it was not moved.')
  }

  reply(requestId: string, r: PermissionReply): void {
    this.asks.get(requestId)?.(r)
  }

  async interrupt(id: string): Promise<void> {
    const shell = this.shells.get(id)
    if (shell) shell.stop()
    else await this.live.get(id)?.query.interrupt()
  }

  async setMode(id: string, mode: string): Promise<void> {
    const live = this.live.get(id)
    if (!live) return
    const r = await live.query.setPermissionMode(mode as PermissionMode)
    if (r?.mode) this.emit({ kind: 'mode', sessionId: id, mode: r.mode })
  }

  async setModel(id: string, model: string): Promise<void> {
    await this.live.get(id)?.query.setModel(model || undefined)
  }

  async stopTask(id: string, taskId: string): Promise<void> {
    await this.live.get(id)?.query.stopTask(taskId)
  }

  async taskOutput(id: string, taskId: string): Promise<string> {
    const path = this.trackers.get(id)?.outputFile(taskId)
    if (!path) return ''
    const file = await open(path)
    try {
      const { size } = await file.stat()
      const length = Math.min(size, 16_000)
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, size - length)
      return stripVTControlCharacters(buffer.toString('utf8', 0, bytesRead))
    } finally {
      await file.close()
    }
  }

  closeAll(): void {
    for (const s of this.shells.values()) s.stop()
    for (const l of this.live.values()) l.query.close()
  }
}

/** Ask Claude Code what models and commands exist. Sends no prompt, so uses no tokens. */
export async function loadCapabilities(cwd: string): Promise<Capabilities> {
  const prompts = new PromptStream()
  const q = query({ prompt: prompts, options: { cwd, persistSession: false } })
  try {
    const [models, commands] = await Promise.all([q.supportedModels(), q.supportedCommands()])
    return { models, commands }
  } finally {
    prompts.end()
    q.close()
  }
}
