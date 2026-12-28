import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { toolSummary } from '../../../shared/tools'
import type { Activity, Block, Task } from '../../../shared/types'

const KEEP_FINISHED = 15
const KEEP_STEPS = 40
const KEEP_HOOKS = 30

/** Follows one conversation's messages and keeps a picture of everything going on in it. */
export class ActivityTracker {
  private a: Activity = { steps: [], tasks: [], hooks: [] }
  private outputs = new Map<string, string>()
  private timer?: NodeJS.Timeout

  constructor(private emit: (a: Activity) => void) {}

  hasRunningTasks = (): boolean => this.a.tasks.some((t) => t.status === 'running')
  outputFile = (taskId: string): string | undefined => this.outputs.get(taskId)

  private changed(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      this.emit(structuredClone(this.a))
    }, 120)
  }

  private doing(text: string | undefined): void {
    if (this.a.doing === text) return
    this.a.doing = text
    this.changed()
  }

  setContext(used: number, max: number): void {
    this.a.context = { used, max }
    this.changed()
  }

  /** The turn is over. Background tasks carry on. */
  turnEnded(): void {
    this.a.steps = []
    this.a.doing = undefined
    this.a.retry = undefined
    this.changed()
  }

  /** The Claude Code process is gone, and with it everything it was tracking. */
  closed(): void {
    for (const t of this.a.tasks) if (t.status === 'running') this.finish(t, 'stopped')
    this.turnEnded()
  }

  private finish(t: Task, status: Task['status']): void {
    t.status = status
    t.endedAt ??= Date.now()
    const finished = this.a.tasks.filter((x) => x.status !== 'running')
    const drop = new Set(finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED)))
    this.a.tasks = this.a.tasks.filter((x) => !drop.has(x))
    for (const d of drop) this.outputs.delete(d.id)
  }

  handle(m: SDKMessage): void {
    const parent = 'parent_tool_use_id' in m ? m.parent_tool_use_id : null
    if (m.type === 'assistant' || m.type === 'user') {
      const content = m.message.content
      const blocks = (Array.isArray(content) ? content : []) as unknown as Block[]
      if (parent) {
        const task = this.a.tasks.find((t) => t.toolUseId === parent)
        if (!task) return
        for (const b of blocks) if (b.type === 'tool_use') task.steps.push(`${b.name} ${toolSummary(b.input)}`.slice(0, 300))
        task.steps = task.steps.slice(-KEEP_STEPS)
      } else if (m.type === 'assistant') {
        this.a.retry = undefined
        for (const b of blocks) {
          if (b.type === 'tool_use') this.a.steps.push({ id: b.id!, name: b.name!, summary: toolSummary(b.input).slice(0, 300), startedAt: Date.now() })
        }
      } else {
        const done = new Set(blocks.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id))
        this.a.steps = this.a.steps.filter((s) => !done.has(s.id))
        const r = m.tool_use_result as { backgroundTaskId?: string; backgroundOutputPath?: string } | undefined
        if (r?.backgroundTaskId && r.backgroundOutputPath) {
          this.outputs.set(r.backgroundTaskId, r.backgroundOutputPath)
          const task = this.a.tasks.find((t) => t.id === r.backgroundTaskId)
          if (task) task.hasOutput = true
        }
      }
      this.changed()
      return
    }
    if (m.type === 'stream_event') {
      if (parent) return
      const e = m.event
      if (e.type === 'message_start') this.doing('Thinking')
      else if (e.type === 'content_block_start') {
        const b = e.content_block
        this.doing(b.type === 'text' ? 'Writing a reply' : b.type === 'tool_use' ? `Preparing to use ${b.name}` : 'Thinking')
      }
      return
    }
    if (m.type !== 'system') return
    switch (m.subtype) {
      case 'status':
        if (m.status === 'compacting') this.doing('Summarizing the earlier conversation')
        else if (m.status === 'requesting') this.doing('Waiting for Claude')
        return
      case 'api_retry':
        this.a.retry = `Attempt ${m.attempt} of ${m.max_retries} failed (${m.error.replaceAll('_', ' ')}). Trying again in ${Math.ceil(m.retry_delay_ms / 1000)}s.`
        break
      case 'hook_started':
        this.a.hooks.push({ id: m.hook_id, name: m.hook_name, event: m.hook_event })
        this.a.hooks = this.a.hooks.slice(-KEEP_HOOKS)
        break
      case 'hook_response': {
        const h = this.a.hooks.find((h) => h.id === m.hook_id)
        if (h) h.outcome = m.outcome
        break
      }
      case 'task_started':
        if (m.ambient || this.a.tasks.some((t) => t.id === m.task_id && t.status === 'running')) return
        this.a.tasks = this.a.tasks.filter((t) => t.id !== m.task_id)
        this.a.tasks.push({
          id: m.task_id,
          toolUseId: m.tool_use_id,
          description: m.description,
          agent: m.subagent_type,
          background: m.is_backgrounded ?? false,
          status: 'running',
          startedAt: Date.now(),
          steps: [],
          hasOutput: this.outputs.has(m.task_id)
        })
        break
      case 'task_progress': {
        const t = this.a.tasks.find((t) => t.id === m.task_id)
        if (!t) return
        t.tokens = m.usage.total_tokens
        t.summary = m.summary ?? t.summary
        break
      }
      case 'task_updated': {
        const t = this.a.tasks.find((t) => t.id === m.task_id)
        if (!t) return
        const { status, description, is_backgrounded, error } = m.patch
        if (description) t.description = description
        if (is_backgrounded !== undefined) t.background = is_backgrounded
        if (error) t.summary = error
        if (status === 'completed' || status === 'failed') this.finish(t, status)
        else if (status === 'killed') this.finish(t, 'stopped')
        break
      }
      case 'task_notification': {
        const t = this.a.tasks.find((t) => t.id === m.task_id)
        if (!t) return
        t.summary = m.summary
        t.tokens = m.usage?.total_tokens ?? t.tokens
        if (m.output_file && !t.agent) {
          this.outputs.set(t.id, m.output_file)
          t.hasOutput = true
        }
        this.finish(t, m.status)
        break
      }
      default:
        return
    }
    this.changed()
  }
}
