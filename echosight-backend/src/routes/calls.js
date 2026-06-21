const { Router } = require('express');
const { saveCall, getCall, listCalls, getMoments } = require('../storage/memory-db');
const { detectMoments } = require('../services/moment-detector');
const { computeSummary } = require('../services/summarizer');
const { generateTranscript } = require('../services/gemini-simulator');

const router = Router();

// POST /calls/simulate — generate a transcript with Gemini then process it
router.post('/simulate', async (req, res) => {
  const { issue, agentName } = req.body;

  if (!issue || typeof issue !== 'string' || !issue.trim()) {
    return res.status(400).json({ error: 'issue (string) is required.' });
  }

  let transcript;
  try {
    transcript = await generateTranscript(issue.trim(), agentName || 'Priya');
  } catch (err) {
    return res.status(502).json({ error: `AI generation failed: ${err.message}` });
  }

  const callId = `sim-${Date.now()}`;
  const { turns, duration } = transcript;
  const resolvedAgentName = transcript.agentName || agentName || 'Priya';

  const moments = detectMoments(turns);
  const summary = computeSummary(turns, moments, duration ?? null);

  saveCall({ callId, agentName: resolvedAgentName, duration: duration ?? null, turns, moments, summary });

  // Build annotated turns for the response
  const momentsByTurn = new Map();
  moments.forEach((m) => {
    if (!momentsByTurn.has(m.turnIndex)) momentsByTurn.set(m.turnIndex, []);
    momentsByTurn.get(m.turnIndex).push(m);
  });

  const annotatedTurns = turns.map((turn, i) => ({
    ...turn,
    moments: momentsByTurn.get(i) ?? [],
  }));

  res.status(201).json({ callId, agentName: resolvedAgentName, duration, turns: annotatedTurns, moments, summary });
});

// POST /calls — ingest transcript, detect moments, compute summary, store
router.post('/', (req, res) => {
  const { callId, agentName, duration, turns } = req.body;

  if (!callId || !agentName || !Array.isArray(turns)) {
    return res.status(400).json({ error: 'callId, agentName, and turns are required.' });
  }

  if (getCall(callId)) {
    return res.status(409).json({ error: `Call ${callId} already exists.` });
  }

  const moments = detectMoments(turns);
  const summary = computeSummary(turns, moments, duration ?? null);

  saveCall({ callId, agentName, duration: duration ?? null, turns, moments, summary });

  res.status(201).json({ callId, momentCount: moments.length });
});

// GET /calls/simulate/stream — SSE: generate transcript then stream turns one by one
// Must be registered before /:id so the literal "simulate" isn't captured as an id param.
router.get('/simulate/stream', async (req, res) => {
  const { issue, agentName } = req.query;

  if (!issue || !issue.trim()) {
    return res.status(400).json({ error: 'issue query param is required.' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  let closed = false;
  req.on('close', () => { closed = true; });

  send('status', { message: 'AI is generating the transcript…' });

  let transcript;
  try {
    transcript = await generateTranscript(issue.trim(), agentName || 'Priya');
  } catch (err) {
    send('error', { message: err.message });
    res.end();
    return;
  }

  if (closed) return;

  const { turns, duration } = transcript;
  const resolvedAgentName = transcript.agentName || agentName || 'Priya';

  // Pre-compute all moments so dead_air (which needs prior turn) is correct
  const allMoments = detectMoments(turns);
  const summary = computeSummary(turns, allMoments, duration ?? null);

  const momentsByTurn = new Map();
  allMoments.forEach((m) => {
    if (!momentsByTurn.has(m.turnIndex)) momentsByTurn.set(m.turnIndex, []);
    momentsByTurn.get(m.turnIndex).push(m);
  });

  send('start', { agentName: resolvedAgentName, duration, turnCount: turns.length });

  // Scale inter-turn gaps: 8% of real time, clamped 400ms–2500ms
  const SCALE = 0.08;
  for (let i = 0; i < turns.length; i++) {
    if (closed) return;
    const gap = i === 0 ? 0 : turns[i].t - turns[i - 1].t;
    const delay = i === 0 ? 500 : Math.min(2500, Math.max(400, gap * 1000 * SCALE));
    await new Promise((r) => setTimeout(r, delay));
    if (closed) return;
    send('turn', { index: i, ...turns[i], moments: momentsByTurn.get(i) ?? [] });
  }

  const callId = `sim-${Date.now()}`;
  saveCall({ callId, agentName: resolvedAgentName, duration: duration ?? null, turns, moments: allMoments, summary });

  send('complete', { callId, summary, momentCount: allMoments.length });
  res.end();
});

// GET /calls — list all calls, optional ?agent= filter
router.get('/', (req, res) => {
  const rows = listCalls({ agent: req.query.agent });
  res.json(rows);
});

// GET /calls/:id — full call with annotated turns + summary
router.get('/:id', (req, res) => {
  const call = getCall(req.params.id);
  if (!call) return res.status(404).json({ error: 'Call not found.' });

  // Tag each turn with its moments
  const momentsByTurn = new Map();
  call.moments.forEach((m) => {
    if (!momentsByTurn.has(m.turnIndex)) momentsByTurn.set(m.turnIndex, []);
    momentsByTurn.get(m.turnIndex).push(m);
  });

  const annotatedTurns = call.turns.map((turn, i) => ({
    ...turn,
    moments: momentsByTurn.get(i) ?? [],
  }));

  res.json({
    callId: call.callId,
    agentName: call.agentName,
    duration: call.duration,
    turns: annotatedTurns,
    summary: call.summary,
  });
});

// GET /calls/:id/moments — moments list only (for sidebar)
router.get('/:id/moments', (req, res) => {
  const moments = getMoments(req.params.id);
  if (moments === null) return res.status(404).json({ error: 'Call not found.' });
  res.json(moments);
});

module.exports = router;
