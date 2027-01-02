import type { AgentFeature, AgentInfo, AppEvent, Capabilities, ChatRow, Msg, PermissionReply, SendRequest } from '../../shared/types'
import type { ProcessOwner } from '../processes'

/**
 * What the app needs from an AI agent.
 *
 * An agent translates between its own program and the common types in `shared/types.ts`. It reports what happens in its
 * chats as `AppEvent`s, through the function it is given when it's created. Chats are known by an id that no other
 * agent uses, such as a random UUID.
 *
 * The window makes the id of a new chat. An agent that makes its own reports it with a `chat-id` event, before anything
 * else about that chat.
 *
 * Only the first part is needed. The window doesn't offer what an agent leaves out of `OptionalFeatures`.
 */
export interface Agent extends Partial<OptionalFeatures> {
  /** Its features aren't listed here, because they follow from the functions it has. */
  info: Omit<AgentInfo, 'features'>

  /** Returns every saved chat. */
  listChats(): Promise<ChatRow[]>
  transcript(chat: string): Promise<Msg[]>
  /** Sends a message, or runs a command, in a new or existing chat. The reply comes as events. */
  send(request: SendRequest): Promise<void>
  /** Ends the current reply, but not background work. */
  interrupt(chat: string): Promise<void>
  /** Whether quitting now would cut something short. */
  isBusy(): boolean
  /** Ends everything the agent is running, because the app quits. */
  close(): Promise<void>

  /** Calls `changed` whenever `listChats` may have something new. Without it, the app looks every 15 seconds. */
  watchChats?(changed: () => void): void
  /** Finds the processes of its chats, for the activity panel. */
  processes?: ProcessOwner
}

/** What the window offers only for agents that have it. */
export interface OptionalFeatures extends Record<AgentFeature, unknown> {
  rename(chat: string, title: string): Promise<void>
  archive(chat: string, archived: boolean): Promise<void>
  /** Moves a chat to `folder`, and returns the folder it now runs in, with links resolved. */
  moveChat(chat: string, folder: string): Promise<string>
  /** Returns the command that continues a chat in a terminal, when run in the chat's folder. */
  resumeCommand(chat: string): string
  /** Returns a file before and after one edit that the agent made. Needed for steps marked with `hasDetails`. */
  editDetails(chat: string, toolUse: string): Promise<{ before: string; after: string }>

  /** Returns the models and commands to choose from. */
  capabilities(): Promise<Capabilities>
  /** Changes the mode of a chat in use. A message always carries the mode, so this is only for a change in between. */
  setMode(chat: string, mode: string): Promise<void>
  /** Changes the model of a chat in use. A message always carries the model too. */
  setModel(chat: string, model: string): Promise<void>
  /** Answers an `ask` event. Needed by an agent that asks. */
  reply(request: string, reply: PermissionReply): void

  /** Stops one of the tasks that the agent reports in its activity. */
  stopTask(chat: string, task: string): Promise<void>
  /** Returns the end of what a background command has printed so far. Needed for tasks marked with `hasOutput`. */
  taskOutput(chat: string, task: string): Promise<string>
}

/** Makes an agent. It calls `emit` with what happens in its chats. */
export type CreateAgent = (emit: (event: AppEvent) => void) => Agent
