import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdir, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { net, protocol } from 'electron'
import type { PageSource } from '../shared/types'
import { canLimitMemory } from './memory'
import { readSettings } from './settings'
import { runShell, type ShellRun } from './shell'

// Serves HTML pages to the page panels. A page opened straight from the disk couldn't load its own styles and scripts,
// because the frame it is in keeps it apart from everything else. So pages get an address of their own, `page://files/…`.

/** What the addresses of pages start with. */
export const PAGE_ADDRESS = 'page:'

const TIME_LIMIT_MS = 60_000

/** The most of a command's output to show when it fails. The end says what went wrong. */
const LONGEST_MESSAGE = 2_000

// Electron only accepts this before the app is ready.
protocol.registerSchemesAsPrivileged([{ scheme: 'page', privileges: { standard: true, secure: true } }])

/** Returns the address of the file at `filePath`. The time in it makes the page load again. */
const addressOf = (filePath: string): string => `${PAGE_ADDRESS}//files${filePath.split('/').map(encodeURIComponent).join('/')}?${Date.now()}`

/** Opens pages, makes them with the user's commands, and serves their files. */
export class Pages {
  /** The folders of the pages opened so far. Nothing outside them is served. */
  private folders = new Set<string>()
  /** Pages being made, so that two panels showing the same one don't get in each other's way. */
  private making = new Map<string, Promise<string>>()
  private running = new Set<ShellRun>()
  /** Holds the pages that commands made. */
  private madePages?: string

  /** Starts answering to the addresses of pages. The app must be ready. */
  serve(): void {
    protocol.handle('page', async ({ url }) => {
      try {
        // Follows links on the disk, so that they don't lead out of the folder either.
        const file = await realpath(decodeURIComponent(new URL(url).pathname))
        if (![...this.folders].some((folder) => file.startsWith(folder))) return new Response(null, { status: 403 })

        const { body, headers } = await net.fetch(pathToFileURL(file).href)
        return new Response(body, { headers: { 'content-type': headers.get('content-type') ?? '', 'cache-control': 'no-store' } })
      } catch {
        return new Response(null, { status: 404 })
      }
    })
  }

  /** Returns the address at which the page from `source` can be loaded, after making it if a command does that. */
  async open(source: PageSource): Promise<string> {
    const file = 'file' in source ? source.file : await this.make(source.command, source.folder)
    const isFile = await stat(file).then((info) => info.isFile(), () => false)
    if (!isFile) throw new Error(`${path.basename(file)} doesn’t exist any more.`)

    const realFile = await realpath(file)
    this.folders.add(path.join(path.dirname(realFile), '/'))

    return addressOf(realFile)
  }

  /** Returns the file that the user's command `name` makes for `folder`. */
  private make(name: string, folder: string): Promise<string> {
    const key = createHash('sha256').update(`${name}\n${folder}`).digest('hex')
    const made = this.making.get(key) ?? this.runCommand(name, folder, key).finally(() => this.making.delete(key))
    this.making.set(key, made)

    return made
  }

  /** Runs the user's command `name` in `folder`, and returns the file it wrote. `key` names the place for it. */
  private async runCommand(name: string, folder: string, key: string): Promise<string> {
    const command = readSettings().pageCommands.find((one) => one.name === name)?.command
    if (!command) throw new Error(`There is no command called “${name}” in Settings any more.`)
    if (!(await stat(folder).then((info) => info.isDirectory(), () => false))) throw new Error(`The folder ${folder} no longer exists.`)

    this.madePages ??= mkdtempSync(path.join(tmpdir(), 'claude-desk-pages-'))
    const page = path.join(this.madePages, key, 'page.html')
    await mkdir(path.dirname(page), { recursive: true })
    await rm(page, { force: true }) // or an old page would pass for a new one
    await canLimitMemory()

    const run = runShell(command, folder, () => {}, { PAGE: page })
    this.running.add(run)
    let isLate = false
    const timer = setTimeout(() => {
      isLate = true
      run.stop()
    }, TIME_LIMIT_MS)
    const { output, note } = await run.done.finally(() => {
      clearTimeout(timer)
      this.running.delete(run)
    })

    if (isLate) throw new Error(`“${name}” took more than ${TIME_LIMIT_MS / 1000} seconds, so it was stopped.`)
    if (note) throw new Error(`${output.slice(-LONGEST_MESSAGE)}\n\n${note}`.trim())
    if (!(await stat(page).catch(() => undefined))) throw new Error(`“${name}” finished, but wrote no page to $PAGE.\n\n${output.slice(-LONGEST_MESSAGE)}`.trim())

    return page
  }

  /** Stops commands that are still running, and removes the pages they made. */
  close(): void {
    this.running.forEach((run) => run.stop())
    if (this.madePages) rmSync(this.madePages, { recursive: true, force: true })
  }
}
