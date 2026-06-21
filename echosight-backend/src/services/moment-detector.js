const ESCALATION_KEYWORDS = ['cancel', 'refund', 'manager', 'lawsuit', 'ridiculous', 'unacceptable'];
const EMPATHY_PHRASES = ["i understand", "i'm sorry", "i apologise", "i can see why"];
const DEAD_AIR_THRESHOLD = 15;
const LONG_MONOLOGUE_WORDS = 50;

/**
 * Detect moments in a turns array.
 * A single turn can produce multiple moments.
 *
 * @param {Array<{ speaker: string, text: string, t: number }>} turns
 * @returns {Array<{ type: string, turnIndex: number, t: number, speaker: string, matchedText: string }>}
 */
function detectMoments(turns) {
  const moments = [];

  turns.forEach((turn, i) => {
    const lower = turn.text.toLowerCase();

    // Escalation signal — customer turns only
    if (turn.speaker === 'customer') {
      const hit = ESCALATION_KEYWORDS.find((kw) => lower.includes(kw));
      if (hit) {
        moments.push({ type: 'escalation_signal', turnIndex: i, t: turn.t, speaker: turn.speaker, matchedText: hit });
      }
    }

    // Empathy statement — agent turns only
    if (turn.speaker === 'agent') {
      const hit = EMPATHY_PHRASES.find((ph) => lower.includes(ph));
      if (hit) {
        moments.push({ type: 'empathy_statement', turnIndex: i, t: turn.t, speaker: turn.speaker, matchedText: hit });
      }
    }

    // Dead air — agent was slow to respond after a customer turn (company-side only)
    if (i > 0 && turn.speaker === 'agent' && turns[i - 1].speaker === 'customer') {
      const gap = turn.t - turns[i - 1].t;
      if (gap > DEAD_AIR_THRESHOLD) {
        moments.push({ type: 'dead_air', turnIndex: i, t: turn.t, speaker: turn.speaker, matchedText: `${gap}s gap` });
      }
    }

    // Long monologue — > 50 words
    const wordCount = turn.text.trim().split(/\s+/).length;
    if (wordCount > LONG_MONOLOGUE_WORDS) {
      moments.push({ type: 'long_monologue', turnIndex: i, t: turn.t, speaker: turn.speaker, matchedText: `${wordCount} words` });
    }
  });

  return moments;
}

module.exports = { detectMoments };
