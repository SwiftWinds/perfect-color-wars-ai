// A turn is one human move, including the opening placement.
export const turnsSurvived = ply => Math.ceil(ply / 2);
export function readRecords(raw) {
  try {
    const records = JSON.parse(raw || '[]');
    if (!Array.isArray(records)) return [];
    return records.filter(r => r && typeof r.id === 'string' && Number.isInteger(r.turns) && r.turns > 0 && r.turns <= 36 && Number.isFinite(r.time))
      .sort((a, b) => b.turns - a.turns || b.time - a.time).slice(0, 10);
  } catch { return []; }
}
export function recordRound(records, round) {
  const previous = records.find(r => r.id === round.id);
  if (previous && previous.turns >= round.turns) return { records, isNewRecord: false };
  const others = records.filter(r => r.id !== round.id);
  const best = Math.max(0, ...others.map(r => r.turns));
  return {
    records: [...others, round].sort((a, b) => b.turns - a.turns || b.time - a.time).slice(0, 10),
    isNewRecord: round.turns > best
  };
}
