export interface ReadingTime {
  /** Long form like "1 hour 32 minutes". */
  long: string;
  /** Short form like "1 hr 32 min". */
  short: string;
  /** Underlying integer minute count. */
  minutes: number;
}

export interface ReadingTimeOptions {
  /** Words per minute used when estimating from text. Defaults to 220. */
  wordsPerMinute?: number;
  /**
   * Explicit minute count. Highest priority — bypasses both the inline
   * marker and the word-count estimate.
   */
  override?: number;
}

// Inline override markers inside the markdown/HTML. The number is in minutes.
//   <!-- readtime: 5 -->        (HTML comment — recommended)
//   <readtime>5</readtime>      (custom element — also accepted)
// Variants like `read-time`, `readingtime`, `=`/`:`, etc. are tolerated.
const OVERRIDE_PATTERNS: RegExp[] = [
  /<!--\s*read[\s-]?time\s*[:=]?\s*(\d+(?:\.\d+)?)\s*-->/i,
  /<read(?:ing)?[\s-]?time>\s*(\d+(?:\.\d+)?)\s*<\/read(?:ing)?[\s-]?time>/i,
];

const UNITS = [
  { min: 525600, long: ['year', 'years'] as const, short: 'yr' },
  { min: 1440, long: ['day', 'days'] as const, short: 'd' },
  { min: 60, long: ['hour', 'hours'] as const, short: 'hr' },
  { min: 1, long: ['minute', 'minutes'] as const, short: 'min' },
];

function findInlineOverride(text: string): number | null {
  for (const pattern of OVERRIDE_PATTERNS) {
    const m = text.match(pattern);
    if (m) {
      const n = parseFloat(m[1]);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function countWords(text: string): number {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  return cleaned.split(/\s+/).filter(Boolean).length;
}

function format(totalMin: number, mode: 'long' | 'short'): string {
  if (totalMin <= 0) return mode === 'long' ? '0 minutes' : '0 min';

  let remaining = totalMin;
  const parts: string[] = [];
  for (const u of UNITS) {
    const n = Math.floor(remaining / u.min);
    if (n > 0) {
      const unit = mode === 'long' ? (n === 1 ? u.long[0] : u.long[1]) : u.short;
      parts.push(`${n} ${unit}`);
      remaining -= n * u.min;
    }
  }
  return parts.join(' ');
}

export function estimateReadingTime(
  text: string,
  options: ReadingTimeOptions = {}
): ReadingTime {
  let minutes: number;

  if (options.override != null) {
    minutes = options.override;
  } else {
    const inline = findInlineOverride(text);
    if (inline != null) {
      minutes = inline;
    } else {
      const wpm = options.wordsPerMinute ?? 220;
      minutes = Math.max(1, Math.ceil(countWords(text) / wpm));
    }
  }

  minutes = Math.max(0, Math.floor(minutes));

  return {
    long: format(minutes, 'long'),
    short: format(minutes, 'short'),
    minutes,
  };
}
