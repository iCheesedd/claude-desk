import { memo } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { openFile } from './editor/tabs'
import { toolSummary } from '../../shared/tools'
import type { Block, SessionRow } from '../../shared/types'
import { ImageRow } from './ImageRow'
import { agentOf, api, attempt, fork, open, startNew } from './store'
import { blocks, lastSaved, readUserText, type Turn } from './turns'

const plugins = [remarkGfm]
export const Md = memo(({ text }: { text: string }) => (
  <div className="md">
    <Markdown remarkPlugins={plugins} components={{ a: ({ node: _, ...p }) => <a {...p} target="_blank" rel="noreferrer" /> }}>
      {text}
    </Markdown>
  </div>
))

export function ToolInput({ input = {} }: { input?: Record<string, unknown> }): React.JSX.Element {
  if (typeof input.old_string === 'string' && typeof input.new_string === 'string') {
    return (
      <div className="diff">
        <div className="muted">{String(input.file_path)}</div>
        <pre className="del">{input.old_string}</pre>
        <pre className="add">{input.new_string}</pre>
      </div>
    )
  }
  if (typeof input.command === 'string') return <pre>{input.command}</pre>
  if (typeof input.content === 'string') {
    return (
      <>
        <div className="muted">{String(input.file_path ?? '')}</div>
        <pre className="add">{input.content}</pre>
      </>
    )
  }
  return <pre>{JSON.stringify(input, null, 2)}</pre>
}

const LIMIT = 20_000
function resultText(content: unknown): string {
  const s =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((b: Block) => (b.type === 'text' ? b.text : `[${b.type}]`)).join('\n')
        : JSON.stringify(content ?? '')
  return s.length > LIMIT ? `${s.slice(0, LIMIT)}\n… ${s.length - LIMIT} more characters` : s
}

const CHANGES_FILES = ['Edit', 'Write']

function Tool({ use, result, active, convId }: { use: Block; result?: Block; active: boolean; convId: string }): React.JSX.Element {
  const state = result ? (result.is_error ? 'failed' : 'done') : active ? 'running' : 'stopped'
  const path = typeof use.input?.file_path === 'string' ? use.input.file_path : undefined
  const changed = state === 'done' && CHANGES_FILES.includes(use.name ?? '')
  return (
    <details className={`tool ${state}`}>
      <summary>
        <span className="tool-state" aria-label={state} />
        <b>{use.name}</b> <span className="tool-summary">{toolSummary(use.input)}</span>
        {path && state !== 'failed' && (
          <button
            className="tool-open"
            onClick={(e) => {
              e.preventDefault() // don't unfold the row as well
              openFile(path, changed ? { edit: { session: convId, tool: use.id! } } : {})
            }}
          >
            {changed ? 'See change' : 'Open file'}
          </button>
        )}
      </summary>
      <div className="tool-body">
        <ToolInput input={use.input} />
        {result && <pre className="result">{resultText(result.content) || '(no output)'}</pre>}
      </div>
    </details>
  )
}

interface TurnProps {
  turn: Turn
  previous?: Turn
  convId: string
  cwd: string
  active: boolean
  branches?: SessionRow[]
}

export const TurnView = memo(
  ({ turn, previous, convId, cwd, active, branches }: TurnProps) => {
    const results = new Map<string, Block>()
    for (const m of turn.msgs) for (const b of blocks(m)) if (b.type === 'tool_result') results.set(b.tool_use_id!, b)
    const hasPrompt = !!turn.prompt || turn.images.length > 0
    const body = hasPrompt ? turn.msgs.slice(1) : turn.msgs
    const reply = body.filter((m) => m.role === 'assistant').flatMap(blocks).filter((b) => b.type === 'text').map((b) => b.text).join('\n\n')

    const editAsFork = (beside: boolean): Promise<void> => {
      const point = previous && lastSaved(previous)
      if (point) return fork(convId, point, turn.prompt, beside, turn.images)
      startNew(cwd, turn.prompt, beside, turn.images, agentOf(convId).id) // nothing before the first prompt to fork from
      return Promise.resolve()
    }

    return (
      <article className="turn">
        {hasPrompt && (
          <div className="prompt">
            <div className={`prompt-text ${turn.shell ? 'command' : ''}`}>
              <ImageRow images={turn.images} />
              {turn.prompt}
            </div>
            <button className="quiet" title="Try a different version of this prompt. This conversation is kept as it is. Ctrl+click opens it beside." onClick={(e) => void attempt(() => editAsFork(e.ctrlKey))}>
              Edit as fork
            </button>
          </div>
        )}
        {turn.shell?.output !== undefined && <pre className="result">{turn.shell.output || '(no output)'}</pre>}
        {body.map((m) =>
          blocks(m).map((b, i) => {
            const key = `${m.uuid}-${i}`
            if (m.role === 'notice') return <div key={key} className="notice">{b.text}</div>
            if (m.role === 'user') {
              const notice = b.type === 'text' ? readUserText(b.text ?? '').notice : undefined
              if (!notice) return null
              return notice.length > 300 ? (
                <details key={key} className="notice"><summary>Summary of the earlier conversation</summary><Md text={notice} /></details>
              ) : (
                <div key={key} className="notice">{notice}</div>
              )
            }
            if (b.type === 'text') return <Md key={key} text={b.text ?? ''} />
            if (b.type === 'thinking' && b.thinking?.trim()) {
              return <details key={key} className="thinking"><summary>Thinking</summary><Md text={b.thinking} /></details>
            }
            if (b.type === 'tool_use' || b.type === 'server_tool_use') return <Tool key={key} use={b} result={results.get(b.id!)} active={active} convId={convId} />
            return null
          })
        )}
        {!active && (
          <footer className="turn-actions">
            <button className="quiet" title="Continue from this point in a new conversation. Ctrl+click opens it beside." onClick={(e) => void attempt(() => fork(convId, lastSaved(turn), '', e.ctrlKey))}>⑂ Fork from here</button>
            {reply && <button className="quiet" onClick={() => void attempt(() => api.copy(reply))}>Copy reply</button>}
          </footer>
        )}
        {branches && (
          <div className="branches" role="group" aria-label="Branches from this point">
            <span className="fork-mark">⑂</span>
            {branches.map((r) => (
              <button key={r.id} className={r.id === convId ? 'current' : ''} aria-current={r.id === convId} title={`${r.title} (Ctrl+click opens it beside)`} onClick={(e) => void attempt(() => open(r.id, e.ctrlKey))}>
                {r.title}
              </button>
            ))}
          </div>
        )}
      </article>
    )
  },
  (a, b) =>
    a.active === b.active &&
    a.convId === b.convId &&
    a.previous?.msgs.length === b.previous?.msgs.length &&
    a.turn.msgs.length === b.turn.msgs.length &&
    a.turn.msgs.every((m, i) => m === b.turn.msgs[i]) &&
    JSON.stringify(a.branches?.map((r) => [r.id, r.title])) === JSON.stringify(b.branches?.map((r) => [r.id, r.title]))
)
