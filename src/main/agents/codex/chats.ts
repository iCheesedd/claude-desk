import { createReadStream } from 'node:fs'
import { open, readFile, stat } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import type { ChatRow, ForkOrigin } from '../../../shared/types'
import { sumUsage, type Usage } from '../../../shared/usage'
import { chatHolders } from './folder'
import type { CodexTurn, Thread } from './protocol'
import type { CodexServer } from './server'
import { messagesFor, promptId } from './translate'

// Lists the chats that Codex has saved, also those made in a terminal.

/** Every kind of chat that a person starts. The others are Codex's own sub-agents. */
const SOURCES = ['cli', 'vscode', 'exec', 'appServer', 'unknown']
const PAGE_SIZE = 100
const LONGEST_TITLE = 120

/** Returns every chat that is archived, or every chat that isn't. */
async function readThreads(server: CodexServer, archived: boolean): Promise<Thread[]> {
  const threads: Thread[] = []
  let cursor: string | null = null

  do {
    const page: { data: Thread[]; nextCursor: string | null } = await server.request('thread/list', { archived, cursor, limit: PAGE_SIZE, sourceKinds: SOURCES })
    threads.push(...page.data)
    cursor = page.nextCursor
  } while (cursor)

  return threads
}

/** Returns a chat's turns. */
export async function readTurns(server: CodexServer, id: string): Promise<CodexTurn[]> {
  const { thread } = await server.request<{ thread: Thread }>('thread/read', { threadId: id, includeTurns: true })

  return thread.turns
}

// The first line of a chat's file never changes.
const parentByFile = new Map<string, string | undefined>()

/** Returns the id of the chat that the one saved in `file` was forked from. Codex's own list leaves it out. */
async function readParent(file: string): Promise<string | undefined> {
  if (parentByFile.has(file)) return parentByFile.get(file)

  const stream = createReadStream(file, 'utf8')
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      const parent: string | undefined = JSON.parse(line).payload?.forked_from_id ?? undefined
      parentByFile.set(file, parent)
      return parent
    }
  } finally {
    stream.destroy()
  }

  return undefined
}

interface Lineage {
  forkedFrom?: ForkOrigin
  /** The first prompt after the fork: what makes this branch different. */
  divergence?: string
}

// This never changes once a fork has a turn of its own.
const lineageByChat = new Map<string, Lineage>()

/** Returns the first line of what the user wrote or ran in `turn`. */
function firstLine(turn: CodexTurn | undefined): string | undefined {
  const content = turn?.items[0] && messagesFor(turn.id, turn.items[0], true)[0]?.content
  const text = typeof content === 'string' ? content : (content?.find((block) => block.type === 'text')?.text ?? '')
  const command = typeof content === 'string' ? undefined : content?.find((block) => block.type === 'command')?.command

  return (command ? `! ${command}` : text).trim().split('\n')[0].slice(0, LONGEST_TITLE) || undefined
}

/** Returns where the fork `id` split off from the chat `parent`. */
async function readLineage(server: CodexServer, id: string, parent: string): Promise<Lineage> {
  const known = lineageByChat.get(id)
  if (known) return known

  const [turns, parentTurns] = await Promise.all([readTurns(server, id), readTurns(server, parent)])
  const parentIds = new Set(parentTurns.map((turn) => turn.id))
  const lastShared = turns.findLast((turn) => parentIds.has(turn.id))
  if (!lastShared) return {}

  // Turns keep their id in a fork.
  const message = promptId(lastShared.id)
  const firstOwn = turns.find((turn) => !parentIds.has(turn.id))
  const lineage = { forkedFrom: { sessionId: parent, messageUuid: message, ownMessageUuid: message }, divergence: firstLine(firstOwn) }
  if (firstOwn) lineageByChat.set(id, lineage)

  return lineage
}

const FILE_END_BYTES = 65_536
const NO_USAGE = sumUsage([])
const usageByFile = new Map<string, { size: number; usage: Usage }>()

/** Returns the last token count in `text`, which holds lines of a chat's file. */
function lastCount(text: string): Usage | undefined {
  const line = text.split('\n').findLast((line) => line.includes('"token_count"') && line.includes('"total_token_usage"'))
  if (!line) return undefined

  try {
    const total = JSON.parse(line).payload.info.total_token_usage
    const cacheRead = total.cached_input_tokens ?? 0
    const cacheWrite = total.cache_write_input_tokens ?? 0

    // Codex counts what came from the cache as input too.
    return { input: total.input_tokens - cacheRead - cacheWrite, cacheRead, cacheWrite, output: total.output_tokens }
  } catch {
    return undefined // the start of the line is missing
  }
}

/** Returns the tokens used by the chat saved in `file`, as Codex itself counted them. */
async function readUsage(file: string): Promise<Usage> {
  const { size } = await stat(file)
  const known = usageByFile.get(file)
  if (known?.size === size) return known.usage

  const handle = await open(file)
  try {
    const length = Math.min(size, FILE_END_BYTES)
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, size - length)
    const atEnd = lastCount(buffer.toString('utf8', 0, bytesRead))
    const usage = atEnd ?? (length < size ? lastCount(await readFile(file, 'utf8')) : undefined) ?? NO_USAGE
    usageByFile.set(file, { size, usage })

    return usage
  } finally {
    await handle.close()
  }
}

/**
 * Returns every saved chat.
 *
 * - `server`: any running Codex
 * - `isOurs`: whether this app has the chat with this id open
 */
export async function listChats(server: CodexServer, isOurs: (id: string) => boolean): Promise<ChatRow[]> {
  const [current, archived, holders] = await Promise.all([readThreads(server, false), readThreads(server, true), chatHolders()])

  /** Returns how `thread` is listed. Details that can't be read are left out. */
  const describe = async (thread: Thread, isArchived: boolean): Promise<ChatRow> => {
    const parent = thread.path ? await readParent(thread.path).catch(() => undefined) : undefined
    const { forkedFrom, divergence } = parent ? await readLineage(server, thread.id, parent).catch((): Lineage => ({})) : {}
    const holder = holders.get(thread.id)
    const usage = thread.path ? await readUsage(thread.path).catch(() => NO_USAGE) : NO_USAGE

    return {
      id: thread.id,
      title: thread.name || divergence || thread.preview.trim().split('\n')[0].slice(0, LONGEST_TITLE) || 'Codex chat',
      cwd: thread.cwd,
      lastModified: thread.updatedAt * 1000,
      archived: isArchived,
      usage,
      forkedFrom,
      openElsewhere: !holder || holder.isBackground || isOurs(thread.id) ? undefined : holder.pid
    }
  }

  return Promise.all([...current.map((thread) => describe(thread, false)), ...archived.map((thread) => describe(thread, true))])
}
