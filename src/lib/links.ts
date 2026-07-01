import LinkifyIt from "linkify-it";

const linkify = new LinkifyIt();

export function extractUrls(text: string): string[] {
  const matches = linkify.match(text) ?? [];
  const urls = matches.map((match) => match.url);
  return Array.from(new Set(urls));
}
