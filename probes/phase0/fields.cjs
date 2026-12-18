// Synthetic contract examples only. Never use this probe to authorize real exports.
const fields = new Map([
  ['model', ['id', 'service', 'description', 'question', 'sop', 'history', 'sampledAt', 'log']],
  ['handoff', ['id', 'summary', 'gaps', 'next', 'owner', 'reference']],
  ['feedback', ['id', 'service', 'description', 'question', 'sop', 'history', 'sampledAt',
    'log', 'answer', 'toolResult', 'error', 'skill', 'runtime']]
]);

function project(destination, record) {
  if (!fields.has(destination)) throw Error('unknown destination');
  const result = {};
  for (const key of fields.get(destination)) {
    if (!Object.hasOwn(record, key)) continue;
    const value = record[key];
    if (typeof value !== 'string') throw Error('unexpected field type');
    // Reject the whole example when credentials are suspected, including multiline text.
    if (/bearer\s+|authorization|password|passwd|token|api[-_ ]?key|secret|private key|密碼|權杖|私鑰|:\/\/[^/\s]+:[^/\s]+@/i.test(value))
      throw Error('credential review required');
    if (destination === 'handoff' && /(?:\d{1,3}\.){3}\d{1,3}/.test(value))
      throw Error('handoff review required');
    result[key] = value;
  }
  return result;
}
module.exports = {project};
