import type { Api, AppEvent, SessionRow } from '../../shared/types'
import type { Agent, CreateAgent } from './agent'

/** The parts of the window's API that belong to a chat's agent. */
type AgentApi = Pick<
  Api,
  | 'agents' | 'capabilities' | 'listSessions' | 'transcript' | 'fork' | 'rename' | 'archive' | 'moveChat' | 'resumeCommand' | 'editDetails'
  | 'send' | 'interrupt' | 'setMode' | 'setModel' | 'reply' | 'stopTask' | 'taskOutput'
>

/** All agents together: joins their chats into one list, and passes each request on to the agent the chat belongs to. */
export class Agents {
  private byChat = new Map<string, Agent>()

  /** The agents to offer. New chats use the first unless the user chooses another. */
  readonly all: Agent[]

  /**
   * - `emit`: tells the window what happens in the chats
   * - `create`: makes each agent to offer
   */
  constructor(emit: (event: AppEvent) => void, create: CreateAgent[]) {
    this.all = create.map((createAgent) => {
      const agent: Agent = createAgent((event) => {
        if (event.kind === 'chat-id') this.byChat.set(event.to, agent)
        emit(event)
      })

      return agent
    })
  }

  /** Returns the agent called `id`. */
  private named(id: string): Agent {
    const agent = this.all.find((agent) => agent.info.id === id)
    if (!agent) throw new Error(`There is no agent called ${id}.`)

    return agent
  }

  /** Returns the agent of the chat `id`. The window only knows chats that were listed, forked or sent here first. */
  private of(id: string): Agent {
    const agent = this.byChat.get(id)
    if (!agent) throw new Error('This chat no longer exists.')

    return agent
  }

  /** Returns the chats of all agents. One agent that fails doesn't hide the chats of the others. */
  private async listChats(): Promise<SessionRow[]> {
    const lists = await Promise.allSettled(this.all.map((agent) => agent.listChats()))
    const failure = lists.find((list) => list.status === 'rejected')
    if (failure && lists.every((list) => list.status === 'rejected')) throw failure.reason

    return lists.flatMap((list, index) => {
      if (list.status === 'rejected') {
        console.error(`${this.all[index].info.name} could not list its chats:`, list.reason)
        return []
      }

      const agent = this.all[index]
      return list.value.map((chat) => {
        this.byChat.set(chat.id, agent)
        return { ...chat, agent: agent.info.id }
      })
    })
  }

  api: AgentApi = {
    agents: async () => this.all.map((agent) => agent.info),
    capabilities: (agent) => this.named(agent).capabilities(),
    listSessions: () => this.listChats(),
    transcript: async (id) => this.of(id).transcript(id),
    fork: async (id, upTo) => {
      const agent = this.of(id)
      const copy = await agent.fork(id, upTo)
      this.byChat.set(copy, agent)

      return copy
    },
    rename: async (id, title) => this.of(id).rename(id, title),
    archive: async (id, archived) => this.of(id).archive(id, archived),
    moveChat: async (id, folder) => this.of(id).moveChat(id, folder),
    resumeCommand: async (id) => this.of(id).resumeCommand(id),
    editDetails: async (id, toolUse) => this.of(id).editDetails(id, toolUse),
    send: async (request) => {
      const agent = this.byChat.get(request.sessionId) ?? this.named(request.agent)
      this.byChat.set(request.sessionId, agent)

      return agent.send(request)
    },
    reply: async (id, request, reply) => this.of(id).reply(request, reply),
    stopTask: async (id, task) => this.of(id).stopTask(id, task),
    taskOutput: async (id, task) => this.of(id).taskOutput(id, task),

    // A new chat has no agent until its first message, which then carries the mode and model.
    interrupt: async (id) => this.byChat.get(id)?.interrupt(id),
    setMode: async (id, mode) => this.byChat.get(id)?.setMode(id, mode),
    setModel: async (id, model) => this.byChat.get(id)?.setModel(id, model)
  }

  /** Calls `changed` whenever the list of chats may have changed. */
  watchChats(changed: () => void): void {
    for (const agent of this.all) agent.watchChats(changed)
  }

  /** Returns the names of the agents that are still working. */
  busy(): string[] {
    return this.all.filter((agent) => agent.isBusy()).map((agent) => agent.info.name)
  }

  /** Ends everything the agents are running. One that fails doesn't stop the others from closing. */
  async close(): Promise<void> {
    await Promise.allSettled(this.all.map((agent) => agent.close()))
  }
}
