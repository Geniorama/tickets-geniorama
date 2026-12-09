/**
 * ¿Esta pulsación de Enter debe enviar el mensaje?
 *
 * En el ordenador, Enter envía y Mayús+Enter salta de línea. En un móvil no:
 * el teclado en pantalla solo tiene Enter para escribir párrafos y ya hay un
 * botón de enviar, así que ahí Enter es siempre un salto de línea.
 */
export function enterSends(e: { key: string; shiftKey: boolean; nativeEvent: { isComposing: boolean } }): boolean {
  if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return false;
  return !window.matchMedia("(pointer: coarse)").matches;
}
