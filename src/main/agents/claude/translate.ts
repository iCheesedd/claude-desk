import { commandBlock } from '../../../shared/shell'
import type { Block, Msg } from '../../../shared/types'

// Turns Claude's messages into the app's own. Saved and live messages both come through here, so they look the same.
//
// Claude Code saves commands and its own bookkeeping as user messages, marked with tags.

/** Returns how Claude Code saves a command that the user ran with `!`, so that it also reads correctly in a terminal. */
export const formatShell = (command: string, result: { output: string; note: string }): string =>
  `<bash-input>${command}</bash-input>\n<bash-stdout>${result.output}</bash-stdout><bash-stderr>${result.note}</bash-stderr>`

/** Reads what `formatShell` or a terminal saved. A terminal saves the output as a message of its own, without a command. */
export function readShell(text: string): { command?: string; result?: { output: string; note: string } } | undefined {
  if (!/^<bash-(input|stdout|stderr)>/.test(text)) return undefined

  const command = text.match(/^<bash-input>([\s\S]*?)<\/bash-input>/)?.[1]
  const result = text.match(/<bash-stdout>([\s\S]*)<\/bash-stdout>\s*(?:<bash-stderr>([\s\S]*)<\/bash-stderr>)?\s*$/)
  return { command, result: result ? { output: result[1], note: result[2] ?? '' } : undefined }
}

/** Notices longer than this are folded under a title. */
const LONGEST_OPEN_NOTICE = 300

/** Returns a notice, folded under `title` if it is long, or nothing if there is no `text`. */
function notice(text: string | undefined, title = 'Command output'): Block | undefined {
  if (!text) return undefined

  return { type: 'notice', text, ...(text.length > LONGEST_OPEN_NOTICE ? { title } : {}) }
}

/** Returns the text between the tags called `name` in `text`. */
const tag = (text: string, name: string): string | undefined => text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1].trim()

/** Returns what the text of a user message stands for: a prompt, a command, a notice, or nothing to show. */
function readUserText(raw: string): Block | undefined {
  const shell = readShell(raw)
  if (shell?.command) return commandBlock(shell.command, shell.result)
  if (shell) return notice(shell.result && commandBlock('', shell.result).output)

  const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
  if (!text || text.startsWith('<local-command-caveat>')) return undefined
  if (text.startsWith('[Request interrupted')) return notice('Stopped')
  if (text.startsWith('<task-notification>')) return notice(tag(text, 'summary') ?? 'Background task finished')
  if (text.startsWith('<local-command-stdout>')) return notice(tag(text, 'local-command-stdout'))
  if (text.startsWith('<command-')) return { type: 'text', text: `${tag(text, 'command-name') ?? ''} ${tag(text, 'command-args') ?? ''}`.trim() }
  if (text.startsWith('This session is being continued from a previous conversation')) return notice(text, 'Summary of the earlier conversation')

  return { type: 'text', text }
}

const isText = (block: Block): boolean => block.type === 'text'

/** Returns the parts of a user message, without what Claude Code added for itself. */
function userBlocks(blocks: Block[]): Block[] {
  const others = blocks.filter((block) => !isText(block))
  const whole = readUserText(blocks.filter(isText).map((block) => block.text ?? '').join('\n'))
  if (whole && whole.type !== 'notice') return [...others, whole]
  if (others.some((block) => block.type === 'image')) return others

  // Each text can be a notice of its own.
  return blocks.flatMap((block) => {
    if (!isText(block)) return block
    const read = readUserText(block.text ?? '')
    return read?.type === 'notice' ? read : []
  })
}

/** The tools whose whole change `editDetails` can find. */
const EDIT_TOOLS = ['Edit', 'Write']

/** Returns a part of Claude's reply. Tools that Anthropic runs are shown like any other. */
function replyBlock(block: Block): Block {
  if (block.type !== 'tool_use' && block.type !== 'server_tool_use') return block

  return { ...block, type: 'tool_use', ...(EDIT_TOOLS.includes(block.name ?? '') ? { hasDetails: true } : {}) }
}

/** Returns Claude's message as the app shows it. It keeps its id, even with nothing to show, because forks are found by it. */
export function messageFrom(uuid: string, role: 'user' | 'assistant', content: string | Block[]): Msg {
  const blocks: Block[] = typeof content === 'string' ? [{ type: 'text', text: content }] : content

  return { uuid, role, content: role === 'user' ? userBlocks(blocks) : blocks.map(replyBlock) }
}
