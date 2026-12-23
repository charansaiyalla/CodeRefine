import { useEffect, useRef, useState } from "react";
import Editor from "@monaco-editor/react";
import { useTheme } from "../context/contexts";
import { EDITOR_OPTIONS, defineThemes } from "../lib/monaco";

const SEVERITY = { critical: 8, high: 8, medium: 4, low: 2 };

/**
 * Props:
 *  path        model URI; one Monaco model per file keeps undo history per file
 *  issues      [{line, severity, message}] shown as squiggles in the gutter
 *  editorRef   receives the Monaco editor instance (for jump-to-line)
 *  commands    {analyze, save, run, palette, ask} bound to editor shortcuts
 *  onSelection (text) the current selection, "" when nothing is selected
 *  readOnly    shared view
 */
export default function CodeEditor({ path, value, onChange, language, issues = [], editorRef, commands, onSelection, readOnly = false }) {
  const { theme } = useTheme();
  const [monaco, setMonaco] = useState(null);
  const commandsRef = useRef(commands);
  const selectionRef = useRef(onSelection);

  useEffect(() => {
    commandsRef.current = commands;
    selectionRef.current = onSelection;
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
  }, [issues, monaco, editorRef, value, path]);

  return (
    <div className="code-editor">
      <Editor
        path={path}
        value={value}
        onChange={(v) => onChange?.((v ?? "").replace(/\r\n?/g, "\n"))}
        language={language}
        theme={theme === "dark" ? "cr-dark" : "cr-light"}
        beforeMount={defineThemes}
        onMount={(editor, m) => {
          if (editorRef) editorRef.current = editor;
          // Always LF, so saved code, diffs and line counts don't depend on the OS (Windows defaults to CRLF).
          const lf = () => editor.getModel()?.setEOL(m.editor.EndOfLineSequence.LF);
          lf();
          editor.onDidChangeModel(lf);
          const run = (name) => () => commandsRef.current?.[name]?.();
          editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, run("analyze"));
          editor.addCommand(m.KeyMod.CtrlCmd | m.KeyMod.Shift | m.KeyCode.Enter, run("run"));
          editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, run("save"));
          // Monaco uses Ctrl+K as a chord prefix; the app's palette wins.
          editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyK, run("palette"));
          if (!readOnly) {
            editor.addAction({
              id: "coderefine.ask",
              label: "Ask CodeRefine about this",
              contextMenuGroupId: "navigation",
              contextMenuOrder: 0,
              precondition: "editorHasSelection",
              run: run("ask"),
            });
          }
          let timer;
          editor.onDidChangeCursorSelection(() => {
            clearTimeout(timer);
            timer = setTimeout(() => {
              const sel = editor.getSelection();
              const text = sel && !sel.isEmpty() ? editor.getModel()?.getValueInRange(sel) ?? "" : "";
              selectionRef.current?.(text.trim() ? text : "");
            }, 150);
          });
          setMonaco(m);
        }}
        options={{ ...EDITOR_OPTIONS, readOnly, domReadOnly: readOnly }}
        loading={<div className="skeleton skeleton-fill" />}
      />
    </div>
  );
}
