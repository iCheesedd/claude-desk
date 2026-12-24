import path from 'node:path'
import { dialog, shell, type BrowserWindow } from 'electron'
import type { EditorApi, EditorEvent } from '../../shared/editor'
import { editDetails } from '../sessions'
import { createFile, createFolder, FileWatcher, listFolder, read, renamePath, write } from './files'
import { gitChanges, gitHead } from './git'
import { findFiles, searchText } from './search'
import { LanguageServers } from './servers'

/** Everything the editor needs from the main process. */
export function createEditor(emit: (e: EditorEvent) => void, window: () => BrowserWindow) {
  const watcher = new FileWatcher((file) => emit({ kind: 'file-changed', path: file }))
  const servers = new LanguageServers(emit)
  let unsaved: string[] = []

  const api: EditorApi = {
    listFolder,
    readFile: read,
    writeFile: write,
    createFile,
    createFolder,
    renamePath,
    trash: (p) => shell.trashItem(p),
    watchFiles: async (paths) => watcher.set(paths),
    gitHead,
    gitChanges,
    editDetails,
    findFiles,
    searchText,
    askSave: async (name) => {
      const { response } = await dialog.showMessageBox(window(), {
        type: 'question',
        message: `Save your changes to ${name}?`,
        detail: "If you don't, they will be lost.",
        buttons: ['Save', "Don't save", 'Cancel'],
        defaultId: 0,
        cancelId: 2
      })
      return (['save', 'discard', 'cancel'] as const)[response]
    },
    setUnsaved: async (paths) => void (unsaved = paths),
    serverFor: async (language, file) => servers.startFor(language, file),
    lspSend: async (id, message) => servers.send(id, message)
  }
  return { api, unsaved: () => unsaved.map((p) => path.basename(p)), close: () => servers.stopAll() }
}
