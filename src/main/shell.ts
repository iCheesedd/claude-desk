import { spawn } from 'node:child_process'
import { stripVTControlCharacters } from 'node:util'
import { MemoryGroup } from './memory'

const HEAD = 10_000
const TAIL = 20_000
const clip = (s: string, limit: number): string =>
  s.length > limit ? `${s.slice(0, HEAD)}\n… output cut …\n${s.slice(-TAIL)}` : s

// An interactive bash without a terminal complains about it before running anything.
const NOISE = /^bash: (cannot set terminal process group|no job control in this shell|\[\d+: \d+ \(\d+\)\] tcsetattr).*\n?/gm
const clean = (s: string): string => stripVTControlCharacters(s).replace(NOISE, '')

export interface ShellRun {
  done: Promise<{ output: string; note: string }>
  stop(): void
}

/** Run a command in the user's own shell, with their aliases and PATH, and `variables` besides. It gets the same memory limit as a chat. */
export function runShell(command: string, cwd: string, onOutput: (soFar: string) => void, variables: Record<string, string> = {}): ShellRun {
  let lackOfMemory = ''
  const group = new MemoryGroup({ onStopped: (reason) => (lackOfMemory = reason) })
  const child = spawn(...group.wrap(process.env.SHELL || '/bin/bash', ['-ic', command]), {
    cwd,
    detached: true, // its own process group, so stopping it also stops what it started
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PAGER: 'cat', GIT_PAGER: 'cat', TERM: 'dumb', ...variables }
  })
  group.watch(child)
  let output = ''
  let timer: NodeJS.Timeout | undefined
  let stopped = false
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8')
    stream.on('data', (d: string) => {
      output = clip(output + d, 200_000)
      timer ??= setTimeout(() => {
        timer = undefined
        onOutput(clean(output).slice(-TAIL))
      }, 100)
    })
  }
  const kill = (signal: NodeJS.Signals): void => {
    try {
      process.kill(-child.pid!, signal)
    } catch {
      // already gone
    }
  }
  return {
    stop: () => {
      stopped = true
      kill('SIGTERM')
      setTimeout(() => child.exitCode === null && child.signalCode === null && kill('SIGKILL'), 1500)
    },
    done: new Promise((resolve, reject) => {
      child.on('error', reject)
      // Not 'close': that would wait for anything left running in the background with "&".
      child.on('exit', (code, signal) =>
        setTimeout(() => {
          clearTimeout(timer)
          child.stdout.destroy()
          child.stderr.destroy()
          const reason = group.whyItEnded()
          if (reason) lackOfMemory ||= `Stopped, because ${reason}.`
          resolve({
            output: clip(clean(output).trimEnd(), HEAD + TAIL),
            note: stopped ? 'Stopped by the user' : lackOfMemory ? lackOfMemory : signal ? `Ended by ${signal}` : code ? `Exit code ${code}` : ''
          })
        }, 100)
      )
    })
  }
}
