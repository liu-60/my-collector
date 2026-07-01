import path from "node:path";

export const mainDocRoot =
  process.env.MAIN_DOC_ROOT ?? path.join(process.env.USERPROFILE ?? "C:\\Users\\Administrator", "Desktop", "main-doc");

export function itemRoot(number: number) {
  return path.join(mainDocRoot, String(number));
}

export function oldDir(number: number) {
  return path.join(itemRoot(number), "old");
}

export function newDir(number: number) {
  return path.join(itemRoot(number), "new");
}

export function safeFileName(value: string) {
  const sanitized = value
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);

  return sanitized || "untitled";
}
