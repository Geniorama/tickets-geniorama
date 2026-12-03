"use client";

import { useEffect, useRef, useState } from "react";
import { Smile } from "lucide-react";

const list = (emojis: string) => emojis.split(" ");

/** Una selección corta: para el resto está el teclado de emojis del sistema. */
const GROUPS = [
  { label: "Caras", icon: "😀", emojis: list("😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤪 🤗 🤭 🤫 🤔 🤨 😐 😶 😏 😒 🙄 😬 😌 😴 🤒 🤯 🥳 😎 🤓 🧐 😕 😟 😮 😲 😳 🥺 😢 😭 😱 😖 😞 😓 😩 🥱 😤 😠 🤬 💀 🤖") },
  { label: "Gestos", icon: "👍", emojis: list("👍 👎 👌 🤌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🖐️ 👋 👏 🙌 👐 🤝 🙏 ✍️ 💪 👀 🧠 🫡 🙋 🤦 🤷") },
  { label: "Trabajo", icon: "💼", emojis: list("💼 💻 🖥️ 📱 ⌨️ 🖱️ 📧 📨 📎 📌 📍 📅 🗓️ ⏰ ⏳ 📈 📉 📊 📋 📝 ✏️ 🔍 🔒 🔑 🔧 🛠️ ⚙️ 🐛 🚀 💡 🎯 🏆 💰 💳 🧾 📦 🔔 📣 🎨 🧞") },
  { label: "Símbolos", icon: "✅", emojis: list("✅ ☑️ ✔️ ❌ ⚠️ 🚨 ⛔ ❓ ❗ 💯 🔥 ✨ ⭐ 🌟 💥 ⚡ ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 🟢 🟡 🔴 🔵 ⬆️ ⬇️ ➡️ ⬅️ 🔁 ➕ ➖ 🆗 🆕") },
  { label: "Celebración y comida", icon: "🎉", emojis: list("🎉 🎊 🎂 🎁 🎈 🥂 🍻 ☕ 🍵 🥤 🍕 🍔 🌮 🍩 🍪 🍰 🍫 🍎 🥑 🌞 🌙 🌧️ 🌈 🌱 🐶 🐱 🦄 🎵 ⚽ ✈️") },
];

/** Botón con un panel de emojis. Sigue abierto para poder poner varios seguidos. */
export function EmojiPicker({ onPick, onDismiss }: { onPick: (emoji: string) => void; onDismiss: () => void }) {
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState(0);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  return (
    <div
      ref={root}
      className="shrink-0"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.preventDefault();
        setOpen(false);
        onDismiss();
      }}
    >
      <button
        type="button"
        data-compact
        onClick={() => setOpen((v) => !v)}
        aria-label="Emojis"
        aria-expanded={open}
        title="Emojis"
        className="mb-1.5 flex h-10 w-10 items-center justify-center rounded-lg"
        style={{ border: "1px solid var(--chat-divider)", color: open ? "#fd1384" : "var(--app-body-text)" }}
      >
        <Smile className="h-4 w-4" />
      </button>

      {open && (
        // Se coloca respecto al formulario, para que en pantallas angostas no se salga
        <div
          role="dialog"
          aria-label="Elegir emoji"
          className="absolute bottom-full left-0 z-30 mb-2 w-full max-w-80 rounded-xl p-2 shadow-lg"
          style={{ border: "1px solid var(--chat-divider)", backgroundColor: "var(--app-card-bg)" }}
        >
          <div className="mb-1.5 flex gap-1 pb-1.5" style={{ borderBottom: "1px solid var(--chat-divider)" }}>
            {GROUPS.map((g, i) => (
              <button
                key={g.label}
                type="button"
                data-compact
                onClick={() => setGroup(i)}
                aria-label={g.label}
                aria-pressed={i === group}
                title={g.label}
                className="flex h-8 flex-1 items-center justify-center rounded-lg text-lg"
                style={{ backgroundColor: i === group ? "rgba(253,19,132,0.16)" : "transparent" }}
              >
                {g.icon}
              </button>
            ))}
          </div>
          <div className="grid max-h-48 grid-cols-8 gap-0.5 overflow-y-auto">
            {GROUPS[group].emojis.map((emoji) => (
              <button
                key={emoji}
                type="button"
                data-compact
                onClick={() => onPick(emoji)}
                className="flex aspect-square items-center justify-center rounded-lg text-xl hover:bg-pink-500/15"
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
