// Synthetic contract examples only. Never use this probe to authorize real exports.
const fields = new Map([
  ['model', ['id', 'service', 'description', 'question', 'sop', 'history', 'sampledAt', 'log']],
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
    result[key] = value;
  }
  return result;
}
module.exports = {project};
