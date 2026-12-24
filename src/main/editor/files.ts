import { createHash } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { Entry, FileContent } from '../../shared/editor'
import { gitMarks } from './git'

const MAX_SIZE = 5_000_000
const isMissing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'ENOENT'

export async function listFolder(dir: string, hidden: boolean): Promise<Entry[]> {
  const [entries, marks] = await Promise.all([
    readdir(dir, { withFileTypes: true }).catch(() => []), // deleted or unreadable
    gitMarks(dir)
  ])
  return entries
    .filter((e) => {
      if (e.isDirectory()) return (hidden || !e.name.startsWith('.')) && e.name !== 'node_modules' && e.name !== '__pycache__'
      // Settings files like .gitignore are useful in projects, but swamp the home folder.
      return (e.isFile() || e.isSymbolicLink()) && (hidden || !(dir === homedir() && e.name.startsWith('.')))
    })
    .map((e) => {
      const p = path.join(dir, e.name)
      return { path: p, folder: e.isDirectory(), mark: marks?.get(p) }
    })
    .sort((a, b) => Number(b.folder) - Number(a.folder) || a.path.localeCompare(b.path, undefined, { numeric: true }))
}

export async function read(file: string): Promise<FileContent> {
  const info = await stat(file)
  const name = path.basename(file)
  if (!info.isFile()) throw new Error(`${name} is not a file.`)
  if (info.size > MAX_SIZE) throw new Error(`${name} is too big to edit here (${Math.round(info.size / 1e6)} MB).`)
  const bytes = await readFile(file)
  const version = createHash('sha1').update(bytes).digest('hex')
  try {
    if (bytes.includes(0)) throw new Error('binary')
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), version }
  } catch {
    throw new Error(`${name} isn't a text file in UTF-8, so editing it here could damage it.`)
  }
}

export async function write(file: string, text: string, base: string | null): Promise<{ version: string } | { conflict: FileContent | null }> {
  const now = await read(file).catch((e) => {
    if (isMissing(e)) return null
    throw e
  })
  if ((now?.version ?? null) !== base) return { conflict: now }
  await writeFile(file, text) // in place, which keeps permissions and links
  return { version: createHash('sha1').update(text).digest('hex') }
}

export const createFile = (file: string): Promise<void> => writeFile(file, '', { flag: 'wx' })
export const createFolder = async (dir: string): Promise<void> => void (await mkdir(dir))

export async function renamePath(from: string, to: string): Promise<void> {
  if (await stat(to).then(() => true, () => false)) throw new Error(`${path.basename(to)} already exists.`)
  await rename(from, to)
}

/**
 * Watches folders rather than files: many programs save by replacing the file,
 * which would silently end a watch on the file itself.
 */
export class FileWatcher {
  private folders = new Map<string, FSWatcher>()
  private files = new Set<string>()
  private timers = new Map<string, NodeJS.Timeout>()
  constructor(private changed: (file: string) => void) {}

  set(files: string[]): void {
    this.files = new Set(files)
    const wanted = new Set(files.map((f) => path.dirname(f)))
    for (const [dir, w] of this.folders) {
      if (wanted.has(dir)) continue
      w.close()
      this.folders.delete(dir)
    }
    for (const dir of wanted) {
      if (this.folders.has(dir)) continue
      try {
        const w = watch(dir, (_, name) => name && this.notice(path.join(dir, name)))
        w.on('error', () => this.folders.delete(dir))
        this.folders.set(dir, w)
      } catch {
        // the folder is gone; saving will report it
      }
    }
  }

  private notice(file: string): void {
    if (!this.files.has(file)) return
    clearTimeout(this.timers.get(file))
    this.timers.set(
      file,
      setTimeout(() => {
        this.timers.delete(file)
        this.changed(file)
      }, 80)
    )
  }
}
