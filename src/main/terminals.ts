import { basename } from 'node:path'
import { spawn, type IPty } from '@lydell/node-pty'
import type { AppEvent } from '../shared/types'
import { canLimitMemory, inOwnGroup } from './memory'

interface Term {
  pty: IPty
  shell: string
  buffer: string
  timer?: NodeJS.Timeout
  /** Characters sent to the window that it hasn't drawn yet. */
  undrawn: number
  paused: boolean
}

const PAUSE_ABOVE = 500_000
const RESUME_BELOW = 100_000

/** The number of the signal that ends a process without asking. */
const SIGKILL = 9

export class Terminals {
  private terms = new Map<string, Term>()
  constructor(private emit: (e: AppEvent) => void) {}

  async open(id: string, cwd: string, cols: number, rows: number): Promise<void> {
    await canLimitMemory()
    if (this.terms.has(id)) return
    const shell = process.env.SHELL || '/bin/bash'
    const env: Record<string, string | undefined> = { ...process.env, COLORTERM: 'truecolor' }
    for (const k of ['CHROME_DESKTOP', 'GIO_LAUNCHED_DESKTOP_FILE', 'GIO_LAUNCHED_DESKTOP_FILE_PID']) delete env[k]
    const pty = spawn(...inOwnGroup(shell), { name: 'xterm-256color', cwd, cols, rows, env })
    const term: Term = { pty, shell: basename(shell), buffer: '', undrawn: 0, paused: false }
    this.terms.set(id, term)
    const flush = (): void => {
      clearTimeout(term.timer)
      term.timer = undefined
      if (!term.buffer) return
      term.undrawn += term.buffer.length
      this.emit({ kind: 'term-data', id, data: term.buffer })
      term.buffer = ''
      if (term.undrawn > PAUSE_ABOVE && !term.paused) {
        term.paused = true
        pty.pause()
      }
    }
    pty.onData((d) => {
      term.buffer += d
      term.timer ??= setTimeout(flush, 12)
    })
    pty.onExit(({ signal }) => {
      flush()
      this.terms.delete(id)
      this.emit({ kind: 'term-exit', id, wasKilled: signal === SIGKILL })
    })
  }

  drawn(id: string, chars: number): void {
    const t = this.terms.get(id)
    if (!t) return
    t.undrawn -= chars
    if (t.paused && t.undrawn < RESUME_BELOW) {
      t.paused = false
      t.pty.resume()
    }
  }

  write = (id: string, data: string): void => this.terms.get(id)?.pty.write(data)
  resize = (id: string, cols: number, rows: number): void => this.terms.get(id)?.pty.resize(cols, rows)

  /** What the terminal is running, if it isn't just sitting at the prompt. */
  busyWith(id: string): string | undefined {
    const t = this.terms.get(id)
    const name = t && basename(t.pty.process)
    return name && name !== t.shell ? name : undefined
  }
  anyBusy = (): boolean => [...this.terms.keys()].some((id) => this.busyWith(id))

  close(id: string): void {
    this.terms.get(id)?.pty.kill()
  }
  closeAll(): void {
    for (const id of this.terms.keys()) this.close(id)
  }
}
