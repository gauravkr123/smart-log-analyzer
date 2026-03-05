/**
 * Search Worker — performs regex search over cached lines off the main thread.
 *
 * Protocol:
 *   Renderer -> Worker: { type: 'search', lines: Map entries, pattern: string, flags: string, id: number }
 *   Worker -> Renderer: { type: 'searchResult', id: number, matches: number[] }
 *
 *   Renderer -> Worker: { type: 'filterLevels', lines: Map entries, levels: string[], id: number }
 *   Worker -> Renderer: { type: 'filterResult', id: number, matches: number[] }
 */

const LOG_LEVEL_REGEXES = {
  error: /\b(?:ERROR|ERR|FATAL|CRIT(?:ICAL)?)\b/i,
  warn: /\b(?:WARN(?:ING)?)\b/i,
  info: /\b(?:INFO)\b/i,
  debug: /\b(?:DEBUG|DBG)\b/i,
  trace: /\b(?:TRACE|VERBOSE)\b/i,
};

self.onmessage = function (e) {
  const { type, id } = e.data;

  if (type === 'search') {
    const { lines, pattern, flags } = e.data;
    try {
      const regex = new RegExp(pattern, flags || 'gi');
      const matches = [];
      for (const [lineNum, text] of lines) {
        if (regex.test(text)) {
          matches.push(lineNum);
          regex.lastIndex = 0; // reset for global flag
        }
      }
      self.postMessage({ type: 'searchResult', id, matches });
    } catch {
      self.postMessage({ type: 'searchResult', id, matches: [] });
    }
  } else if (type === 'filterLevels') {
    const { lines, levels } = e.data;
    const regexes = levels.map(l => LOG_LEVEL_REGEXES[l]).filter(Boolean);
    const matches = [];

    for (const [lineNum, text] of lines) {
      const matchesLevel = regexes.length === 0 || regexes.some(r => r.test(text));
      if (matchesLevel) {
        matches.push(lineNum);
      }
    }
    self.postMessage({ type: 'filterResult', id, matches });
  }
};
