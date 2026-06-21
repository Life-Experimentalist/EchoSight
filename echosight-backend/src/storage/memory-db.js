/**
 * In-memory store for calls.
 *
 * Swap this file for a real DB adapter (Postgres, Mongo, etc.) without
 * touching any other file — just keep the same four exported functions.
 *
 * Stored shape per call:
 *   { callId, agentName, duration, turns, moments, summary }
 */

const calls = new Map();

/**
 * Persist a fully-processed call object.
 * @param {{ callId: string, agentName: string, duration: number, turns: object[], moments: object[], summary: object }} call
 */
function saveCall(call) {
  calls.set(call.callId, call);
}

/**
 * Retrieve a single call by ID, or null if not found.
 * @param {string} id
 * @returns {object|null}
 */
function getCall(id) {
  return calls.get(id) ?? null;
}

/**
 * List all calls, optionally filtered by agent name (case-insensitive substring).
 * Returns lightweight summary rows — no turns array.
 * @param {{ agent?: string }} [opts]
 * @returns {object[]}
 */
function listCalls({ agent } = {}) {
  let rows = Array.from(calls.values());

  if (agent) {
    const needle = agent.toLowerCase();
    rows = rows.filter((c) => c.agentName.toLowerCase().includes(needle));
  }

  return rows.map(({ callId, agentName, duration, moments, summary }) => ({
    callId,
    agentName,
    duration,
    momentCount: moments.length,
    empathyScore: summary.empathyScore,
    sentimentArc: summary.sentimentArc,
  }));
}

/**
 * Return only the moments array for a call, or null if call not found.
 * @param {string} id
 * @returns {object[]|null}
 */
function getMoments(id) {
  const call = calls.get(id);
  return call ? call.moments : null;
}

module.exports = { saveCall, getCall, listCalls, getMoments };
