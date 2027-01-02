import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { sumUsage, type Usage } from '../../../shared/usage'
import { GrowingFile } from './lines'

interface Reply {
  usage: Usage
  /** Copied here when the conversation was forked; the tokens were spent in the original. */
  copied: boolean
}

/** What was read of each file so far, by its path. */
const known = new Map<string, { lines: GrowingFile; replies: Map<string, Reply> }>()

/** Returns the replies in the chat saved in `file`, by their id. */
async function readReplies(file: string): Promise<Map<string, Reply>> {
  const { lines, replies } = known.get(file) ?? { lines: new GrowingFile(file), replies: new Map<string, Reply>() }
  known.set(file, { lines, replies })

  await lines.readNew(
    () => replies.clear(),
    (line) => {
      if (!line.includes('"usage"')) return // much faster than parsing every line
      let e: any
      try {
        e = JSON.parse(line.toString())
      } catch {
        return // damaged
      }
      const u = e.message?.usage
      if (e.type !== 'assistant' || !u) return
      // Each part of a reply is saved as its own entry, repeating the usage of the whole reply.
      replies.set(e.message.id ?? e.uuid, {
        usage: { input: u.input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 },
        copied: !!e.forkedFrom
      })
    }
  )

  return replies
}

/** Tokens used by each conversation, its sub-agents included. Every reply counts once, in the conversation that made it. */
export async function usageByChat(projectsDir: string): Promise<Map<string, Usage>> {
  const files = (await readdir(projectsDir, { recursive: true }).catch(() => [])).filter((f) => f.endsWith('.jsonl')).sort()
  const read = await Promise.all(
    files.map(async (f) => {
      // <project>/<id>.jsonl, and <project>/<id>/subagents/… for sub-agents
      const [, chat, kind] = f.split(path.sep)
      if (kind && kind !== 'subagents') return []
      const replies = await readReplies(path.join(projectsDir, f)).catch(() => new Map<string, Reply>()) // just deleted
      return [...replies].map(([id, reply]) => ({ id, chat: chat.replace(/\.jsonl$/, ''), ...reply }))
    })
  )
  const all = read.flat()
  const counted = new Set<string>()
  const byChat = new Map<string, Usage[]>()
  // Copies last, so they only count where the original conversation is gone.
  for (const r of [...all.filter((r) => !r.copied), ...all.filter((r) => r.copied)]) {
    if (counted.has(r.id)) continue
    counted.add(r.id)
    const usages = byChat.get(r.chat)
    if (usages) usages.push(r.usage)
    else byChat.set(r.chat, [r.usage])
  }
  return new Map([...byChat].map(([chat, usages]) => [chat, sumUsage(usages)]))
}
