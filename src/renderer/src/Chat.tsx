import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SessionRow } from '../../shared/types'
import { Ask } from './Ask'
import { useChatColour } from './chatColours'
import { Composer } from './Composer'
import { below, Menu, type MenuPoint } from './Menu'
import { PaneBar } from './PaneBar'
import { Stripe } from './Stripe'
import { agentInfo, api, attempt, closePane, fork, open, openTerminal, startNew, toast, toggleActivity, useStore, type Conv } from './store'
import { Tokens } from './Usage'
import { totalOf } from '../../shared/usage'
import { Md, TurnView } from './Transcript'
import { branchesByTurn, buildTurns, lastSaved } from './turns'

const quote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`

function Header({ conv, row, rows, forkPoint, pane }: { conv: Conv; row?: SessionRow; rows: SessionRow[]; forkPoint?: string; pane: string }): React.JSX.Element {
  const { agents, showActivity } = useStore()
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null)
  const [name, setName] = useState<string | null>(null)
  const parent = rows.find((r) => r.id === row?.forkedFrom?.sessionId)
  const colour = useChatColour(conv.id, conv.cwd, rows)
  const save = (): void => {
    const title = name?.trim()
    setName(null)
    if (title && title !== row?.title) void attempt(() => api.rename(conv.id, title))
  }
  return (
    <PaneBar id={pane} className="top">
      <Stripe colour={colour} on="background" />
      <div className="titles">
        {name === null ? (
          <h1>
            <button className="title" disabled={!row} title="Rename" onClick={() => setName(row!.title)}>{row?.title ?? 'New conversation'}</button>
          </h1>
        ) : (
          <input
            autoFocus
            aria-label="Conversation name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save()
              if (e.key === 'Escape') setName(null)
            }}
          />
        )}
        <div className="muted small">
          {agents.length > 1 && <>{agentInfo(conv.agent).name} · </>}
          {row && totalOf(row.usage) > 0 && <><Tokens usage={row.usage} /> · </>}
          {conv.cwd}
          {parent && <> · ⑂ forked from <button className="link" onClick={() => void attempt(() => open(parent.id))}>{parent.title}</button></>}
        </div>
      </div>
      <button aria-pressed={showActivity} title={`Everything ${agentInfo(conv.agent).name} is doing (Ctrl+J)`} onClick={toggleActivity}>Activity</button>
      <button aria-haspopup="menu" aria-expanded={!!menuAt} title="Open something next to this, and more" onClick={(e) => setMenuAt(below(e.currentTarget))}>Split ▾</button>
      <button className="icon" title="Close this pane (Ctrl+Shift+W). The conversation is kept." aria-label="Close pane" onClick={() => void attempt(() => closePane(pane))}>×</button>
      {menuAt && (
        <Menu
          at={menuAt}
          close={() => setMenuAt(null)}
          items={[
            { label: 'New conversation beside', keys: 'Ctrl+\\', run: () => startNew(conv.cwd, '', true, [], conv.agent) },
            { label: 'Terminal beside', keys: 'Ctrl+`', run: () => openTerminal(conv.cwd) },
            { label: 'Fork beside', disabled: !row || !forkPoint, run: () => fork(conv.id, forkPoint, '', true) },
            { label: 'Fork here', disabled: !row || !forkPoint, run: () => fork(conv.id, forkPoint) },
            {
              label: 'Copy resume command',
              disabled: !row,
              run: async () => {
                await api.copy(`cd ${quote(conv.cwd)} && ${await api.resumeCommand(conv.id)}`)
                toast('Copied. Paste it in a terminal to resume there.')
              }
            }
          ]}
        />
      )}
    </PaneBar>
  )
}

export function Chat({ conv, pane, focused }: { conv: Conv; pane: string; focused: boolean }): React.JSX.Element {
  const { rows, activity } = useStore()
  const row = rows.find((r) => r.id === conv.id)
  const turns = useMemo(() => buildTurns(conv.msgs), [conv.msgs])
  const branches = useMemo(() => branchesByTurn(turns, conv.id, rows), [turns, conv.id, rows])
  const lastShell = turns.at(-1)?.shell
  const runningShell = lastShell && lastShell.output === undefined
  const busy = conv.running || !!row?.openElsewhere
  // While a turn is in progress, fork from the last finished one.
  const finished = busy ? turns.at(-2) : turns.at(-1)

  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  useLayoutEffect(() => {
    pinned.current = true
  }, [conv.id])
  useLayoutEffect(() => {
    if (pinned.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
  }, [conv.id, conv.msgs, conv.streaming, conv.asks, conv.error, conv.running])
  useEffect(() => {
    // Someone reading the end still wants to see it when the pane gets lower.
    const observer = new ResizeObserver(() => {
      if (pinned.current) scroller.current!.scrollTop = scroller.current!.scrollHeight
    })
    observer.observe(scroller.current!)

    return () => observer.disconnect()
  }, [])

  return (
    <>
      <Header key={conv.id} conv={conv} row={row} rows={rows} pane={pane} forkPoint={finished && lastSaved(finished)} />
      <div
        className="scroller"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}
      >
        <div className="column">
          {turns.map((t, i) => (
            <TurnView key={t.key} turn={t} previous={turns[i - 1]} convId={conv.id} cwd={conv.cwd} active={busy && i === turns.length - 1} branches={branches.get(t.key)} />
          ))}
          {conv.loaded && !turns.length && <p className="muted empty">What should {agentInfo(conv.agent).name} work on in <b>{conv.cwd}</b>?</p>}
          {conv.streaming && (runningShell ? <pre className="result">{conv.streaming}</pre> : <Md text={conv.streaming} />)}
          {conv.running && !conv.streaming && !conv.asks.length && <div className="working" role="status">{(!activity[conv.id]?.steps.length && activity[conv.id]?.doing) || 'Working'}…</div>}
          {conv.error && <div className="error" role="alert">{conv.error}</div>}
        </div>
      </div>
      <div className="column dock">
        {conv.asks[0] && <Ask key={conv.asks[0].requestId} ask={conv.asks[0]} />}
        {row?.openElsewhere ? (
          <div className="elsewhere">
            <span>This conversation is open in another {agentInfo(conv.agent).program} (process {row.openElsewhere}). You can follow it here. To write, close it there or work in a fork.</span>
            <button className="primary" disabled={!finished} onClick={() => void attempt(() => fork(conv.id, finished && lastSaved(finished), conv.draft))}>⑂ Fork</button>
          </div>
        ) : (
          <Composer conv={conv} focused={focused} />
        )}
      </div>
    </>
  )
}
