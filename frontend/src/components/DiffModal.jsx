import { useEffect, useRef } from "react";
import { DiffEditor } from "@monaco-editor/react";
import { Check } from "lucide-react";
import Modal from "./Modal";
import { useTheme } from "../context/contexts";
import { EDITOR_OPTIONS, defineThemes } from "../lib/monaco";

export default function DiffModal({ original, modified, language, onApply, onClose }) {
  const { theme } = useTheme();
  const diffRef = useRef(null);

  useEffect(
    () => () => {
      const editor = diffRef.current;
      const models = editor?.getModel();
      editor?.setModel(null);
      models?.original?.dispose();
      models?.modified?.dispose();
    },
    []
  );
  return (
    <Modal
      wide
      title="Original vs. rewrite"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Close</button>
          <button className="btn btn-primary" onClick={onApply}>
            <Check /> Apply rewrite
          </button>
        </>
      }
    >
      <div className="diff-wrap">
        <DiffEditor
          original={original}
          modified={modified}
          language={language}
          theme={theme === "dark" ? "cr-dark" : "cr-light"}
          beforeMount={defineThemes}
          onMount={(editor) => {
            diffRef.current = editor;
          }}
          // Avoids "TextModel got disposed before DiffEditorWidget model got reset" on close;
          // the models are disposed in the effect cleanup below instead.
          keepCurrentOriginalModel
          keepCurrentModifiedModel
          options={{ ...EDITOR_OPTIONS, readOnly: true, renderSideBySide: true, wordWrap: "off" }}
          loading={<div className="spinner" />}
        />
      </div>
    </Modal>
  );
}
