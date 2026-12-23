export interface ChecklistItem {
  id: "header" | "constants" | "attribution";
  label: string;
  ok: boolean;
  hint: string;
}

const MAGIC_NUMBERS = ["77", "102", "115", "122", "128", "255", "180", "30", "40"];

function commentText(source: string): string {
  const blocks = source.match(/\/\*[\s\S]*?\*\//g) ?? [];
  const lines = source.split("\n").filter((line) => line.trim().startsWith("//"));
  return `${blocks.join("\n")}\n${lines.join("\n")}`;
}

function hasHeaderBlock(source: string): boolean {
  const trimmed = source.replace(/^\uFEFF/, "").trimStart();
  if (trimmed.startsWith("/*")) {
    const end = trimmed.indexOf("*/");
    return end > 8 && trimmed.slice(2, end).trim().length >= 12;
  }
  const headerLines: string[] = [];
  for (const line of trimmed.split("\n")) {
    const t = line.trim();
    if (!t) {
      if (headerLines.length) break;
      continue;
    }
    if (t.startsWith("//")) headerLines.push(t.slice(2).trim());
    else break;
  }
  return headerLines.join(" ").length >= 12;
}

function unexplainedMagicNumbers(source: string): string[] {
  const comments = commentText(source).toLowerCase();
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/.*$/gm, " ");
  const found: string[] = [];
  for (const n of MAGIC_NUMBERS) {
    const used = new RegExp(`\\b${n}\\b`).test(code);
    if (!used) continue;
    const explained =
      comments.includes(n) ||
      (n === "77" && (comments.includes("30%") || comments.includes("30 %") || comments.includes("30 percent"))) ||
      (n === "102" && (comments.includes("40%") || comments.includes("40 %") || comments.includes("aux") || comments.includes("precision")));
    if (!explained) found.push(n);
  }
  return found;
}

function hasAttribution(source: string): boolean {
  const text = source.toLowerCase();
  return (
    /#include\s*<arduino\.h>/.test(text) ||
    /#include\s*"config\.h"/.test(text) ||
    /#include\s*"autonomous\.h"/.test(text) ||
    /clyde|firmware|arduino|pokeybots|abc\s*robokits|attribution|based on/.test(text)
  );
}

/** Teaching hints only. Never used to block compile or run. */
export function checkDocumentation(source: string): ChecklistItem[] {
  const headerOk = hasHeaderBlock(source);
  const missing = unexplainedMagicNumbers(source);
  const constantsOk = missing.length === 0;
  const attributionOk = hasAttribution(source);
  return [
    {
      id: "header",
      label: "Header comment block",
      ok: headerOk,
      hint: headerOk
        ? "A short header explains what this routine does."
        : "Add a few comment lines at the top: goal, timing, and that the robot has no distance sensor.",
    },
    {
      id: "constants",
      label: "Comments for numeric constants",
      ok: constantsOk,
      hint: constantsOk
        ? "Magic numbers such as 77 or 102 have nearby comments."
        : `Explain numbers like ${missing.join(", ")} (for example, 77 = 30% of 255, 102 = Precision 40%).`,
    },
    {
      id: "attribution",
      label: "Library / attribution note",
      ok: attributionOk,
      hint: attributionOk
        ? "Includes or comments credit the firmware libraries."
        : "Keep #include <Arduino.h>, \"config.h\", and \"autonomous.h\", or add a short attribution comment.",
    },
  ];
}
