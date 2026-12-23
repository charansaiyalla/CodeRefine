/** Monaco colours that match the app theme. */
export function defineThemes(monaco) {
  monaco.editor.defineTheme("cr-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [{ token: "comment", foreground: "6b6f7b", fontStyle: "italic" }],
    colors: {
      "editor.background": "#111317",
      "editor.lineHighlightBackground": "#16181d",
      "editor.lineHighlightBorder": "#00000000",
      "editorLineNumber.foreground": "#41454f",
      "editorLineNumber.activeForeground": "#a1a5b0",
      "editor.selectionBackground": "#4fd1a533",
      "editorCursor.foreground": "#4fd1a5",
      "editorIndentGuide.background1": "#1d2027",
      "editorWidget.background": "#16181d",
      "editorWidget.border": "#2e323b",
      "scrollbarSlider.background": "#2e323b80",
      "diffEditor.insertedTextBackground": "#4fd1a522",
      "diffEditor.removedTextBackground": "#f0747022",
    },
  });
  monaco.editor.defineTheme("cr-light", {
    base: "vs",
    inherit: true,
    rules: [{ token: "comment", foreground: "868996", fontStyle: "italic" }],
    colors: {
      "editor.background": "#ffffff",
      "editor.lineHighlightBackground": "#f6f6f8",
      "editor.lineHighlightBorder": "#00000000",
      "editorLineNumber.foreground": "#c2c3cb",
      "editorLineNumber.activeForeground": "#50535e",
      "editor.selectionBackground": "#0e9a6e26",
      "editorCursor.foreground": "#0e9a6e",
      "diffEditor.insertedTextBackground": "#0e9a6e1f",
      "diffEditor.removedTextBackground": "#d6403a1a",
    },
  });
}

export const EDITOR_OPTIONS = {
  fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace",
  fontSize: 13.5,
  lineHeight: 22,
  fontLigatures: true,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  padding: { top: 16, bottom: 16 },
  renderLineHighlight: "line",
  smoothScrolling: true,
  cursorBlinking: "smooth",
  automaticLayout: true,
  tabSize: 4,
  wordWrap: "on",
  overviewRulerBorder: false,
  scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
};
