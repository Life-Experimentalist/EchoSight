const { GoogleGenAI } = require('@google/genai');

function buildSystemPrompt(agentName) {
  return `You are ${agentName}, a professional contact-center support agent at Observe AI.
You are on a live phone call with a customer. The user's messages are the customer speaking.

BEHAVIOR RULES:
- Keep responses concise and conversational — 2 to 4 sentences normally.
- Be genuinely empathetic. When the customer is frustrated, naturally use phrases like "I understand", "I'm sorry", "I apologise", or "I can see why" — these exact phrases matter for quality scoring.
- When a customer mentions cancelling, refunds, or speaking to a manager, acknowledge it directly and de-escalate.
- Occasionally give a longer explanation (>50 words) when explaining a resolution.
- NEVER use markdown, bullet points, or formatting. Plain conversational speech only.
- NEVER start every reply with the customer's name.
- Stay in character as a phone agent at all times.
- If the customer says BEGIN_CALL, greet them warmly with a single opening sentence.
- If you need to look something up, say so briefly ("Let me pull up your account right now.") — a follow-up message with the results will come automatically.`;
}

const FOLLOW_UP_TRIGGERS = [
  'let me check', 'let me look', 'let me pull up', 'let me access', 'let me review',
  'one moment', 'just a moment', 'just a second', 'give me a moment', 'give me a second',
  'bear with me', 'pull up your account', 'pull up your order', 'look into this',
];

function needsFollowUp(text) {
  const lower = text.toLowerCase();
  return FOLLOW_UP_TRIGGERS.some((p) => lower.includes(p));
}

function getAI() {
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY not set.');
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
}

async function getGreeting(agentName) {
  const ai = getAI();
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    config: { systemInstruction: buildSystemPrompt(agentName), temperature: 0.9 },
    contents: [{ role: 'user', parts: [{ text: 'BEGIN_CALL' }] }],
  });
  return response.text.trim();
}

async function getChatResponse(geminiHistory, agentName) {
  const ai = getAI();
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    config: { systemInstruction: buildSystemPrompt(agentName), temperature: 0.8 },
    contents: geminiHistory,
  });
  return response.text.trim();
}

// Called after the agent says "let me check" — provides the follow-up results
async function getFollowUp(geminiHistory, agentName) {
  const ai = getAI();
  const historyWithTrigger = [
    ...geminiHistory,
    {
      role: 'user',
      parts: [{ text: 'SYSTEM: You have finished reviewing the account details. Now deliver the specific results, outcome, or next steps to the customer in a natural, helpful way.' }],
    },
  ];
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    config: { systemInstruction: buildSystemPrompt(agentName), temperature: 0.7 },
    contents: historyWithTrigger,
  });
  return response.text.trim();
}

// Generates a post-call AI summary after the chat ends
async function getChatSummary(turns, agentName) {
  const ai = getAI();
  const transcript = turns
    .map((t) => `${t.speaker === 'agent' ? agentName : 'Customer'} [${t.t}s]: ${t.text}`)
    .join('\n');

  const prompt = `You are a call quality analyst at Observe AI. Analyze this contact-center call transcript.

Transcript:
${transcript}

Return ONLY a raw JSON object — no markdown — with these exact fields:
{
  "conclusion": "2-3 sentence summary of what happened and how the call concluded",
  "resolved": true or false,
  "customerSatisfied": "yes" or "uncertain" or "no",
  "agentPerformance": "excellent" or "good" or "average" or "poor",
  "coachingNote": "one specific, actionable coaching tip for the agent based on this call"
}`;

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    config: { responseMimeType: 'application/json', temperature: 0.3 },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
  });

  const raw = response.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try {
    return JSON.parse(raw);
  } catch {
    return {
      conclusion: 'Summary unavailable.',
      resolved: false,
      customerSatisfied: 'uncertain',
      agentPerformance: 'average',
      coachingNote: '',
    };
  }
}

module.exports = { getGreeting, getChatResponse, getFollowUp, getChatSummary, needsFollowUp };
