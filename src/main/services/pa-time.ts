export function paMalaysiaNow(date = new Date()): { instantUtc: string; localDateTime: string; localDate: string } {
  const localDateTime = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23' }).format(date);
  return { instantUtc: date.toISOString(), localDateTime, localDate: localDateTime.slice(0, 10) };
}
