import { readdir, readFile } from 'node:fs/promises'
import type { Proc } from '../shared/types'

const TICKS_PER_SECOND = 100 // Linux reports this unit to programs on every common platform
const PAGE = 4096
const lastSample = new Map<number, { ticks: number; at: number }>()

/** Claude runs commands inside a long wrapper. Show just the command. */
function readable(args: string[]): string {
  const line = args.join(' ')
  const wrapped = args[1] === '-c' && args[2]?.match(/.*&& eval '([\s\S]*)' \\?< ?\/dev\/null/)
  return (wrapped ? wrapped[1].replaceAll(`'"'"'`, "'") : line).slice(0, 2000)
}

/**
 * Processes belonging to each conversation: everything under its Claude Code process, plus anything
 * Claude started that has since detached, recognised by the session id in its environment.
 */
export async function processesFor(open: Map<string, number>): Promise<Record<string, Proc[]>> {
  const uptime = Number((await readFile('/proc/uptime', 'utf8')).split(' ')[0])
  const all = new Map<number, Proc & { env?: string }>()
  const pids = (await readdir('/proc')).filter((d) => /^\d+$/.test(d)).map(Number)
  await Promise.all(
    pids.map(async (pid) => {
      try {
        const [stat, cmdline] = await Promise.all([readFile(`/proc/${pid}/stat`, 'utf8'), readFile(`/proc/${pid}/cmdline`, 'utf8')])
        if (!cmdline) return // kernel thread or already finished
        // The name in parentheses can itself contain spaces and parentheses.
        const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
        const ticks = Number(f[11]) + Number(f[12])
        const now = Date.now()
        const before = lastSample.get(pid)
        const age = uptime - Number(f[19]) / TICKS_PER_SECOND
        const seconds = before && before.ticks <= ticks ? (now - before.at) / 1000 : age
        const cpu = seconds > 0 ? ((ticks - (before && before.ticks <= ticks ? before.ticks : 0)) / TICKS_PER_SECOND / seconds) * 100 : 0
        lastSample.set(pid, { ticks, at: now })
        all.set(pid, {
          pid,
          parent: Number(f[1]),
          command: readable(cmdline.split('\0').filter(Boolean)),
          main: false,
          detached: false,
          startedAt: now - age * 1000,
          cpu,
          memory: Number(f[21]) * PAGE,
          env: await readFile(`/proc/${pid}/environ`, 'utf8').catch(() => undefined) // other users' processes
        })
      } catch {
        // finished while we were looking
      }
    })
  )
  for (const pid of lastSample.keys()) if (!all.has(pid)) lastSample.delete(pid)

  const result: Record<string, Proc[]> = {}
  for (const [id, root] of open) {
    const mine = new Set<number>([root])
    const addChildren = (): void => {
      for (let grew = true; grew; ) {
        grew = false
        for (const p of all.values()) {
          if (!mine.has(p.pid) && mine.has(p.parent)) {
            mine.add(p.pid)
            grew = true
          }
        }
      }
    }
    addChildren()
    const attached = new Set(mine)
    for (const p of all.values()) {
      if (p.env?.includes(`CLAUDE_CODE_SESSION_ID=${id}\0`) && !p.command.startsWith(process.execPath)) mine.add(p.pid)
    }
    addChildren()
    result[id] = [...mine]
      .flatMap((pid) => all.get(pid) ?? [])
      .map(({ env: _, ...p }) => ({ ...p, main: p.pid === root, detached: !attached.has(p.pid) }))
      .sort((a, b) => Number(b.main) - Number(a.main) || a.startedAt - b.startedAt)
  }
  return result
}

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
