export function UnreadBadge({
  count,
  inverted = false,
}: {
  count: number;
  /** Sobre un fondo rosa (la entrada activa del menú). */
  inverted?: boolean;
}) {
  if (count <= 0) return null;
  return (
    <span
      className="inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-[0.6875rem] font-bold leading-5"
      style={inverted ? { backgroundColor: "#ffffff", color: "#fd1384" } : { backgroundColor: "#fd1384", color: "#ffffff" }}
      aria-label={`${count} sin leer`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
