import { createReadStream } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { getSessionMessages, listSessions } from '@anthropic-ai/claude-agent-sdk'
import { readShell } from '../../../shared/shell'
import { sumUsage } from '../../../shared/usage'
import type { Block, ChatRow, ForkOrigin, Msg } from '../../../shared/types'
import { usageByChat } from './usage'

export const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude')
export const projectsDir = path.join(configDir, 'projects')

interface Lineage {
  forkedFrom?: ForkOrigin
  /** First prompt written after the fork: what makes this branch different. */
  divergence?: string
}

const REMINDER = '<system-reminder>'

// Lineage never changes once a session has a message of its own, so cache it then.
const lineageCache = new Map<string, Lineage>()

export function promptText(content: string | Block[]): string {
  if (typeof content === 'string') return content
  return content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n')
}

async function readLineage(id: string, file: string): Promise<Lineage> {
  const cached = lineageCache.get(id)
  if (cached) return cached
  const result: Lineage = {}
  const stream = createReadStream(file, 'utf8')
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      let e: any
      try {
        e = JSON.parse(line)
      } catch {
        continue
      }
      if ((e.type !== 'user' && e.type !== 'assistant') || e.isSidechain) continue
      if (e.forkedFrom) {
        result.forkedFrom = { ...e.forkedFrom, ownMessageUuid: e.uuid }
        continue
      }
      if (e.type === 'user' && !e.isMeta) {
        const text = promptText(e.message?.content ?? '').trim()
        if (text.startsWith(REMINDER)) continue // a note for Claude, such as the one after moving a chat
        const command = readShell(text)?.command
        result.divergence = (command ? `! ${command}` : text).split('\n')[0].slice(0, 120)
      }
      lineageCache.set(id, result)
      break
    }
  } finally {
    stream.destroy()
  }
  return result
}

/** Returns the file of every saved conversation, by its id. */
export async function sessionFiles(): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  const dirs = await readdir(projectsDir, { withFileTypes: true }).catch(() => [])
  await Promise.all(
    dirs.filter((d) => d.isDirectory()).map(async (d) => {
      const dir = path.join(projectsDir, d.name)
      for (const f of await readdir(dir).catch(() => [] as string[])) {
        if (f.endsWith('.jsonl')) files.set(f.slice(0, -6), path.join(dir, f))
      }
    })
  )
  return files
}

/** Conversations other Claude Code processes have open right now. */
export async function openSessions(): Promise<Map<string, number>> {
  const open = new Map<string, number>()
  const dir = path.join(configDir, 'sessions')
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    if (!f.endsWith('.json')) continue
    try {
      const { pid, sessionId } = JSON.parse(await readFile(path.join(dir, f), 'utf8'))
      process.kill(pid, 0) // throws if the process is gone
      open.set(sessionId, pid)
    } catch {
      // stale or half-written entry
    }
  }
  return open
}

export async function sessionRows(isOurs: (id: string) => boolean): Promise<ChatRow[]> {
  const [infos, files, open, usage] = await Promise.all([listSessions(), sessionFiles(), openSessions(), usageByChat(projectsDir)])
  return Promise.all(
    infos.map(async (s) => {
      const file = files.get(s.sessionId)
      const { forkedFrom, divergence } = file ? await readLineage(s.sessionId, file).catch((): Lineage => ({})) : {}
      const autoTitled = forkedFrom && /\(fork( \d+)?\)$/.test(s.summary)
      return {
        id: s.sessionId,
        title: (autoTitled && divergence) || s.summary,
        cwd: s.cwd ?? homedir(),
        lastModified: s.lastModified,
        archived: s.archived ?? false,
        usage: usage.get(s.sessionId) ?? sumUsage([]),
        forkedFrom,
        openElsewhere: isOurs(s.sessionId) ? undefined : open.get(s.sessionId)
      }
    })
  )
}

export async function transcript(id: string): Promise<Msg[]> {
  const messages = await getSessionMessages(id)
  return messages
    .filter((m) => m.type !== 'system' && !m.parent_tool_use_id)
    .map((m) => ({
      uuid: m.uuid,
      role: m.type as 'user' | 'assistant',
      content: (m.message as { content: string | Block[] }).content
    }))
}

/** Claude Code keeps the whole original file with each edit, so the change can be shown exactly. */
export async function editDetails(id: string, toolUseId: string): Promise<{ before: string; after: string }> {
  const file = (await sessionFiles()).get(id)
  const stream = file ? createReadStream(file, 'utf8') : undefined
  try {
    if (stream) {
      for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
        if (!line.includes(toolUseId) || !line.includes('"toolUseResult"')) continue
        const r = JSON.parse(line).toolUseResult
        const before: string = r?.originalFile ?? ''
        if (typeof r?.content === 'string') return { before, after: r.content }
        if (typeof r?.newString !== 'string') continue
        // A function, because "$" has a special meaning in replacement text.
        return { before, after: before[r.replaceAll ? 'replaceAll' : 'replace'](r.oldString, () => r.newString) }
      }
    }
  } finally {
    stream?.destroy()
  }
  throw new Error('The details of this change were not saved.')
}
