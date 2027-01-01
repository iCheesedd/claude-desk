import { createHash } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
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

/** How much of a file that is too big is read to tell whether it is text. */
const SAMPLE_SIZE = 8_000

/** Characters that text files don't contain, which leaves out tabs, line ends and the like. */
const isControlCode = (byte: number): boolean => byte < 7 || (byte > 13 && byte < 27)

/** Returns the text in `bytes`. Otherwise, throws an error that says what is wrong with the file called `name`. */
function decode(bytes: Uint8Array, name: string, isWhole = true): string {
  const isUtf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)
  const notText = new Error(`${name} isn't a text file, and Claude Desk can only open text.`)
  if (bytes.includes(0) && !isUtf16) throw notText

  try {
    // A sample can end in the middle of a character, which is fine.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes, { stream: !isWhole })
  } catch {
    if (!isUtf16 && bytes.some(isControlCode)) throw notText
    throw new Error(`${name} is saved in another text encoding than UTF-8, so editing it here could damage it.`)
  }
}

/** Returns the first part of `file`. */
async function readSample(file: string): Promise<Uint8Array> {
  const handle = await open(file)
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(SAMPLE_SIZE), 0, SAMPLE_SIZE, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

export async function read(file: string): Promise<FileContent> {
  const info = await stat(file)
  const name = path.basename(file)
  if (!info.isFile()) throw new Error(`${name} is not a file.`)
  if (info.size > MAX_SIZE) {
    decode(await readSample(file), name, false) // so that a big video is called unsupported, and not too big
    throw new Error(`${name} is too big to edit here. It has ${Math.round(info.size / 1e6)} MB, and the most is ${MAX_SIZE / 1e6} MB.`)
  }
  const bytes = await readFile(file)
  const version = createHash('sha1').update(bytes).digest('hex')

  return { text: decode(bytes, name), version }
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
