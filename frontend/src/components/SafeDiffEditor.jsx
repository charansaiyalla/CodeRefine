import { useEffect, useRef } from "react";
import { DiffEditor } from "@monaco-editor/react";
import { useTheme } from "../context/contexts";
import { EDITOR_OPTIONS, defineThemes } from "../lib/monaco";

/**
 * Read-only Monaco diff editor. It disposes its own models after resetting the widget, because
 * letting the wrapper do it logs "TextModel got disposed before DiffEditorWidget model got reset".
 */
export default function SafeDiffEditor({ original, modified, language, onMount, options }) {
  const { theme } = useTheme();
  const ref = useRef(null);

  useEffect(
    () => () => {
      const editor = ref.current;
      const models = editor?.getModel();
      editor?.setModel(null);
      models?.original?.dispose();
      models?.modified?.dispose();
    },
    []
  );

  return (
    <DiffEditor
      original={original}
      modified={modified}
      language={language}
      theme={theme === "dark" ? "cr-dark" : "cr-light"}
      beforeMount={defineThemes}
      onMount={(editor) => {
        ref.current = editor;
        onMount?.(editor);
      }}
      keepCurrentOriginalModel
      keepCurrentModifiedModel
      options={{
        ...EDITOR_OPTIONS,
        readOnly: true,
        renderSideBySide: true,
        renderSideBySideInlineBreakpoint: 560,
        wordWrap: "off",
        ...options,
      }}
      loading={<div className="skeleton skeleton-fill" />}
    />
  );
}
