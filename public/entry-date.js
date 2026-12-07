const days = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long', timeZone: 'Asia/Shanghai' });

export function showEntryDate(time, timestamp) {
  const date = new Date(timestamp ?? '');
  time.hidden = Number.isNaN(date.getTime());
  if (!time.hidden) {
    time.dateTime = date.toISOString();
    time.textContent = days.format(date);
    time.title = '发布日期';
  }
}
