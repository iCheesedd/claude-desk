import type { PermissionAsk, PermissionReply } from '../../../shared/types'
import type { Item, QuestionParams } from './protocol'
import { describeChange, withoutShell } from './translate'

/** A question from Codex, in the app's own words. */
export interface Question {
  ask: Pick<PermissionAsk, 'kind' | 'toolName' | 'input' | 'title' | 'reason' | 'always'>
  /** Returns what to tell Codex once the user has answered. */
  answer(reply: PermissionReply): unknown
}

/** Returns the rule that Codex suggests for allowing a command from now on. */
function suggestedRule({ availableDecisions = [] }: QuestionParams): string[] | undefined {
  for (const decision of availableDecisions) {
    if (typeof decision === 'object' && decision.acceptWithExecpolicyAmendment) return decision.acceptWithExecpolicyAmendment.execpolicy_amendment
  }

  return undefined
}

/** Asks whether Codex may run a command, or connect to a website for one. */
function aboutCommand(params: QuestionParams): Question {
  const host = params.networkApprovalContext?.host
  const rule = host ? undefined : suggestedRule(params)

  return {
    ask: {
      kind: 'tool',
      toolName: 'Shell',
      title: host ? `Allow Codex to connect to ${host}?` : 'Allow Codex to run this command?',
      reason: params.reason ?? undefined,
      input: params.command ? { command: withoutShell(params.command) } : {},
      always: rule ? [`let Codex run commands that start with “${withoutShell(rule.join(' '))}” in every chat`] : []
    },
    answer: (reply) => {
      if (!reply.allow) return { decision: 'decline' }

      return { decision: reply.always && rule ? { acceptWithExecpolicyAmendment: { execpolicy_amendment: rule } } : 'accept' }
    }
  }
}

/** Asks whether Codex may make an edit. The question only names it; `item` says what it is. */
function aboutEdit(params: QuestionParams, item: Item | undefined): Question {
  const changes = item?.type === 'fileChange' ? item.changes : []
  const several = changes.map(({ path, diff }) => `${path}\n${diff}`).join('\n')

  return {
    ask: {
      kind: 'tool',
      toolName: 'Edit',
      title: changes.length > 1 ? `Allow Codex to change these ${changes.length} files?` : 'Allow Codex to change this file?',
      reason: params.reason ?? undefined,
      // One file gets the usual view of a change. Several are shown as text, which is how a command is drawn.
      input: changes.length === 1 ? describeChange(changes[0]).input : { command: several },
      always: ['let Codex change the same files again without asking, until this chat has been unused for a while']
    },
    answer: (reply) => ({ decision: !reply.allow ? 'decline' : reply.always ? 'acceptForSession' : 'accept' })
  }
}

/** Asks whether Codex may reach more files, or the network. */
function aboutAccess(params: QuestionParams): Question {
  return {
    ask: { kind: 'tool', toolName: 'Access', title: 'Allow Codex this extra access?', reason: params.reason ?? undefined, input: params.permissions ?? {}, always: [] },
    // Only until the end of this reply.
    answer: (reply) => ({ permissions: reply.allow ? Object.fromEntries(Object.entries(params.permissions ?? {}).filter(([, value]) => value !== null)) : {}, scope: 'turn' })
  }
}

/** Passes on questions that Codex wants an answer to. */
function aboutChoices({ questions = [] }: QuestionParams): Question {
  return {
    ask: {
      kind: 'questions',
      toolName: 'Question',
      input: { questions: questions.map(({ question, header, options }) => ({ question, header, options: options ?? [] })) },
      always: []
    },
    answer: (reply) => {
      const answers = (reply.allow && (reply.input?.answers as Record<string, string>)) || {}

      return { answers: Object.fromEntries(questions.flatMap(({ id, question }) => (answers[question] ? [[id, { answers: [answers[question]] }]] : []))) }
    }
  }
}

/** Asks whether a tool from an MCP server may go ahead. */
function aboutServer(params: QuestionParams): Question {
  return {
    ask: { kind: 'tool', toolName: params.serverName ?? 'Tool', title: params.message, input: { description: params.serverName }, always: [] },
    answer: (reply) => ({ action: reply.allow ? 'accept' : 'decline', content: reply.allow ? {} : null, _meta: null })
  }
}

/**
 * Returns a question from Codex in the app's words, or nothing if the app has no way to ask it.
 *
 * - `method`, `params`: what Codex sent
 * - `item`: the step the question is about, if it is known
 */
export function readQuestion(method: string, params: QuestionParams, item: Item | undefined): Question | undefined {
  if (method === 'item/commandExecution/requestApproval') return aboutCommand(params)
  if (method === 'item/fileChange/requestApproval') return aboutEdit(params, item)
  if (method === 'item/permissions/requestApproval') return aboutAccess(params)
  if (method === 'item/tool/requestUserInput') return aboutChoices(params)

  // A form to fill in can't be shown, only a question to say yes or no to.
  const isYesOrNo = params.requestedSchema !== undefined && Object.keys(params.requestedSchema.properties ?? {}).length === 0
  if (method === 'mcpServer/elicitation/request' && isYesOrNo) return aboutServer(params)

  return undefined
}
