// A GET through the Blob delivery edge can expose a weak representation ETag.
// Conditional writes use the storage API's canonical, strong metadata ETag.
// Never substitute an unrelated metadata version for the data that was read.
export function canonicalWriteETag(readTag, headTag) {
  if (typeof readTag !== 'string' || typeof headTag !== 'string' || !readTag || !headTag ||
      headTag.startsWith('W/') || /[\r\n]/.test(readTag+headTag)) return null;
  const unweak = tag => tag.startsWith('W/') ? tag.slice(2) : tag;
  const unquote = tag => tag.startsWith('"') && tag.endsWith('"') ? tag.slice(1,-1) : tag;
  return unquote(unweak(readTag))===unquote(headTag) ? headTag : null;
}
