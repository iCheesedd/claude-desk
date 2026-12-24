import type * as L from 'vscode-languageserver-types'
import type { ServerStart } from '../../../shared/editor'
import { api } from '../store'
import { backgroundModel, getDoc, hooks, openDoc, type Doc } from './documents'
import { monaco } from './monaco'
import { openFile } from './tabs'

// A small language server client covering what the editor uses. Which servers exist is decided in
// src/main/editor/languages.ts; nothing here is specific to a language.

type Started = Exclude<ServerStart, { missing: string }>
type Model = monaco.editor.ITextModel

const toPos = (p: monaco.IPosition): L.Position => ({ line: p.lineNumber - 1, character: p.column - 1 })
const toLspRange = (r: monaco.IRange): L.Range => ({
  start: { line: r.startLineNumber - 1, character: r.startColumn - 1 },
  end: { line: r.endLineNumber - 1, character: r.endColumn - 1 }
})
const fromRange = (r: L.Range): monaco.IRange => ({
  startLineNumber: r.start.line + 1,
  startColumn: r.start.character + 1,
  endLineNumber: r.end.line + 1,
  endColumn: r.end.character + 1
})
const pathOf = (uri: string): string => monaco.Uri.parse(uri).fsPath
const uriOf = (model: Model): string => model.uri.toString()

function languageId(doc: Doc): string {
  if (doc.path.endsWith('.tsx')) return 'typescriptreact'
  if (doc.path.endsWith('.jsx')) return 'javascriptreact'
  return doc.model.getLanguageId()
}

class Connection {
  private nextId = 1
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  private pulls = new Map<string, number>()
  private ready: Promise<void>
  capabilities: Record<string, any> = {}
  readonly open = new Map<string, monaco.IDisposable>()

  constructor(readonly start: Started) {
    this.ready = this.initialize()
  }

  private write(message: object): void {
    void api.lspSend(this.start.id, JSON.stringify({ jsonrpc: '2.0', ...message }))
  }

  private call(method: string, params: object): Promise<any> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.write({ id, method, params })
    })
  }

  async request(method: string, params: object, token?: monaco.CancellationToken): Promise<any> {
    await this.ready
    if (token?.isCancellationRequested) return null
    const id = this.nextId
    const answer = this.call(method, params)
    token?.onCancellationRequested(() => this.write({ method: '$/cancelRequest', params: { id } }))
    return answer.catch(() => null) // cancelled, or the server couldn't answer: show nothing
  }

  async notify(method: string, params: object): Promise<void> {
    await this.ready
    this.write({ method, params })
  }

  private async initialize(): Promise<void> {
    const uri = monaco.Uri.file(this.start.root).toString()
    const { capabilities } = await this.call('initialize', {
      processId: null,
      rootUri: uri,
      workspaceFolders: [{ uri, name: this.start.root }],
      capabilities: {
        general: { positionEncodings: ['utf-16'] },
        workspace: { configuration: true, workspaceFolders: true, workspaceEdit: { documentChanges: true } },
        textDocument: {
          synchronization: { didSave: true },
          completion: { completionItem: { snippetSupport: true, documentationFormat: ['markdown', 'plaintext'], resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] } } },
          hover: { contentFormat: ['markdown', 'plaintext'] },
          signatureHelp: { signatureInformation: { documentationFormat: ['markdown', 'plaintext'], parameterInformation: { labelOffsetSupport: true }, activeParameterSupport: true } },
          publishDiagnostics: { tagSupport: { valueSet: [1, 2] } },
          diagnostic: {},
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          definition: {}, references: {}, rename: { prepareSupport: true }, formatting: {}
        }
      }
    })
    this.capabilities = capabilities
    this.write({ method: 'initialized', params: {} })
    this.write({ method: 'workspace/didChangeConfiguration', params: { settings: this.start.settings } })
  }

  receive(text: string): void {
    const m = JSON.parse(text)
    if (m.method) {
      if (m.id !== undefined) this.write({ id: m.id, result: this.answer(m.method, m.params) })
      else if (m.method === 'textDocument/publishDiagnostics') this.show(pathOf(m.params.uri), m.params.diagnostics)
      return
    }
    const p = this.pending.get(m.id)
    this.pending.delete(m.id)
    if (m.error) p?.reject(new Error(m.error.message))
    else p?.resolve(m.result)
  }

  private answer(method: string, params: any): unknown {
    if (method === 'workspace/configuration') {
      return params.items.map(({ section }: { section?: string }) =>
        (section?.split('.') ?? []).reduce((v: any, key) => v?.[key], this.start.settings) ?? null
      )
    }
    if (method === 'workspace/diagnostic/refresh') for (const path of this.open.keys()) this.pull(path)
    return null
  }

  private show(path: string, diagnostics: L.Diagnostic[]): void {
    const model = getDoc(path)?.model
    if (!model) return
    monaco.editor.setModelMarkers(
      model,
      'lsp',
      diagnostics.map((d) => ({
        ...fromRange(d.range),
        message: d.message as string,
        source: d.source,
        code: d.code === undefined ? undefined : String(d.code),
        severity: [monaco.MarkerSeverity.Error, monaco.MarkerSeverity.Warning, monaco.MarkerSeverity.Info, monaco.MarkerSeverity.Hint][(d.severity ?? 1) - 1],
        tags: d.tags as monaco.MarkerTag[] | undefined
      }))
    )
  }

  /** Some servers send problems on their own; others wait to be asked. */
  private pull(path: string): void {
    clearTimeout(this.pulls.get(path))
    this.pulls.set(
      path,
      window.setTimeout(async () => {
        await this.ready
        if (!this.capabilities.diagnosticProvider || !this.open.has(path)) return
        const r = await this.request('textDocument/diagnostic', { textDocument: { uri: monaco.Uri.file(path).toString() } })
        if (r?.kind === 'full') this.show(path, r.items)
      }, 350)
    )
  }

  add(doc: Doc): void {
    if (this.open.has(doc.path)) return
    const { model, path } = doc
    const uri = uriOf(model)
    void this.notify('textDocument/didOpen', { textDocument: { uri, languageId: languageId(doc), version: model.getVersionId(), text: model.getValue() } })
    this.open.set(
      path,
      model.onDidChangeContent((e) => {
        void this.notify('textDocument/didChange', {
          textDocument: { uri, version: e.versionId },
          contentChanges: e.changes.map((c) => ({ range: toLspRange(c.range), text: c.text }))
        })
        this.pull(path)
      })
    )
    this.pull(path)
  }

  saved(doc: Doc): void {
    void this.notify('textDocument/didSave', { textDocument: { uri: uriOf(doc.model) } })
    for (const path of this.open.keys()) this.pull(path) // other files may depend on it
  }

  remove(doc: Doc): void {
    this.open.get(doc.path)?.dispose()
    this.open.delete(doc.path)
    void this.notify('textDocument/didClose', { textDocument: { uri: uriOf(doc.model) } })
  }

  ended(): void {
    this.open.forEach((d) => d.dispose())
    this.pending.forEach((p) => p.reject(new Error('The language server stopped.')))
  }
}

const connections = new Map<string, Connection>()
const byPath = new Map<string, Connection>()
/** Shown in the status bar. */
const status = new Map<string, { text: string; stopped?: boolean }>()
const statusListeners = new Set<() => void>()
const setStatus = (path: string, s: { text: string; stopped?: boolean }): void => {
  status.set(path, s)
  statusListeners.forEach((l) => l())
}
export const serverStatus = (path: string) => status.get(path)
export const onServerStatus = (fn: () => void): (() => void) => (statusListeners.add(fn), () => statusListeners.delete(fn))

export async function connect(doc: Doc): Promise<void> {
  const start = await api.serverFor(doc.model.getLanguageId(), doc.path)
  if (!start || doc.model.isDisposed()) return
  if ('missing' in start) return setStatus(doc.path, { text: start.missing })
  let c = connections.get(start.id)
  if (!c) connections.set(start.id, (c = new Connection(start)))
  byPath.set(doc.path, c)
  c.add(doc)
  setStatus(doc.path, { text: start.name })
}

hooks.opened.push((doc) => void connect(doc))
hooks.saved.push((doc) => byPath.get(doc.path)?.saved(doc))
hooks.closing.push((doc) => {
  byPath.get(doc.path)?.remove(doc)
  byPath.delete(doc.path)
  status.delete(doc.path)
})
api.onEvent((e) => {
  if (e.kind === 'lsp-message') connections.get(e.id)?.receive(e.message)
  if (e.kind !== 'lsp-exit') return
  const c = connections.get(e.id)
  connections.delete(e.id)
  c?.ended()
  for (const [path, conn] of byPath) {
    if (conn !== c) continue
    byPath.delete(path)
    setStatus(path, { text: `${c.start.name} stopped`, stopped: true })
  }
})

// ---- What the editor asks for

const at = (model: Model, position: monaco.IPosition) => ({ textDocument: { uri: uriOf(model) }, position: toPos(position) })
const ask = async (model: Model, needs: string, method: string, params: object, token?: monaco.CancellationToken): Promise<any> => {
  const c = byPath.get(model.uri.fsPath)
  if (!c) return null
  const result = await c.request(method, params, token)
  return c.capabilities[needs] ? result : null
}

const markdown = (v: L.MarkupContent | L.MarkedString | undefined): monaco.IMarkdownString | undefined => {
  if (!v) return undefined
  if (typeof v === 'string') return { value: v }
  return 'language' in v ? { value: `\`\`\`${v.language}\n${v.value}\n\`\`\`` } : { value: v.kind === 'plaintext' ? v.value.replace(/[\\`*_{}[\]()#+\-.!<>]/g, '\\$&') : v.value }
}

async function locations(result: L.Location | L.Location[] | L.LocationLink[] | null): Promise<monaco.languages.Location[]> {
  const list = (Array.isArray(result) ? result : result ? [result] : []).map((l) =>
    'targetUri' in l ? { uri: l.targetUri, range: l.targetSelectionRange } : l
  )
  // Previews need the files to be loaded.
  await Promise.all([...new Set(list.map((l) => l.uri))].slice(0, 60).map((u) => backgroundModel(pathOf(u)).catch(() => {})))
  return list.map((l) => ({ uri: monaco.Uri.parse(l.uri), range: fromRange(l.range) })).filter((l) => monaco.editor.getModel(l.uri))
}

const KINDS = ['Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface', 'Module', 'Property', 'Unit', 'Value', 'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference', 'Folder', 'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter'] as const
type Suggestion = monaco.languages.CompletionItem & { source: L.CompletionItem; from: Model }
const textEdits = (edits?: L.TextEdit[]) => edits?.map((e) => ({ range: fromRange(e.range), text: e.newText }))

monaco.languages.registerCompletionItemProvider('*', {
  triggerCharacters: ['.', ':', '"', "'", '/', '@', '<', '('],
  async provideCompletionItems(model, position, context, token) {
    const r = await ask(model, 'completionProvider', 'textDocument/completion', {
      ...at(model, position),
      context: context.triggerCharacter ? { triggerKind: 2, triggerCharacter: context.triggerCharacter } : { triggerKind: 1 }
    }, token)
    if (!r) return null
    const word = model.getWordUntilPosition(position)
    const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, position.column)
    return {
      incomplete: !Array.isArray(r) && r.isIncomplete,
      suggestions: (Array.isArray(r) ? r : r.items).map((i: L.CompletionItem): Suggestion => {
        const edit = i.textEdit
        return {
          source: i,
          from: model,
          label: i.labelDetails ? { label: i.label, ...i.labelDetails } : i.label,
          kind: monaco.languages.CompletionItemKind[KINDS[(i.kind ?? 1) - 1]],
          detail: i.detail,
          documentation: markdown(i.documentation),
          sortText: i.sortText,
          filterText: i.filterText,
          preselect: i.preselect,
          insertText: edit?.newText ?? i.insertText ?? i.label,
          insertTextRules: i.insertTextFormat === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
          range: !edit ? range : 'range' in edit ? fromRange(edit.range) : { insert: fromRange(edit.insert), replace: fromRange(edit.replace) },
          commitCharacters: i.commitCharacters,
          additionalTextEdits: textEdits(i.additionalTextEdits)
        }
      })
    }
  },
  async resolveCompletionItem(item, token) {
    const { source, from } = item as Suggestion
    if (!byPath.get(from.uri.fsPath)?.capabilities.completionProvider?.resolveProvider) return item
    const r: L.CompletionItem | null = await ask(from, 'completionProvider', 'completionItem/resolve', source, token)
    if (!r) return item
    return { ...item, detail: r.detail ?? item.detail, documentation: markdown(r.documentation) ?? item.documentation, additionalTextEdits: textEdits(r.additionalTextEdits) ?? item.additionalTextEdits }
  }
})

monaco.languages.registerHoverProvider('*', {
  async provideHover(model, position, token) {
    const r: L.Hover | null = await ask(model, 'hoverProvider', 'textDocument/hover', at(model, position), token)
    if (!r) return null
    return { range: r.range && fromRange(r.range), contents: [r.contents].flat().flatMap((c) => markdown(c) ?? []) }
  }
})

monaco.languages.registerSignatureHelpProvider('*', {
  signatureHelpTriggerCharacters: ['(', ','],
  async provideSignatureHelp(model, position, token) {
    const r: L.SignatureHelp | null = await ask(model, 'signatureHelpProvider', 'textDocument/signatureHelp', at(model, position), token)
    if (!r?.signatures.length) return null
    return {
      dispose() {},
      value: {
        activeSignature: r.activeSignature ?? 0,
        activeParameter: r.activeParameter ?? 0,
        signatures: r.signatures.map((s) => ({
          label: s.label,
          documentation: markdown(s.documentation),
          activeParameter: s.activeParameter ?? undefined,
          parameters: s.parameters?.map((p) => ({ label: p.label, documentation: markdown(p.documentation) })) ?? []
        }))
      }
    }
  }
})

monaco.languages.registerDefinitionProvider('*', {
  provideDefinition: async (model, position, token) => locations(await ask(model, 'definitionProvider', 'textDocument/definition', at(model, position), token))
})

monaco.languages.registerReferenceProvider('*', {
  provideReferences: async (model, position, context, token) =>
    locations(await ask(model, 'referencesProvider', 'textDocument/references', { ...at(model, position), context }, token))
})

monaco.languages.registerDocumentFormattingEditProvider('*', {
  async provideDocumentFormattingEdits(model, options, token) {
    return textEdits(await ask(model, 'documentFormattingProvider', 'textDocument/formatting', { textDocument: { uri: uriOf(model) }, options }, token) ?? undefined)
  }
})

function symbol(s: L.DocumentSymbol | L.SymbolInformation): monaco.languages.DocumentSymbol {
  const flat = 'location' in s
  return {
    name: s.name,
    detail: flat ? '' : (s.detail ?? ''),
    kind: s.kind - 1,
    tags: [],
    range: fromRange(flat ? s.location.range : s.range),
    selectionRange: fromRange(flat ? s.location.range : s.selectionRange),
    children: flat ? undefined : s.children?.map(symbol)
  }
}
monaco.languages.registerDocumentSymbolProvider('*', {
  async provideDocumentSymbols(model, token) {
    return (await ask(model, 'documentSymbolProvider', 'textDocument/documentSymbol', { textDocument: { uri: uriOf(model) } }, token))?.map(symbol)
  }
})

monaco.languages.registerRenameProvider('*', {
  async provideRenameEdits(model, position, newName, token) {
    const r: L.WorkspaceEdit | null = await ask(model, 'renameProvider', 'textDocument/rename', { ...at(model, position), newName }, token)
    const perFile: [string, L.TextEdit[]][] = r?.documentChanges
      ? r.documentChanges.flatMap((c) => ('edits' in c ? [[c.textDocument.uri, c.edits as L.TextEdit[]]] : []))
      : Object.entries(r?.changes ?? {})
    if (!perFile.length) return { edits: [], rejectReason: 'This can’t be renamed.' }
    for (const [uri] of perFile) {
      const path = pathOf(uri)
      await backgroundModel(path)
      // Open them, so there is somewhere to see and save the change.
      if (!getDoc(path)) openFile(path, { background: true })
    }
    await Promise.all(perFile.map(([uri]) => openDoc(pathOf(uri))))
    return { edits: perFile.flatMap(([uri, edits]) => edits.map((e) => ({ resource: monaco.Uri.parse(uri), versionId: undefined, textEdit: { range: fromRange(e.range), text: e.newText } }))) }
  }
})

monaco.editor.registerEditorOpener({
  openCodeEditor(_, resource, where) {
    if (resource.scheme !== 'file') return false
    const line = where ? ('startLineNumber' in where ? where.startLineNumber : where.lineNumber) : 1
    const column = where ? ('startColumn' in where ? where.startColumn : where.column) : 1
    openFile(resource.fsPath, { at: { line, column } })
    return true
  }
})
