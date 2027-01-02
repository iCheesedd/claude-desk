import { mkdirSync, watch } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { AppEvent, Capabilities } from '../../../shared/types'
import type { Agent } from '../agent'
import { CodexChat } from './chat'
import { listChats, readTurns } from './chats'
import { wholeFile } from './diff'
import { backgroundSocket, chatHolders, chatsFolder } from './folder'
import { MODES } from './modes'
import { readableCommand, wasLeftBehind } from './processes'
import { CodexServer } from './server'
import { transcriptOf } from './translate'

export { isCodexInstalled } from './server'

/** Codex doesn't say what it accepts. This is what works for Claude, which is stricter than most. */
const IMAGES = { most: 10, longestSide: 2576, mostBytes: 3.75 * 1024 * 1024 }

/** Codex, through its own `codex app-server`. Uses the chats, login and settings in `~/.codex`. */
export function createCodex(emit: (event: AppEvent) => void): Agent {
  const chats = new Map<string, CodexChat>()
  let changed = (): void => {}

  // One process reads and lists chats. It never opens one, because that would lock it.
  let reader: Promise<CodexServer> | undefined
  const read = (): Promise<CodexServer> => {
    if (reader) return reader

    const forget = (): void => {
      reader = undefined
    }
    reader = CodexServer.start({ notified: () => {}, asked: () => Promise.reject(new Error('Not supported.')), stopped: forget })
    reader.catch(forget)

    return reader
  }

  /** Returns the chat `id`, which may be new. */
  const chatFor = (id: string): CodexChat => {
    const known = chats.get(id)
    if (known) return known

    const chat = new CodexChat(
      id,
      (event) => {
        // Codex has given a new chat its own id. The first keeps working for requests that are on their way.
        if (event.kind === 'chat-id') chats.set(event.to, chat)
        emit(event)
      },
      () => changed()
    )
    chats.set(id, chat)

    return chat
  }

  /** Returns every chat in use, each once. */
  const inUse = (): CodexChat[] => [...new Set(chats.values())]

  return {
    info: { id: 'codex', name: 'Codex', program: 'Codex', modes: MODES, images: IMAGES },

    listChats: async () => listChats(await read(), (id) => chats.get(id)?.pid !== undefined),
    watchChats: (onChange) => {
      changed = onChange
      try {
        mkdirSync(chatsFolder, { recursive: true }) // Codex makes it with the first chat
        watch(chatsFolder, { recursive: true }, onChange).on('error', () => {})
      } catch {
        // the app also looks at regular times
      }
    },
    transcript: async (id) => transcriptOf(await readTurns(await read(), id)),
    rename: async (id, title) => {
      await (await read()).request('thread/name/set', { threadId: id, name: title })
      changed()
    },
    archive: async (id, archived) => {
      const chat = chats.get(id)
      if (chat?.isBusy) throw new Error('Codex is still working in this chat. Wait until it is done, or stop it, then archive it.')

      await chat?.close()
      // Only the program that has the chat open may archive it.
      const holder = (await chatHolders()).get(id)
      const joined = holder?.isBackground ? await CodexServer.start(undefined, backgroundSocket) : undefined
      try {
        await (joined ?? (await read())).request(archived ? 'thread/archive' : 'thread/unarchive', { threadId: id })
      } finally {
        await joined?.close()
      }
      changed()
    },
    resumeCommand: (id) => {
      void chats.get(id)?.release() // only one program can have the chat open
      return `codex resume ${id}`
    },
    editDetails: async (id, toolUse) => {
      const [itemId, index] = toolUse.split('#')
      const items = (await readTurns(await read(), id)).flatMap((turn) => turn.items)
      const item = items.find((item) => item.id === itemId)
      const change = item?.type === 'fileChange' ? item.changes[Number(index)] : undefined
      if (!change) throw new Error('The details of this change were not saved.')
      if (change.kind.type === 'add') return { before: '', after: change.diff }

      const file = (change.kind.type === 'update' && change.kind.move_path) || change.path
      return wholeFile(await readFile(file, 'utf8').catch(() => ''), change.diff)
    },

    capabilities: async (): Promise<Capabilities> => {
      const { data } = await (await read()).request<{ data: { model: string; displayName: string; hidden: boolean }[] }>('model/list')

      return { models: data.filter((model) => !model.hidden).map(({ model, displayName }) => ({ value: model, displayName })), commands: [] }
    },
    send: (request) => chatFor(request.sessionId).send(request),
    interrupt: async (id) => chats.get(id)?.interrupt(),
    setMode: async (id) => chats.get(id)?.noteLaterChange(),
    setModel: async (id) => chats.get(id)?.noteLaterChange(),
    reply: (request, reply) => {
      inUse().find((chat) => chat.reply(request, reply))
    },

    // Codex has no list of background work, so what it leaves running is only found here.
    processes: {
      processRoots: async () => new Map(inUse().flatMap((chat) => (chat.pid === undefined ? [] : [[chat.id, chat.pid]]))),
      wasLeftBehind,
      readableCommand
    },
    isBusy: () => inUse().some((chat) => chat.isBusy),
    close: async () => {
      const server = await reader?.catch(() => undefined)
      await Promise.all([...inUse().map((chat) => chat.close()), server?.close()])
    }
  }
}
