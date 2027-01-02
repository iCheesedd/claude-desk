import { watch } from 'node:fs'
import { homedir } from 'node:os'
import { archiveSession, renameSession, unarchiveSession } from '@anthropic-ai/claude-agent-sdk'
import type { AppEvent } from '../../../shared/types'
import { processesFor } from '../../processes'
import type { Agent } from '../agent'
import { ownClaudes, wasLeftBehind, withoutWrapper } from './processes'
import { loadCapabilities, Runner } from './runner'
import { editDetails, openSessions, projectsDir, sessionRows, transcript } from './sessions'

/** When started from inside a Claude Code session, don't let our sessions think they're its children. */
function forgetParentSession(): void {
  for (const name of Object.keys(process.env)) {
    if (/^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|AI_AGENT|CLAUDE_CODE_(CHILD_.*|SESSION_.*|MESSAGING_.*|STARTER_.*|ENTRYPOINT|EXECPATH))$/.test(name)) {
      delete process.env[name]
    }
  }
}

/** Ends this app's Claude Code processes and what they started. Anything deliberately detached is left alone. */
async function closeClaudes(runner: Runner): Promise<void> {
  // Closing Claude Code leaves its background commands running, so find those first.
  const processRoots = (): Promise<Map<string, number>> => ownClaudes(runner.liveIds())
  const processes = await processesFor([{ processRoots, wasLeftBehind, readableCommand: withoutWrapper }]).catch(() => ({}))
  runner.closeAll()

  for (const { pid, main, detached } of Object.values(processes).flat()) {
    if (main || detached) continue
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // already gone
    }
  }
}

/** Claude, through Claude Code and Anthropic's Agent SDK. Uses the chats, login and settings in `~/.claude`. */
export function createClaude(emit: (event: AppEvent) => void): Agent {
  forgetParentSession()
  const runner = new Runner(emit)

  return {
    info: {
      id: 'claude',
      name: 'Claude',
      program: 'Claude Code',
      modes: [
        { value: 'default', label: 'Ask before acting' },
        { value: 'acceptEdits', label: 'Accept edits' },
        { value: 'plan', label: 'Plan only' },
        { value: 'auto', label: 'Auto' }
      ],
      // Claude scales larger images down to this size itself. 5 MB of base64 is the strictest limit among the services that run it.
      images: { most: 10, longestSide: 2576, mostBytes: 3.75 * 1024 * 1024 }
    },

    listChats: () => sessionRows(runner.owns),
    watchChats: (changed) => {
      try {
        watch(projectsDir, { recursive: true }, changed).on('error', () => {})
      } catch {
        // no conversations yet; the app also looks at regular times
      }
    },
    transcript,
    rename: (id, title) => renameSession(id, title),
    archive: (id, archived) => (archived ? archiveSession(id) : unarchiveSession(id)),
    moveChat: (id, folder) => runner.move(id, folder),
    resumeCommand: (id) => `claude --resume ${id}`,
    editDetails,

    capabilities: () => loadCapabilities(homedir()),
    send: (request) => runner.send(request),
    interrupt: (id) => runner.interrupt(id),
    setMode: (id, mode) => runner.setMode(id, mode),
    setModel: (id, model) => runner.setModel(id, model),
    reply: (request, reply) => runner.reply(request, reply),
    stopTask: (id, task) => runner.stopTask(id, task),
    taskOutput: (id, task) => runner.taskOutput(id, task),

    processes: {
      processRoots: async () => new Map([...(await openSessions()), ...(await ownClaudes(runner.liveIds()))]),
      wasLeftBehind,
      readableCommand: withoutWrapper
    },
    isBusy: runner.anyRunning,
    close: () => closeClaudes(runner)
  }
}
