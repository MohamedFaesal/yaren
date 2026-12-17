export type CsvCell = string | number | null | undefined;

/** Saves rows as a CSV file that Excel opens with the right characters (UTF-8 with a byte-order mark). */
export function downloadCsv(fileName: string, rows: CsvCell[][]) {
  const escape = (value: CsvCell) => {
    const text = value == null ? "" : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const blob = new Blob([`\uFEFF${rows.map((row) => row.map(escape).join(",")).join("\r\n")}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
