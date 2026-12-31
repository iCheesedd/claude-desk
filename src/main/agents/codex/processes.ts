import { readdir, readFile } from 'node:fs/promises'

/** Codex puts the chat's id in the environment of every command it runs. */
export const wasLeftBehind = (environment: string, id: string): boolean => environment.includes(`CODEX_THREAD_ID=${id}\0`)

/** Whether a command line is Codex itself. It starts as a small program that starts the real one. */
export const isCodex = (args: string[]): boolean => args.at(-1) === 'app-server' || args[0]?.endsWith('/codex-code-mode-host') === true

/** Codex starts a command from a long script that first sets up the user's environment. This finds the command at its end. */
const AT_END_OF_SCRIPT = /\nexec '[^']*sh' -l?c '([\s\S]*)'\s*$/

/** Returns the command that a process runs, without the sandbox and shell around it. */
export function readableCommand(args: string[]): string {
  const shell = args.findLastIndex((arg, index) => /^-l?c$/.test(arg) && /sh$/.test(args[index - 1] ?? ''))
  if (shell < 1) return args[0]?.endsWith('/codex-code-mode-host') ? 'codex-code-mode-host' : args.join(' ')

  const script = args.slice(shell + 1).join(' ')
  const command = script.match(AT_END_OF_SCRIPT)?.[1]

  return command?.replaceAll(`'"'"'`, "'") ?? script
}

/** Whether a command that the chat `id` started is still running. */
export async function hasCommands(id: string): Promise<boolean> {
  const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name))
  const environments = await Promise.all(pids.map((pid) => readFile(`/proc/${pid}/environ`, 'utf8').catch(() => '')))

  return environments.some((environment) => wasLeftBehind(environment, id))
}
