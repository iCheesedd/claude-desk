import { execFile, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { totalmem } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

// Keeps a greedy command from taking the whole app down.
//
// Linux can limit the memory of a group of processes. When a group reaches its limit, only something in that group is
// ended. Each chat gets such a group, through systemd, and all of them are in one shared group with a limit of its own.
// Terminals get groups too, without a limit. When the computer itself runs out of memory, the system may end a whole
// group, and that shouldn't be the app's.

const run = promisify(execFile)

const GIGABYTE = 1024 ** 3

/** What all chats together may use. The rest is for the app itself and everything else on the computer. */
const SHARED_LIMIT = Math.floor(totalmem() / 2)

const SHARED_GROUP = 'app-claudedesk.slice'

/** How long systemd gets to answer. */
const ANSWER_TIME_MS = 5_000

/** How often each group is looked at. New commands have to be marked before they can use much, so this is often. */
const LOOK_EVERY_MS = 100

/** From this share of a limit on, it is worth knowing which command uses the most. */
const NEARLY_FULL = 0.5

/** Makes Linux end a process before any other in its group, whatever its size. */
const FIRST_TO_GO = '1000'

const OUT_OF_MEMORY = 'the computer ran out of memory'

const PAGE = 4096
const LONGEST_COMMAND = 200

/** The folder in which Linux shows the shared group, once it is known that limits work here. */
let sharedFolder: string | undefined

/** The limit of each chat in bytes, or none. */
let chatLimit: number | undefined

/** The groups that something runs in. */
const groups = new Set<MemoryGroup>()

/** How many of the processes that were ended in the shared group are known to belong to a certain chat. */
let explained = 0

/** Returns `limit` in the way systemd wants it. */
const limitSetting = (limit?: number): string => `MemoryMax=${limit ?? 'infinity'}`

/** Returns the arguments that make `systemd-run` use a new group called `name`, without a limit. More can follow. */
const plainGroupArguments = (name: string): string[] => [
  '--user', '--scope', '--quiet', '--collect', `--unit=${name}`,
  '-p', 'OOMPolicy=continue' // otherwise systemd ends the whole group when one process is ended
]

/** Returns the arguments that make `systemd-run` start something in a new group for a chat called `name`. */
const groupArguments = (name: string, limit?: number): string[] => [
  ...plainGroupArguments(name),
  `--slice=${SHARED_GROUP}`,
  '-p', limitSetting(limit),
  '-p', 'MemorySwapMax=0', // swapping would slow the whole computer down first
  '--'
]

const nameForGroup = (): string => `claude-desk-${randomUUID()}.scope`

/** Returns the folder in which Linux shows the group that `cgroup`, the content of such a file in `/proc`, names. */
const folderOf = (cgroup: string): string => path.join('/sys/fs/cgroup', cgroup.trim().split('\n').at(-1)!.replace(/^0::/, ''))

/** Makes the shared group, and tries it out. Returns whether limits can be used here. */
async function prepare(): Promise<boolean> {
  try {
    await run('systemctl', ['--user', 'set-property', '--runtime', SHARED_GROUP, limitSetting(SHARED_LIMIT), 'MemorySwapMax=0'], { timeout: ANSWER_TIME_MS })
    const { stdout } = await run('systemd-run', [...groupArguments(nameForGroup(), GIGABYTE), 'cat', '/proc/self/cgroup'], { timeout: ANSWER_TIME_MS })

    const folder = path.dirname(folderOf(stdout))
    // Without these, the system doesn't let users limit memory, or is too old to say what happened.
    if (['memory.max', 'memory.events.local'].every((file) => existsSync(path.join(folder, file)))) sharedFolder = folder
  } catch {
    // There is no systemd here, or it doesn't run for this user.
  }

  return sharedFolder !== undefined
}

let prepared: Promise<boolean> | undefined

/** Resolves to whether memory can be limited here. Wait for this before making a `MemoryGroup`. */
export const canLimitMemory = (): Promise<boolean> => (prepared ??= prepare())

/**
 * Returns what to run instead of `command`, so that it runs in a group of its own without a limit. The process keeps its id.
 *
 * Without support for groups, or before `canLimitMemory` has resolved, this is the command itself.
 */
export const inOwnGroup = (command: string): [command: string, args: string[]] =>
  sharedFolder ? ['systemd-run', [...plainGroupArguments(nameForGroup()), '--', command]] : [command, []]

/** Sets the limit of each chat to `gigabytes`, or to none if that is 0, for new chats and for those in use. */
export function setChatMemory(gigabytes: number): void {
  chatLimit = gigabytes ? gigabytes * GIGABYTE : undefined
  for (const group of groups) group.changeLimit(chatLimit)
}

/** How often something happened in a group. */
interface Counts {
  /** A limit was reached and nothing could be freed. */
  full: number
  /** A process was ended for lack of memory. */
  ended: number
}

/** Reads a number from the group in `folder`. A limit that isn't set is `Infinity`. */
function readNumber(folder: string, file: string): number {
  const text = readFileSync(path.join(folder, file), 'utf8').trim()
  return text === 'max' ? Infinity : Number(text)
}

/** Reads what happened in the group in `folder`, and in the groups inside it unless `file` is the local one. */
function readCounts(folder: string, file = 'memory.events'): Counts {
  const text = readFileSync(path.join(folder, file), 'utf8')
  const count = (name: string): number => Number(text.match(new RegExp(`^${name} (\\d+)`, 'm'))?.[1] ?? 0)

  return { full: count('oom'), ended: count('oom_kill') }
}

/** Whether the group in `folder` uses a large part of its limit. */
const isNearlyFull = (folder: string): boolean => readNumber(folder, 'memory.current') > readNumber(folder, 'memory.max') * NEARLY_FULL

/** Returns the command line of a process, or nothing if it has ended. */
function commandLine(pid: number): string[] {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean)
  } catch {
    return []
  }
}

/** Returns how much memory a process uses, in bytes. */
function memoryOf(pid: number): number {
  try {
    return Number(readFileSync(`/proc/${pid}/statm`, 'utf8').split(' ')[1]) * PAGE
  } catch {
    return 0 // it has ended
  }
}

/** Returns `bytes` in the way people say it, such as `4 GB`. */
const readableSize = (bytes: number): string => `${Math.round(bytes / GIGABYTE)} GB`

interface GroupOptions {
  /** Called with why something in the group was stopped, in a sentence for the user. */
  onStopped(reason: string): void
  /** Returns what to show for a command line. */
  readableCommand?(args: string[]): string
  /** Whether a command line is part of the agent itself, and not something it runs. */
  isAgent?(args: string[]): boolean
}

/** Tells an agent what happened, for the `reason` that the user sees. */
export const noteForAgent = (reason: string): string =>
  `[Claude Desk] ${reason} Don't repeat it unchanged. Look for a way that needs less memory, such as working through the data in parts, and run heavy commands one at a time.`

/** Tells an agent about the limit before it starts, if there is one. */
export const limitForAgent = (): string | undefined =>
  sharedFolder && chatLimit
    ? `Claude Desk limits the memory of everything this chat runs to about ${readableSize(chatLimit)} in total and stops commands that exceed it, so prefer ways of working that need little memory.`
    : undefined

/** A limited group for one process and everything it starts. Without support for limits, it does nothing. */
export class MemoryGroup {
  private name = nameForGroup()
  private limit = chatLimit
  private isLimited = sharedFolder !== undefined
  private folder?: string
  private root?: ChildProcess
  private timer?: NodeJS.Timeout
  /** The processes that were seen last time, and whether each was found to be a command. */
  private known = new Map<number, boolean>()
  private largest?: { pid: number; command: string }
  private own: Counts = { full: 0, ended: 0 }
  /** Why the last thing in this group was ended, once the group is gone. */
  private ending?: string
  /** How often the shared limit had been reached when this last looked. */
  private sharedFull = this.readShared().full

  constructor(private options: GroupOptions) {
    // What ended while no chat was running, such as something left behind, belongs to none of the next ones.
    if (!groups.size) explained = this.readShared().ended
  }

  /** Returns what to run instead of `command` with `args`, so that it runs in this group. The process keeps its id. */
  wrap(command: string, args: string[]): [command: string, args: string[]] {
    return this.isLimited ? ['systemd-run', [...groupArguments(this.name, this.limit), command, ...args]] : [command, args]
  }

  /** Starts watching the group, in which `root` was started. It is the last to be ended for lack of memory. */
  watch(root: ChildProcess): void {
    if (!this.isLimited) return

    this.root = root
    groups.add(this)
    this.timer = setInterval(() => this.look(), LOOK_EVERY_MS)
  }

  /** Changes the limit. A lower one is left for the next group if this one uses more already, because it would end something. */
  changeLimit(limit?: number): void {
    if (!this.folder || limit === this.limit) return

    try {
      if ((limit ?? Infinity) < readNumber(this.folder, 'memory.current')) return
    } catch {
      return // it has just ended
    }
    this.limit = limit
    run('systemctl', ['--user', 'set-property', '--runtime', this.name, limitSetting(limit)], { timeout: ANSWER_TIME_MS }).catch((error) =>
      console.error('The memory limit of a chat could not be changed.', error)
    )
  }

  /** Looks now whether something was stopped, and reports it. This happens regularly by itself. */
  look(): void {
    if (!this.root || !this.timer) return

    this.folder ??= this.findFolder()
    if (!this.folder) return void (this.hasEnded() && this.close())

    try {
      const own = readCounts(this.folder)
      const ended = own.ended - this.own.ended
      if (ended > 0) {
        const reason = own.full > this.own.full ? this.chatReason() : this.reasonOutside()
        // Not before: a limit can be counted as reached a moment before something is ended for it.
        this.own = own
        explained += ended
        this.report(ended, reason)
      }

      this.lookAtProcesses(this.folder)
    } catch {
      this.close() // the group is gone, because everything in it has ended
    }
  }

  /** Returns why the last thing in this group was ended, if that was for lack of memory. Ask this when the first process has ended. */
  whyItEnded(): string | undefined {
    this.look()

    return this.ending
  }

  /**
   * Stops watching, because the group is gone, and notes whether that was for lack of memory.
   *
   * The shared group still counts what was ended in it, so whatever no other chat can explain happened here.
   */
  private close(): void {
    clearInterval(this.timer)
    this.timer = undefined
    groups.delete(this)
    for (const group of [...groups]) group.look()

    const { ended } = this.readShared()
    if (ended <= explained) return
    explained = ended

    const reason = this.reasonOutside()
    this.ending = reason === OUT_OF_MEMORY ? this.chatReason() : reason
  }

  /** Returns why something was ended if this chat's own limit wasn't the reason. */
  private reasonOutside(): string {
    const { full } = this.readShared()
    const isShared = full > this.sharedFull
    this.sharedFull = full

    return isShared ? this.sharedReason() : OUT_OF_MEMORY
  }

  private chatReason = (): string => `this chat reached its memory limit of ${readableSize(this.limit ?? 0)}`
  private sharedReason = (): string => `all chats together reached their memory limit of ${readableSize(SHARED_LIMIT)}`

  private hasEnded = (): boolean => this.root!.exitCode !== null || this.root!.signalCode !== null

  /** Reads how often the shared limit itself was reached, and how many processes were ended in all chats. */
  private readShared(): Counts {
    try {
      return { full: readCounts(sharedFolder!, 'memory.events.local').full, ended: readCounts(sharedFolder!).ended }
    } catch {
      return { full: 0, ended: 0 } // nothing is limited here
    }
  }

  /** Returns the folder of this group, once systemd has put the process in it. */
  private findFolder(): string | undefined {
    try {
      const folder = folderOf(readFileSync(`/proc/${this.root!.pid}/cgroup`, 'utf8'))
      return folder.endsWith(this.name) ? folder : undefined
    } catch {
      return undefined // it has ended already
    }
  }

  /** Says that `count` processes were stopped, naming the largest if it is one of them. */
  private report(count: number, reason: string): void {
    const command = this.largest && !commandLine(this.largest.pid).length ? `“${this.largest.command}”` : 'A command'
    const others = count > 1 ? ` and ${count - 1} more ${count === 2 ? 'process' : 'processes'}` : ''
    this.largest = undefined

    this.options.onStopped(`${command}${others} ${count > 1 ? 'were' : 'was'} stopped, because ${reason}.`)
  }

  /**
   * Marks the process `pid` as the first to be ended, if it is a command and not the agent. Returns whether it did.
   *
   * For a moment, a new process has no command line or still that of the agent that started it, so it can't be told which
   * of the two it will be. Ask again later if this returns false.
   */
  private markIfCommand(pid: number): boolean {
    const args = commandLine(pid)
    const isNew = !args.length || args.join('\0') === commandLine(this.root!.pid!).join('\0')
    if (pid === this.root!.pid || isNew || this.options.isAgent?.(args)) return false

    try {
      writeFileSync(`/proc/${pid}/oom_score_adj`, FIRST_TO_GO)
    } catch {
      // it has ended, or belongs to someone else
    }

    return true
  }

  /** Marks new commands as the first to be ended, so that the agent survives them, and notes the largest when memory gets short. */
  private lookAtProcesses(folder: string): void {
    const pids = readFileSync(path.join(folder, 'cgroup.procs'), 'utf8').split('\n').filter(Boolean).map(Number)
    this.known = new Map(pids.map((pid) => [pid, this.known.get(pid) || this.markIfCommand(pid)]))
    const commands = pids.filter((pid) => this.known.get(pid))

    if (!isNearlyFull(folder) && !isNearlyFull(sharedFolder!)) {
      this.largest = undefined
      return
    }
    const largest = commands.map((pid) => ({ pid, memory: memoryOf(pid) })).reduce((most, one) => (one.memory > most.memory ? one : most), { pid: 0, memory: 0 })
    const args = commandLine(largest.pid)
    if (args.length) this.largest = { pid: largest.pid, command: (this.options.readableCommand?.(args) ?? args.join(' ')).slice(0, LONGEST_COMMAND) }
  }
}
