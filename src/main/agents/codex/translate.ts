import { formatShell } from '../../../shared/shell'
import type { Block, ImageBlock, ImageType, Msg } from '../../../shared/types'
import { changedParts } from './diff'
import type { CodexTurn, CommandItem, FileChange, Item, UserInput } from './protocol'

// Turns Codex's chats into the app's own messages.
//
// Message ids start with the id of their turn, because Codex can only fork after a whole turn.

/** Returns the id of the message that starts `turn`. */
export const promptId = (turn: string): string => `${turn}:prompt`

/** Returns the turn that the message `id` is part of. */
export function turnOf(id: string): string {
  const [turn, rest] = id.split(':')
  if (!rest) throw new Error('Codex did not save this message, so there is nothing to fork from.')

  return turn
}

/** Returns the command inside `/bin/bash -lc '…'`, which Codex puts around everything it runs. */
export function withoutShell(command: string): string {
  const quoted = command.match(/^\S*sh -l?c ([\s\S]+)$/)?.[1]
  if (!quoted) return command
  if (/^'[\s\S]*'$/.test(quoted)) return quoted.slice(1, -1).replace(/'\\''|'"'"'/g, "'")
  if (/^"[\s\S]*"$/.test(quoted)) return quoted.slice(1, -1).replace(/\\(["\\$`])/g, '$1')

  return quoted
}

/** Returns the image in a `data:` address, if it is one that the app can show. */
function readImage(url = ''): ImageBlock | undefined {
  const [, type, data] = url.match(/^data:(image\/(?:png|jpeg|gif|webp));base64,(.+)$/) ?? []

  return type ? { type: 'image', source: { type: 'base64', media_type: type as ImageType, data } } : undefined
}

/** Returns what the user wrote. */
function promptContent(content: UserInput[]): string | Block[] {
  const text = content.flatMap((part) => (part.type === 'text' ? part.text : [])).join('\n')
  const images = content.flatMap((part) => (part.type === 'image' ? (readImage(part.url) ?? []) : []))

  return images.length ? [...images, ...(text ? [{ type: 'text', text }] : [])] : text
}

/** Returns what a command the user ran with `!` printed, and how it ended. */
function shellResult({ aggregatedOutput, exitCode, status }: CommandItem): { output: string; note: string } | undefined {
  if (status === 'inProgress') return undefined
  if (exitCode === -1) return { output: '', note: 'Stopped by the user' }

  return { output: (aggregatedOutput ?? '').trimEnd(), note: exitCode ? `Exit code ${exitCode}` : '' }
}

/** Returns how to show the change to one file, before or after it is made. */
export function describeChange({ path, kind, diff }: FileChange): { name: string; input: Record<string, unknown> } {
  if (kind.type === 'add') return { name: 'Write', input: { file_path: path, content: diff } }
  if (kind.type === 'delete') return { name: 'Delete', input: { description: path } }

  const { before, after } = changedParts(diff)
  return { name: 'Edit', input: { file_path: kind.move_path ?? path, old_string: before, new_string: after } }
}

/** What a step did, for the row it gets in the chat. */
interface Step {
  id: string
  name: string
  input: Record<string, unknown>
  result?: { content: unknown; failed: boolean }
}

const EDIT_RESULTS: Record<string, string> = { completed: 'Done', declined: 'Declined', failed: 'Failed' }

/** Returns the steps that `item` stands for. An edit has one for each file. */
export function stepsOf(item: Item): Step[] {
  switch (item.type) {
    case 'commandExecution': {
      const { status, exitCode } = item
      const output = status === 'declined' ? 'Declined' : [item.aggregatedOutput?.trimEnd(), exitCode ? `Exit code ${exitCode}` : ''].filter(Boolean).join('\n')
      const result = status === 'inProgress' ? undefined : { content: output, failed: status !== 'completed' }
      return [{ id: item.id, name: 'Shell', input: { command: withoutShell(item.command) }, result }]
    }
    case 'fileChange': {
      const result = item.status === 'inProgress' ? undefined : { content: EDIT_RESULTS[item.status], failed: item.status !== 'completed' }
      return item.changes.map((change, index) => ({ id: `${item.id}#${index}`, ...describeChange(change), result }))
    }
    case 'mcpToolCall': {
      const input = item.arguments && typeof item.arguments === 'object' ? (item.arguments as Record<string, unknown>) : {}
      const result = item.status === 'inProgress' ? undefined : { content: item.error?.message ?? item.result?.content ?? '', failed: item.status === 'failed' }
      return [{ id: item.id, name: `${item.server} ${item.tool}`, input, result }]
    }
    case 'webSearch':
      return item.query ? [{ id: item.id, name: 'Web search', input: { query: item.query }, result: { content: 'Done', failed: false } }] : []
    case 'imageView':
      return [{ id: item.id, name: 'View image', input: { file_path: item.path }, result: { content: 'Done', failed: false } }]
    default:
      return []
  }
}

/**
 * Returns the messages that show `item`.
 *
 * - `turn`: the id of the turn it belongs to
 * - `isFirst`: whether it starts the turn
 */
export function messagesFor(turn: string, item: Item, isFirst: boolean): Msg[] {
  const uuid = isFirst ? promptId(turn) : `${turn}:${item.id}`
  const say = (block: Block): Msg[] => [{ uuid, role: 'assistant', content: [block] }]

  if (item.type === 'userMessage') return [{ uuid, role: 'user', content: promptContent(item.content) }]
  if (item.type === 'agentMessage' || item.type === 'plan') return item.text ? say({ type: 'text', text: item.text }) : []
  if (item.type === 'reasoning') return item.summary.length ? say({ type: 'thinking', thinking: item.summary.join('\n\n') }) : []
  if (item.type === 'contextCompaction') return [{ uuid, role: 'notice', content: 'Earlier conversation was summarized to free up context.' }]
  if (item.type === 'commandExecution' && item.source === 'userShell') {
    return [{ uuid, role: 'user', content: formatShell(withoutShell(item.command), shellResult(item)) }]
  }

  const steps = stepsOf(item)
  const results = steps.flatMap(({ id, result }) => (result ? { type: 'tool_result', tool_use_id: id, content: result.content, is_error: result.failed } : []))
  const messages: Msg[] = [
    { uuid, role: 'assistant', content: steps.map(({ id, name, input }) => ({ type: 'tool_use', id, name, input })) },
    { uuid: `${uuid}:result`, role: 'user', content: results }
  ]

  return messages.filter((message) => message.content.length > 0)
}

/** Returns what to say at the end of a turn that didn't finish normally. */
export function endingOf({ id, status, error }: Pick<CodexTurn, 'id' | 'status' | 'error'>): Msg[] {
  const content = status === 'interrupted' ? 'Stopped' : status === 'failed' ? `Failed: ${error?.message ?? 'no reason given'}` : undefined

  return content ? [{ uuid: `${id}:end`, role: 'notice', content }] : []
}

/** Returns the messages of a saved chat. */
export const transcriptOf = (turns: CodexTurn[]): Msg[] =>
  turns.flatMap((turn) => [...turn.items.flatMap((item, index) => messagesFor(turn.id, item, index === 0)), ...endingOf(turn)])
