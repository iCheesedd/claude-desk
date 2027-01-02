import type { Block, ImageBlock, Msg, SessionRow } from '../../shared/types'
import { isImage } from './images'

/** One prompt and everything the agent did in response. */
export interface Turn {
  key: string
  prompt?: string
  /** Images sent with the prompt. There may be no text beside them. */
  images: ImageBlock[]
  /** Set when the user ran a command themselves; no output yet while it runs. */
  shell?: { command: string; output?: string }
  msgs: Msg[]
}

export const blocks = (m: Msg): Block[] =>
  typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content

export function buildTurns(msgs: Msg[]): Turn[] {
  const turns: Turn[] = []
  for (const m of msgs) {
    if (m.role === 'user') {
      const command = blocks(m).find((b) => b.type === 'command')
      const text = blocks(m).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n').trim()
      const prompt = (command ? `!${command.command}` : text) || undefined
      const shell = command && { command: command.command!, output: command.output }
      const images = blocks(m).filter(isImage)
      if (prompt || images.length) {
        turns.push({ key: m.uuid, prompt, images, shell, msgs: [m] })
        continue
      }
    }
    if (!turns.length) turns.push({ key: m.uuid, images: [], msgs: [] })
    turns[turns.length - 1].msgs.push(m)
  }
  return turns
}

/** For each turn, the conversations that split off right after it (including the one being viewed). */
export function branchesByTurn(turns: Turn[], id: string, rows: SessionRow[]): Map<string, SessionRow[]> {
  const result = new Map<string, SessionRow[]>()
  const self = rows.find((r) => r.id === id)
  if (!self) return result
  for (const t of turns) {
    const uuids = new Set(t.msgs.map((m) => m.uuid))
    const found: SessionRow[] = []
    const origin = self.forkedFrom
    if (origin && uuids.has(origin.ownMessageUuid)) {
      const parent = rows.find((r) => r.id === origin.sessionId)
      if (parent) found.push(parent)
      found.push(...rows.filter((r) => r.forkedFrom?.sessionId === origin.sessionId && r.forkedFrom.messageUuid === origin.messageUuid))
    }
    const children = rows.filter((r) => r.forkedFrom?.sessionId === id && uuids.has(r.forkedFrom.messageUuid))
    if (children.length && !found.includes(self)) found.push(self)
    found.push(...children)
    if (found.length > 1) result.set(t.key, found)
  }
  return result
}
