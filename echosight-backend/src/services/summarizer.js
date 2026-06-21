function computeSummary(turns, moments, duration) {
  const total = turns.length;
  const agentTurns = turns.filter((t) => t.speaker === 'agent').length;
  const customerTurns = total - agentTurns;

  // Turn-count-based talk ratio (kept for backward compat)
  const talkRatio =
    total === 0
      ? { agent: 0, customer: 0 }
      : {
          agent: Math.round((agentTurns / total) * 100),
          customer: Math.round((customerTurns / total) * 100),
        };

  // --- Word counts per turn ---
  const wordCounts = turns.map((turn) => turn.text.trim().split(/\s+/).filter(Boolean).length);
  const totalWords = wordCounts.reduce((a, b) => a + b, 0);
  const agentWords = turns.reduce((sum, turn, i) => (turn.speaker === 'agent' ? sum + wordCounts[i] : sum), 0);
  const customerWords = totalWords - agentWords;

  const avgTurnWords = {
    agent: agentTurns === 0 ? 0 : Math.round(agentWords / agentTurns),
    customer: customerTurns === 0 ? 0 : Math.round(customerWords / customerTurns),
    overall: total === 0 ? 0 : Math.round(totalWords / total),
  };

  // Longest turn by word count
  let longestTurnIdx = 0;
  wordCounts.forEach((w, i) => { if (w > wordCounts[longestTurnIdx]) longestTurnIdx = i; });
  const longestTurn = total === 0 ? null : {
    speaker: turns[longestTurnIdx].speaker,
    words: wordCounts[longestTurnIdx],
    turnIndex: longestTurnIdx,
    t: turns[longestTurnIdx].t,
    preview: turns[longestTurnIdx].text.slice(0, 80) + (turns[longestTurnIdx].text.length > 80 ? '…' : ''),
  };

  // --- Gap / response time analysis ---
  const agentResponseTimes = [];
  let longestSilence = 0;

  for (let i = 1; i < total; i++) {
    const gap = turns[i].t - turns[i - 1].t;
    if (gap > longestSilence) longestSilence = gap;
    if (turns[i].speaker === 'agent' && turns[i - 1].speaker === 'customer') {
      agentResponseTimes.push(gap);
    }
  }

  const avgAgentResponseTime =
    agentResponseTimes.length === 0
      ? 0
      : Math.round((agentResponseTimes.reduce((a, b) => a + b, 0) / agentResponseTimes.length) * 10) / 10;

  const maxAgentResponseTime = agentResponseTimes.length === 0 ? 0 : Math.max(...agentResponseTimes);

  // First response time — t of the first agent turn
  const firstAgentTurn = turns.find((t) => t.speaker === 'agent');
  const firstResponseTime = firstAgentTurn ? firstAgentTurn.t : 0;

  // --- Time-based talk time (approximate via timestamp gaps) ---
  // turn[i] speaking duration ≈ turns[i+1].t - turns[i].t
  // last turn duration uses call duration if available
  let agentTalkTime = 0;
  let customerTalkTime = 0;
  for (let i = 0; i < total; i++) {
    const turnDuration =
      i < total - 1
        ? turns[i + 1].t - turns[i].t
        : duration != null ? Math.max(0, duration - turns[i].t) : 0;
    if (turns[i].speaker === 'agent') agentTalkTime += turnDuration;
    else customerTalkTime += turnDuration;
  }
  const totalTalkTime = agentTalkTime + customerTalkTime;
  const talkTimeSeconds = {
    agent: agentTalkTime,
    customer: customerTalkTime,
    agentPct: totalTalkTime === 0 ? 0 : Math.round((agentTalkTime / totalTalkTime) * 100),
    customerPct: totalTalkTime === 0 ? 0 : Math.round((customerTalkTime / totalTalkTime) * 100),
  };

  // --- Escalation / empathy ---
  const escalations = moments.filter((m) => m.type === 'escalation_signal');
  const empathyMoments = moments.filter((m) => m.type === 'empathy_statement');
  const deadAirMoments = moments.filter((m) => m.type === 'dead_air');
  const monologueMoments = moments.filter((m) => m.type === 'long_monologue');

  const escalationCount = escalations.length;
  const empathyCount = empathyMoments.length;
  const deadAirCount = deadAirMoments.length;

  // Empathy score: empathy statements ÷ escalation signals, capped at 1.0
  const empathyScore = escalationCount === 0 ? 1.0 : Math.min(1.0, empathyCount / escalationCount);

  // Empathy rate: what % of agent turns contained an empathy statement
  const agentEmpathyRate = agentTurns === 0 ? 0 : Math.round((empathyCount / agentTurns) * 100);

  // Sentiment arc — compare escalation density between first and second half
  const midpoint = Math.floor(total / 2);
  const firstHalfEsc = escalations.filter((m) => m.turnIndex < midpoint).length;
  const secondHalfEsc = escalations.filter((m) => m.turnIndex >= midpoint).length;

  let sentimentArc = 'neutral';
  if (escalationCount > 0) {
    if (secondHalfEsc === 0) sentimentArc = 'improved';
    else if (firstHalfEsc === 0) sentimentArc = 'declined';
    else if (firstHalfEsc > secondHalfEsc) sentimentArc = 'improved';
    else if (secondHalfEsc > firstHalfEsc) sentimentArc = 'declined';
  }

  // Moment breakdown
  const momentBreakdown = {
    escalation_signal: escalationCount,
    empathy_statement: empathyCount,
    dead_air: deadAirCount,
    long_monologue: monologueMoments.length,
  };

  // Call quality score (0–100)
  const unaddressed = Math.max(0, escalationCount - empathyCount);
  let callQualityScore = 100;
  callQualityScore -= unaddressed * 10;
  callQualityScore -= deadAirCount * 15;
  callQualityScore += sentimentArc === 'improved' ? 10 : sentimentArc === 'declined' ? -15 : 0;
  callQualityScore = Math.max(0, Math.min(100, callQualityScore));

  return {
    // Turn counts
    totalTurns: total,
    agentTurnCount: agentTurns,
    customerTurnCount: customerTurns,
    // Talk ratio (turn-count based)
    talkRatio,
    // Time-based talk time
    talkTimeSeconds,
    // Word stats
    avgTurnWords,
    longestTurn,
    // Response / silence timing
    avgAgentResponseTime,
    maxAgentResponseTime,
    longestSilence,
    firstResponseTime,
    // Escalation / empathy
    escalationCount,
    empathyScore,
    empathyCount,
    agentEmpathyRate,
    deadAirCount,
    // Arc + breakdown
    sentimentArc,
    momentBreakdown,
    callQualityScore,
  };
}

module.exports = { computeSummary };
