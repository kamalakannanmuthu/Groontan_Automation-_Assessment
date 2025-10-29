const fs = require('fs');
const path = require('path');

const dir = path.join(process.cwd(), 'evidence', 'api-responses');
const outCsv = path.join(process.cwd(), 'evidence', 'api-response-times.csv');

if (!fs.existsSync(dir)) {
  console.error('No api-responses folder found:', dir);
  process.exit(1);
}

const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
const rows = [];
for (const f of files) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    rows.push({
      file: f,
      stepName: j.stepName || '',
      url: j.url || '',
      status: j.status || '',
      responseTimeMs: j.responseTimeMs ?? j.responseTime ?? ''
    });
  } catch (e) {
    console.warn('Failed to parse', f, e.message);
  }
}

const header = 'file,stepName,url,status,responseTimeMs\n';
const lines = rows.map(r => `${r.file},"${r.stepName}","${r.url}",${r.status},${r.responseTimeMs}`).join('\n');
fs.writeFileSync(outCsv, header + lines);
console.log('Wrote CSV to', outCsv);
