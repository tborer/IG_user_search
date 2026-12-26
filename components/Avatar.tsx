/** A lead's profile image, or the first letter of the username when there isn't one. */
export default function Avatar({ username, src, size }: { username: string; src: string | null; size: number }) {
  const box = { width: size, height: size, fontSize: Math.round(size * 0.42) };
  if (!src) {
    return <span className="avatar" style={box} aria-hidden="true">{username.replace(/[._]/g, "").charAt(0).toUpperCase() || "@"}</span>;
  }
  // Already small and private to this login, so Next's image optimizer isn't used.
  // Not draggable itself, so that dragging it on the board moves the whole card.
  return <img className="avatar" style={box} src={src} alt={`Profile image of @${username}`} width={size} height={size} loading="lazy" draggable={false} />;
}
