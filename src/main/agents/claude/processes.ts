import { readFile } from 'node:fs/promises'

/** Claude runs commands inside a long wrapper. Show just the command. */
export function withoutWrapper(args: string[]): string {
  const wrapped = args[1] === '-c' && args[2]?.match(/.*&& eval '([\s\S]*)' \\?< ?\/dev\/null/)

  return wrapped ? wrapped[1].replaceAll(`'"'"'`, "'") : args.join(' ')
}

/** Claude Code puts the chat's id in the environment of everything it starts. */
export const wasLeftBehind = (environment: string, id: string): boolean => environment.includes(`CLAUDE_CODE_SESSION_ID=${id}\0`)

/** Our own Claude Code processes, found by the session id on their command line. */
export async function ownClaudes(ids: string[]): Promise<Map<string, number>> {
  const found = new Map<string, number>()
  const children = await readFile(`/proc/self/task/${process.pid}/children`, 'utf8').catch(() => '')
  const pids = children.trim() ? children.trim().split(/\s+/) : []
  await Promise.all(
    pids.map(async (pid) => {
      const cmd = await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')
      const id = ids.find((i) => cmd.includes(i))
      if (id) found.set(id, Number(pid))
    })
  )
  return found
}

const CHECK_EVERY_MS = 50

/** Waits until this app's Claude Code process for the conversation `id` has ended. Returns false if that takes longer than `limitMs`. */
export async function claudeEnded(id: string, limitMs: number): Promise<boolean> {
  const deadline = Date.now() + limitMs
  while ((await ownClaudes([id])).size) {
    if (Date.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS))
  }

  return true
}
