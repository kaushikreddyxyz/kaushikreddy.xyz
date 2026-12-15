// Shared formatting — imported by Astro templates
// (build time) and client scripts, so every surface agrees.

export function tabTitle(title: string, path: string): string {
  return (path === '/' ? 'Home' : title) + ' - Kaushik Reddy';
}

export function formatPageCount(count: number): string {
  return `${count} ${count === 1 ? 'page' : 'pages'}`;
}

export function formatWordCount(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'word' : 'words'}`;
}

export function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10); // YYYY-MM-DD, everywhere
}

// Durations as "Nd Nh Nm", quantized from the left: leading zero units
// are dropped ("0d 1h 0m" → "1h 0m"), trailing ones kept.
export function formatDuration(totalMinutes: number): string {
  const m = Math.max(0, Math.round(totalMinutes));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const min = m % 60;
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (d > 0 || h > 0) parts.push(`${h}h`);
  parts.push(`${min}m`);
  return parts.join(' ');
}

const WPM = 220;

export function countWords(markdown: string): number {
  const cleaned = markdown
    .replace(/^---[\s\S]*?---/, ' ') // frontmatter
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  return (cleaned.match(/\S+/g) || []).length;
}

export function readingMinutes(words: number): number {
  return Math.max(1, Math.ceil(words / WPM));
}
