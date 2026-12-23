import { useEffect, useRef, useState } from "react";
import Editor from "@monaco-editor/react";
import { useTheme } from "../context/contexts";
import { EDITOR_OPTIONS, defineThemes } from "../lib/monaco";

const SEVERITY = { critical: 8, high: 8, medium: 4, low: 2 };

/**
 * Props:
 *  issues   - [{line, severity, message}] shown as squiggles in the gutter
 *  editorRef - receives the Monaco editor instance (for jump-to-line)
 *  commands - {analyze, save} bound to Ctrl+Enter / Ctrl+S
 */
export default function CodeEditor({ value, onChange, language, issues = [], editorRef, commands }) {
  const { theme } = useTheme();
  const [monaco, setMonaco] = useState(null);
  const commandsRef = useRef(commands);

  useEffect(() => {
    commandsRef.current = commands;
  });

  useEffect(() => {
    const editor = editorRef?.current;
    const model = editor?.getModel();
    if (!monaco || !model) return;
    const max = model.getLineCount();
    monaco.editor.setModelMarkers(
      model,
      "coderefine",
      issues
        .filter((i) => i.line && i.line <= max)
        .map((i) => ({
          startLineNumber: i.line,
          endLineNumber: i.line,
          startColumn: model.getLineFirstNonWhitespaceColumn(i.line) || 1,
          endColumn: model.getLineMaxColumn(i.line),
          message: i.message,
          severity: SEVERITY[i.severity] || 4,
          source: "CodeRefine",
        }))
    );
  }, [issues, monaco, editorRef, value]);

  return (
    <div className="code-editor">
      <Editor
        value={value}
        onChange={(v) => onChange(v ?? "")}
        language={language}
        theme={theme === "dark" ? "cr-dark" : "cr-light"}
        beforeMount={defineThemes}
        onMount={(editor, m) => {
          if (editorRef) editorRef.current = editor;
          editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => commandsRef.current?.analyze?.());
          editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => commandsRef.current?.save?.());
          setMonaco(m);
        }}
        options={EDITOR_OPTIONS}
        loading={<div className="spinner" />}
      />
    </div>
  );
}
