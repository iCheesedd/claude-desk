import { useEffect, useRef, useState } from 'react'
import { sumUsage, totalOf, type Usage } from '../../shared/usage'
import { attempt, open, useStore } from './store'

export const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const exact = new Intl.NumberFormat('en')

const PARTS: [keyof Usage, string][] = [['input', 'New input'], ['cacheWrite', 'Written to cache'], ['cacheRead', 'Read from cache'], ['output', 'Output']]

/** "1.2M tokens", with the exact split when you point at it. */
export function Tokens({ usage }: { usage: Usage }): React.JSX.Element {
  return <span title={PARTS.map(([k, label]) => `${label}: ${exact.format(usage[k])}`).join('\n')}>{compact.format(totalOf(usage))} tokens</span>
}

/** The total for all conversations. Opens the full list. */
export function UsageTotal(): React.JSX.Element {
  const { rows } = useStore()
  const [shown, setShown] = useState(false)
  return (
    <>
      <button className="usage-total" aria-haspopup="dialog" onClick={() => setShown(true)}><Tokens usage={sumUsage(rows.map((r) => r.usage))} /> in all chats</button>
      {shown && <UsageWindow close={() => setShown(false)} />}
    </>
  )
}

function Numbers({ usage }: { usage: Usage }): React.JSX.Element {
  return (
    <>
      {[...PARTS.map(([k]) => usage[k]), totalOf(usage)].map((n, i) => <td key={i} title={exact.format(n)}>{compact.format(n)}</td>)}
    </>
  )
}

function UsageWindow({ close }: { close: () => void }): React.JSX.Element {
  const { agents, rows } = useStore()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])
  const used = rows.filter((r) => totalOf(r.usage) > 0).sort((a, b) => totalOf(b.usage) - totalOf(a.usage))
  return (
    <dialog ref={dialog} className="usage" aria-label="Token usage" onClose={close} onClick={(e) => e.target === dialog.current && close()}>
      <header>
        <h2>Token usage</h2>
        <button className="icon" aria-label="Close" onClick={close}>×</button>
      </header>
      <div className="usage-table">
        <table>
          <thead>
            <tr><th>Chat</th>{PARTS.map(([k, label]) => <th key={k}>{label}</th>)}<th>Total</th></tr>
            <tr className="all"><th>All chats</th><Numbers usage={sumUsage(rows.map((r) => r.usage))} /></tr>
          </thead>
          <tbody>
            {used.map((r) => (
              <tr key={r.id}>
                <th><button className="link" title={`${r.title}\n${r.cwd}`} onClick={() => { close(); void attempt(() => open(r.id)) }}>{r.title}</button>{r.archived && <span className="muted"> (archived)</span>}</th>
                <Numbers usage={r.usage} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        {agents.length > 1 ? 'Agents re-read the conversation from their' : `${agents[0].name} re-reads the conversation from its`} cache at every step, so that is usually most of the total. It costs far less than new input.
        {agents.length > 1 ? ' Depending on the agent, a fork also counts what was used before it split off.' : ' A fork counts only what it used after splitting off.'} Deleted chats aren't included.
      </p>
    </dialog>
  )
}
