import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { request } from 'node:http'
import type { Socket } from 'node:net'
import { createInterface } from 'node:readline'
import type { MemoryGroup } from '../../memory'

/** What to do with what arrives over a connection. */
export interface ConnectionListener {
  received(message: string): void
  /** Called once, when nothing more can arrive. `details` is what Codex said about it, if anything. */
  ended(details: string): void
}

/** A way to exchange messages with Codex. */
export interface Connection {
  /** The process that was started for it, if any. */
  pid?: number
  send(message: string): void
  close(): Promise<void>
}

const CLOSING_TIME_MS = 3_000
const LONGEST_ERROR = 1_000

/** Starts a Codex process of our own, in `group` if its memory is limited. It takes one message per line. */
export function startProcess(listener: ConnectionListener, group?: MemoryGroup): Connection {
  const [command, args] = group?.wrap('codex', ['app-server']) ?? ['codex', ['app-server']]
  const codex = spawn(command, args, { stdio: 'pipe' })
  group?.watch(codex)
  let errorOutput = ''
  codex.stderr.setEncoding('utf8').on('data', (text: string) => {
    errorOutput = (errorOutput + text).slice(-LONGEST_ERROR)
  })
  codex.stdin.on('error', () => {}) // it ended, which is handled below
  createInterface({ input: codex.stdout }).on('line', (line) => listener.received(line))

  let hasEnded = false
  const ended = new Promise<void>((resolve) => {
    const end = (details: string): void => {
      if (!hasEnded) listener.ended(details)
      hasEnded = true
      resolve()
    }
    codex.on('error', (error) => end(error.message))
    codex.on('exit', () => end(errorOutput.trim()))
  })

  return {
    pid: codex.pid,
    send: (message) => {
      if (codex.stdin.writable) codex.stdin.write(`${message}\n`)
    },
    close: async () => {
      if (hasEnded) return

      codex.stdin.end()
      const timer = setTimeout(() => codex.kill('SIGKILL'), CLOSING_TIME_MS)
      await ended
      clearTimeout(timer)
    }
  }
}

// The background program uses WebSockets over a socket file, which Node's own WebSocket can't open.
// This is the part of that protocol (RFC 6455) that is needed for exchanging text.

const TEXT = 1
const CLOSE = 8
const PING = 9
const PONG = 10
const LAST_PART = 0x80
const KIND_BITS = 0x0f
const MASKED = 0x80
const SHORT_LENGTH = 125
const TWO_BYTES = 126
const EIGHT_BYTES = 127
const LENGTH_BITS = 0x7f

/** Returns `data` as one WebSocket frame. Everything sent to a server has to be scrambled with a random mask. */
function frame(kind: number, data: Buffer): Buffer {
  const header = data.length <= SHORT_LENGTH ? Buffer.alloc(2) : data.length < 65_536 ? Buffer.alloc(4) : Buffer.alloc(10)
  header[0] = LAST_PART | kind
  if (header.length === 2) header[1] = MASKED | data.length
  if (header.length === 4) {
    header[1] = MASKED | TWO_BYTES
    header.writeUInt16BE(data.length, 2)
  }
  if (header.length === 10) {
    header[1] = MASKED | EIGHT_BYTES
    header.writeBigUInt64BE(BigInt(data.length), 2)
  }
  const mask = randomBytes(4)

  return Buffer.concat([header, mask, data.map((byte, index) => byte ^ mask[index % 4])])
}

/** Splits what arrives into frames, and passes on each with its kind and whether it ends a message. */
function frameReader(onFrame: (kind: number, isLast: boolean, data: Buffer) => void): (chunk: Buffer) => void {
  let waiting: Buffer[] = []
  let size = 0
  let needed = 2

  return (chunk) => {
    waiting.push(chunk)
    size += chunk.length

    while (size >= needed) {
      const bytes = waiting.length === 1 ? waiting[0] : Buffer.concat(waiting)
      waiting = [bytes]

      const shortLength = bytes[1] & LENGTH_BITS
      const start = shortLength === TWO_BYTES ? 4 : shortLength === EIGHT_BYTES ? 10 : 2
      if (size < start) {
        needed = start
        return
      }

      const length = start === 2 ? shortLength : start === 4 ? bytes.readUInt16BE(2) : Number(bytes.readBigUInt64BE(2))
      needed = start + length
      if (size < needed) return

      onFrame(bytes[0] & KIND_BITS, (bytes[0] & LAST_PART) !== 0, bytes.subarray(start, needed))
      waiting = [bytes.subarray(needed)]
      size -= needed
      needed = 2
    }
  }
}

/** Asks the program behind the socket file `socketPath` for a WebSocket. */
function openSocket(socketPath: string): Promise<{ socket: Socket; first: Buffer }> {
  return new Promise((resolve, reject) => {
    const headers = { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': randomBytes(16).toString('base64') }

    request({ socketPath, path: '/', headers })
      .on('upgrade', (_, socket, first) => resolve({ socket: socket as Socket, first }))
      .on('response', (response) => reject(new Error(`Codex refused the connection (${response.statusCode}).`)))
      .on('error', reject)
      .end()
  })
}

/** Joins the Codex that is running in the background, by its socket file. Closing leaves that program running. */
export async function joinBackground(socketPath: string, listener: ConnectionListener): Promise<Connection> {
  const { socket, first } = await openSocket(socketPath)
  let parts: Buffer[] = []

  const read = frameReader((kind, isLast, data) => {
    if (kind === PING) return void socket.write(frame(PONG, data))
    if (kind === CLOSE) return void socket.end()
    if (kind === PONG) return

    parts.push(data)
    if (!isLast) return
    listener.received(Buffer.concat(parts).toString('utf8'))
    parts = []
  })

  const ended = new Promise<void>((resolve) => {
    socket.on('close', () => {
      listener.ended('')
      resolve()
    })
  })
  socket.on('error', () => {}) // it closes after this
  read(first)
  socket.on('data', read)

  return {
    send: (message) => {
      if (socket.writable) socket.write(frame(TEXT, Buffer.from(message)))
    },
    close: async () => {
      if (socket.writable) socket.end(frame(CLOSE, Buffer.alloc(0)))
      const timer = setTimeout(() => socket.destroy(), CLOSING_TIME_MS)
      await ended
      clearTimeout(timer)
    }
  }
}
