import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import CssWorker from 'monaco-editor/language/css/css.worker?worker'
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker'
import JsonWorker from 'monaco-editor/language/json/json.worker?worker'

self.MonacoEnvironment = {
  getWorker: (_, label) => {
    if (label === 'json') return new JsonWorker()
    if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker()
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new HtmlWorker()
    return new EditorWorker()
  }
}

// Monaco's own TypeScript support can't see the project's other files. The language server can.
for (const d of [monaco.typescript.typescriptDefaults, monaco.typescript.javascriptDefaults]) {
  d.setModeConfiguration({})
  d.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: true, noSuggestionDiagnostics: true })
}

monaco.editor.defineTheme('desk-light', { base: 'vs', inherit: true, rules: [], colors: { 'editor.background': '#fbfaf7', 'editorGutter.background': '#fbfaf7', 'editorStickyScroll.background': '#fbfaf7', 'minimap.background': '#fbfaf7' } })
monaco.editor.defineTheme('desk-dark', { base: 'vs-dark', inherit: true, rules: [], colors: { 'editor.background': '#1d1c1a', 'editorGutter.background': '#1d1c1a', 'editorStickyScroll.background': '#1d1c1a', 'minimap.background': '#1d1c1a' } })
const dark = matchMedia('(prefers-color-scheme: dark)')
const applyTheme = (): void => monaco.editor.setTheme(dark.matches ? 'desk-dark' : 'desk-light')
dark.addEventListener('change', applyTheme)
applyTheme()

export const editorOptions = {
  automaticLayout: true,
  fontFamily: "'Ubuntu Mono', 'DejaVu Sans Mono', monospace",
  fontSize: 14.5,
  fixedOverflowWidgets: true, // popups may reach outside their pane
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  smoothScrolling: true,
  padding: { top: 6 }
} satisfies monaco.editor.IStandaloneEditorConstructionOptions

export { monaco }
