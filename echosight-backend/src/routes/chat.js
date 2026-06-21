const { Router } = require('express');
const { createSession, getSession, deleteSession } = require('../storage/chat-sessions');
const { getGreeting, getChatResponse, getFollowUp, getChatSummary, needsFollowUp } = require('../services/chat-agent');
const { detectMoments } = require('../services/moment-detector');
const { computeSummary } = require('../services/summarizer');
const { saveCall } = require('../storage/memory-db');

const router = Router();

// POST /chat/start — AI greets, session created
router.post('/start', async (req, res) => {
  const { agentName = 'Alex' } = req.body;
  const sessionId = `chat-${Date.now()}`;

  let greeting;
  try {
    greeting = await getGreeting(agentName);
  } catch (err) {
    return res.status(502).json({ error: `AI error: ${err.message}` });
  }

  const session = createSession(sessionId, agentName);
  session.geminiHistory.push({ role: 'user', parts: [{ text: 'BEGIN_CALL' }] });
  session.geminiHistory.push({ role: 'model', parts: [{ text: greeting }] });

  const greetingTurn = { speaker: 'agent', text: greeting, t: 0, moments: [] };
  session.turns.push(greetingTurn);

  res.json({ sessionId, agentName, agentMessage: greeting, t: 0, moments: [] });
});

// POST /chat/:id/message — customer speaks, AI responds (with optional auto follow-up)
router.post('/:id/message', async (req, res) => {
  const session = getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found.' });

  const { text } = req.body;
  if (!text || !text.trim()) return res.status(400).json({ error: 'text is required.' });

  // --- Customer turn ---
  const customerT = Math.round((Date.now() - session.startTime) / 1000);
  const customerTurnIndex = session.turns.length;
  session.turns.push({ speaker: 'customer', text: text.trim(), t: customerT, moments: [] });
  session.geminiHistory.push({ role: 'user', parts: [{ text: text.trim() }] });

  const momentsAfterCustomer = detectMoments(session.turns);
  const customerMoments = momentsAfterCustomer.filter((m) => m.turnIndex === customerTurnIndex);
  session.turns[customerTurnIndex].moments = customerMoments;

  // --- Initial agent response ---
  let agentText;
  try {
    agentText = await getChatResponse(session.geminiHistory, session.agentName);
  } catch (err) {
    session.turns.pop();
    session.geminiHistory.pop();
    return res.status(502).json({ error: `AI error: ${err.message}` });
  }

  const agentT = Math.round((Date.now() - session.startTime) / 1000);
  const agentTurnIndex = session.turns.length;
  session.turns.push({ speaker: 'agent', text: agentText, t: agentT, moments: [] });
  session.geminiHistory.push({ role: 'model', parts: [{ text: agentText }] });

  // --- Optional follow-up (agent promised to check something) ---
  let followUp = null;

  if (needsFollowUp(agentText)) {
    try {
      const followUpText = await getFollowUp(session.geminiHistory, session.agentName);
      // Timestamp: agentT + 4s simulated check time (avoids artificial dead-air between two agent turns)
      const followUpT = agentT + 4;
      const followUpTurnIndex = session.turns.length;

      session.turns.push({ speaker: 'agent', text: followUpText, t: followUpT, moments: [] });
      session.geminiHistory.push({ role: 'model', parts: [{ text: followUpText }] });

      const allMoments = detectMoments(session.turns);
      const agentMoments = allMoments.filter((m) => m.turnIndex === agentTurnIndex);
      const followUpMoments = allMoments.filter((m) => m.turnIndex === followUpTurnIndex);

      session.turns[agentTurnIndex].moments = agentMoments;
      session.turns[followUpTurnIndex].moments = followUpMoments;

      followUp = { message: followUpText, t: followUpT, moments: followUpMoments };

      return res.json({
        agentMessage: agentText, agentT,
        customerMoments, agentMoments,
        followUp,
        allMoments,
      });
    } catch {
      // Follow-up failed — fall through to return just the initial response
    }
  }

  // No follow-up path
  const allMoments = detectMoments(session.turns);
  const agentMoments = allMoments.filter((m) => m.turnIndex === agentTurnIndex);
  session.turns[agentTurnIndex].moments = agentMoments;

  res.json({
    agentMessage: agentText, agentT,
    customerMoments, agentMoments,
    followUp: null,
    allMoments,
  });
});

// POST /chat/:id/end — save call, generate AI summary, tear down session
router.post('/:id/end', async (req, res) => {
  const session = getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found.' });

  const duration = Math.round((Date.now() - session.startTime) / 1000);
  const callId = session.sessionId.replace('chat-', 'call-');

  const turns = session.turns.map(({ speaker, text, t }) => ({ speaker, text, t }));
  const moments = detectMoments(turns);
  const summary = computeSummary(turns, moments, duration);

  saveCall({ callId, agentName: session.agentName, duration, turns, moments, summary });

  // Generate AI summary (non-blocking if it fails)
  let aiSummary = null;
  try {
    aiSummary = await getChatSummary(session.turns, session.agentName);
  } catch {
    aiSummary = null;
  }

  deleteSession(session.sessionId);

  res.json({ callId, duration, summary, aiSummary });
});

module.exports = router;
