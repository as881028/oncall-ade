const {execFileSync} = require('node:child_process');
const {mkdtempSync, rmSync} = require('node:fs');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const assert = require('node:assert/strict');

const dir = mkdtempSync(join(tmpdir(), 'ade-probe-'));
try {
  for (const count of [1, 2]) {
    const result = execFileSync(join(__dirname, 'target/debug/ade-phase0'), [], {
      env: {...process.env, ADE_PROBE_DIR: dir}, timeout: 30000, encoding: 'utf8'
    });
    assert.ok(result.split('\n').includes('React confirmed SQLite launches=' + count), result);
    console.log(result.trim());
  }
} finally {
  rmSync(dir, {recursive:true, force:true});
}
