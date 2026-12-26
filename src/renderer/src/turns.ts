import { readShell } from '../../shared/shell'
import type { Block, ImageBlock, Msg, SessionRow } from '../../shared/types'
import { isImage } from './images'

/** One prompt and everything Claude did in response. */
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

const tag = (s: string, name: string): string | undefined =>
  s.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1].trim()

/** Claude Code stores commands and bookkeeping as user messages. Sort those from real prompts. */
export function readUserText(raw: string): { prompt?: string; notice?: string; shell?: Turn['shell'] } {
  const shell = readShell(raw)
  if (shell?.command) return { prompt: `!${shell.command}`, shell: { command: shell.command, output: shell.output } }
  if (shell) return { notice: shell.output } // the terminal saves output as a separate message
  const s = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
  if (!s || s.startsWith('<local-command-caveat>')) return {}
  if (s.startsWith('[Request interrupted')) return { notice: 'Stopped' }
  if (s.startsWith('<task-notification>')) return { notice: tag(s, 'summary') ?? 'Background task finished' }
  if (s.startsWith('<local-command-stdout>')) return { notice: tag(s, 'local-command-stdout') }
  if (s.startsWith('<command-')) return { prompt: `${tag(s, 'command-name') ?? ''} ${tag(s, 'command-args') ?? ''}`.trim() }
  if (s.startsWith('This session is being continued from a previous conversation')) return { notice: s }
  return { prompt: s }
}

export function buildTurns(msgs: Msg[]): Turn[] {
  const turns: Turn[] = []
  for (const m of msgs) {
    if (m.role === 'user') {
      const text = blocks(m).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n')
      const { prompt, shell } = readUserText(text)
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

/** The message a fork after this turn should copy up to. */
export const lastSaved = (t: Turn): string | undefined => t.msgs.findLast((m) => m.role !== 'notice')?.uuid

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
