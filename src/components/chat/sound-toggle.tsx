"use client";

import { useSyncExternalStore } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { isChatSoundOn, onChatSoundChange, ringChat, setChatSound } from "@/lib/chat/sound";

/** Apaga o enciende el sonido de los mensajes en este navegador. */
export function SoundToggle() {
  const on = useSyncExternalStore(onChatSoundChange, isChatSoundOn, () => true);
  const label = on ? "Silenciar los mensajes" : "Activar el sonido de los mensajes";
  return (
    <button
      type="button"
      data-compact
      onClick={() => {
        setChatSound(!on);
        // Al encenderlo se oye cómo suena
        if (!on) ringChat();
      }}
      aria-label={label}
      title={label}
      className="flex h-8 w-8 items-center justify-center rounded-lg"
      style={{ border: "1px solid var(--chat-divider)", color: on ? "var(--app-body-text)" : "var(--app-text-muted)" }}
    >
      {on ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
    </button>
  );
}
