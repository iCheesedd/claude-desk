import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

// Codex's own folder, and what can be learned from it about who is using which chat.

const codexFolder = process.env.CODEX_HOME || path.join(homedir(), '.codex')
export const chatsFolder = path.join(codexFolder, 'sessions')
const locksFolder = path.join(codexFolder, 'thread-writer-locks')

/** Where the Codex in the background can be reached. `codex` in a terminal starts it, and then runs its chats in there. */
export const backgroundSocket = path.join(codexFolder, 'app-server-control', 'app-server-control.sock')

/** Who has a chat open. Only one program can write to a chat. */
export interface Holder {
  pid: number
  /** Whether it is the Codex in the background, which others can join. It keeps chats after their terminal has closed. */
  isBackground: boolean
}

/** Returns the program that has each open chat. Codex locks a file for each. */
export async function chatHolders(): Promise<Map<string, Holder>> {
  const holders = new Map<string, Holder>()
  const files = (await readdir(locksFolder).catch(() => [])).filter((file) => file.endsWith('.lock') && !file.startsWith('.'))
  if (!files.length) return holders

  // Such as `46: FLOCK  ADVISORY  WRITE 23522 08:06:422612 0 EOF`, where 422612 is the number of the file.
  const locks = await readFile('/proc/locks', 'utf8').catch(() => '')
  const processByFile = new Map([...locks.matchAll(/ (\d+) \w+:\w+:(\d+) /g)].map(([, pid, file]) => [Number(file), Number(pid)]))

  for (const file of files) {
    const info = await stat(path.join(locksFolder, file)).catch(() => undefined)
    const pid = info && processByFile.get(info.ino)
    if (!pid) continue

    const command = await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')
    holders.set(path.basename(file, '.lock'), { pid, isBackground: command.includes('\0app-server\0--listen\0unix:') })
  }

  return holders
}
