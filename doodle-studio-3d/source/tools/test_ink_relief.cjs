// Flat ink details (a wall clock's hands lying in its dial) are lifted off their surface so they
// never flicker out. Runs tools/ink_relief_check.py with a Python that has bpy (DS3D_BPY).
const { spawnSync } = require('child_process'), path = require('path');
const py = process.env.DS3D_BPY;
if (!py) { console.log('skip: DS3D_BPY not set'); process.exit(0); }
const r = spawnSync(py, ['-I', path.join(__dirname, 'ink_relief_check.py')], { encoding: 'utf8', cwd: require('os').tmpdir() });
process.stdout.write((r.stdout || '').split('\n').filter(l => /^(ok|FAIL)/.test(l)).join('\n') + '\n');
if (r.status !== 0) { console.log('FAIL exit ' + r.status + ' ' + (r.stderr || '').slice(-400)); process.exit(1); }
