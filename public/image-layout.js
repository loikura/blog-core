export function splitLayoutBlocks(blocks) {
  return blocks.flatMap(block => {
    if (typeof block.text !== 'string') return [block];
    const parts = [];
    let start = 0;
    const add = end => {
      const text = block.text.slice(start, end);
      if (text.trim()) {
        const links = block.links?.filter(link => link.start >= start && link.end <= end)
          .map(link => ({ ...link, start: link.start - start, end: link.end - start }));
        parts.push(links?.length ? { text, links } : { text });
      }
      start = end;
    };
    for (const gap of block.text.matchAll(/\r?\n[ \t]*\r?\n(?:[ \t]*\r?\n)*/g)) add(gap.index + gap[0].length);
    add(block.text.length);
    return parts;
  });
}

export function layoutItems(blocks, cover) {
  const items = splitLayoutBlocks(blocks);
  if (cover) items.splice(cover.index ?? 0, 0, { id: 'cover', layout: cover.layout });
  return items;
}

export function pictureSize(width) {
  return Math.max(25, Math.min(100, Math.round(width)));
}

export function parsePictureLayout(value) {
  if (!value || !['left', 'center', 'right'].includes(value.align) ||
      !Number.isInteger(value.width) || value.width < 25 || value.width > 100) return null;
  return { width: value.width, align: value.align };
}
