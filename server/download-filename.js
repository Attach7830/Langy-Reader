// Leave room for the prefix and suffix on filesystems with a 255-byte limit.
export function downloadTitle(title) {
  const clean = title.toWellFormed().replace(/[\p{Cc}\p{Bidi_Control}<>:"/\\|?*]/gu, ' ').replace(/\s+/gu, ' ').trim();
  return [...clean].slice(0, 57).join('').replace(/^[. ]+|[. ]+$/gu, '') || 'Book';
}
