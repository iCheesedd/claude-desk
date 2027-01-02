import { realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell } from 'electron'
import type { Api, AppEvent, Proc } from '../shared/types'
import { Agents } from './agents'
import { createClaude } from './agents/claude'
import { createCodex, isCodexInstalled } from './agents/codex'
import { createEditor } from './editor'
import { keepLauncherIconInStyle } from './launcher'
import { canLimitMemory } from './memory'
import { PAGE_ADDRESS, Pages } from './pages'
import { processesFor } from './processes'
import { applySettings, firstWindowColour, readSettings, saveSettings } from './settings'
import { Terminals } from './terminals'

// Apps started from the desktop can miss this folder, where agents and Node are installed.
const localBin = path.join(homedir(), '.local/bin')
if (!process.env.PATH?.split(':').includes(localBin)) process.env.PATH = `${localBin}:${process.env.PATH ?? '/usr/bin:/bin'}`

let win: BrowserWindow | null = null
const emit = (e: AppEvent): void => {
  if (win && !win.isDestroyed()) win.webContents.send('event', e)
}
const agents = new Agents(emit, [createClaude, ...(isCodexInstalled() ? [createCodex] : [])])
const terminals = new Terminals(emit)
const pages = new Pages()
const editor = createEditor(emit, () => win!)

const processes = (): Promise<Record<string, Proc[]>> => processesFor(agents.processOwners())

const api: Omit<Api, 'onEvent'> = {
  ...editor.api,
  ...agents.api,
  pickFolder: async (startIn) => {
    const { filePaths } = await dialog.showOpenDialog(win!, { defaultPath: startIn, properties: ['openDirectory', 'createDirectory'] })

    // Agents save chats under the real path, so a link has to be followed to find them.
    return filePaths[0] ? realpath(filePaths[0]) : null
  },
  isFolder: (dir) => stat(dir).then((info) => info.isDirectory(), () => false),
  showFolder: async (dir) => {
    const error = await shell.openPath(dir)
    if (error) throw new Error(error)
  },
  settings: async () => readSettings(),
  saveSettings: async (settings) => saveSettings(settings),
  canLimitMemory,
  openPage: (source) => pages.open(source),
  copy: async (text) => clipboard.writeText(text),
  clipboard: async () => clipboard.readText(),
  processes,
  endProcess: async (id, pid) => {
    // Look again first: the number may have been reused by something unrelated.
    const procs = (await processes())[id] ?? []
    if (!procs.some((p) => p.pid === pid && !p.main)) return
    // Include what it started, or those would carry on alone.
    const end = new Set([pid])
    for (let size = 0; size !== end.size; ) {
      size = end.size
      for (const p of procs) if (end.has(p.parent)) end.add(p.pid)
    }
    for (const p of end) {
      try {
        process.kill(p, 'SIGTERM')
      } catch {
        // already gone
      }
    }
  },
  termOpen: async (id, cwd, cols, rows) => terminals.open(id, cwd, cols, rows),
  termWrite: async (id, data) => terminals.write(id, data),
  termDrawn: async (id, chars) => terminals.drawn(id, chars),
  termResize: async (id, cols, rows) => terminals.resize(id, cols, rows),
  termMayClose: async (ids) => {
    const running = ids.map((id) => terminals.busyWith(id)).filter((name) => name !== undefined)
    if (!running.length) return true

    const isOne = running.length === 1
    const { response } = await dialog.showMessageBox(win!, {
      type: 'question',
      message: isOne ? `${running[0]} is still running in ${ids.length === 1 ? 'this' : 'a'} terminal` : `${running.join(', ')} are still running in terminals`,
      detail: isOne ? 'Closing the terminal ends it.' : 'Closing the terminals ends them.',
      buttons: ['Keep open', isOne ? 'Close terminal' : 'Close terminals'],
      defaultId: 0,
      cancelId: 0
    })
    return response !== 0
  },
  termClose: async (id) => terminals.close(id)
}
for (const [name, fn] of Object.entries(api)) {
  ipcMain.handle(name, (_e, ...args) => (fn as (...a: unknown[]) => unknown)(...args))
}

function watchSessions(): void {
  let timer: NodeJS.Timeout | undefined
  const changed = (): void => {
    timer ??= setTimeout(() => {
      timer = undefined
      emit({ kind: 'sessions-changed' })
    }, 700)
  }
  agents.watchChats(changed)
  setInterval(changed, 15_000) // also notices terminals opening and closing
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 760,
    minHeight: 480,
    title: 'Claude Desk',
    backgroundColor: firstWindowColour(),
    webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true }
  })
  const openOutside = (url: string): void => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => {
    if (e.url === win?.webContents.getURL()) return
    e.preventDefault()
    openOutside(e.url)
  })
  win.webContents.on('will-frame-navigate', (event) => {
    // Only for the frame of a page panel. What a page has in frames of its own is part of the page.
    const isPagePanel = event.frame?.parent && !event.frame.parent.parent
    if (!isPagePanel || event.url.startsWith(PAGE_ADDRESS)) return

    event.preventDefault()
    openOutside(event.url)
  })
  win.on('close', (e) => {
    const unsaved = editor.unsaved()
    const busy = agents.busy()
    const reasons = [
      unsaved.length > 0 && `Unsaved changes will be lost: ${unsaved.join(', ')}.`,
      busy.length > 0 && `${busy.join(' and ')} ${busy.length === 1 ? 'is' : 'are'} still working. Its reply and background tasks will stop. The conversation so far is saved, and you can resume it later.`,
      terminals.anyBusy() && 'A terminal is still running something, which will end.'
    ].filter((r) => r !== false)
    if (!reasons.length) return
    const choice = dialog.showMessageBoxSync(win!, {
      type: 'question',
      message: 'Quit Claude Desk?',
      detail: reasons.join('\n\n'),
      buttons: ['Go back', 'Quit'],
      defaultId: 0,
      cancelId: 0
    })
    if (choice === 0) e.preventDefault()
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(path.join(import.meta.dirname, '../renderer/index.html'))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
  void app.whenReady().then(() => {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: 'editMenu' },
        {
          // No "reload": it would drop the state of running conversations.
          label: 'View',
          submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }]
        }
      ])
    )
    applySettings(readSettings())
    void canLimitMemory() // so that the first message doesn't wait for it
    keepLauncherIconInStyle()
    pages.serve()
    createWindow()
    win!.setMenuBarVisibility(false)
    watchSessions()
  })
  app.on('window-all-closed', () => app.quit())
  let cleanedUp = false
  app.on('will-quit', (e) => {
    if (cleanedUp) return
    e.preventDefault()
    const agentsClosed = agents.close()
    terminals.closeAll()
    pages.close()
    editor.close()
    void agentsClosed.finally(() => {
      cleanedUp = true
      app.quit()
    })
  })
}
