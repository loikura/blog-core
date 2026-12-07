export function safeLink(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https?:\/\//i.test(value.trim())) return null;
  try {
    const url = new URL(value.trim());
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.href.length <= 2048
      ? url.href
      : null;
  } catch {
    return null;
  }
}
