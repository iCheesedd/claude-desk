import { contextBridge, ipcRenderer } from 'electron'
import type { Api, AppEvent } from '../shared/types'

const methods = [
  'listSessions', 'transcript', 'fork', 'rename', 'archive', 'pickFolder', 'subfolders', 'showFolder', 'capabilities',
  'send', 'interrupt', 'setMode', 'setModel', 'reply', 'copy', 'clipboard',
  'stopTask', 'taskOutput', 'processes', 'endProcess',
  'termOpen', 'termWrite', 'termDrawn', 'termResize', 'termClose'
] as const satisfies readonly (keyof Api)[]

contextBridge.exposeInMainWorld('api', {
  ...Object.fromEntries(methods.map((m) => [m, (...args: unknown[]) => ipcRenderer.invoke(m, ...args)])),
  onEvent: (fn: (e: AppEvent) => void) => {
    const listener = (_: unknown, e: AppEvent): void => fn(e)
    ipcRenderer.on('event', listener)
    return () => ipcRenderer.off('event', listener)
  }
})
