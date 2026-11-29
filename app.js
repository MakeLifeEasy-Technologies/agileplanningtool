const boardEl = document.querySelector('#board');
const modal = document.querySelector('#modal-backdrop');
const docsModal = document.querySelector('#api-docs-backdrop');
const form = document.querySelector('#issue-form');
const search = document.querySelector('#search');
const priorityFilter = document.querySelector('#priority-filter');
const typeFilter = document.querySelector('#type-filter');
const assigneeFilter = document.querySelector('#assignee-filter');
let boardData = null;
let draggedId = null;
let toastTimer;
let currentView = 'board';
let groupBy = 'status';
const groupSelect = document.querySelector('#group-select');
let activeIssueId = null;

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}
function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
function initials(name = '') { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0].toUpperCase()).join('') || '?'; }
function priorityMark(priority) { return ({ Highest: '‼', High: '↑', Medium: '━', Low: '↓', Lowest: '⌄' })[priority] || '━'; }
function render() {
  if (!boardData) return;
  const query = search.value.trim().toLowerCase();
  const priority = priorityFilter.value, type = typeFilter.value;
  let assignee = assigneeFilter.value;
  const currentAssignee = [...assigneeFilter.options].map(o=>o.value);
  const allAssignees = [...new Set(boardData.issues.map(i=>i.assignee).filter(Boolean))].sort();
  if (JSON.stringify(currentAssignee.slice(1)) !== JSON.stringify(allAssignees)) assigneeFilter.innerHTML = '<option value="">Anyone</option>'+allAssignees.map(a=>`<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join('');
  assignee = allAssignees.includes(assignee) ? assignee : '';
  assigneeFilter.value = assignee;
  const shown = boardData.issues.filter(issue => (!query || [issue.title, issue.id, issue.description, issue.assignee, ...(issue.labels || [])].join(' ').toLowerCase().includes(query)) && (!priority || issue.priority === priority) && (!type || issue.type === type) && (!assignee || issue.assignee === assignee));
  document.querySelector('#issue-count').textContent = boardData.issues.length;
  document.querySelector('#project-name').textContent = boardData.project.name;
  document.querySelector('#current-project-name').textContent = boardData.project.name;
  document.querySelector('#board-title').textContent = boardData.project.name;
  document.querySelector('#project-description').textContent = boardData.project.description;
  document.querySelector('#project-key').textContent = boardData.project.key;
  document.querySelector('.storage-note b').textContent = `Saved to ${boardData.storage || 'Local file'}`;
  document.querySelector('.storage-note small').textContent = boardData.storage === 'Cloudflare D1' ? 'Cloudflare database' : 'This device';
  const profile=boardData.profile||{name:'',role:''};
  document.querySelector('[data-profile-name]').textContent=profile.name||'Your name';
  document.querySelector('[data-profile-role]').textContent=profile.role||'Add your role';
  document.querySelectorAll('[data-profile-initials],#edit-profile-top').forEach(el=>el.textContent=initials(profile.name||'User'));
  document.querySelector('#filter-dot').textContent = (priority || type || assignee) ? ' ' : '';
  document.querySelectorAll('[data-view]').forEach(tab => tab.classList.toggle('active', tab.dataset.view === currentView));
  boardEl.classList.toggle('list-view', currentView === 'list');
  boardEl.classList.toggle('timeline-view-mode', currentView === 'timeline');
  groupSelect.value = groupBy; groupSelect.disabled = false;
  groupSelect.hidden = currentView !== 'board';
  document.querySelector('label[for=group-select]').hidden = currentView !== 'board';
  if (currentView === 'list') { renderList(shown); return; }
  if (currentView === 'timeline') { renderTimeline(shown); return; }
  let groups;
  if (groupBy === 'status') groups = boardData.columns.map(c => ({ id: c.id, name: c.name, color: c.color }));
  else {
    const property = groupBy === 'priority' ? 'priority' : groupBy === 'assignee' ? 'assignee' : 'type';
    const values = [...new Set(boardData.issues.map(i => i[property] || 'Unassigned'))];
    if (groupBy === 'priority') values.sort((a,b) => ['Highest','High','Medium','Low','Lowest'].indexOf(a)-['Highest','High','Medium','Low','Lowest'].indexOf(b));
    groups = values.map(value => ({ id: value, name: value, color: groupBy === 'priority' ? ({Highest:'#df706d',High:'#e48b6e',Medium:'#e5a43b',Low:'#71a0cc',Lowest:'#9298a5'}[value] || '#9298a5') : '#7864e2' }));
    if (groupBy === 'assignee' && !groups.some(g => g.id === 'Unassigned')) groups.push({id:'Unassigned',name:'Unassigned',color:'#9298a5'});
  }
  boardEl.innerHTML = groups.map(group => {
    const issues = shown.filter(issue => (groupBy === 'status' ? issue.status : (issue[groupBy] || 'Unassigned')) === group.id);
    return `<section class="board-column" data-column="${escapeHtml(group.id)}"><header class="column-header"><i class="column-indicator" style="background:${escapeHtml(group.color)}"></i><span>${escapeHtml(group.name)}</span><span class="column-count">${issues.length}</span>${groupBy === 'status' ? `<button class="column-options" data-column-menu="${escapeHtml(group.id)}" aria-label="Column options">···</button>` : ''}</header><div class="issue-list" data-group-value="${escapeHtml(group.id)}">${issues.map(cardMarkup).join('')}</div>${groupBy === 'status' ? `<button class="column-add" data-create-status="${escapeHtml(group.id)}">＋ &nbsp; Add issue</button>` : ''}</section>`;
  }).join('');
  boardEl.querySelectorAll('.issue-card').forEach(card => {
    card.addEventListener('click', () => openIssue(card.dataset.issue));
    card.addEventListener('dragstart', event => { draggedId = card.dataset.issue; card.classList.add('dragging'); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', draggedId); });
    card.addEventListener('dragend', () => { card.classList.remove('dragging'); draggedId = null; boardEl.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over')); });
  });
  boardEl.querySelectorAll('.issue-list').forEach(list => {
    list.addEventListener('dragover', event => { event.preventDefault(); list.classList.add('drag-over'); });
    list.addEventListener('dragleave', event => { if (!list.contains(event.relatedTarget)) list.classList.remove('drag-over'); });
    list.addEventListener('drop', async event => { event.preventDefault(); list.classList.remove('drag-over'); const id = event.dataTransfer.getData('text/plain') || draggedId; if (id) await moveToGroup(id, list.dataset.groupValue); });
  });
  boardEl.querySelectorAll('[data-create-status]').forEach(button => button.addEventListener('click', () => openIssue(null, button.dataset.createStatus)));
  boardEl.querySelectorAll('[data-column-menu]').forEach(button => button.addEventListener('click', () => columnMenu(button.dataset.columnMenu)));
}
function renderList(issues) {
  boardEl.innerHTML = `<div class="issue-table-wrap"><table class="issue-table"><thead><tr><th>Key</th><th>Summary</th><th>Status</th><th>Priority</th><th>Assignee</th><th>Labels</th></tr></thead><tbody>${issues.map(i => `<tr data-issue="${escapeHtml(i.id)}"><td class="issue-key">${escapeHtml(i.id)}</td><td><span class="type-icon ${escapeHtml(i.type.toLowerCase())}">${({Task:'✓',Story:'◇',Bug:'⊙',Epic:'◆'}[i.type]||'✓')}</span> ${escapeHtml(i.title)}</td><td><span class="status-pill">${escapeHtml(boardData.columns.find(c=>c.id===i.status)?.name || i.status)}</span></td><td>${escapeHtml(i.priority)}</td><td>${escapeHtml(i.assignee || 'Unassigned')}</td><td>${(i.labels||[]).map(x=>`<span class="tag">${escapeHtml(x)}</span>`).join(' ')}</td></tr>`).join('')}</tbody></table>${issues.length ? '' : '<div class="activity-empty">No issues match these filters.</div>'}</div>`;
  boardEl.querySelectorAll('tbody tr').forEach(row => row.addEventListener('click',()=>openIssue(row.dataset.issue)));
}
function renderTimeline(issues) {
  const ordered = [...issues].sort((a,b)=>new Date(a.created)-new Date(b.created));
  boardEl.innerHTML = `<div class="timeline-view"><div class="timeline-line"></div>${ordered.map(i=>`<button class="timeline-item" data-issue="${escapeHtml(i.id)}"><span class="timeline-date">${new Date(i.created).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})}</span><span class="timeline-dot"></span><span class="timeline-card"><b>${escapeHtml(i.title)}</b><small>${escapeHtml(i.id)} · ${escapeHtml(i.type)} · ${escapeHtml(boardData.columns.find(c=>c.id===i.status)?.name || i.status)}</small></span></button>`).join('')}${ordered.length?'':'<div class="activity-empty">No issues match these filters.</div>'}</div>`;
  boardEl.querySelectorAll('.timeline-item').forEach(item=>item.addEventListener('click',()=>openIssue(item.dataset.issue)));
}
async function moveToGroup(id, value) {
  if (groupBy === 'status') return changeStatus(id, value);
  const field = groupBy, update = { [field]: value === 'Unassigned' ? '' : value };
  try { const updated=await api(`/api/issues/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify(update)}); Object.assign(boardData.issues.find(i=>i.id===id),updated); render(); }
  catch(error){showToast(error.message);}
}
async function columnMenu(id) {
  const column=boardData.columns.find(c=>c.id===id); if(!column) return;
  const action=prompt(`Column: ${column.name}\nType a new name, or enter DELETE to remove it:`,column.name);
  if(action===null) return;
  if(action.trim().toUpperCase()==='DELETE') {
    if(!confirm(`Delete "${column.name}"? Its tickets will move to another column.`)) return;
    try { boardData=await api('/api/board',{method:'PATCH',body:JSON.stringify({deleteColumn:id})}); render(); showToast('Column deleted'); } catch(e){showToast(e.message);}
  } else if(action.trim() && action.trim()!==column.name) {
    try { boardData=await api('/api/board',{method:'PATCH',body:JSON.stringify({column:{id,name:action.trim()}})}); render(); showToast('Column renamed'); } catch(e){showToast(e.message);}
  }
}
function cardMarkup(issue) {
  const typeClass = issue.type.toLowerCase();
  const typeSymbol = ({ Task: '✓', Story: '◇', Bug: '⊙', Epic: '◆' })[issue.type] || '✓';
  const labels = (issue.labels || []).map(label => `<span class="tag">${escapeHtml(label)}</span>`).join('');
  return `<article class="issue-card" draggable="true" data-issue="${escapeHtml(issue.id)}"><div class="card-top"><span class="type-icon ${typeClass}" title="${escapeHtml(issue.type)}">${typeSymbol}</span><span class="issue-key">${escapeHtml(issue.id)}</span><span class="priority ${issue.priority.toLowerCase()}" title="${escapeHtml(issue.priority)}">${priorityMark(issue.priority)}</span></div><h3 class="card-title">${escapeHtml(issue.title)}</h3>${labels ? `<div class="card-labels">${labels}</div>` : ''}<div class="card-bottom"><div class="card-meta"><span>◷ &nbsp;${new Date(issue.created).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span></div>${issue.assignee ? `<span class="issue-assignee-avatar" title="${escapeHtml(issue.assignee)}">${escapeHtml(initials(issue.assignee))}</span>` : ''}</div></article>`;
}
function showToast(message) { const toast = document.querySelector('#toast'); toast.textContent = message; toast.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 2400); }
function fillStatusOptions(selected) { document.querySelector('#issue-status').innerHTML = boardData.columns.map(col => `<option value="${escapeHtml(col.id)}" ${col.id === selected ? 'selected' : ''}>${escapeHtml(col.name)}</option>`).join(''); }
function openIssue(id = null, status = 'todo') {
  const issue = id ? boardData.issues.find(item => item.id === id) : null;
  activeIssueId = issue?.id || null;
  form.reset(); document.querySelector('#form-error').textContent = '';
  document.querySelector('#issue-id').value = issue?.id || '';
  document.querySelector('#modal-issue-id').textContent = issue?.id || 'New issue';
  document.querySelector('#modal-project-key').textContent = boardData.project.key;
  document.querySelector('#issue-title').value = issue?.title || '';
  document.querySelector('#issue-description').value = issue?.description || '';
  document.querySelector('#issue-priority').value = issue?.priority || 'Medium';
  document.querySelector('#issue-type').value = issue?.type || 'Task';
  document.querySelector('#issue-assignee').value = issue?.assignee || '';
  document.querySelector('#issue-labels').value = issue?.labels?.join(', ') || '';
  fillStatusOptions(issue?.status || status);
  document.querySelector('#save-issue').textContent = issue ? 'Save changes' : 'Create issue';
  document.querySelector('#delete-issue').hidden = !issue;
  document.querySelector('#created-row').textContent = issue ? `Created ${new Date(issue.created).toLocaleDateString()}` : 'New ticket';
  renderActivity(issue);
  document.querySelector('.issue-type-label').innerHTML = `${escapeHtml(issue?.type || 'TASK').toUpperCase()} <span class="label-line"></span>`;
  modal.hidden = false; document.body.style.overflow = 'hidden'; setTimeout(() => document.querySelector('#issue-title').focus(), 20);
}
function renderActivity(issue) {
  const feed=document.querySelector('#activity-feed'), input=document.querySelector('#comment-input'), send=document.querySelector('#send-comment');
  input.disabled=!issue; send.disabled=!issue; input.value='';
  feed.innerHTML=(issue?.comments||[]).length ? issue.comments.map(c=>`<div class="comment-item"><div class="avatar avatar-purple">${escapeHtml(initials(c.author))}</div><div><b>${escapeHtml(c.author)}</b><small>${new Date(c.created).toLocaleString()}</small><p>${escapeHtml(c.text)}</p></div></div>`).join('') : `<div class="activity-empty">${issue ? 'No comments yet.' : 'Save the issue before adding comments.'}</div>`;
}
function closeModal() { modal.hidden = true; document.body.style.overflow = ''; }
async function changeStatus(id, status) {
  const issue = boardData.issues.find(item => item.id === id);
  if (!issue || issue.status === status) return;
  try { const updated = await api(`/api/issues/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status }) }); Object.assign(issue, updated); render(); }
  catch (error) { showToast(error.message); }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const id = document.querySelector('#issue-id').value;
  const payload = { title: document.querySelector('#issue-title').value, description: document.querySelector('#issue-description').value, status: document.querySelector('#issue-status').value, priority: document.querySelector('#issue-priority').value, type: document.querySelector('#issue-type').value, assignee: document.querySelector('#issue-assignee').value, labels: document.querySelector('#issue-labels').value };
  try {
    if (id) { const updated = await api(`/api/issues/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }); Object.assign(boardData.issues.find(issue => issue.id === id), updated); showToast('Issue updated'); }
    else { const created = await api('/api/issues', { method: 'POST', body: JSON.stringify(payload) }); boardData.issues.unshift(created); showToast(`${created.id} created`); }
    closeModal(); render();
  } catch (error) { document.querySelector('#form-error').textContent = error.message; }
});
document.querySelector('#send-comment').addEventListener('click',async()=>{const text=document.querySelector('#comment-input').value.trim();if(!activeIssueId)return;if(!text){showToast('Write a comment first');return;}try{const comment=await api(`/api/issues/${encodeURIComponent(activeIssueId)}/comments`,{method:'POST',body:JSON.stringify({text,author:boardData.profile?.name||'Team member'})});const issue=boardData.issues.find(i=>i.id===activeIssueId);issue.comments||=[];issue.comments.push(comment);renderActivity(issue);}catch(e){showToast(e.message);}});
document.querySelector('#comment-input').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();document.querySelector('#send-comment').click();}});
document.querySelector('#delete-issue').addEventListener('click', async () => {
  const id = document.querySelector('#issue-id').value; if (!id || !confirm(`Delete ${id}? This cannot be undone.`)) return;
  try { await api(`/api/issues/${encodeURIComponent(id)}`, { method: 'DELETE' }); boardData.issues = boardData.issues.filter(issue => issue.id !== id); closeModal(); render(); showToast(`${id} deleted`); }
  catch (error) { document.querySelector('#form-error').textContent = error.message; }
});
document.querySelector('#new-issue').addEventListener('click', () => openIssue());
document.querySelectorAll('[data-view]').forEach(tab=>tab.addEventListener('click',()=>{currentView=tab.dataset.view;render();}));
groupSelect.addEventListener('change',()=>{groupBy=groupSelect.value;render();});
document.querySelectorAll('[data-board-action]').forEach(button=>button.addEventListener('click',()=>{
  document.querySelector('.board-menu').open=false;
  runBoardAction(button.dataset.boardAction);
}));
document.querySelector('#edit-project-menu').addEventListener('click',()=>{document.querySelector('.project-menu').open=false;runBoardAction('edit-project');});
async function editProfile(){const current=boardData.profile||{name:'',role:''};const name=prompt('Your name:',current.name);if(name===null)return;if(!name.trim()){showToast('Name cannot be empty');return;}const role=prompt('Your role:',current.role);if(role===null)return;try{boardData=await api('/api/board',{method:'PATCH',body:JSON.stringify({profile:{name:name.trim(),role:role.trim()}})});render();showToast('Profile saved');}catch(error){showToast(error.message);}}
document.querySelector('#edit-profile').addEventListener('click',editProfile);
document.querySelector('#edit-profile-top').addEventListener('click',editProfile);
async function runBoardAction(action){
  if(action==='add-column'){
    const name=prompt('New column name:');
    if(name?.trim())try{boardData=await api('/api/board',{method:'PATCH',body:JSON.stringify({addColumn:{name:name.trim()}})});render();showToast('Column added');}catch(e){showToast(e.message);}
  } else if(action==='edit-project'){
    const name=prompt('Project name:',boardData.project.name);if(name===null)return;
    const description=prompt('Project description:',boardData.project.description);if(description===null)return;
    const key=prompt('Project key (2-10 letters or numbers):',boardData.project.key);if(key===null)return;
    try{boardData=await api('/api/board',{method:'PATCH',body:JSON.stringify({project:{name,description,key}})});render();showToast('Project updated');}catch(e){showToast(e.message);}
  } else if(action==='export-json'){
    downloadBlob(new Blob([JSON.stringify(boardData,null,2)],{type:'application/json'}),`${boardData.project.key.toLowerCase()}-board.json`);showToast('Board exported as JSON');
  } else if(action==='export-csv'){
    const q=v=>'"'+String(v??'').replaceAll('"','""')+'"';
    const rows=[['Key','Title','Type','Priority','Status','Assignee','Labels','Description','Created'],...boardData.issues.map(i=>[i.id,i.title,i.type,i.priority,boardData.columns.find(c=>c.id===i.status)?.name||i.status,i.assignee,(i.labels||[]).join(', '),i.description,i.created])];
    downloadBlob(new Blob([rows.map(r=>r.map(q).join(',')).join('\r\n')],{type:'text/csv'}),`${boardData.project.key.toLowerCase()}-issues.csv`);showToast('Issues exported as CSV');
  }
}
function downloadBlob(blob,filename){const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
document.querySelector('#open-api-docs').addEventListener('click', () => { docsModal.hidden = false; document.body.style.overflow = 'hidden'; });
document.querySelector('#help-button').addEventListener('click',()=>{docsModal.hidden=false;document.body.style.overflow='hidden';});
document.querySelector('#close-api-docs').addEventListener('click', () => { docsModal.hidden = true; document.body.style.overflow = ''; });
docsModal.addEventListener('click', event => { if (event.target === docsModal) { docsModal.hidden = true; document.body.style.overflow = ''; } });
document.querySelector('#close-modal').addEventListener('click', closeModal);
document.querySelector('#cancel-modal').addEventListener('click', closeModal);
modal.addEventListener('click', event => { if (event.target === modal) closeModal(); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') { closeModal(); docsModal.hidden = true; document.body.style.overflow = ''; document.querySelector('#filter-popover').classList.remove('open'); }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); search.focus(); }
  if (event.key.toLowerCase() === 'c' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName) && modal.hidden && docsModal.hidden) openIssue();
});
search.addEventListener('input', render);
priorityFilter.addEventListener('change', render); typeFilter.addEventListener('change', render); assigneeFilter.addEventListener('change',render);
document.querySelector('#filter-button').addEventListener('click', () => document.querySelector('#filter-popover').classList.toggle('open'));
document.querySelector('#clear-filters').addEventListener('click', () => { priorityFilter.value = ''; typeFilter.value = ''; assigneeFilter.value=''; document.querySelector('#filter-popover').classList.remove('open'); render(); });
document.querySelector('#share-button').addEventListener('click', async () => { try { await navigator.clipboard.writeText(location.href); showToast('Board link copied'); } catch { showToast('Board is available on this device'); } });
document.querySelector('#issue-type').addEventListener('change', event => { document.querySelector('.issue-type-label').innerHTML = `${escapeHtml(event.target.value).toUpperCase()} <span class="label-line"></span>`; });

const authScreen = document.querySelector('#auth-screen');
const appShell = document.querySelector('.app-shell');
let authMode = 'signin';
function showAuth(mode = authMode, message = '') {
  authMode = mode; boardData = null; authScreen.hidden = false; appShell.hidden = true;
  document.querySelector('#auth-title').textContent = mode === 'signup' ? 'Create your account' : 'Welcome back';
  document.querySelector('#auth-subtitle').textContent = mode === 'signup' ? 'Set up your account to access the board.' : 'Sign in to continue to your board.';
  document.querySelector('#auth-name-row').hidden = mode !== 'signup';
  document.querySelector('#auth-name-row input').required = mode === 'signup';
  document.querySelector('#auth-hint').hidden = mode !== 'signup';
  document.querySelector('#auth-form [name="password"]').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  document.querySelector('#auth-submit').textContent = mode === 'signup' ? 'Create account' : 'Sign in';
  document.querySelector('#auth-switch').textContent = mode === 'signup' ? 'Already have an account? Sign in' : 'Need an account? Sign up';
  document.querySelector('#auth-error').textContent = message;
}
async function loadBoard() {
  try { boardData = await api('/api/board'); authScreen.hidden = true; appShell.hidden = false; render(); }
  catch (error) { if (error.message.includes('Sign in')) showAuth('signin'); else boardEl.innerHTML = `<p>${escapeHtml(error.message)}. Check the API configuration and try again.</p>`; }
}
document.querySelector('#auth-switch').addEventListener('click', () => showAuth(authMode === 'signup' ? 'signin' : 'signup'));
document.querySelector('#auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  const authForm = event.currentTarget;
  const formData = new FormData(authForm);
  const button = document.querySelector('#auth-submit');
  button.disabled = true; button.textContent = 'Please wait…'; document.querySelector('#auth-error').textContent = '';
  try {
    await api(`/api/auth/${authMode}`, { method: 'POST', body: JSON.stringify(Object.fromEntries(formData)) });
    authForm.reset(); await loadBoard();
  } catch (error) { document.querySelector('#auth-error').textContent = error.message; }
  finally { button.disabled = false; button.textContent = authMode === 'signup' ? 'Create account' : 'Sign in'; }
});
document.querySelector('#signout-button').addEventListener('click', async () => {
  try { await api('/api/auth/signout', { method: 'POST' }); showAuth('signin'); }
  catch (error) { showToast(error.message); }
});
async function boot() {
  try {
    const response = await fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' });
    if (response.status === 404) { await loadBoard(); return; } // Local JSON server does not require accounts.
    if (!response.ok) throw new Error('Could not check your sign-in session.');
    const session = await response.json();
    document.querySelector('#signout-button').hidden = false;
    if (!session.authenticated) showAuth('signin'); else await loadBoard();
  } catch (error) { boardEl.innerHTML = `<p>${escapeHtml(error.message)}</p>`; }
}
boot();
