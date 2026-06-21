const { GoogleGenAI } = require("@google/genai");
const { detectMoments } = require("./moment-detector");

function getClient() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not set in environment.");
  }
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
}

const SYSTEM_PROMPT = `You are a contact-center call simulation engine for Observe AI's call quality review tool.
Your ONLY job is to output a single valid JSON object — no markdown, no explanation, no preamble.

The JSON must match this schema exactly:
{
  "agentName": string,
  "duration": number,
  "turns": [ { "speaker": "agent" | "customer", "text": string, "t": number } ]
}

HARD RULES — every response MUST satisfy all four or it is invalid:

RULE 1 — ESCALATION SIGNALS (≥2 customer turns):
Each qualifying customer turn must contain at least one of these exact words (case-insensitive):
cancel, refund, manager, lawsuit, ridiculous, unacceptable
Place escalations early AND mid-call to produce a realistic arc.

RULE 2 — EMPATHY STATEMENTS (≥2 agent turns):
Each qualifying agent turn must contain at least one of these exact phrases verbatim:
"I understand" | "I'm sorry" | "I apologise" | "I can see why"
The agent must respond empathetically after each escalation.

RULE 3 — DEAD AIR (exactly one gap > 15 s):
Between turns 3 and 6, insert ONE gap where the next turn's "t" value is more than 15 seconds
after the previous turn's "t". All other gaps must be between 5 and 12 seconds.
Example: if turn[4].t = 42, then turn[5].t must be at least 58.

RULE 4 — LONG MONOLOGUE (≥1 turn > 50 words):
At least one turn must have a "text" value containing more than 50 words when split on spaces.
This is usually the customer venting or the agent explaining the resolution.

TRANSCRIPT STRUCTURE:
- 10–14 turns total, agent speaks first
- Timestamps are cumulative seconds from call start (monotonically increasing)
- Duration = last turn's t + 10 to 20 seconds
- Story arc: frustrated customer → empathetic agent → escalation → dead air (agent researching) → resolution

SELF-CHECK before outputting: verify that your turns array contains ≥2 escalation words, ≥2 empathy phrases, one gap > 15s, and one turn > 50 words. If not, fix it before outputting.`;

/**
 * Use Gemini to generate a realistic call transcript for a given issue.
 * Retries once if the output fails moment-detection validation.
 *
 * @param {string} issueDescription
 * @param {string} [agentName]
 * @returns {Promise<{ agentName: string, duration: number, turns: Array<{ speaker: string, text: string, t: number }> }>}
 */
async function generateTranscript(issueDescription, agentName = "Priya") {
  const ai = getClient();

  const userPrompt = `Customer issue: "${issueDescription}"
Agent name: ${agentName}
Company: Observe AI

Generate the call transcript now. Remember: output ONLY the raw JSON object.`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      config: {
        systemInstruction: SYSTEM_PROMPT,
        responseMimeType: "application/json",
        temperature: 0.7,
      },
      contents: userPrompt,
    });

    const raw = response.text.trim();
    const cleaned = raw
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();

    let transcript;
    try {
      transcript = JSON.parse(cleaned);
    } catch {
      if (attempt === 2) throw new Error(`Gemini returned non-JSON: ${raw.slice(0, 200)}`);
      continue;
    }

    if (!Array.isArray(transcript.turns) || transcript.turns.length === 0) {
      if (attempt === 2) throw new Error("Gemini response missing valid turns array.");
      continue;
    }

    // Validate that all 4 moment types are actually present in the output
    const moments = detectMoments(transcript.turns);
    const types = new Set(moments.map((m) => m.type));
    const missing = ["escalation_signal", "empathy_statement", "dead_air", "long_monologue"].filter(
      (t) => !types.has(t)
    );

    if (missing.length === 0) return transcript;

    // On first attempt, retry with explicit instructions for what failed
    if (attempt === 1) {
      const fixHint = missing
        .map((t) => {
          if (t === "escalation_signal") return 'Add customer turns containing "cancel", "refund", or "manager".';
          if (t === "empathy_statement") return 'Add agent turns containing "I understand" or "I\'m sorry".';
          if (t === "dead_air") return "Add a gap > 15 seconds between consecutive turns (increase a t value by > 15).";
          if (t === "long_monologue") return "Make one turn longer than 50 words.";
          return t;
        })
        .join(" ");

      // Append fix instructions for the retry
      const retryContent = `${userPrompt}\n\nPREVIOUS ATTEMPT FAILED — missing: ${missing.join(", ")}. Fix: ${fixHint}`;

      const retryResponse = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        config: {
          systemInstruction: SYSTEM_PROMPT,
          responseMimeType: "application/json",
          temperature: 0.5,
        },
        contents: retryContent,
      });

      const retryRaw = retryResponse.text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
      try {
        transcript = JSON.parse(retryRaw);
        if (Array.isArray(transcript.turns) && transcript.turns.length > 0) return transcript;
      } catch {}

      throw new Error(`Simulation still missing moment types after retry: ${missing.join(", ")}`);
    }
  }
}

module.exports = { generateTranscript };
