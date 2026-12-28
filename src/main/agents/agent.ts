import type { AgentInfo, AppEvent, Capabilities, ChatRow, Msg, PermissionReply, SendRequest } from '../../shared/types'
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
 */
export interface Agent extends ProcessOwner {
  info: AgentInfo

  /** Returns every saved chat. */
  listChats(): Promise<ChatRow[]>
  /** Calls `changed` whenever `listChats` may have something new. */
  watchChats(changed: () => void): void
  transcript(chat: string): Promise<Msg[]>
  /** Copies a chat, up to the message `upTo` if given, and returns the id of the copy. */
  fork(chat: string, upTo?: string): Promise<string>
  rename(chat: string, title: string): Promise<void>
  archive(chat: string, archived: boolean): Promise<void>
  /** Moves a chat to `folder`, and returns the folder it now runs in, with links resolved. Not offered without `info.canMoveChats`. */
  moveChat(chat: string, folder: string): Promise<string>
  /** Returns the command that continues a chat in a terminal, when run in the chat's folder. */
  resumeCommand(chat: string): string
  /** Returns a file before and after one edit that the agent made. */
  editDetails(chat: string, toolUse: string): Promise<{ before: string; after: string }>

  /** Returns the models and commands to choose from. */
  capabilities(): Promise<Capabilities>
  /** Sends a message, or runs a command, in a new or existing chat. The reply comes as events. */
  send(request: SendRequest): Promise<void>
  /** Ends the current reply, but not background work. */
  interrupt(chat: string): Promise<void>
  setMode(chat: string, mode: string): Promise<void>
  setModel(chat: string, model: string): Promise<void>
  /** Answers an `ask` event. */
  reply(request: string, reply: PermissionReply): void

  stopTask(chat: string, task: string): Promise<void>
  /** Returns the end of what a background command has printed so far. */
  taskOutput(chat: string, task: string): Promise<string>

  /** Whether quitting now would cut something short. */
  isBusy(): boolean
  /** Ends everything the agent is running, because the app quits. */
  close(): Promise<void>
}

/** Makes an agent. It calls `emit` with what happens in its chats. */
export type CreateAgent = (emit: (event: AppEvent) => void) => Agent
