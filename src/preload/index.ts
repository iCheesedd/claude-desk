import { contextBridge, ipcRenderer } from 'electron'
import type { Api, AppEvent } from '../shared/types'

const methods = [
  'agents', 'listSessions', 'transcript', 'fork', 'rename', 'archive', 'moveChat', 'resumeCommand', 'pickFolder', 'isFolder', 'showFolder', 'capabilities',
  'send', 'interrupt', 'setMode', 'setModel', 'reply', 'copy', 'clipboard', 'settings', 'saveSettings', 'canLimitMemory', 'openPage',
  'stopTask', 'taskOutput', 'processes', 'endProcess',
  'termOpen', 'termWrite', 'termDrawn', 'termResize', 'termMayClose', 'termClose',
  'listFolder', 'readFile', 'writeFile', 'createFile', 'createFolder', 'renamePath', 'trash', 'watchFiles',
  'gitHead', 'gitChanges', 'editDetails', 'findFiles', 'searchText', 'askSave', 'setUnsaved', 'serverFor', 'lspSend'
] as const satisfies readonly (keyof Api)[]

contextBridge.exposeInMainWorld('api', {
  ...Object.fromEntries(methods.map((m) => [m, (...args: unknown[]) => ipcRenderer.invoke(m, ...args)])),
  onEvent: (fn: (e: AppEvent) => void) => {
    const listener = (_: unknown, e: AppEvent): void => fn(e)
    ipcRenderer.on('event', listener)
    return () => ipcRenderer.off('event', listener)
  }
})
