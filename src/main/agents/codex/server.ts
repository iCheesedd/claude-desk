import { accessSync, constants } from 'node:fs'
import path from 'node:path'
import type { MemoryGroup } from '../../memory'
import { joinBackground, startProcess, type Connection } from './connection'
import type { NotificationParams, QuestionParams } from './protocol'

/** What to do with everything Codex sends by itself. */
export interface ServerListener {
  notified(method: string, params: NotificationParams): void
  /** Answers a question. Codex is told that it can't be answered if this fails. */
  asked(method: string, params: QuestionParams, requestId: string | number): Promise<unknown>
  /** Called once when Codex ends without `close` having been called. */
  stopped(reason: Error): void
}

const CANNOT_ANSWER = -32601

/** Whether the `codex` program is on the path. */
export function isCodexInstalled(): boolean {
  return (process.env.PATH ?? '').split(path.delimiter).some((folder) => {
    try {
      accessSync(path.join(folder, 'codex'), constants.X_OK)
      return true
    } catch {
      return false
    }
  })
}

/** Codex, ready to be used. Both sides send JSON objects. */
export class CodexServer {
  private connection!: Connection
  private lastRequest = 0
  private waiting = new Map<number, { resolve(result: unknown): void; reject(reason: Error): void }>()
  private isClosing = false
  private hasEnded = false
  private lastWords = ''

  private constructor(private listener?: ServerListener) {}

  /**
   * Connects to Codex, and waits until it can be used.
   *
   * - `listener`: gets what Codex sends by itself
   * - `background`: the socket file of a running Codex to join, instead of starting one
   * - `group`: limits the memory of a Codex that is started
   */
  static async start(listener?: ServerListener, background?: string, group?: MemoryGroup): Promise<CodexServer> {
    const server = new CodexServer(listener)
    const onConnection = { received: (message: string) => server.receive(message), ended: (details: string) => server.end(details) }
    server.connection = background ? await joinBackground(background, onConnection) : startProcess(onConnection, group)

    try {
      await server.request('initialize', { clientInfo: { name: 'claude_desk', title: 'Claude Desk', version: '0.1.0' }, capabilities: null })
    } catch (error) {
      await server.close()
      throw server.lastWords ? new Error(`Codex could not start: ${server.lastWords}`) : error
    }
    server.write({ method: 'initialized' })

    return server
  }

  /** The process that was started, if this isn't a Codex that was running already. */
  get pid(): number | undefined {
    return this.connection.pid
  }

  /** Asks Codex to do something, and returns its answer. */
  request<Result>(method: string, params: object = {}): Promise<Result> {
    if (this.hasEnded) return Promise.reject(new Error('Codex is not running.'))

    const id = ++this.lastRequest
    return new Promise<Result>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (result: unknown) => void, reject })
      this.write({ id, method, params })
    })
  }

  /** Ends the connection, and the process if it was started for this. What that was running is left alone. */
  async close(): Promise<void> {
    this.isClosing = true
    await this.connection.close()
  }

  private write(message: object): void {
    this.connection.send(JSON.stringify(message))
  }

  /** Handles one message from Codex: an answer, a question or a notification. */
  private receive(text: string): void {
    let message: { id?: string | number; method?: string; params?: unknown; result?: unknown; error?: { message: string } }
    try {
      message = JSON.parse(text)
    } catch {
      return // not a message
    }

    const { id, method } = message
    if (method === undefined) {
      const request = this.waiting.get(Number(id))
      this.waiting.delete(Number(id))
      if (message.error) request?.reject(new Error(message.error.message))
      else request?.resolve(message.result)
    } else if (id === undefined) {
      this.listener?.notified(method, (message.params ?? {}) as NotificationParams)
    } else {
      const answer = this.listener?.asked(method, message.params as QuestionParams, id) ?? Promise.reject(new Error('Not supported.'))
      answer.then(
        (result) => this.write({ id, result }),
        (error: Error) => this.write({ id, error: { code: CANNOT_ANSWER, message: error.message } })
      )
    }
  }

  /** Lets everyone who is waiting know that Codex has ended. */
  private end(details: string): void {
    this.hasEnded = true
    this.lastWords = details

    const reason = new Error('Codex stopped unexpectedly. Send your message again to go on.')
    for (const { reject } of this.waiting.values()) reject(reason)
    this.waiting.clear()
    if (!this.isClosing) this.listener?.stopped(reason)
  }
}
