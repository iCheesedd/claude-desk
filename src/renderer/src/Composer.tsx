import { useEffect, useRef, useState } from 'react'
import { parseShell } from '../../shared/shell'
import { colourOn, useChatColour } from './chatColours'
import { baseName } from './editor/tabs'
import { ImageRow } from './ImageRow'
import { pastedImages, readImages } from './images'
import { Stripe } from './Stripe'
import { addImages, agentInfo, attempt, can, clearDraft, getState, removeImage, send, setDraft, setMode, setModel, startNew, stop, toggleActivity, toast, unqueue, useStore, type Conv } from './store'

export function Composer({ conv, focused }: { conv: Conv; focused: boolean }): React.JSX.Element {
  const { rows, caps: allCaps, activity, showActivity, composeTick } = useStore()
  const chatName = rows.find((row) => row.id === conv.id)?.title ?? 'New chat'
  const colour = useChatColour(conv.id, conv.cwd, rows)
  const agent = agentInfo(conv.agent)
  const caps = allCaps[agent.id] ?? { models: [], commands: [] }
  const hasCommands = can(agent, 'capabilities') && allCaps[agent.id]?.commands.length !== 0 // expected until the agent has answered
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
  const [filesBeingRead, setFilesBeingRead] = useState(0)
  const isEmpty = !conv.draft.trim() && !conv.images.length

  /** Attaches the images among `files` to this message, and says so if any can't be used. */
  const attach = async (files: File[]): Promise<void> => {
    const limits = agent.images
    if (!limits) return toast(`${agent.name} can’t be sent images.`)

    setFilesBeingRead((count) => count + files.length)
    const { images, problems } = await readImages(files, limits)
    setFilesBeingRead((count) => count - files.length)

    // Another paste may have finished meanwhile, so count what is there now.
    const attached = getState().convs[conv.id]?.images.length ?? 0
    const room = Math.max(0, limits.most - attached)
    if (images.length > room) problems.push(`A message can hold ${limits.most} images, so the rest were left out.`)

    addImages(conv.id, images.slice(0, room))
    if (problems.length) toast(problems.join(' '))
  }

  const submit = (): void => {
    const text = conv.draft.trim()
    if (isEmpty || filesBeingRead) return
    if (shell && 'error' in shell) return toast(shell.error)
    if (shell && conv.images.length) return toast("A command can't take images. Remove them, or the ! at the start.")
    if (text === '/clear') {
      setDraft(conv.id, '')
      return startNew(conv.cwd, '', false, [], conv.agent)
    }

    clearDraft(conv.id)
    void send(conv.id, { text, images: conv.images })
  }

  const typed = conv.draft.match(/^\/(\S*)$/)?.[1]
  const matches = typed === undefined ? [] : caps.commands.filter((c) => c.name.startsWith(typed) && c.name !== typed).slice(0, 7)

  return (
    <div
      className={`composer ${shell ? 'shell' : ''}`}
      style={{ '--composer-edge': shell ? 'var(--fork)' : colourOn('foreground', colour) } as React.CSSProperties}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault() // allows dropping here
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return

        event.preventDefault()
        void attach([...event.dataTransfer.files])
      }}
    >
      <div className="addressee" title={`${chatName}\n${conv.cwd}`}>
        <Stripe colour={colour} on="foreground" />
        <b>{chatName}</b>
        <span className="muted">{baseName(conv.cwd)}</span>
      </div>
      {conv.queue.map((q, i) => (
        <div key={i} className="queued">
          <span>Next: {q.text}{q.images.length > 0 && ` (${q.images.length === 1 ? '1 image' : `${q.images.length} images`})`}</span>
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
      <ImageRow images={conv.images} onRemove={(index) => { removeImage(conv.id, index); ref.current?.focus() }} />
      <textarea
        ref={ref}
        rows={1}
        value={conv.draft}
        aria-label={`Message ${agent.name} in ${chatName}, folder ${baseName(conv.cwd)}`}
        placeholder={conv.running ? 'Queue a follow-up' : `Message ${agent.name}${hasCommands ? ', or / for commands' : ''}`}
        onChange={(e) => setDraft(conv.id, e.target.value)}
        onPaste={(event) => {
          const files = pastedImages(event.clipboardData)
          if (!files.length) return

          event.preventDefault()
          void attach(files)
        }}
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
        {agent.modes.length > 0 && (
          <select aria-label="Permission mode" value={conv.mode} onChange={(e) => setMode(conv.id, e.target.value)}>
            {agent.modes.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            {!agent.modes.some((mode) => mode.value === conv.mode) && <option value={conv.mode}>{conv.mode}</option>}
          </select>
        )}
        {can(agent, 'capabilities') && (
          <select aria-label="Model" value={conv.model} onChange={(e) => setModel(conv.id, e.target.value)}>
            <option value="">Default model</option>
            {caps.models.filter((m) => m.value !== 'default').map((m) => <option key={m.value} value={m.value}>{m.displayName}</option>)}
          </select>
        )}
        {shell && <span className="muted shell-hint" title={conv.cwd}>Runs on your computer in {conv.cwd}</span>}
        <span className="spacer" />
        {background > 0 && <button title="Show what is running" onClick={() => showActivity || toggleActivity()}>{background} in background</button>}
        {conv.running && <button onClick={() => void attempt(() => stop(conv.id))} title="Stop (Esc)">Stop</button>}
        <button className="primary" disabled={isEmpty || filesBeingRead > 0} onClick={submit}>{conv.running ? 'Queue' : shell ? 'Run' : 'Send'}</button>
      </div>
    </div>
  )
}
