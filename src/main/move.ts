import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, renameSync, rmdirSync, statSync, truncateSync, utimesSync } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { getSessionInfo, query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { claudeEnded, ownClaudes } from './processes'
import { openSessions, projectsDir, sessionFiles } from './sessions'

// Claude Code keeps each conversation in a folder named after the folder it runs in: a `.jsonl` file, and sometimes
// a side folder of the same name with sub-agents and large results. Moving a conversation moves both.

/** Claude Code shortens longer names in its own way, so those are refused instead of guessed. */
const LONGEST_FOLDER_NAME = 200
const NOTE_TIMEOUT_MS = 60_000
const CLOSING_TIME_MS = 5_000

/**
 * Moves the conversation `id` to `target` and returns the folder it now runs in, with links resolved.
 *
 * If anything goes wrong, everything is put back and the error says why.
 *
 * - `closeOwn`: ends this app's own Claude Code process for the conversation, if it has one
 */
export async function moveChat(id: string, target: string, closeOwn: () => Promise<void>): Promise<string> {
  const isFolder = await stat(target).then((info) => info.isDirectory(), () => false)
  if (!isFolder) throw new Error(`The folder ${target} no longer exists.`)

  const folder = await realpath(target)
  const file = (await sessionFiles()).get(id)
  if (!file) throw new Error('This chat is not saved yet, so it can’t be moved.')

  const before = (await getSessionInfo(id))?.cwd
  if (before === folder) return folder

  await refuseIfOpenElsewhere(id)
  await closeOwn()
  await refuseIfOpenElsewhere(id) // someone may have opened it in the meantime

  const putBack = moveFiles(id, file, folder)
  try {
    await tellClaude(id, before, folder)
  } catch (error) {
    // It must have stopped writing before the file goes back.
    await claudeEnded(id, CLOSING_TIME_MS)
    putBack()

    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`The chat was put back, because Claude Code could not open it in that folder: ${reason}`)
  }

  return folder
}

/** Throws if a Claude Code that this app didn't start has the conversation `id` open. */
async function refuseIfOpenElsewhere(id: string): Promise<void> {
  const [open, own] = await Promise.all([openSessions(), ownClaudes([id])])
  const pid = open.get(id)
  if (pid && pid !== own.get(id)) throw new Error('This chat is open in another Claude Code. Close it there first, then move it.')
}

/** Returns whether the last line of `file` is finished, so that another can follow it. */
function endsWithNewline(file: string): boolean {
  const handle = openSync(file, 'r')
  try {
    const { size } = fstatSync(handle)
    const last = Buffer.alloc(1)
    readSync(handle, last, 0, 1, Math.max(0, size - 1))
    return size === 0 || last.toString() === '\n'
  } finally {
    closeSync(handle)
  }
}

/**
 * Moves the conversation's `file` and side folder to where Claude Code looks for chats of `folder`.
 *
 * Nothing here waits, so the app can't do anything else with the conversation halfway.
 * Returns a function that puts everything back.
 */
function moveFiles(id: string, file: string, folder: string): () => void {
  const name = folder.replace(/[^a-zA-Z0-9]/g, '-')
  if (name.length > LONGEST_FOLDER_NAME) throw new Error('The path of that folder is too long to move a chat to.')

  const newProject = path.join(projectsDir, name)
  const newFile = path.join(newProject, `${id}.jsonl`)
  const sideFolder = file.replace(/\.jsonl$/, '')
  const newSideFolder = path.join(newProject, id)
  if (existsSync(newFile) || existsSync(newSideFolder)) throw new Error('That folder already has a saved chat with the same id, so nothing was moved.')

  const { size, atime, mtime } = statSync(file)
  const undo: (() => void)[] = []
  const putBack = (): void => {
    for (const step of undo.splice(0).reverse()) step()
  }

  try {
    if (!existsSync(newProject)) {
      mkdirSync(newProject, { recursive: true })
      undo.push(() => {
        try {
          rmdirSync(newProject)
        } catch {
          // something else was saved there since
        }
      })
    }

    // Claude Code writes this record itself for its own /cd command, and lists the chat by it.
    undo.push(() => {
      truncateSync(file, size)
      utimesSync(file, atime, mtime)
    })
    const record = JSON.stringify({ type: 'relocated', relocatedCwd: folder, sessionId: id })
    appendFileSync(file, `${endsWithNewline(file) ? '' : '\n'}${record}\n`)

    if (existsSync(sideFolder)) {
      renameSync(sideFolder, newSideFolder)
      undo.push(() => renameSync(newSideFolder, sideFolder))
    }

    renameSync(file, newFile)
    undo.push(() => renameSync(newFile, file))
  } catch (error) {
    putBack()
    throw error
  }

  return putBack
}

/** Yields the note that tells Claude the conversation went from `before` to `after`. It is saved, not answered. */
async function* moveNote(before: string | undefined, after: string): AsyncGenerator<SDKUserMessage> {
  const origin = before ? ` It was ${before}.` : ''
  const text = `The user moved this conversation to another folder. The working directory is now ${after}.${origin} Files mentioned before may be in the old folder.`

  yield {
    type: 'user',
    message: { role: 'user', content: `<system-reminder>${text}</system-reminder>` },
    parent_tool_use_id: null,
    shouldQuery: false
  }
}

/**
 * Saves a hidden note in the conversation `id`, already moved from `before` to `after`.
 *
 * Without it Claude goes on believing it is in the old folder. It uses no tokens by itself.
 */
async function tellClaude(id: string, before: string | undefined, after: string): Promise<void> {
  const session = query({
    prompt: moveNote(before, after),
    options: { cwd: after, resume: id, systemPrompt: { type: 'preset', preset: 'claude_code' } }
  })
  const timer = setTimeout(() => session.close(), NOTE_TIMEOUT_MS)
  let saved = false

  try {
    for await (const message of session) {
      if (message.type !== 'result') continue
      if (message.is_error) throw new Error(message.subtype === 'success' ? message.result : message.errors.join('\n'))
      saved = true
    }
  } finally {
    clearTimeout(timer)
    session.close()
  }

  if (!saved) throw new Error('it closed without an answer.')
}
