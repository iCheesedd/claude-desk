import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import CssWorker from 'monaco-editor/language/css/css.worker?worker'
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker'
import JsonWorker from 'monaco-editor/language/json/json.worker?worker'
import { customColours, isDark, onAppearanceChange } from '../appearance'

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

/** Gives every editor the app's colours. In a custom style, code keeps its light or dark highlighting. */
function applyTheme(): void {
  const colours = customColours()
  if (!colours) return monaco.editor.setTheme(isDark() ? 'desk-dark' : 'desk-light')

  const { borders, background, text, foreground } = colours
  monaco.editor.defineTheme('desk-custom', {
    base: isDark() ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': background,
      'editorGutter.background': background,
      'editorStickyScroll.background': background,
      'minimap.background': background,
      'editor.foreground': text,
      'editorWidget.background': foreground,
      'editorWidget.foreground': text,
      'editorWidget.border': borders
    }
  })
  monaco.editor.setTheme('desk-custom')
}

onAppearanceChange(applyTheme)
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
