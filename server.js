import http from 'node:http';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(process.env.AGILE_DATA_DIR || path.join(root, 'data'));
const dataFile = path.join(dataDir, 'board.json');
const port = Number(process.env.PORT || 3000);

const seed = {
  project: { key: 'PROJ', name: 'My Project', description: '' },
  profile: { name: '', role: '' },
  columns: [
    { id: 'backlog', name: 'Backlog', color: '#9298a5' },
    { id: 'todo', name: 'To do', color: '#5673e8' },
    { id: 'progress', name: 'In progress', color: '#e5a43b' },
    { id: 'done', name: 'Done', color: '#35a77b' }
  ],
  issues: [],
  nextIssue: 1
};

async function loadBoard() {
  await mkdir(dataDir, { recursive: true });
  if (!existsSync(dataFile)) await writeFile(dataFile, JSON.stringify(seed, null, 2));
  try { const board = JSON.parse(await readFile(dataFile, 'utf8')); board.profile ||= structuredClone(seed.profile); board.issues ||= []; board.columns ||= structuredClone(seed.columns); board.nextIssue ||= 1; board.storage = 'Local file'; return board; }
  catch { const board = structuredClone(seed); board.storage = 'Local file'; return board; }
}
let saveQueue = Promise.resolve();
function saveBoard(board) {
  const { storage: _storage, ...persistedBoard } = board;
  const snapshot = JSON.stringify(persistedBoard, null, 2);
  saveQueue = saveQueue.catch(() => {}).then(async () => {
    const tempFile = `${dataFile}.tmp`;
    await writeFile(tempFile, snapshot);
    await rename(tempFile, dataFile);
  });
  return saveQueue;
}
function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
async function readBody(req) {
  let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 1_000_000) throw new Error('Request too large'); }
  if (!raw) return {};
  const value = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Request body must be a JSON object.');
  return value;
}
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.md': 'text/markdown' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname === '/api/board' && req.method === 'GET') return send(res, 200, await loadBoard());
    if (url.pathname === '/api/board' && req.method === 'PATCH') {
      const board = await loadBoard(), body = await readBody(req);
      if (body.project) {
        if (body.project.name !== undefined && String(body.project.name).trim()) board.project.name = String(body.project.name).trim().slice(0, 80);
        if (body.project.key !== undefined) {
          const key = String(body.project.key).trim().toUpperCase();
          if (!/^[A-Z][A-Z0-9]{1,9}$/.test(key)) return send(res, 400, { error: 'Project key must start with a letter and contain 2-10 letters or numbers.' });
          board.project.key = key;
        }
        if (body.project.description !== undefined) board.project.description = String(body.project.description).trim().slice(0, 240);
      }
      if (body.profile) {
        board.profile ||= structuredClone(seed.profile);
        if (body.profile.name !== undefined && String(body.profile.name).trim()) board.profile.name = String(body.profile.name).trim().slice(0, 60);
        if (body.profile.role !== undefined) board.profile.role = String(body.profile.role).trim().slice(0, 60);
      }
      if (body.column) {
        const column = board.columns.find(c => c.id === body.column.id);
        if (!column) return send(res, 404, { error: 'Column not found.' });
        if (body.column.name !== undefined) column.name = String(body.column.name).trim().slice(0, 40) || column.name;
        if (body.column.color !== undefined && /^#[0-9a-f]{6}$/i.test(body.column.color)) column.color = body.column.color;
      }
      if (body.addColumn) {
        const name = String(body.addColumn.name || '').trim().slice(0, 40);
        if (!name) return send(res, 400, { error: 'Column name is required.' });
        const column = { id: `custom-${Date.now()}`, name, color: '#9298a5' }; board.columns.push(column);
        await saveBoard(board); return send(res, 201, column);
      }
      if (body.deleteColumn) {
        if (board.columns.length <= 1) return send(res, 400, { error: 'The board must have at least one column.' });
        const index = board.columns.findIndex(c => c.id === body.deleteColumn);
        if (index < 0) return send(res, 404, { error: 'Column not found.' });
        const fallback = board.columns.find(c => c.id !== body.deleteColumn);
        for (const issue of board.issues) if (issue.status === body.deleteColumn) issue.status = fallback.id;
        board.columns.splice(index, 1);
      }
      await saveBoard(board); return send(res, 200, board);
    }
    if (url.pathname === '/api/issues' && req.method === 'POST') {
      const body = await readBody(req), board = await loadBoard();
      if (typeof body.title !== 'string' || !body.title.trim()) return send(res, 400, { error: 'A title is required.' });
      if (body.type !== undefined && !['Task','Story','Bug','Epic'].includes(body.type)) return send(res, 400, { error: 'Type must be Task, Story, Bug, or Epic.' });
      if (body.priority !== undefined && !['Highest','High','Medium','Low','Lowest'].includes(body.priority)) return send(res, 400, { error: 'Priority must be Highest, High, Medium, Low, or Lowest.' });
      if (body.labels !== undefined && typeof body.labels !== 'string') return send(res, 400, { error: 'Labels must be a comma-separated string.' });
      const issue = { id: `${board.project.key}-${board.nextIssue++}`, title: body.title.trim(), type: body.type || 'Task', priority: body.priority || 'Medium', status: board.columns.some(c => c.id === body.status) ? body.status : (board.columns.find(c => c.id === 'todo')?.id || board.columns[0].id), assignee: body.assignee?.trim() || '', labels: (body.labels || '').split(',').map(s => s.trim()).filter(Boolean), description: body.description?.trim() || '', comments: [], created: new Date().toISOString() };
      board.issues.unshift(issue); await saveBoard(board); return send(res, 201, issue);
    }
    const commentsMatch = url.pathname.match(/^\/api\/issues\/([^/]+)\/comments$/);
    if (commentsMatch && req.method === 'POST') {
      const board = await loadBoard(), issue = board.issues.find(i => i.id === decodeURIComponent(commentsMatch[1]));
      if (!issue) return send(res, 404, { error: 'Ticket not found.' });
      const body = await readBody(req);
      if (typeof body.text !== 'string' || !body.text.trim()) return send(res, 400, { error: 'Comment text is required.' });
      if (body.author !== undefined && typeof body.author !== 'string') return send(res, 400, { error: 'Comment author must be text.' });
      issue.comments ||= [];
      const comment = { id: `C-${Date.now()}`, author: body.author?.trim() || board.profile?.name || 'Team member', text: body.text.trim(), created: new Date().toISOString() };
      issue.comments.push(comment); await saveBoard(board); return send(res, 201, comment);
    }
    const issueMatch = url.pathname.match(/^\/api\/issues\/([^/]+)$/);
    if (issueMatch && req.method === 'PATCH') {
      const board = await loadBoard(), issue = board.issues.find(i => i.id === decodeURIComponent(issueMatch[1]));
      if (!issue) return send(res, 404, { error: 'Ticket not found.' });
      const body = await readBody(req);
      if (body.title !== undefined && (typeof body.title !== 'string' || !body.title.trim())) return send(res, 400, { error: 'A title is required.' });
      if (body.type !== undefined && !['Task','Story','Bug','Epic'].includes(body.type)) return send(res, 400, { error: 'Invalid issue type.' });
      if (body.priority !== undefined && !['Highest','High','Medium','Low','Lowest'].includes(body.priority)) return send(res, 400, { error: 'Invalid priority.' });
      for (const field of ['title', 'type', 'priority', 'assignee', 'description']) if (body[field] !== undefined) issue[field] = typeof body[field] === 'string' ? body[field].trim() : issue[field];
      if (body.labels !== undefined) { if (!Array.isArray(body.labels) && typeof body.labels !== 'string') return send(res, 400, { error: 'Labels must be a string or array.' }); issue.labels = (Array.isArray(body.labels) ? body.labels : body.labels.split(',')).map(s => String(s).trim()).filter(Boolean); }
      if (body.status !== undefined && board.columns.some(c => c.id === body.status)) issue.status = body.status;
      await saveBoard(board); return send(res, 200, issue);
    }
    if (issueMatch && req.method === 'DELETE') {
      const board = await loadBoard(), id = decodeURIComponent(issueMatch[1]), before = board.issues.length;
      board.issues = board.issues.filter(i => i.id !== id);
      if (before === board.issues.length) return send(res, 404, { error: 'Ticket not found.' });
      await saveBoard(board); return send(res, 200, { ok: true });
    }
    if (req.method !== 'GET' && url.pathname.startsWith('/api/')) return send(res, 405, { error: 'Method not allowed.' });
    const requested = path.resolve(root, `.${decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)}`);
    if (!requested.startsWith(`${root}${path.sep}`)) return send(res, 403, 'Forbidden', 'text/plain');
    try { return send(res, 200, await readFile(requested), mime[path.extname(requested)] || 'application/octet-stream'); }
    catch { return send(res, 404, 'Not found', 'text/plain'); }
  } catch (error) { const status = error instanceof SyntaxError || error instanceof TypeError ? 400 : error.message === 'Request too large' ? 413 : 500; return send(res, status, { error: error instanceof SyntaxError ? 'Request body must be valid JSON.' : error.message || 'Server error' }); }
}).listen(port, '127.0.0.1', () => console.log(`Agile planner ready at http://localhost:${port}`));
