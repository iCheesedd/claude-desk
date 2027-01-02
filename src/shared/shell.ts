import type { Block } from './types'

/**
 * Reads !command, !`command` and !```command``` from a message.
 * Returns undefined for ordinary messages, and an error for a "!" message that isn't clearly a command.
 */
export function parseShell(message: string): { command: string } | { error: string } | undefined {
  const text = message.trim()
  if (!text.startsWith('!')) return undefined
  const rest = text.slice(1).trim()
  const quoted = rest.match(/^```(?:[\w-]*\n)?([\s\S]*?)```$/) ?? rest.match(/^`([^`]+)`$/)
  const command = (quoted ? quoted[1] : rest).trim()
  if (!command) return { error: 'Type a command after the !' }
  if (!quoted && rest.startsWith('`')) {
    return { error: 'Not run: close the backticks and put nothing after them. If the command contains backticks, use !```…```' }
  }
  return { command }
}

/** Returns a command that the user ran, as part of a message. Without `result` it is still running. */
export const commandBlock = (command: string, result?: { output: string; note: string }): Block => ({
  type: 'command',
  command,
  ...(result ? { output: [result.output, result.note].filter((part) => part.trim()).join('\n') } : {})
})
