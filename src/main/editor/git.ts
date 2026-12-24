import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import type { GitMark } from '../../shared/editor'

/** Runs git without letting a repository's own settings start programs, and without blocking other git commands. */
export function git(cwd: string, args: string[], okCodes: number[] = []): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(
      'git',
      ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args],
      { cwd, maxBuffer: 50_000_000, timeout: 15_000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } },
      (error, stdout) => (error && !okCodes.includes(error.code as number) ? reject(error) : resolve(stdout))
    )
  )
}

export function repoRoot(dir: string): string | undefined {
  for (let d = dir; ; d = path.dirname(d)) {
    if (existsSync(path.join(d, '.git'))) return d
    if (d === path.dirname(d)) return undefined
  }
}

// Every folder in the tree asks at once, so share one answer between them.
const recent = new Map<string, { at: number; marks: Promise<Map<string, GitMark>> }>()

async function readMarks(root: string): Promise<Map<string, GitMark>> {
  const marks = new Map<string, GitMark>()
  const parts = (await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])).split('\0')
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i].slice(0, 2)
    if (!code) continue
    marks.set(path.join(root, parts[i].slice(3)), code === '??' || code[0] === 'A' ? 'new' : 'changed')
    if (code[0] === 'R' || code[0] === 'C') i++ // followed by the old name
  }
  for (const file of [...marks.keys()]) {
    for (let d = path.dirname(file); d.length > root.length; d = path.dirname(d)) marks.set(d, marks.get(d) ?? 'changed')
  }
  return marks
}

export async function gitMarks(dir: string): Promise<Map<string, GitMark> | undefined> {
  const root = repoRoot(dir)
  if (!root) return undefined
  let entry = recent.get(root)
  if (!entry || Date.now() - entry.at > 800) {
    entry = { at: Date.now(), marks: readMarks(root).catch(() => new Map()) }
    recent.set(root, entry)
  }
  return entry.marks
}

export async function gitChanges(dir: string): Promise<string[]> {
  const root = repoRoot(dir)
  if (!root) return []
  const marks = await readMarks(root)
  // Leave out folders (which have something below them) and deleted files.
  return [...marks.keys()].filter((f) => (f.startsWith(`${dir}/`) || dir === root) && existsSync(f) && ![...marks.keys()].some((o) => o.startsWith(`${f}/`))).sort()
}

export async function gitHead(file: string): Promise<string | null> {
  const real = await realpath(file).catch(() => file)
  const dir = path.dirname(real)
  if (!repoRoot(dir)) return null
  return git(dir, ['show', `HEAD:./${path.basename(real)}`]).catch(() => '') // not in the last commit
}
