// The receiver considers the first 300 nonblank CSV records, including the header.
// Bound the local read before decoding, and reject files it would silently truncate.
export async function readDictionaryCsv(file) {
  if (!file) throw new Error('יש לבחור קובץ CSV.');
  if (file.size > 1024 * 1024) throw new Error('גודל קובץ ה-CSV מוגבל ל-1 MiB.');
  const csv = await file.text();
  // Hide quoted field contents so embedded CR/LF do not count as record boundaries.
  const records = csv.replace(/(^|[,\t\r\n])[^\S\t\r\n]*"(?:[^"]|"")*"(?=[^\S\t\r\n]*(?:[,\t\r\n]|$))/g, '$1x');
  if (records.split(/\r\n|[\r\n]/).filter(line => line.trim()).length > 300) {
    throw new Error('יש לפצל את הקובץ לעד 300 שורות לא ריקות בכל קובץ, כולל הכותרת.');
  }
  return csv;
}

export function downloadDictionaryCsv(csv) {
  if (typeof csv !== 'string' || !csv.trim()) throw new Error('לא התקבל קובץ CSV מהשרת.');
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  try {
    link.href = url;
    link.download = 'typebridge-dictionary.csv';
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
