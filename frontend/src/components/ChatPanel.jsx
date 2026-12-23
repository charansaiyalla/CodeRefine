import { useEffect, useRef, useState } from "react";
import { ArrowUp, Copy, MessageSquare, RotateCcw, Square, TextSelect, X } from "lucide-react";
import { api } from "../services/api";
import { useToast } from "../context/contexts";

const STARTERS = ["Explain this code", "Why is it this complexity?", "How can I make it faster?", "Any edge cases I missed?"];

/**
 * "Ask about this code". Answers stream in token by token.
 * selection: text currently selected in the editor (sent as extra context).
 */
export default function ChatPanel({ code, language, path, selection, onClearSelection, messages, setMessages }) {
  const { toast } = useToast();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const abortRef = useRef(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (selection) inputRef.current?.focus();
  }, [selection]);

  const ask = async (question) => {
    question = question.trim();
    if (!question || busy) return;
    if (!code.trim()) return toast("Write some code first", "warning");
    const history = messages.filter((m) => !m.error).map(({ role, text }) => ({ role, text }));
    const sel = selection;
    setMessages((m) => [...m, { role: "user", text: question, selection: sel }, { role: "assistant", text: "", streaming: true }]);
    setInput("");
    onClearSelection?.();
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;

    const patchLast = (fn) => setMessages((m) => [...m.slice(0, -1), fn(m[m.length - 1])]);
    try {
      await api.chatStream({ code, language, path, question, history, selection: sel || "" }, (event) => {
        if (event.type === "delta") patchLast((last) => ({ ...last, text: last.text + event.text }));
        if (event.type === "error") patchLast((last) => ({ ...last, text: event.message, error: true }));
      }, controller.signal);
    } catch (err) {
      if (err.name !== "AbortError") patchLast((last) => ({ ...last, text: err.message, error: true }));
    } finally {
      patchLast((last) => ({ ...last, streaming: false, text: last.text || (last.error ? last.text : "Stopped.") }));
      setBusy(false);
      abortRef.current = null;
    }
  };

  return (
    <div className="chat">
      <div className="chat-list" ref={listRef}>
        {!messages.length ? (
          <div className="chat-empty">
            <div className="empty-icon">
              <MessageSquare />
            </div>
            <h3>Ask about this code</h3>
            <div className="chat-starters">
              {STARTERS.map((s) => (
                <button key={s} className="chip" onClick={() => ask(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, i) => <Message key={i} message={m} />)
        )}
      </div>

      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        {selection && (
          <div className="chat-selection">
            <TextSelect />
            <span>{selection.split("\n").length} selected line{selection.split("\n").length > 1 ? "s" : ""}</span>
            <button type="button" className="icon-btn icon-btn-xs" aria-label="Remove selection" onClick={onClearSelection}>
              <X />
            </button>
          </div>
        )}
        <div className="chat-input-row">
          <textarea
            ref={inputRef}
            className="chat-input"
            rows={1}
            value={input}
            placeholder={selection ? "Ask about the selection" : "Ask a question"}
            maxLength={2000}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                ask(input);
              }
            }}
          />
          {busy ? (
            <button type="button" className="icon-btn chat-send" aria-label="Stop" onClick={() => abortRef.current?.abort()}>
              <Square />
            </button>
          ) : (
            <button className="icon-btn chat-send" aria-label="Send" disabled={!input.trim()}>
              <ArrowUp />
            </button>
          )}
        </div>
        {messages.length > 0 && !busy && (
          <button type="button" className="chat-reset" onClick={() => setMessages([])}>
            <RotateCcw /> New chat
          </button>
        )}
      </form>
    </div>
  );
}

function Message({ message }) {
  if (message.role === "user") {
    return (
      <div className="msg msg-user">
        {message.selection && <pre className="msg-quote">{message.selection.slice(0, 400)}</pre>}
        <p>{message.text}</p>
      </div>
    );
  }
  return (
    <div className={`msg msg-ai ${message.error ? "msg-error" : ""}`}>
      {message.text ? <RichText text={message.text} /> : <span className="typing"><i /><i /><i /></span>}
      {message.streaming && message.text && <span className="caret" />}
    </div>
  );
}

/** Minimal formatting: fenced code blocks, inline `code` and **bold**. */
function RichText({ text }) {
  const { toast } = useToast();
  const parts = text.split(/```(\w*)\n?([\s\S]*?)(?:```|$)/g);
  const out = [];
  for (let i = 0; i < parts.length; i += 3) {
    if (parts[i]) {
      parts[i]
        .split(/\n{2,}/)
        .filter((p) => p.trim())
        .forEach((p, j) => out.push(<p key={`${i}-${j}`}>{inline(p)}</p>));
    }
    if (parts[i + 2] !== undefined) {
      const code = parts[i + 2].replace(/\n$/, "");
      out.push(
        <div className="msg-code" key={`c${i}`}>
          <button
            className="icon-btn icon-btn-xs"
            aria-label="Copy code"
            onClick={() => navigator.clipboard.writeText(code).then(() => toast("Copied", "success"))}
          >
            <Copy />
          </button>
          <pre>{code}</pre>
        </div>
      );
    }
  }
  return out;
}

function inline(text) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((piece, i) => {
    if (piece.startsWith("`") && piece.endsWith("`") && piece.length > 2) return <code key={i}>{piece.slice(1, -1)}</code>;
    if (piece.startsWith("**") && piece.endsWith("**") && piece.length > 4) return <strong key={i}>{piece.slice(2, -2)}</strong>;
    return piece;
  });
}
