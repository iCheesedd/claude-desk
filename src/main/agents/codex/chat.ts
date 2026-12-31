import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { toolSummary } from '../../../shared/tools'
import type { Activity, AppEvent, Msg, PermissionReply, SendRequest } from '../../../shared/types'
import { canLimitMemory, MemoryGroup, noteForAgent } from '../../memory'
import { processesFor } from '../../processes'
import { backgroundSocket, chatHolders } from './folder'
import { limitsForChat, limitsForPrompt } from './modes'
import { hasCommands, isCodex, readableCommand, wasLeftBehind } from './processes'
import type { Item, NotificationParams, QuestionParams, Thread, TurnError } from './protocol'
import { readQuestion } from './questions'
import { CodexServer, type ServerListener } from './server'
import { endingOf, messagesFor, stepsOf } from './translate'

const NOT_LOGGED_IN = 'Codex isn’t logged in. Run `codex login` in a terminal, then send your message again.'
const BUSY_ELSEWHERE = 'Codex is working on this chat in a terminal. Wait until it is done.'
const OPEN_ELSEWHERE = 'This chat is open in another Codex. Close it there, or work in a fork.'
const UNAUTHORIZED = 401

/** How often new text is sent to the window. */
const TEXT_EVERY_MS = 40
/** How long an unused chat keeps its Codex process. While it has one, a terminal can't continue the chat. */
const IDLE_TIME_MS = 30_000
/** The computer and Codex may note the start of a command at slightly different times. */
const CLOCK_DIFFERENCE_MS = 200

/** Stands for the process of a chat that runs in the Codex in the background, whose own process is shared by several. */
const NO_PROCESS = -1

/** Whether Codex refused a prompt because of the login. */
function isLoginProblem({ codexErrorInfo }: TurnError): boolean {
  if (codexErrorInfo === 'unauthorized') return true

  return typeof codexErrorInfo === 'object' && Object.values(codexErrorInfo ?? {}).some((details) => details?.httpStatusCode === UNAUTHORIZED)
}

/** Returns the model that Codex uses when none is chosen: the one in the user's settings, or else Codex's own. */
async function defaultModel(server: CodexServer, cwd: string): Promise<string | undefined> {
  const [{ config }, { data }] = await Promise.all([
    server.request<{ config: { model: string | null } }>('config/read', { cwd }),
    server.request<{ data: { model: string; isDefault: boolean }[] }>('model/list')
  ])

  return config.model ?? data.find((model) => model.isDefault)?.model
}

/** A chat in use. It has a Codex process of its own, so that a problem in one chat doesn't end the others. */
export class CodexChat {
  private server?: CodexServer
  private isRunning = false
  private stopRequested = false
  /** Codex only saves a new chat once something happens in it. */
  private isUnsaved = false
  /** The turn that is going on. */
  private turn?: string
  /** What happened in this turn so far, by id. */
  private items = new Map<string, Item>()
  /** The messages of this turn that the window has. */
  private shown = new Set<string>()
  /** The id that the window gave to the command the user ran. */
  private commandMessage?: string
  private commandOutput = ''
  /** Why the command the user ran was stopped, if that was for lack of memory. */
  private lackOfMemory = ''
  /** Limits the memory of Codex and everything it runs. */
  private group?: MemoryGroup
  private newText = ''
  private partialText = ''
  private textTimer?: NodeJS.Timeout
  private idleTimer?: NodeJS.Timeout
  private asks = new Map<string, { answer: (reply: PermissionReply) => void; fromCodex: string | number }>()
  private activity: Activity = { steps: [], tasks: [], hooks: [] }

  /**
   * - `id`: Codex's id for the chat or, for a new one, the window's until Codex has made its own
   * - `emit`: tells the window what happens
   * - `changed`: called when the list of chats has something new
   */
  constructor(
    public id: string,
    private emit: (event: AppEvent) => void,
    private changed: () => void
  ) {}

  get isBusy(): boolean {
    return this.isRunning
  }

  /** The id of the Codex process, if the chat is open now. */
  get pid(): number | undefined {
    return this.server && (this.server.pid ?? NO_PROCESS)
  }

  /** Sends a prompt, or runs a command. Resolves once Codex has started on it. */
  async send(request: SendRequest): Promise<void> {
    if (!existsSync(request.cwd)) throw new Error(`The folder ${request.cwd} no longer exists.`)
    if (this.isRunning) throw new Error('Codex is still working in this chat.')

    this.isRunning = true
    this.stopRequested = false
    clearTimeout(this.idleTimer)
    try {
      const server = this.server ?? (await this.open(request))
      if (this.stopRequested) return this.finish()

      if (request.command === undefined) await this.prompt(server, request)
      else await this.runCommand(server, request)
    } catch (error) {
      this.isRunning = false
      this.releaseLater()
      throw error
    }
  }

  /** Opens the chat in a Codex process of its own, or joins it where a terminal has opened it. */
  private async open(request: SendRequest): Promise<CodexServer> {
    const holder = (await chatHolders()).get(this.id)
    const listener: ServerListener = {
      notified: (method, params) => this.notified(method, params),
      asked: (method, params, requestId) => this.asked(method, params, requestId),
      stopped: (reason) => this.stopped(reason)
    }
    await canLimitMemory()
    this.group = new MemoryGroup({ readableCommand, isAgent: isCodex, onStopped: (reason) => this.commandStopped(reason) })
    const server = await CodexServer.start(listener, holder?.isBackground ? backgroundSocket : undefined, this.group)

    try {
      const { account, requiresOpenaiAuth } = await server.request<{ account: unknown; requiresOpenaiAuth: boolean }>('account/read')
      if (requiresOpenaiAuth && !account) throw new Error(NOT_LOGGED_IN)

      const limits = limitsForChat(request.mode)
      if (request.isNew || this.isUnsaved) {
        const { thread } = await server.request<{ thread: Thread }>('thread/start', { cwd: request.cwd, ...limits })
        const from = this.id
        this.id = thread.id
        this.isUnsaved = true
        this.emit({ kind: 'chat-id', from, to: thread.id })
      } else {
        const { thread } = await server.request<{ thread: Thread }>('thread/resume', { threadId: this.id, excludeTurns: true, ...limits })
        if (thread.status.type === 'active') throw new Error(BUSY_ELSEWHERE)
      }
    } catch (error) {
      await server.close()
      throw error instanceof Error && error.message.includes('active writer') ? new Error(OPEN_ELSEWHERE) : error
    }
    this.server = server

    return server
  }

  /** Sends what the user wrote. */
  private async prompt(server: CodexServer, request: SendRequest): Promise<void> {
    const images = request.images.map(({ source }) => ({ type: 'image', url: `data:${source.media_type};base64,${source.data}` }))
    const text = request.text ? [{ type: 'text', text: request.text, text_elements: [] }] : []

    await server.request('turn/start', {
      threadId: this.id,
      clientUserMessageId: request.uuid,
      input: [...images, ...text],
      model: request.model || (await defaultModel(server, request.cwd).catch(() => undefined)),
      ...limitsForPrompt(request.mode)
    })
  }

  /** Runs a command in the user's own shell. Codex sees it with the next prompt. */
  private async runCommand(server: CodexServer, request: SendRequest): Promise<void> {
    this.commandMessage = request.uuid
    this.commandOutput = ''
    this.lackOfMemory = ''
    await server.request('thread/shellCommand', { threadId: this.id, command: request.command })
  }

  /** Handles something that Codex reports. */
  private notified(method: string, params: NotificationParams): void {
    if (params.threadId && params.threadId !== this.id) return // one of Codex's sub-agents

    switch (method) {
      case 'turn/started':
        return this.started(params.turn!.id)
      case 'item/started':
        return this.stepStarted(params.item!)
      case 'item/completed':
        return this.itemCompleted(params.item!)
      case 'item/agentMessage/delta':
        return this.addText(params.delta!)
      case 'item/commandExecution/outputDelta':
        return this.addOutput(params.delta!)
      case 'turn/plan/updated': {
        const step = params.plan!.find(({ status }) => status === 'inProgress')
        return this.showActivity({ doing: step?.step })
      }
      case 'thread/tokenUsage/updated': {
        const { last, modelContextWindow } = params.tokenUsage!
        if (modelContextWindow) this.showActivity({ context: { used: last.totalTokens, max: modelContextWindow } })
        return
      }
      case 'error':
        if (params.willRetry) this.showActivity({ retry: params.error!.message })
        return
      case 'serverRequest/resolved':
        for (const [id, ask] of this.asks) if (ask.fromCodex === params.requestId) this.closeAsk(id)
        return
      case 'turn/completed': {
        const { status, error } = params.turn!
        if (status === 'interrupted') this.show([...this.partial(), ...endingOf(params.turn!)])
        this.finish(status === 'failed' ? (error ?? undefined) : undefined)
      }
    }
  }

  /** Notes that Codex has started on the turn `turn`. */
  private started(turn: string): void {
    this.turn = turn
    this.isUnsaved = false
    this.items.clear()
    this.shown.clear()
    this.isRunning = true
    this.emit({ kind: 'running', sessionId: this.id })
    if (this.stopRequested) void this.interrupt()
  }

  /** Shows a step while it is going on. Anything said is shown when it's complete. */
  private stepStarted(item: Item): void {
    if (!this.turn) return

    this.items.set(item.id, item)
    if (!('status' in item)) {
      if (item.type === 'reasoning') this.showActivity({ doing: 'Thinking' })
      return
    }
    if (item.type === 'commandExecution' && item.source === 'userShell') return // the window shows it already

    this.showItem(item)
    const steps = stepsOf(item).map(({ id, name, input }) => ({ id, name, summary: toolSummary(input), startedAt: Date.now() }))
    this.showActivity({ steps: [...this.activity.steps, ...steps], retry: undefined })
  }

  /** Shows something that is complete. */
  private itemCompleted(item: Item): void {
    if (!this.turn) return

    if (item.type === 'commandExecution') this.group?.look() // it may have been stopped only just now
    if (item.type === 'commandExecution' && item.source === 'userShell' && this.lackOfMemory) {
      // Without an exit code, because the one for an ended command would show as stopped by the user.
      item = { ...item, exitCode: null, aggregatedOutput: [item.aggregatedOutput?.trimEnd(), this.lackOfMemory].filter(Boolean).join('\n') }
    }

    this.items.set(item.id, item)
    if (item.type === 'agentMessage') this.dropText()
    this.showItem(item)

    const ended = new Set(stepsOf(item).map(({ id }) => id))
    this.showActivity({ steps: this.activity.steps.filter(({ id }) => !ended.has(id)), retry: undefined })
  }

  /** Sends the window the messages of `item` that it doesn't have yet. */
  private showItem(item: Item): void {
    const isFirst = this.items.keys().next().value === item.id
    const replaces = item.type === 'userMessage' ? item.clientId : item.type === 'commandExecution' && item.source === 'userShell' ? this.commandMessage : undefined

    this.show(messagesFor(this.turn!, item, isFirst), replaces ? [replaces] : undefined)
  }

  /** Sends the window those of `messages` that it doesn't have yet. */
  private show(messages: Msg[], supersedes?: string[]): void {
    for (const message of messages) {
      if (this.shown.has(message.uuid)) continue

      this.shown.add(message.uuid)
      this.emit({ kind: 'message', sessionId: this.id, message, supersedes })
    }
  }

  /** Adds to the reply being written. */
  private addText(text: string): void {
    this.newText += text
    this.partialText += text
    this.textTimer ??= setTimeout(() => {
      this.textTimer = undefined
      this.emit({ kind: 'delta', sessionId: this.id, text: this.newText })
      this.newText = ''
    }, TEXT_EVERY_MS)
  }

  /** Forgets the reply being written, because it is complete or cut short. */
  private dropText(): void {
    clearTimeout(this.textTimer)
    this.textTimer = undefined
    this.newText = ''
    this.partialText = ''
  }

  /** Returns the part of a reply that was written before it was stopped. Codex doesn't save it. */
  private partial(): Msg[] {
    return this.partialText ? [{ uuid: `${this.turn}:partial`, role: 'assistant', content: [{ type: 'text', text: this.partialText }] }] : []
  }

  /** Shows what the user's own command prints. */
  private addOutput(text: string): void {
    if (!this.commandMessage) return

    this.commandOutput += text
    this.emit({ kind: 'shell-output', sessionId: this.id, text: this.commandOutput })
  }

  /** Changes what the Activity panel shows for this chat. */
  private showActivity(changes: Partial<Activity>): void {
    this.activity = { ...this.activity, ...changes }
    this.emit({ kind: 'activity', sessionId: this.id, activity: this.activity })
  }

  /** Puts a question from Codex to the user, and returns the answer in Codex's form. */
  private asked(method: string, params: QuestionParams, requestId: string | number): Promise<unknown> {
    const question = readQuestion(method, params, this.items.get(params.itemId ?? ''))
    if (!question) {
      if (method !== 'mcpServer/elicitation/request') return Promise.reject(new Error('Claude Desk does not support this.'))

      const content = `${params.serverName} asked for something that can only be answered in a terminal: ${params.message}`
      this.show([{ uuid: `${this.turn}:${requestId}`, role: 'notice', content }])
      return Promise.resolve({ action: 'decline', content: null, _meta: null })
    }

    return new Promise((resolve) => {
      const id = randomUUID()
      const answer = (reply: PermissionReply): void => {
        this.closeAsk(id)
        resolve(question.answer(reply))
        if (!reply.allow && reply.message && question.ask.kind === 'tool') this.addToTurn(reply.message)
      }
      this.asks.set(id, { answer, fromCodex: requestId })
      this.emit({ kind: 'ask', ask: { requestId: id, sessionId: this.id, ...question.ask } })
    })
  }

  /** Says that a command was stopped for lack of memory: below the command if the user ran it, or else to the user and Codex. */
  private commandStopped(reason: string): void {
    if (this.commandMessage) {
      this.lackOfMemory = reason
      return
    }

    this.show([{ uuid: randomUUID(), role: 'notice', content: `${reason} The chat goes on. You can change the limit in Settings.` }])
    if (this.isRunning && this.turn) this.addToTurn(noteForAgent(reason), 'Codex had already finished, so it was not told about this.')
  }

  /** Tells Codex something while it is working, such as what to do instead. Shows `tooLate` if it has finished. */
  private addToTurn(text: string, tooLate = 'Codex had already finished, so it did not get your reason for declining.'): void {
    const input = [{ type: 'text', text, text_elements: [] }]
    const request = this.server?.request('turn/steer', { threadId: this.id, expectedTurnId: this.turn, input })
    request?.catch(() => this.show([{ uuid: randomUUID(), role: 'notice', content: tooLate }]))
  }

  /** Takes a question off the screen. */
  private closeAsk(id: string): void {
    if (this.asks.delete(id)) this.emit({ kind: 'ask-closed', sessionId: this.id, requestId: id })
  }

  /** Answers the question `id`. Returns false if this chat didn't ask it. */
  reply(id: string, reply: PermissionReply): boolean {
    const ask = this.asks.get(id)
    ask?.answer(reply)

    return ask !== undefined
  }

  /** Notes that Codex is done, with `error` if that is why. */
  private finish(error?: TurnError): void {
    const hasLoginProblem = error !== undefined && isLoginProblem(error)
    this.reset(hasLoginProblem ? NOT_LOGGED_IN : error?.message)
    this.changed()

    // A running Codex doesn't notice a new login.
    if (hasLoginProblem) void this.close()
    else this.releaseLater()
  }

  /** Clears what belongs to one turn, and tells the window that the chat is idle. */
  private reset(error?: string): void {
    this.dropText()
    this.isRunning = false
    this.turn = undefined
    this.commandMessage = undefined
    for (const id of [...this.asks.keys()]) this.closeAsk(id)
    this.showActivity({ steps: [], doing: undefined, retry: undefined })
    this.emit({ kind: 'idle', sessionId: this.id, error })
  }

  /** Handles the end of the Codex process. */
  private stopped(reason: Error): void {
    this.server = undefined
    const lackOfMemory = this.group?.whyItEnded()
    if (this.isRunning) this.reset(lackOfMemory ? `Codex was stopped, because ${lackOfMemory}. Send a message to go on.` : reason.message)
  }

  /** Ends the current reply or command. */
  async interrupt(): Promise<void> {
    if (!this.isRunning) return

    this.stopRequested = true // for when Codex hasn't started on it yet
    const { server, turn } = this
    if (!server || !turn) return

    // Codex would leave its command running. Commands from before are background work, which goes on.
    const steps = [...this.items.values()].filter((item) => item.type === 'commandExecution' && item.status === 'inProgress' && item.source !== 'userShell')
    const startedAt = Math.min(...this.activity.steps.filter((step) => steps.some(({ id }) => id === step.id)).map((step) => step.startedAt))
    const processes = Number.isFinite(startedAt) ? await this.processes() : []

    await server.request('turn/interrupt', { threadId: this.id, turnId: turn }).catch((error) => {
      if (this.turn === turn) throw error // otherwise it ended by itself just now
    })
    this.endProcesses(processes.filter((running) => running.startedAt >= startedAt - CLOCK_DIFFERENCE_MS).map(({ pid }) => pid))
  }

  /** Says that a choice made during a reply doesn't change that reply. */
  noteLaterChange(): void {
    if (this.isRunning) this.show([{ uuid: randomUUID(), role: 'notice', content: 'Codex uses this from your next message on.' }])
  }

  /** Returns what Codex is running for this chat. */
  private async processes(): Promise<{ pid: number; startedAt: number; detached: boolean }[]> {
    const pid = this.pid
    if (pid === undefined) return []

    const owner = { processRoots: async () => new Map([[this.id, pid]]), wasLeftBehind, readableCommand }
    const processes = await processesFor([owner]).catch((): Awaited<ReturnType<typeof processesFor>> => ({}))

    return (processes[this.id] ?? []).filter(({ main }) => !main)
  }

  /** Asks the processes `pids` to end. */
  private endProcesses(pids: number[]): void {
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGTERM')
      } catch {
        // already gone
      }
    }
  }

  /** Ends the Codex process after a while without use, so that a terminal can continue the chat. */
  private releaseLater(): void {
    clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => void this.release(), IDLE_TIME_MS)
  }

  /** Ends the Codex process, unless the chat is busy or has a command running in the background. */
  async release(): Promise<void> {
    if (!this.server || this.isRunning) return
    if (await hasCommands(this.id)) return this.releaseLater()

    // A message may have been sent in the meantime.
    if (!this.isRunning) await this.close()
  }

  /** Ends the Codex process and what it is running. Anything deliberately detached is left alone. */
  async close(): Promise<void> {
    clearTimeout(this.idleTimer)
    const server = this.server
    if (!server) return

    if (this.isRunning && server.pid === undefined) await this.interrupt().catch(() => {}) // it would go on in the background
    const processes = await this.processes()
    this.server = undefined
    this.endProcesses(processes.filter(({ detached }) => !detached).map(({ pid }) => pid))
    await server.close()
  }
}
