import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import type { PermissionAsk } from '../../../shared/types'

const PLACES: Record<string, string> = {
  session: 'this conversation',
  localSettings: 'this project',
  projectSettings: 'this project, shared in its settings file',
  userSettings: 'all projects',
  cliArg: 'this conversation'
}

/** Says in words what allowing `update` for good would change. */
export function describeUpdate(update: PermissionUpdate): string {
  const where = PLACES[update.destination] ?? update.destination
  if ('rules' in update) {
    const rules = update.rules.map((rule) => (rule.ruleContent ? `${rule.toolName}(${rule.ruleContent})` : rule.toolName))
    return `${update.behavior} ${rules.join(', ')} in ${where}`
  }
  if ('directories' in update) return `${update.type === 'addDirectories' ? 'give' : 'remove'} access to ${update.directories.join(', ')} in ${where}`

  return `switch to ${update.mode} mode in ${where}`
}

/** Returns what kind of question it is when Claude wants to use the tool `name`. */
export function askKind(name: string): PermissionAsk['kind'] {
  if (name === 'AskUserQuestion') return 'questions'

  return name === 'ExitPlanMode' ? 'plan' : 'tool'
}
