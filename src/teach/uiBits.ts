import { copyText, downloadText } from "./csv";

export function unitBadge(unit: string): string {
  return `<span class="unit-badge">${unit}</span>`;
}

export function observerBanner(): string {
  return `<p class="observer-note">Teacher Measurements — observer only, not readable by robot code</p>`;
}

export function bindCsvButtons(
  root: ParentNode,
  copySel: string,
  downloadSel: string,
  filename: string,
  getCsv: () => string,
): void {
  root.querySelector(copySel)?.addEventListener("click", () => void copyText(getCsv()));
  root.querySelector(downloadSel)?.addEventListener("click", () => downloadText(filename, getCsv()));
}
