"use client";

import { useState, useRef, useEffect } from "react";
import { AtSign } from "lucide-react";
import { getMentionableUsers } from "@/actions/user.actions";
import { runAction } from "@/lib/run-action";
import { REF_KIND_LABEL, refToken, type RefSuggestion } from "@/lib/refs";

type User = { id: string; name: string };

type Suggestion = { key: string; label: string; detail?: string; token: string };

const userSuggestion = (u: User): Suggestion => ({ key: u.id, label: u.name, token: `@[${u.name}](${u.id})` });

const refSuggestion = (r: RefSuggestion): Suggestion => ({
  key: `${r.kind}:${r.id}`,
  label: r.label,
  detail: [REF_KIND_LABEL[r.kind], r.detail].filter(Boolean).join(" · "),
  token: refToken(r),
});

interface Props {
  placeholder?: string;
  rows?: number;
  required?: boolean;
  style?: React.CSSProperties;
  className?: string;
  /** Nombre del campo en el FormData (default: "body") */
  name?: string;
  maxLength?: number;
  /** A quién se puede mencionar. Sin esto, la lista general de la plataforma. */
  users?: User[];
  /** Teclas que no se quedó el desplegable de menciones. */
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  /** Con esto, `#` busca tickets, tareas y proyectos para citarlos. */
  searchRefs?: (query: string) => Promise<RefSuggestion[]>;
}

/**
 * Textarea con soporte de menciones @[Name](id).
 * Es un input no controlado — form.reset() funciona normalmente.
 * El dropdown aparece al escribir @ y filtra usuarios por nombre; con
 * `searchRefs`, también al escribir #.
 */
export function MentionTextarea({
  placeholder,
  rows = 3,
  required,
  style,
  className,
  name = "body",
  maxLength,
  users: fixedUsers,
  onKeyDown,
  searchRefs,
}: Props) {
  // Solo para lógica del dropdown; el DOM del textarea es fuente de verdad
  const [internalValue, setInternalValue] = useState("");
  const [users, setUsers] = useState<User[]>([]);
  const [usersLoaded, setUsersLoaded] = useState(false);
  const [mentionStart, setMentionStart] = useState(-1);
  const [query, setQuery] = useState("");
  const [filtered, setFiltered] = useState<Suggestion[]>([]);
  /** Última pulsación atendida: una búsqueda que llega tarde se descarta. */
  const latest = useRef(0);
  const [showDropdown, setShowDropdown] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Cerrar al hacer clic fuera
  useEffect(() => {
    function onMouseDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, []);

  async function loadUsers(): Promise<User[]> {
    if (fixedUsers) return fixedUsers;
    if (usersLoaded) return users;
    const r = await runAction(() => getMentionableUsers());
    // Sin respuesta no se marca como cargada: se reintenta en la próxima mención.
    if (!r.ok) return [];
    setUsers(r.data);
    setUsersLoaded(true);
    return r.data;
  }

  function openList(start: number, q: string, matches: Suggestion[]) {
    if (matches.length === 0) {
      setShowDropdown(false);
      return;
    }
    setMentionStart(start);
    setQuery(q);
    setFiltered(matches);
    setShowDropdown(true);
    setActiveIdx(0);
  }

  async function handleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const val = e.target.value;
    setInternalValue(val);
    const turn = ++latest.current;

    const cursor = e.target.selectionStart ?? val.length;
    const before = val.slice(0, cursor);

    // Manda el disparador que esté más cerca del cursor
    const atIdx = before.lastIndexOf("@");
    const hashIdx = searchRefs ? before.lastIndexOf("#") : -1;

    if (searchRefs && hashIdx > atIdx) {
      const q = before.slice(hashIdx + 1);
      // Solo al empezar palabra, y no «# Título» ni una referencia ya puesta
      const startsWord = hashIdx === 0 || /[\s(]/.test(before[hashIdx - 1]);
      if (startsWord && !/^\s|[\n[\]]/.test(q) && q.length <= 40) {
        // Una pausa corta para no buscar con cada letra
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (turn !== latest.current) return;
        const found = await searchRefs(q).catch(() => []);
        if (turn !== latest.current) return;
        openList(hashIdx, q, found.map(refSuggestion));
        return;
      }
    } else if (atIdx !== -1) {
      const q = before.slice(atIdx + 1);
      // Si ya tiene corchete es un mention ya insertado
      if (!q.includes("[")) {
        const allUsers = await loadUsers();
        if (turn !== latest.current) return;
        const matches = allUsers.filter((u) => u.name.toLowerCase().includes(q.toLowerCase())).slice(0, 8);
        openList(atIdx, q, matches.map(userSuggestion));
        return;
      }
    }

    setShowDropdown(false);
  }

  function insertMention(item: Suggestion) {
    const textarea = textareaRef.current;
    if (!textarea) return;
    latest.current++;

    const before = internalValue.slice(0, mentionStart);
    const after = internalValue.slice(mentionStart + 1 + query.length);
    const newValue = `${before}${item.token} ${after}`;

    // Actualizar DOM (uncontrolled) y estado
    textarea.value = newValue;
    setInternalValue(newValue);
    setShowDropdown(false);

    // Cursor al final de lo insertado, en el acto: si se aplazara, lo tecleado
    // enseguida caería fuera de sitio
    textarea.focus();
    const newPos = before.length + item.token.length + 1;
    textarea.setSelectionRange(newPos, newPos);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (!showDropdown || filtered.length === 0) {
      // Enter envía: una búsqueda pendiente ya no debe abrir nada
      if (e.key === "Enter") latest.current++;
      onKeyDown?.(e);
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      insertMention(filtered[activeIdx]);
    } else if (e.key === "Escape") {
      setShowDropdown(false);
    }
  }

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      <textarea
        ref={textareaRef}
        name={name}
        defaultValue=""
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        rows={rows}
        required={required}
        style={style}
        className={className}
        maxLength={maxLength}
        aria-label={placeholder}
      />

      {/* Dropdown de menciones */}
      {showDropdown && filtered.length > 0 && (
        <div
          style={{
            position: "absolute",
            bottom: "calc(100% + 0.25rem)",
            left: 0,
            zIndex: 50,
            backgroundColor: "#1a0a10",
            border: "1px solid #fd1384",
            borderRadius: "0.5rem",
            boxShadow: "0 4px 20px rgba(253,19,132,0.25)",
            minWidth: "14rem",
            maxWidth: "100%",
            maxHeight: "13rem",
            overflowY: "auto",
          }}
        >
          <div
            style={{
              padding: "0.375rem 0.75rem 0.25rem",
              borderBottom: "1px solid rgba(253,19,132,0.3)",
            }}
          >
            <span
              style={{
                fontSize: "0.6875rem",
                fontWeight: 600,
                letterSpacing: "0.05em",
                color: "rgba(253,19,132,0.7)",
              }}
            >
              {filtered[0].token.startsWith("#") ? "CITAR" : "MENCIONAR"}
            </span>
          </div>
          {filtered.map((item, idx) => (
            <button
              key={item.key}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                insertMention(item);
              }}
              style={{
                width: "100%",
                textAlign: "left",
                padding: "0.5rem 0.75rem",
                fontSize: "0.875rem",
                color: idx === activeIdx ? "#fd1384" : "#f0d0e0",
                backgroundColor:
                  idx === activeIdx ? "rgba(253,19,132,0.2)" : "transparent",
                border: "none",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
              }}
            >
              {item.token.startsWith("@") && (
                <AtSign
                  style={{
                    width: "0.75rem",
                    height: "0.75rem",
                    flexShrink: 0,
                    color: "#fd1384",
                  }}
                />
              )}
              <span style={{ minWidth: 0 }}>
                <span style={{ display: "block" }}>{item.label}</span>
                {item.detail && <span style={{ display: "block", fontSize: "0.6875rem", opacity: 0.65 }}>{item.detail}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
