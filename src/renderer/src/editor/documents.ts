import { useSyncExternalStore } from 'react'
import type { FileContent } from '../../../shared/editor'
import { api, attempt, filesChanged, toast } from '../store'
import { monaco } from './monaco'
import { baseName, setCloseCheck } from './tabs'

/** One open file. Every tab showing it shares this, so edits appear everywhere at once. */
export interface Doc {
  path: string
  model: monaco.editor.ITextModel
  /** What we last read or wrote; null once the file is gone. */
  version: string | null
  savedAt: number
  dirty: boolean
  /** The file changed underneath unsaved edits. Null contents: it was deleted. */
  conflict?: { disk: FileContent | null }
}

const docs = new Map<string, Doc>()
const opening = new Map<string, Promise<Doc>>()

let tick = 0
const listeners = new Set<() => void>()
function changed(): void {
  tick++
  void api.setUnsaved([...docs.values()].filter((d) => d.dirty).map((d) => d.path))
  listeners.forEach((l) => l())
}
export const useDocuments = (): number => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => tick)
export const getDoc = (path: string): Doc | undefined => docs.get(path)

type Hook = (doc: Doc) => void
export const hooks = { opened: [] as Hook[], saved: [] as Hook[], closing: [] as Hook[] }

const watch = (): void => void api.watchFiles([...docs.keys()])
const plain = (s: string): string => s.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')

export function openDoc(path: string): Promise<Doc> {
  const ready = docs.get(path)
  if (ready) return Promise.resolve(ready)
  let promise = opening.get(path)
  if (!promise) {
    promise = (async () => {
      const { text, version } = await api.readFile(path)
      const model = await backgroundModel(path, text)
      background.delete(path)
      const doc: Doc = { path, model, version, savedAt: model.getAlternativeVersionId(), dirty: false }
      docs.set(path, doc)
      model.onDidChangeContent(() => update(doc))
      watch()
      hooks.opened.forEach((h) => h(doc))
      changed()
      return doc
    })().finally(() => opening.delete(path))
    opening.set(path, promise)
  }
  return promise
}

function update(doc: Doc): void {
  const dirty = doc.model.getAlternativeVersionId() !== doc.savedAt
  if (dirty === doc.dirty) return
  doc.dirty = dirty
  changed()
}

// Files the language server points to but that aren't open, so previews of them work.
const background = new Set<string>()
const MAX_BACKGROUND = 200

export async function backgroundModel(path: string, known?: string): Promise<monaco.editor.ITextModel> {
  const uri = monaco.Uri.file(path)
  if (docs.has(path)) return docs.get(path)!.model
  const text = known ?? (await api.readFile(path)).text
  const existing = monaco.editor.getModel(uri)
  if (existing) {
    replaceText(existing, text)
    return existing
  }
  background.add(path)
  for (const old of [...background].slice(0, Math.max(0, background.size - MAX_BACKGROUND))) {
    background.delete(old)
    monaco.editor.getModel(monaco.Uri.file(old))?.dispose()
  }
  return monaco.editor.createModel(text, undefined, uri)
}

/** Change only the lines that differ, which keeps the cursor, folding and undo. */
function replaceText(model: monaco.editor.ITextModel, text: string): void {
  const before = model.getValue(monaco.editor.EndOfLinePreference.LF).split('\n')
  const after = plain(text).split('\n')
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let endBefore = before.length
  let endAfter = after.length
  if (start === endBefore && start === endAfter) return
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) endBefore--, endAfter--
  // Only added or only removed lines: include a neighbour, so there is a line to replace.
  if (start === endBefore || start === endAfter) {
    if (start > 0) start--
    else endBefore++, endAfter++
  }
  model.pushStackElement()
  model.pushEditOperations(
    null,
    [{ range: new monaco.Range(start + 1, 1, endBefore, model.getLineMaxColumn(endBefore)), text: after.slice(start, endAfter).join('\n') }],
    () => null
  )
  model.pushStackElement()
}

function adopt(doc: Doc, disk: FileContent): void {
  replaceText(doc.model, disk.text)
  doc.version = disk.version
  doc.savedAt = doc.model.getAlternativeVersionId()
  doc.conflict = undefined
  doc.dirty = false
  hooks.saved.forEach((h) => h(doc))
  changed()
}

async function changedOnDisk(path: string): Promise<void> {
  if (!docs.has(path)) return
  let disk: FileContent | null
  try {
    disk = await api.readFile(path)
  } catch (e) {
    if (!String(e).includes('ENOENT')) return toast(`${baseName(path)} changed and can no longer be read as text.`)
    disk = null
  }
  const doc = docs.get(path)
  if (!doc) return
  if (disk?.version === doc.version) {
    if (!doc.conflict) return
    doc.conflict = undefined // it changed back
  } else if (disk && (!doc.dirty || plain(disk.text) === doc.model.getValue(monaco.editor.EndOfLinePreference.LF))) {
    return adopt(doc, disk)
  } else {
    doc.conflict = { disk }
    if (!disk) {
      doc.savedAt = -1 // the only copy is now the one in the editor
      doc.dirty = true
    }
  }
  changed()
}

export async function save(path: string): Promise<boolean> {
  const doc = docs.get(path)
  if (!doc || (!doc.dirty && !doc.conflict)) return true
  if (doc.conflict) {
    toast('This file changed on disk. Choose which version to keep first.')
    return false
  }
  const at = doc.model.getAlternativeVersionId()
  const result = await api.writeFile(path, doc.model.getValue(monaco.editor.EndOfLinePreference.TextDefined, true), doc.version)
  if ('conflict' in result) {
    doc.conflict = { disk: result.conflict }
    changed()
    return false
  }
  doc.version = result.version
  doc.savedAt = at
  doc.dirty = doc.model.getAlternativeVersionId() !== at // typed while saving
  hooks.saved.forEach((h) => h(doc))
  changed()
  filesChanged()
  return true
}

export async function keepMine(doc: Doc): Promise<void> {
  doc.version = doc.conflict?.disk?.version ?? null
  doc.conflict = undefined
  doc.savedAt = -1
  doc.dirty = true
  await save(doc.path)
}

export function takeDisk(doc: Doc): void {
  if (doc.conflict?.disk) adopt(doc, doc.conflict.disk)
}

function close(path: string): void {
  const doc = docs.get(path)
  if (!doc) return
  hooks.closing.forEach((h) => h(doc))
  docs.delete(path)
  doc.model.dispose()
  watch()
  changed()
}

setCloseCheck(async (paths) => {
  for (const path of paths) {
    if (!docs.get(path)?.dirty) continue
    const answer = await api.askSave(baseName(path))
    if (answer === 'cancel' || (answer === 'save' && !(await save(path)))) return false
  }
  // After this turn, so the editors showing them are gone first.
  setTimeout(() => paths.forEach(close))
  return true
})

api.onEvent((e) => {
  if (e.kind !== 'file-changed') return
  void attempt(() => changedOnDisk(e.path))
  filesChanged()
})
