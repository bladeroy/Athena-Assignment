const state = {
  token: localStorage.getItem('fieldflow_token'),
  user: JSON.parse(localStorage.getItem('fieldflow_user') || 'null'),
  reference: JSON.parse(localStorage.getItem('fieldflow_reference') || 'null'),
  cases: JSON.parse(localStorage.getItem('fieldflow_cases') || '[]'),
  queue: JSON.parse(localStorage.getItem('fieldflow_queue') || '[]'),
  deviceId: localStorage.getItem('fieldflow_device') || crypto.randomUUID(),
  view: 'dashboard',
};
localStorage.setItem('fieldflow_device', state.deviceId);

const $ = selector => document.querySelector(selector);
const content = $('#content');

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;',
  }[char]));
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('show');
  setTimeout(() => element.classList.remove('show'), 2600);
}

async function api(path, options = {}) {
  if (!navigator.onLine && path !== '/login') throw new Error('You are offline');
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== '/login') logout();
  if (!response.ok) throw new Error(body.error || 'Request failed');
  return body;
}

function saveOfflineData() {
  localStorage.setItem('fieldflow_queue', JSON.stringify(state.queue));
  localStorage.setItem('fieldflow_cases', JSON.stringify(state.cases));
  if (state.reference) localStorage.setItem('fieldflow_reference', JSON.stringify(state.reference));
  updateConnection();
}

function updateConnection() {
  const online = navigator.onLine;
  const connection = $('#connectionState');
  if (connection) {
    connection.className = `connection ${online ? 'online' : 'offline'}`;
    connection.innerHTML = `<span></span> ${online ? 'Online' : 'Offline mode'}`;
  }
  const count = state.queue.length;
  if ($('#queueBadge')) $('#queueBadge').textContent = count;
  if ($('#syncCount')) $('#syncCount').textContent = count ? `(${count})` : '';
}

async function loadReferenceAndCases() {
  if (!navigator.onLine) return;
  const [reference, cases] = await Promise.all([api('/reference'), api('/cases')]);
  state.reference = reference;
  state.cases = cases.cases;
  saveOfflineData();
  $('#programName').textContent = reference.program?.name || 'Village Health Triage';
}

function setSession(body) {
  state.token = body.token;
  state.user = body.user;
  localStorage.setItem('fieldflow_token', state.token);
  localStorage.setItem('fieldflow_user', JSON.stringify(state.user));
}

function logout() {
  localStorage.removeItem('fieldflow_token');
  localStorage.removeItem('fieldflow_user');
  state.token = null;
  state.user = null;
  $('#appView').classList.add('hidden');
  $('#loginView').classList.remove('hidden');
}

async function startApp() {
  $('#loginView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  const initials = `${state.user?.first_name?.[0] || ''}${state.user?.last_name?.[0] || ''}`;
  $('#avatar').textContent = initials || 'FF';
  $('#today').textContent = new Intl.DateTimeFormat('en', { dateStyle: 'long' }).format(new Date());
  updateConnection();
  try {
    await loadReferenceAndCases();
    await syncQueue(true);
  } catch (error) {
    if (!state.reference) toast('Connect once to download your assigned cases.');
  }
  render();
}

function metricCard(label, value, note) {
  return `<div class="card metric"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`;
}

async function renderDashboard() {
  content.innerHTML = `<div class="page-head"><div><p class="eyebrow">DOCTOR & SUPERVISOR OVERVIEW</p><h1>Good ${new Date().getHours() < 12 ? 'morning' : 'afternoon'}, ${escapeHtml(state.user.first_name)}</h1><p>Review village patients who may need urgent attention.</p></div><button class="button primary" id="newCaseButton">＋ New patient case</button></div>
    <div class="metric-grid">${metricCard('Patient cases', '—', 'Loading current state')}${metricCard('High risk', '—', 'Needs clinical review')}${metricCard('Data quality', '—', 'Cases without flags')}${metricCard('Open issues', '—', 'Missing or unusual data')}</div>`;
  $('#newCaseButton').onclick = openNewCase;
  if (!navigator.onLine) {
    content.insertAdjacentHTML('afterbegin', '<div class="offline-banner">You’re viewing downloaded data. Dashboard metrics refresh when you reconnect.</div>');
    renderOfflineDashboard();
    return;
  }
  try {
    const data = await api('/dashboard');
    const m = data.metrics;
    content.querySelector('.metric-grid').innerHTML =
      metricCard('Patient cases', m.total_cases, `${m.recently_updated} updated this week`) +
      metricCard('High risk', m.high_risk_cases, 'Prioritize doctor review') +
      metricCard('Data quality', `${m.quality_score}%`, `${m.affected_cases} affected cases`) +
      metricCard('Open issues', m.open_issues, m.open_issues ? 'Review recommended' : 'Looking healthy');
    renderDashboardBody(data);
  } catch (error) { toast(error.message); }
}

function renderOfflineDashboard() {
  const active = state.cases.filter(item => ['open', 'active'].includes(item.status)).length;
  content.querySelector('.metric-grid').innerHTML =
    metricCard('Downloaded patients', state.cases.length, 'Available offline') +
    metricCard('Active cases', active, 'From last download') +
    metricCard('Pending sync', state.queue.length, 'Saved safely on this device') +
    metricCard('Connection', 'Offline', 'Sync when service returns');
  renderDashboardBody({ recentCases: state.cases.slice(0, 6), statuses: [] });
}

function renderDashboardBody(data) {
  const total = Math.max(1, data.statuses.reduce((sum, item) => sum + item.count, 0));
  content.insertAdjacentHTML('beforeend', `<div class="dashboard-grid">
    <section class="card section-card"><div class="section-title"><h3>Patients needing attention</h3><button class="button ghost" data-go-cases>View all</button></div>
      ${data.recentCases.length ? data.recentCases.map(caseRow).join('') : '<div class="empty">No patient cases yet.</div>'}
    </section>
    <section class="card section-card"><div class="section-title"><h3>Patient case status</h3></div><div class="status-bars">
      ${data.statuses.length ? data.statuses.map(item => `<div><div class="bar-label"><span>${escapeHtml(item.status)}</span><b>${item.count}</b></div><div class="bar"><i style="width:${Math.round(item.count / total * 100)}%"></i></div></div>`).join('') : '<div class="empty">Status summary refreshes online.</div>'}
    </div></section></div>`);
  content.querySelector('[data-go-cases]').onclick = () => navigate('cases');
  content.querySelectorAll('[data-case-id]').forEach(button => button.onclick = () => openCase(button.dataset.caseId));
}

function caseRow(item) {
  return `<div class="case-row">
    <button data-case-id="${item.id}">${escapeHtml(item.title)}<small>${escapeHtml(item.case_number)} · ${escapeHtml(item.location || 'No location')}</small></button>
    <span class="pill ${escapeHtml(item.status)}">${escapeHtml(item.status)}</span>
    <span>${escapeHtml(item.assignee || 'Unassigned')}</span>
    <span class="pill ${escapeHtml(item.priority)}">${escapeHtml(item.priority)}</span>
  </div>`;
}

async function renderCases() {
  const cases = state.cases;
  content.innerHTML = `<div class="page-head"><div><p class="eyebrow">PATIENT REGISTER</p><h1>Patient cases</h1><p>${cases.length} patient records downloaded to this device.</p></div><button class="button primary" id="newCaseButton">＋ New patient case</button></div>
    <div class="toolbar"><input id="caseSearch" placeholder="Search case number, patient or village"><select id="statusFilter"><option value="">All statuses</option><option>open</option><option>active</option><option>review</option><option>closed</option></select></div>
    <section class="card case-table"><div class="case-row table-head"><span>Patient</span><span>Status</span><span>Risk</span><span>Health worker</span><span>Issues</span></div><div id="caseRows"></div></section>`;
  $('#newCaseButton').onclick = openNewCase;
  const draw = () => {
    const term = $('#caseSearch').value.toLowerCase();
    const status = $('#statusFilter').value;
    const filtered = cases.filter(item => (!status || item.status === status) &&
      [item.title, item.case_number, item.location].some(value => String(value || '').toLowerCase().includes(term)));
    $('#caseRows').innerHTML = filtered.length ? filtered.map(item => `<div class="case-row">
      <button data-case-id="${item.id}">${escapeHtml(item.title)}<small>${escapeHtml(item.case_number)} · ${escapeHtml(item.location || 'No location')}</small></button>
      <span class="pill ${escapeHtml(item.status)}">${escapeHtml(item.status)}</span>
      <span class="pill ${escapeHtml(item.priority)}">${escapeHtml(item.priority)}</span>
      <span>${escapeHtml(item.assignee || 'Unassigned')}</span>
      <span class="${item.issue_count ? 'issue-count' : ''}">${item.issue_count || '—'}</span></div>`).join('') : '<div class="empty">No matching cases.</div>';
    content.querySelectorAll('[data-case-id]').forEach(button => button.onclick = () => openCase(button.dataset.caseId));
  };
  $('#caseSearch').oninput = draw;
  $('#statusFilter').onchange = draw;
  draw();
}

function renderField() {
  const assigned = state.user.role === 'field_agent'
    ? state.cases.filter(item => item.assignee_id === state.user.id)
    : state.cases;
  content.innerHTML = `<div class="page-head"><div><p class="eyebrow">OFFLINE HEALTH VISIT</p><h1>Record patient triage</h1><p>Capture symptoms and vital signs without connectivity. The visit stays safely on this device until sync.</p></div></div>
    ${navigator.onLine ? '' : '<div class="offline-banner">Offline mode is active. Patient observations will be queued safely.</div>'}
    <div class="field-layout"><form id="activityForm" class="card form-card"><div class="form-grid">
      <label class="span-2">Patient case<select id="activityCase" required><option value="">Select a downloaded patient</option>${assigned.map(c => `<option value="${c.id}">${escapeHtml(c.case_number)} — ${escapeHtml(c.title)}</option>`).join('')}</select></label>
      <label>Visit type<select id="activityType"><option value="home_visit">Home visit</option><option value="follow_up">Follow-up</option><option value="triage_assessment">Triage assessment</option><option value="doctor_call">Doctor consultation</option></select></label>
      <label>Occurred at<input id="occurredAt" type="datetime-local" value="${new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}"></label>
      <label class="span-2">Visit summary<input id="activitySubject" required placeholder="Example: Fever assessment and PHC referral"></label>
      <label class="span-2">Clinical notes<textarea id="activityNotes" placeholder="Symptoms, observations, medicine given, and follow-up instructions"></textarea></label>
      <div id="dynamicFields" class="span-2 form-grid"></div>
      <button class="button primary span-2" type="submit">Save visit to device</button>
    </div></form><aside class="card queue-card"><div class="section-title"><h3>Sync queue</h3><span class="pill">${state.queue.length} pending</span></div><div id="queueList">${queueMarkup()}</div>${state.queue.length ? '<button id="queueSyncButton" class="button soft wide">↻ Sync now</button>' : ''}</aside></div>`;
  $('#activityCase').onchange = renderDynamicFields;
  $('#activityForm').onsubmit = saveActivity;
  if ($('#queueSyncButton')) $('#queueSyncButton').onclick = () => syncQueue();
}

function renderDynamicFields() {
  const selected = state.cases.find(item => item.id === $('#activityCase').value);
  const type = state.reference?.caseTypes?.find(item => item.id === selected?.case_type_id);
  $('#dynamicFields').innerHTML = (type?.field_schema || []).filter(field => !field.scope || field.scope === 'activity').map(field => {
    const required = field.required ? 'required' : '';
    if (field.type === 'boolean') return `<label>${escapeHtml(field.label)}<select data-field="${field.key}"><option value="">Not recorded</option><option value="true">Yes</option><option value="false">No</option></select></label>`;
    return `<label>${escapeHtml(field.label)}${field.required ? ' *' : ''}<input data-field="${field.key}" type="${field.type === 'number' ? 'number' : 'text'}" ${required}></label>`;
  }).join('');
}

function queueMarkup() {
  if (!state.queue.length) return '<div class="empty">Nothing waiting to sync.<br>Your device is up to date.</div>';
  return state.queue.map(item => {
    const c = state.cases.find(entry => entry.id === item.caseId);
    return `<div class="queue-item"><strong>${escapeHtml(item.subject)}</strong><small>${escapeHtml(c?.case_number || 'Case')} · ${new Date(item.occurredAt).toLocaleString()}</small></div>`;
  }).join('');
}

function saveActivity(event) {
  event.preventDefault();
  const metadata = {};
  content.querySelectorAll('[data-field]').forEach(input => {
    if (input.value === '') return;
    metadata[input.dataset.field] = input.type === 'number' ? Number(input.value)
      : input.value === 'true' ? true : input.value === 'false' ? false : input.value;
  });
  state.queue.push({
    clientActivityId: crypto.randomUUID(),
    caseId: $('#activityCase').value,
    activityType: $('#activityType').value,
    subject: $('#activitySubject').value,
    notes: $('#activityNotes').value,
    occurredAt: new Date($('#occurredAt').value).toISOString(),
    metadata,
  });
  saveOfflineData();
  toast('Visit saved safely on this device.');
  renderField();
}

async function syncQueue(silent = false) {
  if (!state.queue.length || !navigator.onLine || !state.token) return;
  try {
    const body = await api('/sync/activities', {
      method: 'POST',
      body: JSON.stringify({ deviceId: state.deviceId, activities: state.queue }),
    });
    const accepted = new Set(body.results.filter(item => item.status !== 'rejected').map(item => item.clientActivityId));
    state.queue = state.queue.filter(item => !accepted.has(item.clientActivityId));
    saveOfflineData();
    await loadReferenceAndCases();
    if (!silent) toast(`${accepted.size} ${accepted.size === 1 ? 'record' : 'records'} synced successfully.`);
    if (state.view === 'field') renderField();
  } catch (error) {
    if (!silent) toast(`Sync paused: ${error.message}`);
  }
}

async function openCase(id) {
  if (!navigator.onLine) {
    const local = state.cases.find(item => item.id === id);
    showModal(`<div class="detail-head"><p class="eyebrow">DOWNLOADED PATIENT CASE</p><h2>${escapeHtml(local.title)}</h2></div><div class="detail-meta"><span>${escapeHtml(local.case_number)}</span><span>${escapeHtml(local.location || '')}</span><span class="pill">${escapeHtml(local.status)}</span></div><div class="offline-banner">Clinical timeline and quality details are available when you reconnect.</div>`);
    return;
  }
  try {
    const data = await api(`/cases/${id}`);
    const c = data.case;
    showModal(`<div class="detail-head"><p class="eyebrow">${escapeHtml(c.case_type_name || 'CASE')}</p><h2>${escapeHtml(c.title)}</h2></div>
      <div class="detail-meta"><span>${escapeHtml(c.case_number)}</span><span>⌖ ${escapeHtml(c.location || 'No location')}</span><span>Assigned to ${escapeHtml(c.assignee || 'nobody')}</span><span class="pill ${c.status}">${escapeHtml(c.status)}</span></div>
      <div class="detail-grid"><div class="detail-box"><h4>Patient details</h4>${Object.entries(c.data || {}).map(([key, value]) => `<div><small>${escapeHtml(key)}</small><br><b>${escapeHtml(value)}</b></div>`).join('<br>') || 'No patient data'}</div>
      <div class="detail-box"><h4>Clinical data quality</h4>${data.issues.filter(i => i.status === 'open').length ? data.issues.filter(i => i.status === 'open').map(i => `<p><span class="pill ${i.severity}">${escapeHtml(i.severity)}</span> ${escapeHtml(i.description)}</p>`).join('') : '<p>No open issues. The recorded data looks complete.</p>'}</div></div>
      <div class="section-title" style="margin-top:24px"><h3>Patient timeline</h3><span>${data.timeline.length} events</span></div>
      <div class="timeline">${data.timeline.length ? data.timeline.map(item => `<div class="timeline-item ${item.kind}"><h4>${escapeHtml(item.title)}</h4><p>${escapeHtml(item.description || '')}</p><small>${item.kind === 'external' ? 'External system · ' : ''}${new Date(item.occurred_at).toLocaleString()}</small></div>`).join('') : '<div class="empty">No activity yet.</div>'}</div>`);
  } catch (error) { toast(error.message); }
}

function openNewCase() {
  if (!navigator.onLine) return toast('New patient cases require a connection. Health visits can still be recorded offline.');
  const types = state.reference?.caseTypes || [];
  const agents = state.reference?.agents || [];
  showModal(`<div class="detail-head"><p class="eyebrow">HEALTH COORDINATOR</p><h2>Create patient triage case</h2></div>
    <form id="newCaseForm"><div class="form-grid">
      <label>Patient case number<input id="newNumber" required placeholder="PT-005"></label>
      <label>Case type<select id="newType" required>${types.map(t => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('')}</select></label>
      <label class="span-2">Case title<input id="newTitle" required placeholder="Patient name — primary complaint"></label>
      <label>Village<input id="newLocation" required placeholder="Village name"></label>
      <label>Risk priority<select id="newPriority"><option value="normal">Medium</option><option value="high">High</option><option value="low">Low</option></select></label>
      <label class="span-2">Assign health worker<select id="newAssignee"><option value="">Unassigned</option>${agents.filter(a => a.role === 'field_agent').map(a => `<option value="${a.id}">${escapeHtml(a.first_name)} ${escapeHtml(a.last_name)}</option>`).join('')}</select></label>
      <div id="newDynamicFields" class="span-2 form-grid"></div>
      <button class="button primary span-2" type="submit">Create and assign patient case</button>
    </div></form>`);
  const draw = () => {
    const type = types.find(item => item.id === $('#newType').value);
    $('#newDynamicFields').innerHTML = (type?.field_schema || []).filter(field => !field.scope || field.scope === 'case').map(field =>
      `<label>${escapeHtml(field.label)}${field.required ? ' *' : ''}<input data-new-field="${field.key}" type="${field.type === 'number' ? 'number' : 'text'}"></label>`).join('');
  };
  $('#newType').onchange = draw;
  draw();
  $('#newCaseForm').onsubmit = async event => {
    event.preventDefault();
    const data = {};
    document.querySelectorAll('[data-new-field]').forEach(input => {
      if (input.value !== '') data[input.dataset.newField] = input.type === 'number' ? Number(input.value) : input.value;
    });
    try {
      await api('/cases', { method: 'POST', body: JSON.stringify({
        caseTypeId: $('#newType').value, caseNumber: $('#newNumber').value,
        title: $('#newTitle').value, location: $('#newLocation').value,
        priority: $('#newPriority').value, assignedTo: $('#newAssignee').value || null, data,
      }) });
      closeModal();
      await loadReferenceAndCases();
      toast('Patient case created and assigned.');
      render();
    } catch (error) { toast(error.message); }
  };
}

function showModal(html) {
  $('#modalContent').innerHTML = html;
  $('#modal').classList.remove('hidden');
}
function closeModal() { $('#modal').classList.add('hidden'); }

function navigate(view) {
  state.view = view;
  document.querySelectorAll('.nav-item[data-view]').forEach(item => item.classList.toggle('active', item.dataset.view === view));
  $('.sidebar').classList.remove('open');
  render();
}

function render() {
  if (state.view === 'dashboard') renderDashboard();
  if (state.view === 'cases') renderCases();
  if (state.view === 'field') renderField();
}

$('#loginForm').onsubmit = async event => {
  event.preventDefault();
  try {
    const body = await api('/login', { method: 'POST', body: JSON.stringify({ email: $('#email').value, password: $('#password').value }) });
    setSession(body);
    await startApp();
  } catch (error) { toast(error.message); }
};
$('#logoutButton').onclick = logout;
$('#syncButton').onclick = () => syncQueue();
$('#menuButton').onclick = () => $('.sidebar').classList.toggle('open');
document.querySelectorAll('.nav-item[data-view]').forEach(item => item.onclick = () => navigate(item.dataset.view));
document.querySelectorAll('[data-close-modal]').forEach(item => item.onclick = closeModal);
window.addEventListener('online', async () => { updateConnection(); await syncQueue(); render(); });
window.addEventListener('offline', () => { updateConnection(); render(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

if (state.token && state.user) startApp();
