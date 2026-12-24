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

// The same tags the terminal's "!" uses, so these read correctly there too.
export const formatShell = (command: string, result?: { output: string; note: string }): string =>
  `<bash-input>${command}</bash-input>` +
  (result ? `\n<bash-stdout>${result.output}</bash-stdout><bash-stderr>${result.note}</bash-stderr>` : '')

export function readShell(text: string): { command?: string; output?: string } | undefined {
  if (!/^<bash-(input|stdout|stderr)>/.test(text)) return undefined
  const command = text.match(/^<bash-input>([\s\S]*?)<\/bash-input>/)?.[1]
  const result = text.match(/<bash-stdout>([\s\S]*)<\/bash-stdout>\s*(?:<bash-stderr>([\s\S]*)<\/bash-stderr>)?\s*$/)
  return { command, output: result ? [result[1], result[2]].filter((s) => s?.trim()).join('\n') : undefined }
}
