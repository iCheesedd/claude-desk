import { useState } from 'react'
import type { PermissionAsk, PermissionReply } from '../../shared/types'
import { api, attempt } from './store'
import { Md, ToolInput } from './Transcript'

interface Question {
  question: string
  header: string
  multiSelect?: boolean
  options: { label: string; description: string; preview?: string }[]
}

const PLACES: Record<string, string> = {
  session: 'this conversation',
  localSettings: 'this project',
  projectSettings: 'this project, shared in its settings file',
  userSettings: 'all projects',
  cliArg: 'this conversation'
}

function describe(s: PermissionAsk['suggestions'][number]): string {
  const where = PLACES[s.destination] ?? s.destination
  if ('rules' in s) return `${s.behavior} ${s.rules.map((r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName)).join(', ')} in ${where}`
  if ('directories' in s) return `${s.type === 'addDirectories' ? 'give' : 'remove'} access to ${s.directories.join(', ')} in ${where}`
  return `switch to ${s.mode} mode in ${where}`
}

export function Ask({ ask }: { ask: PermissionAsk }): React.JSX.Element {
  const [feedback, setFeedback] = useState('')
  const reply = (r: PermissionReply): void => void attempt(() => api.reply(ask.requestId, r))
  if (ask.toolName === 'AskUserQuestion') return <Questions ask={ask} reply={reply} />

  const isPlan = ask.toolName === 'ExitPlanMode'
  return (
    <section className="ask" role="alertdialog" aria-label="Claude needs your permission">
      <h3>{isPlan ? 'Ready to go ahead with this plan?' : ask.title || `Allow ${ask.toolName}?`}</h3>
      {ask.description && <p>{ask.description}</p>}
      {ask.reason && <p className="muted">{ask.reason}</p>}
      <div className="ask-detail">
        {isPlan && typeof ask.input.plan === 'string' ? <Md text={ask.input.plan} /> : <ToolInput input={ask.input} />}
      </div>
      <div className="ask-buttons">
        <button className={ask.defaultToNo ? '' : 'primary'} onClick={() => reply({ allow: true })}>{isPlan ? 'Go ahead' : 'Allow once'}</button>
        {ask.suggestions.length > 0 && <button onClick={() => reply({ allow: true, always: true })}>Always allow</button>}
        <input
          placeholder="Say what to do instead (optional)"
          aria-label="Reason for declining"
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && feedback.trim() && reply({ allow: false, message: feedback })}
        />
        <button onClick={() => reply({ allow: false, message: feedback })}>Decline</button>
      </div>
      {ask.suggestions.length > 0 && <p className="muted small">“Always allow” will: {ask.suggestions.map(describe).join('; ')}.</p>}
    </section>
  )
}

function Questions({ ask, reply }: { ask: PermissionAsk; reply: (r: PermissionReply) => void }): React.JSX.Element {
  const questions = ask.input.questions as Question[]
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [other, setOther] = useState<Record<string, string>>({})
  const answer = (q: Question): string => [...(picked[q.question] ?? []), other[q.question]?.trim()].filter(Boolean).join(', ')

  const toggle = (q: Question, label: string): void => {
    const now = picked[q.question] ?? []
    const next = now.includes(label) ? now.filter((l) => l !== label) : q.multiSelect ? [...now, label] : [label]
    setPicked({ ...picked, [q.question]: next })
    if (!q.multiSelect) setOther({ ...other, [q.question]: '' })
  }

  return (
    <section className="ask" role="alertdialog" aria-label="Claude has a question">
      {questions.map((q) => (
        <fieldset key={q.question}>
          <legend>{q.question}</legend>
          {q.options.map((o) => (
            <label key={o.label} className="option">
              <input type={q.multiSelect ? 'checkbox' : 'radio'} name={q.question} checked={picked[q.question]?.includes(o.label) ?? false} onChange={() => toggle(q, o.label)} />
              <span>
                <b>{o.label}</b> <span className="muted">{o.description}</span>
                {o.preview && <pre>{o.preview}</pre>}
              </span>
            </label>
          ))}
          <input
            placeholder="Something else"
            aria-label={`Other answer: ${q.question}`}
            value={other[q.question] ?? ''}
            onChange={(e) => {
              setOther({ ...other, [q.question]: e.target.value })
              if (!q.multiSelect) setPicked({ ...picked, [q.question]: [] })
            }}
          />
        </fieldset>
      ))}
      <div className="ask-buttons">
        <button
          className="primary"
          disabled={!questions.every(answer)}
          onClick={() => reply({ allow: true, input: { ...ask.input, answers: Object.fromEntries(questions.map((q) => [q.question, answer(q)])) } })}
        >
          Answer
        </button>
        <button onClick={() => reply({ allow: false, message: 'The user chose not to answer.' })}>Skip</button>
      </div>
    </section>
  )
}
