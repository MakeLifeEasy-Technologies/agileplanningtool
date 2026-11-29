const TYPES = new Set(['Task', 'Story', 'Bug', 'Epic']);
const PRIORITIES = new Set(['Highest', 'High', 'Medium', 'Low', 'Lowest']);

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}
function error(message, status = 400) { return json({ error: message }, status); }
async function readBody(request) {
  const text = await request.text();
  if (text.length > 1_000_000) throw Object.assign(new Error('Request body exceeds 1 MB.'), { status: 413 });
  try {
    const body = text ? JSON.parse(text) : {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch { throw Object.assign(new Error('Request body must be a JSON object.'), { status: 400 }); }
}
const SESSION_SECONDS = 60 * 60 * 24 * 30;
function hex(bytes) { return [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join(''); }
function fromHex(value) { return Uint8Array.from(value.match(/.{2}/g) || [], byte => parseInt(byte, 16)); }
async function passwordHash(password, salt) {
  // Workers' WebCrypto caps PBKDF2 at 100,000 iterations. Chain six rounds
  // with the same per-account salt to retain the intended 600,000-work cost.
  let material = new TextEncoder().encode(password);
  for (let round = 0; round < 6; round++) {
    const key = await crypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveBits']);
    material = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100_000 }, key, 256));
  }
  return hex(material);
}
async function digest(value) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))); }
function safeEqual(left, right) {
  let difference = left.length ^ right.length;
  for (let index = 0; index < Math.max(left.length, right.length); index++) difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  return difference === 0;
}
function cookie(request, token, maxAge) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `planform_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}
function userView(user) { return { id: user.id, email: user.email, name: user.display_name, role: user.role }; }
async function authSession(request, db) {
  const token = request.headers.get('Cookie')?.split(';').map(part => part.trim()).find(part => part.startsWith('planform_session='))?.slice('planform_session='.length);
  if (!token) return null;
  const hash = await digest(token);
  const session = await db.prepare('SELECT users.id, users.email, users.display_name, users.role FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?').bind(hash, Math.floor(Date.now() / 1000)).first();
  return session || null;
}
async function issueSession(request, user, db) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const now = Math.floor(Date.now() / 1000);
  await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now).run();
  await db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created) VALUES (?, ?, ?, ?)').bind(await digest(token), user.id, now + SESSION_SECONDS, new Date().toISOString()).run();
  return new Response(JSON.stringify({ user: userView(user) }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Set-Cookie': cookie(request, token, SESSION_SECONDS) } });
}
async function signUp(request, db) {
  const body = await readBody(request);
  const email = String(body.email || '').trim().toLowerCase();
  const name = String(body.name || '').trim();
  const password = String(body.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return error('Enter a valid email address.');
  if (name.length < 2 || name.length > 60) return error('Name must be between 2 and 60 characters.');
  if (password.length < 12 || password.length > 128) return error('Password must be between 12 and 128 characters.');
  if (await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first()) return error('An account with this email already exists.', 409);
  const id = crypto.randomUUID(), salt = crypto.getRandomValues(new Uint8Array(16));
  const user = { id, email, display_name: name, role: String(body.role || '').trim().slice(0, 60) };
  try {
    await db.prepare('INSERT INTO users (id, email, display_name, role, password_salt, password_hash, created) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, email, name, user.role, hex(salt), await passwordHash(password, salt), new Date().toISOString()).run();
  } catch (cause) {
    if (String(cause?.message).toLowerCase().includes('unique')) return error('An account with this email already exists.', 409);
    throw cause;
  }
  return issueSession(request, user, db);
}
async function signIn(request, db) {
  const body = await readBody(request), email = String(body.email || '').trim().toLowerCase(), password = String(body.password || '');
  const user = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  if (!user || !password) return error('Email or password is incorrect.', 401);
  const actual = await passwordHash(password, fromHex(user.password_salt));
  if (!safeEqual(actual, user.password_hash)) return error('Email or password is incorrect.', 401);
  return issueSession(request, user, db);
}
function signOutResponse(request) { return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Set-Cookie': cookie(request, '', 0) } }); }
function issueRow(row) {
  let labels = [];
  try { labels = JSON.parse(row.labels || '[]'); } catch { labels = []; }
  return { id: row.id, title: row.title, type: row.type, priority: row.priority, status: row.status, assignee: row.assignee, labels, description: row.description, comments: [], created: row.created };
}
async function getBoard(db, user) {
  const [settings, columns, issueRows, comments] = await Promise.all([
    db.prepare('SELECT * FROM app_settings WHERE id = 1').first(),
    db.prepare('SELECT id, name, color FROM board_columns ORDER BY position, id').all(),
    db.prepare('SELECT * FROM issues ORDER BY sequence DESC').all(),
    db.prepare('SELECT id, issue_id, author, text, created FROM comments ORDER BY created').all()
  ]);
  if (!settings) throw new Error('Board settings are missing. Apply the D1 migration first.');
  const issues = (issueRows.results || []).map(issueRow);
  const issueMap = new Map(issues.map(issue => [issue.id, issue]));
  for (const comment of comments.results || []) issueMap.get(comment.issue_id)?.comments.push({ id: comment.id, author: comment.author, text: comment.text, created: comment.created });
  return {
    project: { key: settings.project_key, name: settings.project_name, description: settings.project_description },
    profile: { name: user.display_name, role: user.role },
    storage: 'Cloudflare D1',
    columns: columns.results || [], issues, nextIssue: settings.next_issue
  };
}
async function patchBoard(request, db, user) {
  const body = await readBody(request);
  if (body.project) {
    const set = [], params = [];
    if (body.project.name !== undefined && String(body.project.name).trim()) { set.push('project_name = ?'); params.push(String(body.project.name).trim().slice(0, 80)); }
    if (body.project.description !== undefined) { set.push('project_description = ?'); params.push(String(body.project.description).trim().slice(0, 240)); }
    if (body.project.key !== undefined) {
      const key = String(body.project.key).trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9]{1,9}$/.test(key)) return error('Project key must start with a letter and contain 2-10 letters or numbers.');
      set.push('project_key = ?'); params.push(key);
    }
    if (set.length) await db.prepare(`UPDATE app_settings SET ${set.join(', ')} WHERE id = 1`).bind(...params).run();
  }
  if (body.profile) {
    const name = body.profile.name === undefined ? user.display_name : String(body.profile.name).trim().slice(0, 60);
    const role = body.profile.role === undefined ? user.role : String(body.profile.role).trim().slice(0, 60);
    if (name.length < 2) return error('Name must contain at least 2 characters.');
    await db.prepare('UPDATE users SET display_name = ?, role = ? WHERE id = ?').bind(name, role, user.id).run();
    user.display_name = name; user.role = role;
  }
  if (body.column) {
    const column = await db.prepare('SELECT id FROM board_columns WHERE id = ?').bind(body.column.id).first();
    if (!column) return error('Column not found.', 404);
    if (body.column.name !== undefined) await db.prepare('UPDATE board_columns SET name = ? WHERE id = ?').bind(String(body.column.name).trim().slice(0, 40) || 'Column', body.column.id).run();
    if (body.column.color !== undefined && /^#[0-9a-f]{6}$/i.test(body.column.color)) await db.prepare('UPDATE board_columns SET color = ? WHERE id = ?').bind(body.column.color, body.column.id).run();
  }
  if (body.addColumn) {
    const name = String(body.addColumn.name || '').trim().slice(0, 40);
    if (!name) return error('Column name is required.');
    const id = `custom-${crypto.randomUUID()}`;
    const order = await db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS position FROM board_columns').first();
    await db.prepare('INSERT INTO board_columns (id, name, color, position) VALUES (?, ?, ?, ?)').bind(id, name, '#9298a5', order.position).run();
    return json({ id, name, color: '#9298a5' }, 201);
  }
  if (body.deleteColumn) {
    const columns = await db.prepare('SELECT id FROM board_columns ORDER BY position, id').all();
    if ((columns.results || []).length <= 1) return error('The board must have at least one column.');
    const index = columns.results.findIndex(column => column.id === body.deleteColumn);
    if (index < 0) return error('Column not found.', 404);
    const fallback = columns.results.find(column => column.id !== body.deleteColumn);
    await db.batch([
      db.prepare('UPDATE issues SET status = ? WHERE status = ?').bind(fallback.id, body.deleteColumn),
      db.prepare('DELETE FROM board_columns WHERE id = ?').bind(body.deleteColumn)
    ]);
  }
  return json(await getBoard(db, user));
}
async function createIssue(request, db, user) {
  const body = await readBody(request);
  if (typeof body.title !== 'string' || !body.title.trim()) return error('A title is required.');
  const type = body.type || 'Task', priority = body.priority || 'Medium';
  if (!TYPES.has(type)) return error('Type must be Task, Story, Bug, or Epic.');
  if (!PRIORITIES.has(priority)) return error('Priority must be Highest, High, Medium, Low, or Lowest.');
  if (body.labels !== undefined && typeof body.labels !== 'string') return error('Labels must be a comma-separated string.');
  const board = await getBoard(db, user);
  const status = board.columns.some(column => column.id === body.status) ? body.status : (board.columns.find(column => column.id === 'todo')?.id || board.columns[0]?.id);
  if (!status) return error('Add a board column before creating an issue.');
  const sequence = await db.prepare('UPDATE app_settings SET next_issue = next_issue + 1 WHERE id = 1 RETURNING next_issue - 1 AS sequence').first();
  const id = `${board.project.key}-${sequence.sequence}`;
  const issue = { id, title: body.title.trim().slice(0, 180), type, priority, status, assignee: String(body.assignee || '').trim().slice(0, 80), labels: (body.labels || '').split(',').map(label => label.trim()).filter(Boolean), description: String(body.description || '').trim().slice(0, 10_000), created: new Date().toISOString() };
  await db.prepare('INSERT INTO issues (id, sequence, title, type, priority, status, assignee, labels, description, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(issue.id, sequence.sequence, issue.title, issue.type, issue.priority, issue.status, issue.assignee, JSON.stringify(issue.labels), issue.description, issue.created).run();
  issue.comments = [];
  return json(issue, 201);
}
async function updateIssue(request, db, id) {
  const current = await db.prepare('SELECT * FROM issues WHERE id = ?').bind(id).first();
  if (!current) return error('Ticket not found.', 404);
  const body = await readBody(request);
  if (body.title !== undefined && (typeof body.title !== 'string' || !body.title.trim())) return error('A title is required.');
  if (body.type !== undefined && !TYPES.has(body.type)) return error('Invalid issue type.');
  if (body.priority !== undefined && !PRIORITIES.has(body.priority)) return error('Invalid priority.');
  let labels = current.labels;
  if (body.labels !== undefined) {
    if (!Array.isArray(body.labels) && typeof body.labels !== 'string') return error('Labels must be a string or array.');
    labels = JSON.stringify((Array.isArray(body.labels) ? body.labels : body.labels.split(',')).map(value => String(value).trim()).filter(Boolean));
  }
  let status = current.status;
  if (body.status !== undefined) {
    const exists = await db.prepare('SELECT id FROM board_columns WHERE id = ?').bind(body.status).first();
    if (exists) status = body.status;
  }
  await db.prepare(`UPDATE issues SET title = ?, type = ?, priority = ?, status = ?, assignee = ?, labels = ?, description = ? WHERE id = ?`)
    .bind(String(body.title ?? current.title).trim().slice(0, 180), body.type ?? current.type, body.priority ?? current.priority, status,
      String(body.assignee ?? current.assignee).trim().slice(0, 80), labels,
      String(body.description ?? current.description).trim().slice(0, 10_000), id).run();
  const row = await db.prepare('SELECT * FROM issues WHERE id = ?').bind(id).first();
  const issue = issueRow(row);
  const comments = await db.prepare('SELECT id, author, text, created FROM comments WHERE issue_id = ? ORDER BY created').bind(id).all();
  issue.comments = comments.results || [];
  return json(issue);
}
async function addComment(request, db, id, user) {
  const issue = await db.prepare('SELECT id FROM issues WHERE id = ?').bind(id).first();
  if (!issue) return error('Ticket not found.', 404);
  const body = await readBody(request);
  if (typeof body.text !== 'string' || !body.text.trim()) return error('Comment text is required.');
  if (body.author !== undefined && typeof body.author !== 'string') return error('Comment author must be text.');
  const comment = { id: crypto.randomUUID(), author: user.display_name || 'Team member', text: body.text.trim().slice(0, 10_000), created: new Date().toISOString() };
  await db.prepare('INSERT INTO comments (id, issue_id, author, text, created) VALUES (?, ?, ?, ?, ?)').bind(comment.id, id, comment.author, comment.text, comment.created).run();
  return json(comment, 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      const db = env.DB;
      if (!db) return error('Database binding DB is not configured.', 503);
      if (url.pathname === '/api/auth/session' && request.method === 'GET') {
        const user = await authSession(request, db);
        return json({ authenticated: Boolean(user), user: user ? userView(user) : null });
      }
      if (url.pathname === '/api/auth/signup' && request.method === 'POST') return await signUp(request, db);
      if (url.pathname === '/api/auth/signin' && request.method === 'POST') return await signIn(request, db);
      if (url.pathname === '/api/auth/signout' && request.method === 'POST') {
        const token = request.headers.get('Cookie')?.split(';').map(part => part.trim()).find(part => part.startsWith('planform_session='))?.slice('planform_session='.length);
        if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await digest(token)).run();
        return signOutResponse(request);
      }
      const user = await authSession(request, db);
      if (!user) return error('Sign in to access this board.', 401);
      if (url.pathname === '/api/board' && request.method === 'GET') return json(await getBoard(db, user));
      if (url.pathname === '/api/board' && request.method === 'PATCH') return await patchBoard(request, db, user);
      if (url.pathname === '/api/issues' && request.method === 'POST') return await createIssue(request, db, user);
      const commentMatch = url.pathname.match(/^\/api\/issues\/([^/]+)\/comments$/);
      if (commentMatch && request.method === 'POST') return await addComment(request, db, decodeURIComponent(commentMatch[1]), user);
      const issueMatch = url.pathname.match(/^\/api\/issues\/([^/]+)$/);
      if (issueMatch && request.method === 'PATCH') return await updateIssue(request, db, decodeURIComponent(issueMatch[1]));
      if (issueMatch && request.method === 'DELETE') {
        const result = await db.prepare('DELETE FROM issues WHERE id = ?').bind(decodeURIComponent(issueMatch[1])).run();
        return result.meta.changes ? json({ ok: true }) : error('Ticket not found.', 404);
      }
      if (request.method !== 'GET') return error('Method not allowed.', 405);
      return error('API route not found.', 404);
    } catch (cause) {
      if (cause?.status) return error(cause.message, cause.status);
      if (cause instanceof SyntaxError) return error('Request body must be valid JSON.', 400);
      console.error(JSON.stringify({ level: 'error', route: url.pathname, message: cause?.message || 'request failed' }));
      return error('Internal server error.', 500);
    }
  }
};
