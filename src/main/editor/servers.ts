import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { EditorEvent, ServerStart } from '../../shared/editor'
import { servers, type LanguageServer } from './languages'

function projectRoot(file: string, server: LanguageServer): string | undefined {
  for (const name of server.projectFiles) {
    for (let d = path.dirname(file); d !== path.dirname(d); d = path.dirname(d)) {
      if (existsSync(path.join(d, name))) return d
    }
  }
  return undefined
}

type RunningServer = Exclude<ServerStart, { missing: string }>

/** Runs language servers, one per project, and passes messages between them and the editor. */
export class LanguageServers {
  private running = new Map<string, { child: ChildProcess; start: RunningServer }>()
  constructor(private emit: (e: EditorEvent) => void) {}

  startFor(language: string, file: string): ServerStart | null {
    const server = servers.find((s) => s.languages.includes(language))
    if (!server) return null
    // Loose files share the server that already covers their folder.
    const root = projectRoot(file, server) ?? this.rootsOf(server).find((r) => file.startsWith(`${r}/`)) ?? path.dirname(file)
    const id = `${server.name}:${root}`
    const existing = this.running.get(id)
    if (existing) return existing.start
    const command = server.command()
    if (!command) return { missing: server.installHint }

    const child = spawn(command.file, command.args, { cwd: root, env: { ...process.env, ...command.env }, stdio: ['pipe', 'pipe', 'ignore'] })
    const start = { id, name: server.name, root, settings: server.settings?.(root) ?? {} }
    this.running.set(id, { child, start })
    const ended = (): void => {
      if (this.running.get(id)?.child !== child) return
      this.running.delete(id)
      this.emit({ kind: 'lsp-exit', id })
    }
    child.on('error', ended)
    child.on('exit', ended)
    child.stdin!.on('error', () => {}) // reported by exit

    let buffer = Buffer.alloc(0)
    child.stdout!.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        const headerEnd = buffer.indexOf('\r\n\r\n')
        if (headerEnd < 0) return
        const length = Number(/content-length: *(\d+)/i.exec(buffer.toString('latin1', 0, headerEnd))?.[1])
        const end = headerEnd + 4 + length
        if (!(buffer.length >= end)) return
        this.emit({ kind: 'lsp-message', id, message: buffer.toString('utf8', headerEnd + 4, end) })
        buffer = buffer.subarray(end)
      }
    })
    return start
  }

  private rootsOf(server: LanguageServer): string[] {
    return [...this.running.values()].filter((r) => r.start.name === server.name).map((r) => r.start.root)
  }

  send(id: string, message: string): void {
    this.running.get(id)?.child.stdin!.write(`Content-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`)
  }

  stopAll(): void {
    for (const { child } of this.running.values()) child.kill()
  }
}
