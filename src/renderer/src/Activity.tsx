import { useEffect, useState } from 'react'
import type { Activity, Proc, Task } from '../../shared/types'
import { Handle } from './Handle'
import { sideMoves } from './panels'
import { agentOf, api, attempt, can, open, toggleActivity, useStore } from './store'
import { compact } from './Usage'

const EMPTY: Activity = { steps: [], tasks: [], hooks: [] }

function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  if (s < 86_400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
  return `${Math.floor(s / 86_400)}d ${Math.floor((s % 86_400) / 3600)}h`
}

export function ActivityPanel(): React.JSX.Element {
  const { rows, convs, activity, current } = useStore()
  const [procs, setProcs] = useState<Record<string, Proc[]>>({})
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    let timer = 0
    let stopped = false
    const poll = async (): Promise<void> => {
      const p = await api.processes().catch(() => ({}))
      if (stopped) return
      setProcs(p)
      timer = window.setTimeout(poll, 2000)
    }
    void poll()
    const clock = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      stopped = true
      clearTimeout(timer)
      clearInterval(clock)
    }
  }, [])

  const busy = (id: string): boolean => !!convs[id]?.running || !!activity[id]?.tasks.some((t) => t.status === 'running')
  const ids = [...new Set([...(current ? [current] : []), ...Object.keys(activity), ...Object.keys(procs)])].sort(
    (a, b) => Number(b === current) - Number(a === current) || Number(busy(b)) - Number(busy(a))
  )

  return (
    <aside className="activity" aria-label="Activity">
      <Handle panel={{ kind: 'side', name: 'activity' }} className="top" moves={() => sideMoves('activity')}>
        <div className="titles"><h1>Activity</h1></div>
        <button className="icon" title="Hide (Ctrl+J)" aria-label="Hide activity" onClick={toggleActivity}>×</button>
      </Handle>
      <div className="activity-list">
        {ids.map((id) => (
          <Section
            key={id}
            id={id}
            title={rows.find((r) => r.id === id)?.title ?? 'New conversation'}
            elsewhere={!!rows.find((r) => r.id === id)?.openElsewhere}
            running={!!convs[id]?.running}
            waiting={!!convs[id]?.asks.length}
            activity={activity[id] ?? EMPTY}
            procs={procs[id] ?? []}
            now={now}
          />
        ))}
        {!ids.length && <p className="muted">Nothing is running.</p>}
      </div>
    </aside>
  )
}

interface SectionProps {
  id: string
  title: string
  elsewhere: boolean
  running: boolean
  waiting: boolean
  activity: Activity
  procs: Proc[]
  now: number
}

function Section({ id, title, elsewhere, running, waiting, activity: a, procs, now }: SectionProps): React.JSX.Element {
  const agents = a.tasks.filter((t) => t.agent)
  const commands = a.tasks.filter((t) => !t.agent)
  // Sub-agents have their own list below.
  const steps = a.steps.filter((s) => !agents.some((t) => t.toolUseId === s.id))
  const status = waiting ? 'Waiting for your answer' : running ? 'Working' : elsewhere ? 'Open elsewhere' : a.tasks.some((t) => t.status === 'running') ? 'Background work' : 'Idle'
  // An agent's shell and the command it runs can be two processes with the same description.
  const listed = procs.filter((p) => !procs.some((q) => q.pid === p.parent && q.command === p.command))
  const percent = a.context && Math.round((a.context.used / a.context.max) * 100)
  return (
    <section>
      <h2>
        <button className="title" title={title} onClick={() => void attempt(() => open(id))}>{title}</button>
        <span className={`dot ${waiting ? 'asking' : status === 'Idle' || elsewhere ? 'idle' : 'running'}`} />
        <span className="muted small">{status}</span>
      </h2>

      {a.retry && <p className="error small">{a.retry}</p>}
      {running && !steps.length && !waiting && a.doing && <p>{a.doing}…</p>}
      {steps.map((s) => (
        <div key={s.id} className="act-row">
          <span className="act-text"><b>{s.name}</b> <span className="muted">{s.summary}</span></span>
          <time>{duration(now - s.startedAt)}</time>
        </div>
      ))}

      {agents.length > 0 && <h3>Sub-agents</h3>}
      {agents.map((t) => <TaskRow key={t.id} conv={id} task={t} now={now} />)}
      {commands.length > 0 && <h3>Background commands</h3>}
      {commands.map((t) => <TaskRow key={t.id} conv={id} task={t} now={now} />)}

      {listed.length > 0 && <h3>Processes</h3>}
      {listed.map((p) => (
        <div key={p.pid} className="act-row proc">
          <span className="act-text" title={`${p.pid}: ${p.command}${p.detached ? ' (left running on its own; stays after you quit)' : ''}`}>{p.main ? agentOf(id).program : <code>{p.command}</code>}</span>
          <span className="muted num" title="Processor and memory use">{p.cpu.toFixed(0)}% · {Math.round(p.memory / 1048576)} MB</span>
          <time>{duration(now - p.startedAt)}</time>
          {!p.main && <button className="quiet" title={`Ask process ${p.pid} to quit`} onClick={() => void attempt(() => api.endProcess(id, p.pid))}>End</button>}
        </div>
      ))}

      {a.hooks.length > 0 && (
        <details>
          <summary>Recent hooks ({a.hooks.length})</summary>
          {a.hooks.toReversed().map((h) => (
            <div key={h.id} className="act-row"><span className="act-text">{h.name}</span><span className={h.outcome === 'error' ? 'bad' : 'muted'}>{h.outcome ?? 'running'}</span></div>
          ))}
        </details>
      )}
      {a.context && (
        <label className="context small muted">
          Context: {compact.format(a.context.used)} of {compact.format(a.context.max)} tokens ({percent}%)
          <meter min={0} max={100} high={80} value={percent} />
        </label>
      )}
    </section>
  )
}

function TaskRow({ conv, task: t, now }: { conv: string; task: Task; now: number }): React.JSX.Element {
  const [shown, setShown] = useState(false)
  const [output, setOutput] = useState<string>()
  const running = t.status === 'running'

  useEffect(() => {
    if (!shown || !t.hasOutput) return
    let stopped = false
    let timer = 0
    const read = async (): Promise<void> => {
      const text = await api.taskOutput(conv, t.id).catch(() => 'The output is no longer available.')
      if (stopped) return
      setOutput(text)
      if (running) timer = window.setTimeout(read, 1000)
    }
    void read()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [shown, conv, t.id, t.hasOutput, running])

  return (
    <div className="task">
      <div className="act-row">
        <button className="act-text task-toggle" aria-expanded={shown} title={t.description} onClick={() => setShown(!shown)}>
          <span className="chevron" aria-hidden>▶</span> {t.description}
        </button>
        {!running && <span className={t.status === 'failed' ? 'bad' : 'muted'}>{t.status}</span>}
        <time>{duration((t.endedAt ?? now) - t.startedAt)}</time>
        {running && can(agentOf(conv), 'stopTask') && <button className="quiet" onClick={() => void attempt(() => api.stopTask(conv, t.id))}>Stop</button>}
      </div>
      {running && !shown && t.agent && t.steps.length > 0 && <div className="muted small last-step">{t.steps.at(-1)}</div>}
      {shown && (
        <div className="task-detail small">
          {t.agent && <div className="muted">{t.agent}{t.background ? ', in the background' : ''}{t.tokens ? ` · ${compact.format(t.tokens)} tokens` : ''}</div>}
          {t.steps.length > 0 && <ol>{t.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
          {!running && t.summary && <p>{t.summary}</p>}
          {t.hasOutput && <pre>{output === undefined ? 'Loading…' : output || '(nothing printed yet)'}</pre>}
          {!t.hasOutput && !t.steps.length && !t.summary && <p className="muted">Nothing to show yet.</p>}
        </div>
      )}
    </div>
  )
}
