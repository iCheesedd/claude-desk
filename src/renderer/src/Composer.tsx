import { useEffect, useRef } from 'react'
import { parseShell } from '../../shared/shell'
import type { Mode } from '../../shared/types'
import { attempt, send, setDraft, setMode, setModel, startNew, stop, toggleActivity, toast, unqueue, useStore, type Conv } from './store'

const MODES: Record<Mode, string> = {
  default: 'Ask before acting',
  acceptEdits: 'Accept edits',
  plan: 'Plan only',
  auto: 'Auto'
}

export function Composer({ conv, focused }: { conv: Conv; focused: boolean }): React.JSX.Element {
  const { caps, activity, showActivity, composeTick } = useStore()
  const background = activity[conv.id]?.tasks.filter((t) => t.background && t.status === 'running').length ?? 0
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current!
    if (!focused) return // another pane is in use
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [conv.id, composeTick])
  useEffect(() => {
    const el = ref.current!
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + 2, 280)}px`
  }, [conv.id, conv.draft])

  const shell = parseShell(conv.draft)

  const submit = (): void => {
    const text = conv.draft.trim()
    if (!text) return
    if (shell && 'error' in shell) return toast(shell.error)
    setDraft(conv.id, '')
    if (text === '/clear') startNew(conv.cwd)
    else void send(conv.id, text)
  }

  const typed = conv.draft.match(/^\/(\S*)$/)?.[1]
  const matches = typed === undefined ? [] : caps.commands.filter((c) => c.name.startsWith(typed) && c.name !== typed).slice(0, 7)

  return (
    <div className={`composer ${shell ? 'shell' : ''}`}>
      {conv.queue.map((q, i) => (
        <div key={i} className="queued">
          <span>Next: {q}</span>
          <button aria-label="Remove from queue" onClick={() => unqueue(conv.id, i)}>×</button>
        </div>
      ))}
      {matches.length > 0 && (
        <ul className="commands">
          {matches.map((c) => (
            <li key={c.name}>
              <button onClick={() => { setDraft(conv.id, `/${c.name} `); ref.current?.focus() }}>
                <b>/{c.name}</b> <span className="muted">{c.description}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={ref}
        rows={1}
        value={conv.draft}
        aria-label="Message Claude"
        placeholder={conv.running ? 'Queue a follow-up' : 'Message Claude, or / for commands'}
        onChange={(e) => setDraft(conv.id, e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            submit()
          } else if (e.key === 'Tab' && matches.length) {
            e.preventDefault()
            setDraft(conv.id, `/${matches[0].name} `)
          } else if (e.key === 'Escape' && conv.running) {
            void attempt(() => stop(conv.id))
          }
        }}
      />
      <div className="composer-bar">
        <select aria-label="Permission mode" value={conv.mode} onChange={(e) => setMode(conv.id, e.target.value as Mode)}>
          {Object.entries(MODES).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          {!(conv.mode in MODES) && <option value={conv.mode}>{conv.mode}</option>}
        </select>
        <select aria-label="Model" value={conv.model} onChange={(e) => setModel(conv.id, e.target.value)}>
          <option value="">Default model</option>
          {caps.models.filter((m) => m.value !== 'default').map((m) => <option key={m.value} value={m.value}>{m.displayName}</option>)}
        </select>
        {shell && <span className="muted shell-hint" title={conv.cwd}>Runs on your computer in {conv.cwd}</span>}
        <span className="spacer" />
        {background > 0 && <button title="Show what is running" onClick={() => showActivity || toggleActivity()}>{background} in background</button>}
        {conv.running && <button onClick={() => void attempt(() => stop(conv.id))} title="Stop (Esc)">Stop</button>}
        <button className="primary" disabled={!conv.draft.trim()} onClick={submit}>{conv.running ? 'Queue' : shell ? 'Run' : 'Send'}</button>
      </div>
    </div>
  )
}
