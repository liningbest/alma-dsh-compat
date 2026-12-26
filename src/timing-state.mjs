// dsh-answer-timing 1.0.1 loads a retention-filtered ledger but starts each
// TimingFold empty. Restore only completed summaries for this exact session.
export function restoreTiming(fold, id, records) {
  if (!id || id === 'unknown' || !Array.isArray(records)) return
  const valid = (n) => Number.isSafeInteger(n) && n >= 0
  const turns = new Map()
  for (const r of records) {
    if (r?.sessionId !== id || !valid(r.turn) || !r.turn || fold.turns.has(r.turn)) continue
    if (
      ![
        r.startedAt,
        r.endedAt,
        r.elapsedMs,
        r.llmMs,
        r.ttftMs,
        r.decodeMs,
        r.tokens,
        r.toolMs,
        r.otherMs,
      ].every(valid) ||
      r.endedAt - r.startedAt !== r.elapsedMs ||
      Math.max(0, r.elapsedMs - r.llmMs - r.toolMs) !== r.otherMs
    )
      continue
    if (
      typeof r.model !== 'string' ||
      !r.toolBreakdown ||
      typeof r.toolBreakdown !== 'object' ||
      Array.isArray(r.toolBreakdown) ||
      !Object.values(r.toolBreakdown).every(valid)
    )
      continue
    turns.set(r.turn, r)
  }
  for (const turn of [...turns.keys()].sort((a, b) => b - a)) {
    if (fold.turns.size >= fold.maxTurns) break
    const r = turns.get(turn)
    fold.turns.set(turn, {
      turn,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      llmMs: r.llmMs,
      ttftMs: r.ttftMs,
      decodeMs: r.decodeMs,
      tokens: r.tokens,
      toolMs: r.toolMs,
      toolBreakdown: { ...r.toolBreakdown },
      model: r.model,
      steps: [],
      missingTools: 0,
      untimedSteps: 0,
      closed: true,
      stored: true,
      restored: true,
    })
    fold.lastTurn = Math.max(fold.lastTurn, turn)
  }
}
