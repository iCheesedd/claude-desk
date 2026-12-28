import type { AgentInfo } from '../../../shared/types'

/** What Codex may do by itself. Its sandbox enforces this on the computer. */
interface Limits {
  approvalPolicy: 'untrusted' | 'on-request' | 'never'
  sandbox: 'workspace-write' | 'read-only'
}

/** The modes to choose from. New chats start with the first. */
export const MODES: AgentInfo['modes'] = [
  { value: 'ask', label: 'Ask before acting' },
  { value: 'folder', label: 'Work in this folder' },
  { value: 'read-only', label: 'Read only' }
]

const LIMITS: Record<string, Limits> = {
  ask: { approvalPolicy: 'untrusted', sandbox: 'workspace-write' },
  folder: { approvalPolicy: 'on-request', sandbox: 'workspace-write' },
  'read-only': { approvalPolicy: 'never', sandbox: 'read-only' }
}

/** Questions always go to the user, even if their Codex settings choose an automatic reviewer. */
const REVIEWER = { approvalsReviewer: 'user' }

/** Returns the settings of `mode` for opening a chat. */
export const limitsForChat = (mode: string): object => ({ ...(LIMITS[mode] ?? LIMITS.ask), ...REVIEWER })

/** Returns the settings of `mode` for one prompt, which Codex wants in another form. */
export function limitsForPrompt(mode: string): object {
  const { approvalPolicy, sandbox } = LIMITS[mode] ?? LIMITS.ask
  const sandboxPolicy =
    sandbox === 'read-only'
      ? { type: 'readOnly', networkAccess: false }
      : { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }

  return { approvalPolicy, sandboxPolicy, ...REVIEWER }
}
