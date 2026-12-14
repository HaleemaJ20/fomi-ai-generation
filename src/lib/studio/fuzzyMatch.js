export const fuzzyMatchScore = (query, candidate) => {
  const search = String(query ?? '').trim().toLowerCase();
  const text = String(candidate ?? '').toLowerCase();
  if (!search) return 0;

  let searchIndex = 0;
  let score = 0;
  let previousMatch = -2;
  let firstMatch = -1;

  for (let textIndex = 0; textIndex < text.length && searchIndex < search.length; textIndex += 1) {
    if (text[textIndex] !== search[searchIndex]) continue;
    if (firstMatch < 0) firstMatch = textIndex;
    score += 1;
    if (textIndex === previousMatch + 1) score += 4;
    if (textIndex === 0 || /[\s_-]/.test(text[textIndex - 1])) score += 2;
    previousMatch = textIndex;
    searchIndex += 1;
  }

  if (searchIndex !== search.length) return null;
  return score - firstMatch * 0.15 - (text.length - search.length) * 0.01;
};

export const rankFuzzyMatches = (query, entries, getText = (entry) => entry.label) => entries
  .map((entry, index) => ({ entry, index, score: fuzzyMatchScore(query, getText(entry)) }))
  .filter((match) => match.score !== null)
  .sort((left, right) => right.score - left.score || left.index - right.index)
  .map(({ entry }) => entry);
