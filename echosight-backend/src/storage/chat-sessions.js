const sessions = new Map();

function createSession(sessionId, agentName) {
  const session = {
    sessionId,
    agentName,
    startTime: Date.now(),
    turns: [],          // { speaker, text, t, moments }
    geminiHistory: [],  // { role: 'user'|'model', parts: [{ text }] }
  };
  sessions.set(sessionId, session);
  return session;
}

function getSession(id) {
  return sessions.get(id) ?? null;
}

function deleteSession(id) {
  sessions.delete(id);
}

module.exports = { createSession, getSession, deleteSession };
