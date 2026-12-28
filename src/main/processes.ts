import { readdir, readFile } from 'node:fs/promises'
import type { Proc } from '../shared/types'

const TICKS_PER_SECOND = 100 // Linux reports this unit to programs on every common platform
const PAGE = 4096
const lastSample = new Map<number, { ticks: number; at: number }>()

/** Something that runs a process for each open chat, and can tell what belongs to them. */
export interface ProcessOwner {
  /** Returns the process id of the agent's own process for each open chat. */
  processRoots(): Promise<Map<string, number>>
  /** Whether a process with these environment variables was started by the chat `id`, even if it no longer runs under it. */
  wasLeftBehind(environment: string, id: string): boolean
  /** Returns what to show for a command line, such as the command without the agent's own wrapping. */
  readableCommand(args: string[]): string
}

const LONGEST_COMMAND = 2000

/**
 * Processes belonging to each open chat of these owners: everything under the agent's process, plus anything
 * it started that has since detached.
 */
export async function processesFor(owners: ProcessOwner[]): Promise<Record<string, Proc[]>> {
  const open = await Promise.all(owners.map(async (owner) => [...(await owner.processRoots())].map(([id, root]) => ({ owner, id, root }))))
  const uptime = Number((await readFile('/proc/uptime', 'utf8')).split(' ')[0])
  const all = new Map<number, Omit<Proc, 'command'> & { args: string[]; env?: string }>()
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
          args: cmdline.split('\0').filter(Boolean),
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
  for (const { owner, id, root } of open.flat()) {
    const command = (args: string[]): string => owner.readableCommand(args).slice(0, LONGEST_COMMAND)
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
      if (p.env && owner.wasLeftBehind(p.env, id) && !command(p.args).startsWith(process.execPath)) mine.add(p.pid)
    }
    addChildren()
    result[id] = [...mine]
      .flatMap((pid) => all.get(pid) ?? [])
      .map(({ env: _, args, ...p }) => ({ ...p, command: command(args), main: p.pid === root, detached: !attached.has(p.pid) }))
      .sort((a, b) => Number(b.main) - Number(a.main) || a.startedAt - b.startedAt)
  }
  return result
}
