/**
 * El sonido de los mensajes nuevos. Solo navegador.
 *
 * Se genera con Web Audio, sin archivo. El navegador no deja sonar nada hasta
 * que la persona haya tocado la página, así que el audio se prepara con su
 * primer clic o tecla. Con varias pestañas abiertas suena una sola.
 */

const MUTED_KEY = "chat-sound-off";
const LOCK = "chat-sound";
/** Lo que llega seguido suena una vez. */
const QUIET_MS = 1500;
/** Margen para que la pestaña que está mirando el chat se adelante y lo calle. */
const HEAD_START_MS = 150;

let context: AudioContext | null = null;
const changes = new Set<() => void>();

export function isChatSoundOn() {
  try {
    return window.localStorage.getItem(MUTED_KEY) !== "1";
  } catch {
    return true;
  }
}

export function setChatSound(on: boolean) {
  try {
    window.localStorage.setItem(MUTED_KEY, on ? "0" : "1");
  } catch {}
  for (const notify of changes) notify();
}

export function onChatSoundChange(listener: () => void) {
  changes.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    changes.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Deja el audio listo en cuanto la persona toque la página. */
export function prepareChatSound() {
  const unlock = () => {
    context ??= new AudioContext();
    if (context.state === "suspended") void context.resume().catch(() => {});
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
  return () => {
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
}

/** Ocupa el turno un momento; si otra pestaña ya lo tiene, no hace nada. */
function takeTurn(run: () => void) {
  const hold = () => {
    run();
    return new Promise<void>((resolve) => setTimeout(resolve, QUIET_MS));
  };
  if (!navigator.locks) return void hold();
  void navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
    if (lock) await hold();
  });
}

/** Dos notas cortas. */
function chime(audio: AudioContext) {
  [880, 1175].forEach((frequency, i) => {
    const start = audio.currentTime + i * 0.12;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, start);
    volume.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.25);
  });
}

export function ringChat() {
  setTimeout(() => {
    const audio = context;
    // Una pestaña que no puede sonar no le quita el turno a otra
    if (!audio || audio.state !== "running" || !isChatSoundOn()) return;
    takeTurn(() => chime(audio));
  }, HEAD_START_MS);
}

/** El mensaje ya se está viendo aquí: que las demás pestañas no suenen. */
export function hushChat() {
  takeTurn(() => {});
}
