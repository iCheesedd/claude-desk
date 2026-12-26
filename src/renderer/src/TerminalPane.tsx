import { FitAddon } from '@xterm/addon-fit'
import { Terminal, type ITheme } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useEffect, useRef } from 'react'
import { api, attempt, closePane, onTermData } from './store'

// Resolved by the browser, so the terminal follows the app's light or dark colors.
function theme(el: HTMLElement): ITheme {
  const probe = document.createElement('span')
  el.append(probe)
  const color = (name: string): string => {
    probe.style.color = `var(--${name})`
    return getComputedStyle(probe).color
  }
  const dark = matchMedia('(prefers-color-scheme: dark)').matches
  const t: ITheme = {
    background: color('bg'),
    foreground: color('text'),
    cursor: color('text'),
    cursorAccent: color('bg'),
    selectionBackground: dark ? '#5a544b' : '#cfc8b8',
    ...(dark
      ? {}
      : {
          // The default palette is made for dark backgrounds.
          black: '#24221f', red: '#b3352f', green: '#2f7a45', yellow: '#8a6100', blue: '#2458b3', magenta: '#8b3a8f', cyan: '#1d706b', white: '#6d675e',
          brightBlack: '#6d675e', brightRed: '#c8443d', brightGreen: '#38884f', brightYellow: '#936a00', brightBlue: '#2f68cc', brightMagenta: '#a04aa4', brightCyan: '#24807a', brightWhite: '#3c3934'
        })
  }
  probe.remove()
  return t
}

export function TerminalPane({ id, cwd, focused }: { id: string; cwd: string; focused: boolean }): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal>(null)

  useEffect(() => {
    const el = host.current!
    const t = new Terminal({ fontFamily: "'Ubuntu Mono', 'DejaVu Sans Mono', monospace", fontSize: 14, scrollback: 10_000, theme: theme(el) })
    term.current = t
    const fit = new FitAddon()
    t.loadAddon(fit)
    t.open(el)
    fit.fit()

    const stopData = onTermData(id, (data) => t.write(data, () => void api.termDrawn(id, data.length)))
    void attempt(() => api.termOpen(id, cwd, t.cols, t.rows))
    t.onData((d) => void api.termWrite(id, d))
    t.onResize(({ cols, rows }) => void api.termResize(id, cols, rows))
    t.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !e.ctrlKey) return true
      if (e.key === '`' || e.key === ',') return false // leave the app's own shortcuts to the app
      if (!e.shiftKey) return true
      if (e.code === 'KeyC') void api.copy(t.getSelection())
      else if (e.code === 'KeyV') void api.clipboard().then((text) => t.paste(text))
      else return true
      e.preventDefault()
      return false
    })

    let frame = 0
    const resized = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => fit.fit())
    })
    resized.observe(el)
    const scheme = matchMedia('(prefers-color-scheme: dark)')
    const recolor = (): void => void (t.options.theme = theme(el))
    scheme.addEventListener('change', recolor)
    return () => {
      scheme.removeEventListener('change', recolor)
      cancelAnimationFrame(frame)
      resized.disconnect()
      stopData()
      t.dispose()
    }
  }, [id, cwd])

  useEffect(() => {
    if (focused) term.current?.focus()
  }, [focused])

  return (
    <>
      <header className="top">
        <div className="titles">
          <h1>Terminal</h1>
          <div className="muted small" title={cwd}>{cwd}</div>
        </div>
        <button className="icon" title="Close (Ctrl+Shift+W)" aria-label="Close terminal" onClick={() => void attempt(() => closePane(id))}>×</button>
      </header>
      <div className="term-host" ref={host} />
    </>
  )
}
