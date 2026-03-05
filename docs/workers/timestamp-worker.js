/**
 * Timestamp Worker — extracts timestamps from log lines and builds a time index.
 *
 * Protocol:
 *   Renderer -> Worker: { type: 'extract', lines: string[], startIdx: number, patternName: string }
 *   Worker -> Renderer: { type: 'timestamps', startIdx: number, timestamps: number[] }
 */

const TIMESTAMP_PATTERNS = [
  {
    name: 'iso8601tz',
    regex: /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))/,
    parse: (m) => new Date(m).getTime(),
  },
  {
    name: 'iso8601',
    regex: /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?)/,
    parse: (m) => new Date(m).getTime(),
  },
  {
    name: 'iso8601sp',
    regex: /(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?)/,
    parse: (m) => new Date(m.replace(' ', 'T')).getTime(),
  },
  {
    name: 'clf',
    regex: /\[(\d{2}\/\w{3}\/\d{4}:\d{2}:\d{2}:\d{2}\s[+-]\d{4})\]/,
    parse: (m) => {
      const parts = m.match(/(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})\s([+-]\d{4})/);
      if (!parts) return NaN;
      const months = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
      const d = new Date(Date.UTC(+parts[3], months[parts[2]], +parts[1], +parts[4], +parts[5], +parts[6]));
      const tzOff = parseInt(parts[7].slice(0, 3)) * 60 + parseInt(parts[7].slice(3));
      return d.getTime() - tzOff * 60000;
    },
  },
  {
    name: 'syslog',
    regex: /((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{2}:\d{2}:\d{2})/,
    parse: (m) => {
      const d = new Date(`${m} ${new Date().getFullYear()}`);
      return isNaN(d.getTime()) ? NaN : d.getTime();
    },
  },
  {
    name: 'epoch_ms',
    regex: /\b(1[4-9]\d{11})\b/,
    parse: (m) => parseInt(m, 10),
  },
  {
    name: 'epoch_s',
    regex: /\b(1[4-9]\d{8})\b/,
    parse: (m) => parseInt(m, 10) * 1000,
  },
];

self.onmessage = function (e) {
  const { type, lines, startIdx, patternName } = e.data;

  if (type !== 'extract') return;

  const pattern = TIMESTAMP_PATTERNS.find(p => p.name === patternName);
  if (!pattern) {
    self.postMessage({ type: 'timestamps', startIdx, timestamps: lines.map(() => NaN) });
    return;
  }

  const timestamps = [];
  for (const line of lines) {
    const m = line.match(pattern.regex);
    if (m) {
      timestamps.push(pattern.parse(m[1]));
    } else {
      timestamps.push(NaN);
    }
  }

  self.postMessage({ type: 'timestamps', startIdx, timestamps });
};
