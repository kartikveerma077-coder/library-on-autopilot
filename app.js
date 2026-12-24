(() => {
  'use strict';

  const REGISTRY_KEY = 'loa_auth_registry_v1';
  const SESSION_KEY = 'loa_session_v1';
  const LANG_KEY = 'loa_lang_v1';
  const ADMIN_KEY_HASH_KEY = 'loa_admin_key_hash_v1';
  const DEFAULT_ADMIN_KEY = '849206';
  const TENANT_PREFIX = 'loa_tenant_data_';
  const MAX_AUDIT = 120;

  const I18N = window.LOA_I18N || {};

  const state = {
    lang: localStorage.getItem(LANG_KEY) || 'hinglish',
    session: null,
    tenantData: null,
    currentView: 'overview',
    shiftFilter: 'All',
    searchQuery: '',
    lastCalc: { rem: 0, total: 30, payable: 0, shift: 'Full-Day', joinDate: '' }
  };

  /* -------------------- Utilities -------------------- */
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const todayISO = () => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const addDaysISO = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const formatINR = (num) => '₹' + Math.round(Number(num) || 0).toLocaleString('en-IN');

  const cleanPhone = (raw) => {
    const digits = String(raw || '').replace(/\D/g, '');
    if (!digits) return '';
    return digits.length === 10 ? `91${digits}` : digits;
  };

  const normalizeId = (raw) => String(raw || '').trim().toLowerCase();

  const makeInitials = (name) => {
    const parts = String(name || 'LO').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  };

  const makeAvatarDataUri = (name) => {
    const initials = makeInitials(name);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#1d4ed8"/><stop offset="100%" stop-color="#0284c7"/>
      </linearGradient></defs>
      <rect width="120" height="120" rx="22" fill="url(#g)"/>
      <text x="60" y="69" font-family="Inter,Arial,sans-serif" font-size="44" font-weight="800" text-anchor="middle" fill="#ffffff">${esc(initials)}</text>
    </svg>`;
    return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
  };

  const randomHex = (len = 16) => {
    const bytes = new Uint8Array(len);
    if (window.crypto?.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < len; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  };

  async function sha256(str) {
    if (window.crypto?.subtle) {
      const buf = new TextEncoder().encode(str);
      const digest = await window.crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    // Lightweight fallback hash only if subtle crypto is unavailable (e.g. non-HTTPS context)
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `fb_${(h >>> 0).toString(16).padStart(8, '0')}`;
  }

  function showToast(message, type = 'info') {
    const container = $('toastContainer');
    const el = document.createElement('div');
    const icon = type === 'success' ? 'fa-circle-check' : type === 'error' ? 'fa-circle-exclamation' : 'fa-circle-info';
    el.className = `toast ${type}`;
    el.innerHTML = `<i class="fa-solid ${icon}"></i><span>${esc(message)}</span>`;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3000);
  }

  /* -------------------- Storage Helpers -------------------- */
  function loadRegistry() {
    try {
      const raw = localStorage.getItem(REGISTRY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveRegistry(reg) {
    localStorage.setItem(REGISTRY_KEY, JSON.stringify(reg));
  }

  function loadSession() {
    try {
      const s = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
      return s ? JSON.parse(s) : null;
    } catch {
      return null;
    }
  }

  function saveSession(sessionObj, remember = true) {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
    const payload = JSON.stringify(sessionObj);
    if (remember) localStorage.setItem(SESSION_KEY, payload);
    else sessionStorage.setItem(SESSION_KEY, payload);
  }

  function clearSession() {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
  }

  function createEmptyTenantData(account) {
    return {
      tenantId: account.tenantId,
      libraryName: account.libraryName,
      ownerName: account.ownerName,
      dpDataUrl: '',
      totalSeats: account.totalSeats || 60,
      seats: {},
      expenses: { rent: 0, wifi: 0, electricity: 0, custom: [] },
      automation: { auto1st: true, auto4th: true },
      webhookUrl: '',
      broadcasts: [],
      audit: [],
      receiptSeq: 1
    };
  }

  function loadTenantData(tenantId) {
    try {
      const raw = localStorage.getItem(TENANT_PREFIX + tenantId);
      if (!raw) return null;
      const data = JSON.parse(raw);
      data.seats = data.seats || {};
      data.expenses = data.expenses || { rent: 0, wifi: 0, electricity: 0, custom: [] };
      data.expenses.custom = Array.isArray(data.expenses.custom) ? data.expenses.custom : [];
      data.automation = data.automation || { auto1st: true, auto4th: true };
      data.broadcasts = Array.isArray(data.broadcasts) ? data.broadcasts : [];
      data.audit = Array.isArray(data.audit) ? data.audit : [];
      data.totalSeats = Math.max(1, Math.min(500, Number(data.totalSeats) || 60));
      data.receiptSeq = Number(data.receiptSeq) || 1;
      return data;
    } catch {
      return null;
    }
  }

  function saveTenantData() {
    if (!state.tenantData) return;
    localStorage.setItem(TENANT_PREFIX + state.tenantData.tenantId, JSON.stringify(state.tenantData));
  }

  function logAudit(action, detail = '') {
    if (!state.tenantData) return;
    state.tenantData.audit.unshift({
      ts: new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }),
      action,
      detail
    });
    if (state.tenantData.audit.length > MAX_AUDIT) {
      state.tenantData.audit.length = MAX_AUDIT;
    }
    saveTenantData();
  }

  function getActiveAccount() {
    if (!state.session) return null;
    const reg = loadRegistry();
    return reg.find((a) => a.tenantId === state.session.tenantId) || null;
  }

  /* -------------------- I18N -------------------- */
  function t(key) {
    const pack = I18N[state.lang] || I18N.hinglish || {};
    return pack[key] || (I18N.en && I18N.en[key]) || key;
  }

  function setLanguage(lang) {
    if (!I18N[lang]) return;
    state.lang = lang;
    localStorage.setItem(LANG_KEY, lang);
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lang === lang);
    });
    $('mobileLangCycle').textContent = lang === 'en' ? 'EN' : lang === 'hi' ? 'हिं' : 'HING';

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.placeholder = t(el.dataset.i18nPlaceholder);
    });

    if (state.tenantData) {
      renderAll();
    }
  }

  /* -------------------- Calculations -------------------- */
  function computeTotals(data) {
    const seats = Object.entries(data.seats || {});
    let paid = 0;
    let due = 0;
    let occupied = 0;
    let dueCount = 0;

    for (const [num, s] of seats) {
      if (Number(num) > data.totalSeats || !s || !s.name) continue;
      occupied++;
      const fee = Number(s.fee) || 0;
      if (s.status === 'paid') paid += fee;
      else {
        due += fee;
        dueCount++;
      }
    }

    const customTotal = (data.expenses.custom || []).reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    const expenses = (Number(data.expenses.rent) || 0) +
      (Number(data.expenses.wifi) || 0) +
      (Number(data.expenses.electricity) || 0) +
      customTotal;

    const totalRevenue = paid + due;
    const profit = paid - expenses;
    const rate = totalRevenue > 0 ? Math.round((paid / totalRevenue) * 100) : 0;

    return { paid, due, totalRevenue, expenses, profit, occupied, dueCount, rate };
  }

  /* -------------------- Demo Library Seeder -------------------- */
  async function launchDemoLibrary() {
    const demoId = 'demo_udaan_library';
    const reg = loadRegistry();
    let acc = reg.find((a) => a.tenantId === demoId);
    if (!acc) {
      const salt = randomHex(12);
      const passwordHash = await sha256(salt + ':demo123');
      acc = {
        tenantId: demoId,
        identifier: 'demo@library.app',
        libraryName: 'Udaan Study Hub',
        ownerName: 'Vikram Singh',
        totalSeats: 60,
        salt,
        passwordHash,
        status: 'active',
        expiryDate: addDaysISO(30),
        createdAt: todayISO()
      };
      reg.push(acc);
      saveRegistry(reg);
    } else if (acc.expiryDate < todayISO()) {
      acc.expiryDate = addDaysISO(30);
      acc.status = 'active';
      saveRegistry(reg);
    }

    if (!loadTenantData(demoId)) {
      const sample = createEmptyTenantData(acc);
      const demoStudents = [
        [1, 'Aarav Sharma', '919876543210', 'Full-Day', 1500, 'paid', true, '2026-12-01'],
        [2, 'Priya Verma', '919811223344', 'Morning', 900, 'paid', true, '2026-12-02'],
        [3, 'Rohan Yadav', '919822334455', 'Full-Day', 1500, 'due', true, '2026-11-28'],
        [5, 'Ananya Gupta', '919833445566', 'Evening', 950, 'paid', true, '2026-12-03'],
        [6, 'Kabir Patel', '919844556677', 'Night', 1100, 'due', false, '2026-12-05'],
        [8, 'Meera Nair', '919855667788', 'Full-Day', 1500, 'paid', true, '2026-12-01'],
        [10, 'Siddharth Joshi', '919866778899', 'Morning', 900, 'paid', true, '2026-12-04'],
        [12, 'Neha Kapoor', '919877889900', 'Evening', 950, 'due', true, '2026-12-01'],
        [14, 'Arjun Mehta', '919888990011', 'Full-Day', 1500, 'paid', true, '2026-12-06'],
        [15, 'Ritika Singh', '919899001122', 'Morning', 900, 'paid', false, '2026-12-07'],
        [18, 'Devansh Tiwari', '919711223344', 'Full-Day', 1500, 'paid', true, '2026-12-01'],
        [21, 'Pooja Mishra', '919722334455', 'Evening', 950, 'due', true, '2026-12-03'],
        [24, 'Karan Malhotra', '919733445566', 'Night', 1100, 'paid', true, '2026-12-02'],
        [27, 'Shreya Dubey', '919744556677', 'Full-Day', 1500, 'paid', true, '2026-12-05'],
        [30, 'Vivek Kumar', '919755667788', 'Morning', 900, 'paid', true, '2026-12-01']
      ];
      demoStudents.forEach(([seatNo, name, phone, shift, fee, status, idVerified, joinDate], i) => {
        sample.seats[seatNo] = {
          name, phone, shift, fee, status, idVerified, joinDate,
          receiptId: `REC-${String(i + 1).padStart(4, '0')}`
        };
      });
      sample.receiptSeq = demoStudents.length + 1;
      sample.expenses = {
        rent: 4500,
        wifi: 799,
        electricity: 1450,
        custom: [{ id: 'exp_1', label: 'RO Water', amount: 450 }]
      };
      sample.broadcasts = [
        {
          ts: 'Today, 09:15 AM',
          text: 'Reminder: Please ensure library silence zone is respected and keep mobile phones on silent.'
        }
      ];
      sample.audit = [
        { ts: 'Today, 09:15 AM', action: 'Broadcast Sent', detail: 'Library silence zone reminder logged.' },
        { ts: 'Today, 08:40 AM', action: 'Fee Marked Paid', detail: 'Seat #1 • Aarav Sharma • ₹1,500' },
        { ts: 'Yesterday', action: 'Demo Workspace Ready', detail: 'Udaan Study Hub seeded with 15 active students.' }
      ];
      localStorage.setItem(TENANT_PREFIX + demoId, JSON.stringify(sample));
    }

    state.session = { tenantId: demoId, identifier: acc.identifier };
    saveSession(state.session, false);
    openApp(acc);
    showToast('Demo Library loaded — explore every feature freely!', 'success');
  }

  /* -------------------- Auth Logic -------------------- */
  function setAuthMode(mode) {
    const isSignIn = mode === 'signin';
    $('tabSignIn').classList.toggle('active', isSignIn);
    $('tabSignIn').setAttribute('aria-selected', String(isSignIn));
    $('tabSignUp').classList.toggle('active', !isSignIn);
    $('tabSignUp').setAttribute('aria-selected', String(!isSignIn));
    $('signInForm').classList.toggle('hidden', !isSignIn);
    $('signUpForm').classList.toggle('hidden', isSignIn);
    $('authErrorBox').classList.add('hidden');
  }

  function showAuthError(msg) {
    $('authErrorText').textContent = msg;
    $('authErrorBox').classList.remove('hidden');
  }

  async function handleSignIn(e) {
    e.preventDefault();
    $('authErrorBox').classList.add('hidden');
    const identifier = normalizeId($('signInIdentifier').value);
    const password = $('signInPassword').value;
    const remember = $('rememberMe').checked;

    const reg = loadRegistry();
    const account = reg.find((a) => normalizeId(a.identifier) === identifier);
    if (!account) {
      return showAuthError('Account not found. Please check your mobile/email or create a new account.');
    }
    const candidateHash = await sha256(`${account.salt}:${password}`);
    if (candidateHash !== account.passwordHash) {
      return showAuthError('Incorrect password. Please try again.');
    }

    state.session = { tenantId: account.tenantId, identifier: account.identifier };
    saveSession(state.session, remember);
    openApp(account);
    showToast(`Welcome back, ${account.ownerName}!`, 'success');
  }

  async function handleSignUp(e) {
    e.preventDefault();
    $('authErrorBox').classList.add('hidden');
    const libraryName = $('signUpLibName').value.trim();
    const ownerName = $('signUpOwnerName').value.trim();
    const identifier = normalizeId($('signUpIdentifier').value);
    const totalSeats = Math.max(1, Math.min(500, parseInt($('signUpSeats').value, 10) || 60));
    const password = $('signUpPassword').value;

    if (!libraryName || !ownerName || !identifier) {
      return showAuthError('Please fill in all required fields.');
    }
    if (password.length < 6) {
      return showAuthError('Password must be at least 6 characters.');
    }

    const reg = loadRegistry();
    if (reg.some((a) => normalizeId(a.identifier) === identifier)) {
      return showAuthError('An account with this mobile number or email already exists.');
    }

    const salt = randomHex(12);
    const passwordHash = await sha256(`${salt}:${password}`);
    const account = {
      tenantId: `t_${Date.now()}_${randomHex(4)}`,
      identifier,
      libraryName,
      ownerName,
      totalSeats,
      salt,
      passwordHash,
      status: 'active',
      expiryDate: addDaysISO(30),
      createdAt: todayISO()
    };

    reg.push(account);
    saveRegistry(reg);

    const data = createEmptyTenantData(account);
    data.audit.push({
      ts: new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }),
      action: 'Account Created',
      detail: `${libraryName} initialized with ${totalSeats} seats.`
    });
    localStorage.setItem(TENANT_PREFIX + account.tenantId, JSON.stringify(data));

    state.session = { tenantId: account.tenantId, identifier };
    saveSession(state.session, true);
    openApp(account);
    showToast('Account registered! Your 30-day workspace is ready.', 'success');
  }

  function handleSignOut() {
    clearSession();
    state.session = null;
    state.tenantData = null;
    state.searchQuery = '';
    $('searchInput').value = '';
    $('lockOverlay').classList.add('hidden');
    $('appShell').classList.add('hidden');
    $('authGate').classList.remove('hidden');
    $('signInPassword').value = '';
    closeMobileSidebar();
    showToast('Signed out safely.', 'info');
  }

  function openApp(account) {
    state.tenantData = loadTenantData(account.tenantId) || createEmptyTenantData(account);
    saveTenantData();
    $('authGate').classList.add('hidden');
    $('appShell').classList.remove('hidden');

    // Sync settings inputs
    $('expRent').value = state.tenantData.expenses.rent || 0;
    $('expWifi').value = state.tenantData.expenses.wifi || 0;
    $('expElectricity').value = state.tenantData.expenses.electricity || 0;
    $('seatCapacityInput').value = state.tenantData.totalSeats;
    $('auto1stToggle').checked = state.tenantData.automation.auto1st !== false;
    $('auto4thToggle').checked = state.tenantData.automation.auto4th !== false;
    $('webhookUrlInput').value = state.tenantData.webhookUrl || '';

    if (!$('calcJoinDate').value) $('calcJoinDate').value = todayISO();

    switchView('overview');
    renderAll();
    checkLockStatus(account);
  }

  function checkLockStatus(account) {
    const expired = account.expiryDate && todayISO() > account.expiryDate;
    const locked = account.status === 'blocked' || expired;
    $('lockOverlay').classList.toggle('hidden', !locked);

    const pill = $('subPill');
    pill.classList.toggle('expired', expired && account.status !== 'blocked');
    pill.classList.toggle('blocked', account.status === 'blocked');

    let label = t('statusActive');
    if (account.status === 'blocked') label = t('statusBlocked');
    else if (expired) label = t('statusExpired');

    $('subStatusText').textContent = label;
    $('subExpiryText').textContent = account.expiryDate || '—';
  }

  /* -------------------- Navigation -------------------- */
  function switchView(viewName) {
    state.currentView = viewName;
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('hidden', sec.id !== `view-${viewName}`);
    });
    closeMobileSidebar();
    if (viewName === 'overview') {
      requestAnimationFrame(drawProfitChart);
    }
  }

  function openMobileSidebar() {
    $('sidebar').classList.add('open');
    $('sidebarBackdrop').classList.add('open');
  }

  function closeMobileSidebar() {
    $('sidebar').classList.remove('open');
    $('sidebarBackdrop').classList.remove('open');
  }

  /* -------------------- Rendering -------------------- */
  function renderAll() {
    const data = state.tenantData;
    if (!data) return;

    const dp = data.dpDataUrl || makeAvatarDataUri(data.libraryName);
    $('sidebarDp').src = dp;
    $('settingsDpPreview').src = dp;
    $('sidebarLibName').textContent = data.libraryName;
    $('mobileLibName').textContent = data.libraryName;
    $('sidebarOwnerName').textContent = data.ownerName;
    $('setLibName').value = data.libraryName;
    $('setOwnerName').value = data.ownerName;

    const account = getActiveAccount();
    if (account) checkLockStatus(account);

    renderOverview();
    renderSeats();
    renderCalculator();
    renderDueList();
    renderBroadcasts();
    renderRegistry();
    renderAudit();
  }

  function renderOverview() {
    const totals = computeTotals(state.tenantData);
    $('kpiRevenueVal').textContent = formatINR(totals.totalRevenue);
    $('kpiRevenueSub').textContent = `Paid: ${formatINR(totals.paid)}`;
    $('kpiExpensesVal').textContent = formatINR(totals.expenses);
    $('kpiProfitVal').textContent = formatINR(totals.profit);
    $('kpiProfitVal').className = `kpi-value ${totals.profit < 0 ? 'rose' : 'emerald'}`;
    $('kpiProfitSub').textContent = `Due: ${formatINR(totals.due)}`;
    $('kpiOccVal').textContent = `${totals.occupied}/${state.tenantData.totalSeats}`;
    $('kpiOccSub').textContent = `Collection: ${totals.rate}%`;

    const badge = $('dueBadge');
    badge.textContent = String(totals.dueCount);
    badge.classList.toggle('hidden', totals.dueCount === 0);

    // Custom expenses
    const list = $('customExpensesList');
    const custom = state.tenantData.expenses.custom || [];
    list.innerHTML = custom.map((item) => `
      <div class="custom-expense-row">
        <span>${esc(item.label)}</span>
        <div style="display:flex; align-items:center; gap:8px;">
          <span style="color:var(--amber-700);">${formatINR(item.amount)}</span>
          <button type="button" class="btn btn-soft-rose btn-xs" data-del-exp="${esc(item.id)}" aria-label="Remove expense">&times;</button>
        </div>
      </div>
    `).join('');

    list.querySelectorAll('[data-del-exp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.delExp;
        state.tenantData.expenses.custom = state.tenantData.expenses.custom.filter((x) => x.id !== id);
        logAudit('Expense Removed', `Removed custom expense`);
        renderOverview();
      });
    });

    drawProfitChart();
  }

  function drawProfitChart() {
    const canvas = $('profitCanvas');
    if (!canvas || !state.tenantData) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(rect.width * dpr);
    canvas.height = Math.floor(rect.height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = rect.width;
    const h = rect.height;
    ctx.clearRect(0, 0, w, h);

    const totals = computeTotals(state.tenantData);
    const bars = [
      { label: 'Revenue', value: totals.paid, color: '#2563eb' },
      { label: 'Expenses', value: totals.expenses, color: '#f59e0b' },
      { label: 'Profit', value: Math.max(0, totals.profit), raw: totals.profit, color: totals.profit < 0 ? '#e11d48' : '#059669' }
    ];

    const padTop = 36;
    const padBottom = 42;
    const padX = Math.max(28, w * 0.08);
    const chartH = h - padTop - padBottom;
    const chartW = w - padX * 2;
    const maxVal = Math.max(1000, ...bars.map((b) => Math.abs(b.raw ?? b.value))) * 1.18;

    // Subtle horizontal gridlines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    ctx.font = '600 11px Inter, sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'left';

    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const y = padTop + (chartH / steps) * i;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(w - padX, y);
      ctx.stroke();
    }

    // Bars
    const slotW = chartW / bars.length;
    const barW = Math.min(86, slotW * 0.56);

    bars.forEach((b, i) => {
      const displayVal = b.raw ?? b.value;
      const barH = Math.max(displayVal === 0 ? 4 : 8, (Math.abs(displayVal) / maxVal) * chartH);
      const x = padX + slotW * i + (slotW - barW) / 2;
      const y = padTop + chartH - barH;
      const r = Math.min(12, barW / 2, barH);

      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.moveTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.lineTo(x + barW - r, y);
      ctx.quadraticCurveTo(x + barW, y, x + barW, y + r);
      ctx.lineTo(x + barW, padTop + chartH);
      ctx.lineTo(x, padTop + chartH);
      ctx.closePath();
      ctx.fill();

      // Value label
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 13px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(formatINR(displayVal), x + barW / 2, y - 10);

      // Axis label
      ctx.fillStyle = '#475569';
      ctx.font = '700 12.5px Inter, sans-serif';
      ctx.fillText(b.label, x + barW / 2, h - 14);
    });
  }

  function matchesSearch(seatNo, seat) {
    const q = state.searchQuery.trim().toLowerCase();
    if (!q) return true;
    if (String(seatNo).includes(q)) return true;
    if (!seat) return false;
    return (
      String(seat.name || '').toLowerCase().includes(q) ||
      String(seat.phone || '').toLowerCase().includes(q) ||
      String(seat.shift || '').toLowerCase().includes(q)
    );
  }

  function renderSeats() {
    const data = state.tenantData;
    const grid = $('seatGrid');
    let freeCount = 0, paidCount = 0, dueCount = 0;
    let html = '';

    for (let i = 1; i <= data.totalSeats; i++) {
      const seat = data.seats[i];
      const occupied = Boolean(seat && seat.name);
      const status = !occupied ? 'free' : seat.status === 'paid' ? 'paid' : 'due';

      if (status === 'free') freeCount++;
      else if (status === 'paid') paidCount++;
      else dueCount++;

      const shiftMatch = state.shiftFilter === 'All' || (occupied && seat.shift === state.shiftFilter);
      const searchMatch = matchesSearch(i, seat);
      const dimmed = !(shiftMatch && searchMatch);

      const label = occupied ? seat.name.split(' ')[0] : t('seatFree');
      const tipHead = occupied ? `#${i} ${seat.name}` : `#${i} ${t('seatAvailable')}`;
      const tipSub = occupied
        ? `${seat.shift} • ${formatINR(seat.fee)} (${seat.status === 'paid' ? t('seatPaid') : t('seatDue')})`
        : 'Click to check-in';

      html += `
        <button type="button" class="seat-tile ${status} ${dimmed ? 'dimmed' : ''}" data-seat="${i}">
          <span class="seat-tooltip">
            <strong>${esc(tipHead)}</strong>
            <span>${esc(tipSub)}</span>
          </span>
          <span class="seat-no">#${i}</span>
          <span class="seat-label">${esc(label)}</span>
        </button>`;
    }

    grid.innerHTML = html;
    $('countFree').textContent = `${freeCount} ${t('seatFree')}`;
    $('countPaid').textContent = `${paidCount} ${t('seatPaid')}`;
    $('countDue').textContent = `${dueCount} ${t('seatDue')}`;

    grid.querySelectorAll('[data-seat]').forEach((tile) => {
      tile.addEventListener('click', () => openSeatModal(Number(tile.dataset.seat)));
      const alignTip = () => {
        const containerRect = grid.getBoundingClientRect();
        const tileRect = tile.getBoundingClientRect();
        tile.classList.toggle('tip-left', tileRect.left - containerRect.left < 90);
        tile.classList.toggle('tip-right', containerRect.right - tileRect.right < 90);
      };
      tile.addEventListener('mouseenter', alignTip);
      tile.addEventListener('focus', alignTip);
    });
  }

  function renderCalculator() {
    const dateVal = $('calcJoinDate').value || todayISO();
    const monthlyFee = Math.max(0, Number($('calcMonthlyFee').value) || 0);
    const shift = $('calcShift').value;

    const [y, m, d] = dateVal.split('-').map(Number);
    const totalDays = new Date(y, m, 0).getDate() || 30;
    const remDays = Math.max(1, totalDays - d + 1);
    const payable = Math.round((monthlyFee / totalDays) * remDays);

    const monthLabel = new Date(y, m - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
    $('calcRemDays').textContent = `${remDays} / ${totalDays}`;
    $('calcMonthLabel').textContent = monthLabel;
    $('calcPayable').textContent = formatINR(payable);
    $('calcShiftLabel').textContent = shift;

    state.lastCalc = { rem: remDays, total: totalDays, payable, shift, joinDate: dateVal };

    const msg = `Hello! Pro-Rata fee calculation for ${state.tenantData?.libraryName || 'Library'}:\nShift: ${shift}\nJoining: ${dateVal}\nRemaining Days: ${remDays}/${totalDays}\nPayable Fee: ${formatINR(payable)}`;
    $('btnCalcWhatsApp').href = `https://wa.me/?text=${encodeURIComponent(msg)}`;
  }

  function renderDueList() {
    const data = state.tenantData;
    const tbody = $('dueTableBody');
    const dueEntries = [];
    let totalDue = 0;

    for (let i = 1; i <= data.totalSeats; i++) {
      const s = data.seats[i];
      if (s && s.name && s.status !== 'paid' && matchesSearch(i, s)) {
        dueEntries.push({ seatNo: i, ...s });
        totalDue += Number(s.fee) || 0;
      }
    }

    $('dueTotalPill').textContent = `${formatINR(totalDue)} due`;
    $('dueEmpty').classList.toggle('hidden', dueEntries.length > 0);
    tbody.closest('.table-wrap').classList.toggle('hidden', dueEntries.length === 0);

    tbody.innerHTML = dueEntries.map((s) => {
      const waMsg = `Hi ${s.name}, reminder from ${data.libraryName}: your library fee of ${formatINR(s.fee)} for Seat #${s.seatNo} (${s.shift}) is due. Please complete payment at your earliest convenience. Thank you!`;
      const waHref = `https://wa.me/${cleanPhone(s.phone)}?text=${encodeURIComponent(waMsg)}`;
      return `
        <tr>
          <td>
            <div class="cell-primary">${esc(s.name)}</div>
            <div class="cell-sub">${esc(s.phone)}</div>
          </td>
          <td><span class="pill pill-blue">#${s.seatNo} • ${esc(s.shift)}</span></td>
          <td style="font-weight:900; color:var(--rose-600);">${formatINR(s.fee)}</td>
          <td>
            <div class="row-actions">
              <button type="button" class="btn btn-soft-emerald btn-xs" data-mark-paid="${s.seatNo}">${esc(t('btnMarkPaid'))}</button>
              <a class="btn btn-emerald btn-xs" target="_blank" rel="noopener noreferrer" href="${waHref}">
                <i class="fa-brands fa-whatsapp"></i> ${esc(t('btnInvoice'))}
              </a>
            </div>
          </td>
        </tr>`;
    }).join('');

    tbody.querySelectorAll('[data-mark-paid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const seatNo = Number(btn.dataset.markPaid);
        const seat = state.tenantData.seats[seatNo];
        if (!seat) return;
        seat.status = 'paid';
        if (!seat.receiptId) {
          seat.receiptId = `REC-${String(state.tenantData.receiptSeq++).padStart(4, '0')}`;
        }
        logAudit('Fee Marked Paid', `Seat #${seatNo} • ${seat.name} • ${formatINR(seat.fee)}`);
        renderAll();
        showToast(`Seat #${seatNo} marked Paid!`, 'success');
      });
    });
  }

  function renderBroadcasts() {
    const items = state.tenantData.broadcasts || [];
    const feed = $('broadcastLog');
    $('broadcastEmpty').classList.toggle('hidden', items.length > 0);
    feed.classList.toggle('hidden', items.length === 0);

    feed.innerHTML = items.map((b) => `
      <div class="feed-item">
        <div class="feed-item-top">
          <span><i class="fa-brands fa-whatsapp" style="color:var(--emerald-600); margin-right:5px;"></i>Broadcast Notice</span>
          <span>${esc(b.ts)}</span>
        </div>
        <div class="feed-item-text">${esc(b.text)}</div>
      </div>
    `).join('');
  }

  function renderRegistry() {
    const data = state.tenantData;
    const tbody = $('registryTableBody');
    const list = [];

    for (let i = 1; i <= data.totalSeats; i++) {
      const s = data.seats[i];
      if (s && s.name && matchesSearch(i, s)) {
        list.push({ seatNo: i, ...s });
      }
    }

    $('registryCountPill').textContent = `${list.length} ${list.length === 1 ? 'student' : 'students'}`;
    $('registryEmpty').classList.toggle('hidden', list.length > 0);
    tbody.closest('.table-wrap').classList.toggle('hidden', list.length === 0);

    tbody.innerHTML = list.map((s) => `
      <tr>
        <td>
          <div class="cell-primary">${esc(s.name)}</div>
          <div class="cell-sub">${esc(s.phone)}</div>
        </td>
        <td>
          <span class="pill pill-blue">#${s.seatNo} • ${esc(s.shift)}</span>
          <div class="cell-sub">${formatINR(s.fee)} / mo</div>
        </td>
        <td>
          <span class="pill ${s.idVerified ? 'pill-paid' : 'pill-amber'}">
            ${s.idVerified ? `<i class="fa-solid fa-check"></i> ${esc(t('verified'))}` : esc(t('pending'))}
          </span>
        </td>
        <td>
          <span class="pill ${s.status === 'paid' ? 'pill-paid' : 'pill-due'}">
            ${s.status === 'paid' ? 'PAID' : 'DUE'}
          </span>
        </td>
        <td>
          <div class="row-actions">
            <button type="button" class="btn btn-soft-blue btn-xs" data-edit-seat="${s.seatNo}">${esc(t('btnEdit'))}</button>
            ${s.status === 'paid' ? `<button type="button" class="btn btn-ghost btn-xs" data-rec-seat="${s.seatNo}">${esc(t('btnReceipt'))}</button>` : ''}
          </div>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-edit-seat]').forEach((btn) => {
      btn.addEventListener('click', () => openSeatModal(Number(btn.dataset.editSeat)));
    });
    tbody.querySelectorAll('[data-rec-seat]').forEach((btn) => {
      btn.addEventListener('click', () => openReceiptModal(Number(btn.dataset.recSeat)));
    });
  }

  function renderAudit() {
    const items = state.tenantData.audit || [];
    const feed = $('auditFeed');
    $('auditEmpty').classList.toggle('hidden', items.length > 0);
    feed.classList.toggle('hidden', items.length === 0);

    feed.innerHTML = items.map((a) => `
      <div class="feed-item">
        <div class="feed-item-top">
          <span style="color:var(--blue-700);">${esc(a.action)}</span>
          <span>${esc(a.ts)}</span>
        </div>
        <div class="feed-item-text">${esc(a.detail)}</div>
      </div>
    `).join('');
  }

  /* -------------------- Modals -------------------- */
  function openSeatModal(seatNo, prefill = null) {
    const existing = state.tenantData.seats[seatNo];
    const occupied = Boolean(existing && existing.name);

    $('seatNumberHidden').value = String(seatNo);
    $('seatModalTitle').textContent = `Seat #${seatNo}${occupied ? ` — ${existing.name}` : ' — Check-In'}`;
    $('seatStudentName').value = occupied ? existing.name : '';
    $('seatStudentPhone').value = occupied ? existing.phone : '';
    $('seatShift').value = prefill?.shift || (occupied ? existing.shift : 'Full-Day');
    $('seatFee').value = prefill?.fee ?? (occupied ? existing.fee : 1200);
    $('seatStatus').value = occupied ? existing.status : 'paid';
    $('seatJoinDate').value = prefill?.joinDate || (occupied ? existing.joinDate || todayISO() : todayISO());
    $('seatIdVerified').checked = occupied ? Boolean(existing.idVerified) : false;

    $('btnSeatVacate').classList.toggle('hidden', !occupied);
    $('btnSeatReceipt').classList.toggle('hidden', !(occupied && existing.status === 'paid'));

    $('seatModal').classList.remove('hidden');
    setTimeout(() => $('seatStudentName').focus(), 40);
  }

  function openReceiptModal(seatNo) {
    const s = state.tenantData.seats[seatNo];
    if (!s) return;
    if (!s.receiptId) {
      s.receiptId = `REC-${String(state.tenantData.receiptSeq++).padStart(4, '0')}`;
      saveTenantData();
    }
    const libName = state.tenantData.libraryName;
    $('recDp').src = state.tenantData.dpDataUrl || makeAvatarDataUri(libName);
    $('recLibName').textContent = libName;
    $('recId').textContent = `#${s.receiptId}`;
    $('recStudent').textContent = s.name;
    $('recPhone').textContent = s.phone;
    $('recSeatShift').textContent = `Seat #${seatNo} • ${s.shift}`;
    $('recDate').textContent = todayISO();
    $('recStatusPill').textContent = s.status === 'paid' ? 'PAID' : 'DUE';
    $('recStatusPill').className = `pill ${s.status === 'paid' ? 'pill-paid' : 'pill-due'}`;
    $('recAmount').textContent = formatINR(s.fee);

    const waText = `Digital Fee Receipt — ${libName}\nReceipt: #${s.receiptId}\nStudent: ${s.name}\nSeat: #${seatNo} (${s.shift})\nAmount: ${formatINR(s.fee)}\nStatus: ${s.status.toUpperCase()}\nDate: ${todayISO()}`;
    $('btnRecWhatsApp').href = `https://wa.me/${cleanPhone(s.phone)}?text=${encodeURIComponent(waText)}`;

    $('seatModal').classList.add('hidden');
    $('receiptModal').classList.remove('hidden');
  }

  function findFirstFreeSeat() {
    for (let i = 1; i <= state.tenantData.totalSeats; i++) {
      const s = state.tenantData.seats[i];
      if (!s || !s.name) return i;
    }
    return null;
  }

  function closeModal(id) {
    $(id)?.classList.add('hidden');
  }

  /* -------------------- Super Admin Console -------------------- */
  async function getAdminKeyHash() {
    let saved = localStorage.getItem(ADMIN_KEY_HASH_KEY);
    if (!saved) {
      saved = await sha256(DEFAULT_ADMIN_KEY);
      localStorage.setItem(ADMIN_KEY_HASH_KEY, saved);
    }
    return saved;
  }

  function openAdminPrompt() {
    $('adminKeyInput').value = '';
    $('adminKeyError').classList.add('hidden');
    $('adminKeyModal').classList.remove('hidden');
    setTimeout(() => $('adminKeyInput').focus(), 40);
  }

  function renderAdminConsole() {
    const reg = loadRegistry();
    const tbody = $('adminTenantRows');
    tbody.innerHTML = reg.map((acc) => `
      <tr>
        <td>
          <div class="cell-primary">${esc(acc.libraryName)}</div>
          <div class="cell-sub">${esc(acc.ownerName)}</div>
        </td>
        <td>${esc(acc.identifier)}</td>
        <td><span class="pill ${acc.status === 'blocked' ? 'pill-due' : 'pill-paid'}">${esc((acc.status || 'active').toUpperCase())}</span></td>
        <td>
          <input type="date" class="input input-sm" value="${esc(acc.expiryDate || todayISO())}" data-admin-exp="${esc(acc.tenantId)}" />
        </td>
        <td>
          <div class="row-actions">
            <button type="button" class="btn btn-soft-blue btn-xs" data-admin-add="30" data-tid="${esc(acc.tenantId)}">+30d</button>
            <button type="button" class="btn btn-soft-emerald btn-xs" data-admin-add="365" data-tid="${esc(acc.tenantId)}">+365d</button>
            <button type="button" class="btn ${acc.status === 'blocked' ? 'btn-emerald' : 'btn-soft-rose'} btn-xs" data-admin-toggle="${esc(acc.tenantId)}">
              ${acc.status === 'blocked' ? 'Unblock' : 'Block'}
            </button>
          </div>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-admin-exp]').forEach((input) => {
      input.addEventListener('change', () => {
        const list = loadRegistry();
        const target = list.find((a) => a.tenantId === input.dataset.adminExp);
        if (target) {
          target.expiryDate = input.value;
          saveRegistry(list);
          if (state.session?.tenantId === target.tenantId) checkLockStatus(target);
          showToast('Expiry updated.', 'success');
        }
      });
    });

    tbody.querySelectorAll('[data-admin-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const days = Number(btn.dataset.adminAdd);
        const list = loadRegistry();
        const target = list.find((a) => a.tenantId === btn.dataset.tid);
        if (target) {
          const base = target.expiryDate && target.expiryDate > todayISO() ? new Date(target.expiryDate) : new Date();
          base.setDate(base.getDate() + days);
          target.expiryDate = base.toISOString().slice(0, 10);
          target.status = 'active';
          saveRegistry(list);
          renderAdminConsole();
          if (state.session?.tenantId === target.tenantId) checkLockStatus(target);
          showToast(`Added +${days} days.`, 'success');
        }
      });
    });

    tbody.querySelectorAll('[data-admin-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const list = loadRegistry();
        const target = list.find((a) => a.tenantId === btn.dataset.adminToggle);
        if (target) {
          target.status = target.status === 'blocked' ? 'active' : 'blocked';
          saveRegistry(list);
          renderAdminConsole();
          if (state.session?.tenantId === target.tenantId) checkLockStatus(target);
          showToast(`Account ${target.status}.`, 'info');
        }
      });
    });
  }

  /* -------------------- Exports -------------------- */
  function csvCell(v) {
    const str = String(v ?? '');
    return `"${str.replace(/"/g, '""')}"`;
  }

  function exportCsv() {
    const data = state.tenantData;
    const rows = [['Seat', 'Student', 'Phone', 'Shift', 'Fee', 'Status', 'ID Verified', 'Join Date']];
    for (let i = 1; i <= data.totalSeats; i++) {
      const s = data.seats[i];
      if (!s || !s.name) continue;
      rows.push([i, s.name, s.phone, s.shift, s.fee, s.status, s.idVerified ? 'Yes' : 'No', s.joinDate || '']);
    }
    const csv = rows.map((r) => r.map(csvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, `${slugify(data.libraryName)}-students-${todayISO()}.csv`);
    logAudit('Exported CSV', `${rows.length - 1} student rows exported.`);
    renderAudit();
    showToast('CSV exported!', 'success');
  }

  function backupJson() {
    const blob = new Blob([JSON.stringify(state.tenantData, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `${slugify(state.tenantData.libraryName)}-backup-${todayISO()}.json`);
    logAudit('Backup JSON', 'Full tenant snapshot downloaded.');
    renderAudit();
    showToast('JSON backup downloaded!', 'success');
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function slugify(name) {
    return String(name || 'library').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'library';
  }

  /* -------------------- Event Binding -------------------- */
  function bindEvents() {
    // Language buttons
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.addEventListener('click', () => setLanguage(btn.dataset.lang));
    });
    $('mobileLangCycle').addEventListener('click', () => {
      const order = ['en', 'hi', 'hinglish'];
      const next = order[(order.indexOf(state.lang) + 1) % order.length];
      setLanguage(next);
    });

    // Auth tabs & forms
    $('tabSignIn').addEventListener('click', () => setAuthMode('signin'));
    $('tabSignUp').addEventListener('click', () => setAuthMode('signup'));
    $('signInForm').addEventListener('submit', handleSignIn);
    $('signUpForm').addEventListener('submit', handleSignUp);
    $('btnTryDemo').addEventListener('click', launchDemoLibrary);
    $('btnSignOut').addEventListener('click', handleSignOut);
    $('btnLockSignOut').addEventListener('click', handleSignOut);

    // Sidebar navigation & mobile drawer
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    $('mobileMenuBtn').addEventListener('click', openMobileSidebar);
    $('sidebarBackdrop').addEventListener('click', closeMobileSidebar);

    // Global live search
    $('searchInput').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderSeats();
      renderDueList();
      renderRegistry();
    });

    // Quick Check-In
    $('btnQuickCheckIn').addEventListener('click', () => {
      const free = findFirstFreeSeat();
      if (!free) return showToast('All seats are currently occupied!', 'error');
      openSeatModal(free);
    });

    // Editable expenses auto-save
    [['expRent', 'rent'], ['expWifi', 'wifi'], ['expElectricity', 'electricity']].forEach(([id, key]) => {
      $(id).addEventListener('input', (e) => {
        if (!state.tenantData) return;
        state.tenantData.expenses[key] = Math.max(0, Number(e.target.value) || 0);
        saveTenantData();
        renderOverview();
      });
    });

    $('addExpenseForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const label = $('customExpLabel').value.trim();
      const amount = Math.max(0, Number($('customExpAmt').value) || 0);
      if (!label || amount <= 0) return;
      state.tenantData.expenses.custom.push({ id: `exp_${Date.now()}`, label, amount });
      $('customExpLabel').value = '';
      $('customExpAmt').value = '';
      logAudit('Expense Added', `${label}: ${formatINR(amount)}`);
      renderOverview();
      showToast('Expense added.', 'success');
    });

    // Seat capacity & shift filters
    $('seatCapacityForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const next = Math.max(1, Math.min(500, parseInt($('seatCapacityInput').value, 10) || 60));
      state.tenantData.totalSeats = next;
      $('seatCapacityInput').value = next;
      logAudit('Capacity Updated', `Total seats set to ${next}.`);
      renderAll();
      showToast(`Capacity updated to ${next} seats.`, 'success');
    });

    document.querySelectorAll('#shiftFilterGroup .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.shiftFilter = btn.dataset.shift;
        document.querySelectorAll('#shiftFilterGroup .chip-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderSeats();
      });
    });

    // Calculator
    ['calcJoinDate', 'calcMonthlyFee', 'calcShift'].forEach((id) => {
      $(id).addEventListener('input', renderCalculator);
      $(id).addEventListener('change', renderCalculator);
    });
    $('btnCalcAssign').addEventListener('click', () => {
      const free = findFirstFreeSeat();
      if (!free) return showToast('All seats are currently occupied!', 'error');
      openSeatModal(free, {
        fee: state.lastCalc.payable,
        shift: state.lastCalc.shift,
        joinDate: state.lastCalc.joinDate
      });
    });

    // Automation toggles & 1st Cycle trigger
    $('auto1stToggle').addEventListener('change', (e) => {
      state.tenantData.automation.auto1st = e.target.checked;
      saveTenantData();
      showToast('1st cycle automation preference saved.', 'info');
    });
    $('auto4thToggle').addEventListener('change', (e) => {
      state.tenantData.automation.auto4th = e.target.checked;
      saveTenantData();
      showToast('4th cycle reminder preference saved.', 'info');
    });
    $('btnTrigger1st').addEventListener('click', () => {
      let count = 0;
      for (let i = 1; i <= state.tenantData.totalSeats; i++) {
        const s = state.tenantData.seats[i];
        if (s && s.name && s.status !== 'due') {
          s.status = 'due';
          count++;
        }
      }
      logAudit('1st Cycle Triggered', `${count} occupied seats marked due.`);
      renderAll();
      showToast(`${count} occupied seats marked due.`, 'info');
    });

    // Broadcast Hub
    const templates = {
      due: 'Reminder: Monthly library fee for the new cycle is now due. Please clear your fee by the 4th to keep your seat reserved. Thank you!',
      holiday: 'Notice: The library will remain closed tomorrow for maintenance / holiday. Regular timings resume the following day.',
      wifi: 'WiFi Update: High-speed WiFi router maintenance is complete. Please reconnect if needed. Happy studying!'
    };
    document.querySelectorAll('.tpl-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        $('broadcastText').value = templates[chip.dataset.tpl] || '';
      });
    });
    $('btnSendBroadcast').addEventListener('click', () => {
      const text = $('broadcastText').value.trim();
      if (!text) return showToast('Please write a notice first.', 'error');
      state.tenantData.broadcasts.unshift({
        ts: new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }),
        text
      });
      logAudit('Broadcast Sent', text.slice(0, 80));
      renderBroadcasts();
      renderAudit();
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
      $('broadcastText').value = '';
      showToast('Broadcast logged & WhatsApp opened.', 'success');
    });

    // Branding & DP
    $('dpFileInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        return showToast('Please select an image smaller than 2 MB.', 'error');
      }
      const reader = new FileReader();
      reader.onload = () => {
        state.tenantData.dpDataUrl = String(reader.result || '');
        saveTenantData();
        logAudit('DP Updated', 'Library branding photo updated.');
        renderAll();
        showToast('Profile photo updated!', 'success');
      };
      reader.readAsDataURL(file);
    });

    $('brandingForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const libName = $('setLibName').value.trim();
      const ownerName = $('setOwnerName').value.trim();
      if (!libName || !ownerName) return;
      state.tenantData.libraryName = libName;
      state.tenantData.ownerName = ownerName;
      saveTenantData();

      const reg = loadRegistry();
      const acc = reg.find((a) => a.tenantId === state.tenantData.tenantId);
      if (acc) {
        acc.libraryName = libName;
        acc.ownerName = ownerName;
        saveRegistry(reg);
      }
      logAudit('Branding Saved', `${libName} (${ownerName})`);
      renderAll();
      showToast('Library branding saved!', 'success');
    });

    // Password update
    $('passwordForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const nextPass = $('newPassInput').value;
      if (nextPass.length < 6) return showToast('Password must be at least 6 characters.', 'error');
      const reg = loadRegistry();
      const acc = reg.find((a) => a.tenantId === state.tenantData.tenantId);
      if (!acc) return;
      acc.salt = randomHex(12);
      acc.passwordHash = await sha256(`${acc.salt}:${nextPass}`);
      saveRegistry(reg);
      $('newPassInput').value = '';
      logAudit('Password Updated', 'Account credentials rotated with new salt.');
      renderAudit();
      showToast('Password updated securely!', 'success');
    });

    // Webhook sync
    $('webhookForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = $('webhookUrlInput').value.trim();
      if (!url) return showToast('Enter a valid https:// webhook URL.', 'error');
      state.tenantData.webhookUrl = url;
      saveTenantData();
      const payload = {
        tenantId: state.tenantData.tenantId,
        libraryName: state.tenantData.libraryName,
        exportedAt: new Date().toISOString(),
        totals: computeTotals(state.tenantData)
      };
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        logAudit('Webhook Sync', `POST ${res.status} to ${url}`);
        renderAudit();
        showToast(res.ok ? 'Snapshot synced to webhook!' : `Webhook responded ${res.status}.`, res.ok ? 'success' : 'error');
      } catch {
        logAudit('Webhook Error', `Failed POST to ${url}`);
        renderAudit();
        showToast('Could not reach webhook URL (check CORS/network).', 'error');
      }
    });

    // Audit & Backup
    $('btnExportCsv').addEventListener('click', exportCsv);
    $('btnBackupJson').addEventListener('click', backupJson);
    $('restoreJsonInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!parsed || typeof parsed !== 'object' || typeof parsed.seats !== 'object') {
            throw new Error('Invalid backup structure');
          }
          parsed.tenantId = state.tenantData.tenantId;
          parsed.totalSeats = Math.max(1, Math.min(500, Number(parsed.totalSeats) || 60));
          state.tenantData = parsed;
          logAudit('Backup Restored', file.name);
          renderAll();
          showToast('JSON backup restored!', 'success');
        } catch {
          showToast('Invalid JSON backup file.', 'error');
        } finally {
          e.target.value = '';
        }
      };
      reader.readAsText(file);
    });

    // Seat Modal actions
    $('seatForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const seatNo = Number($('seatNumberHidden').value);
      const existing = state.tenantData.seats[seatNo] || {};
      const status = $('seatStatus').value;
      const receiptId = status === 'paid'
        ? (existing.receiptId || `REC-${String(state.tenantData.receiptSeq++).padStart(4, '0')}`)
        : existing.receiptId;

      state.tenantData.seats[seatNo] = {
        name: $('seatStudentName').value.trim(),
        phone: $('seatStudentPhone').value.trim(),
        shift: $('seatShift').value,
        fee: Math.max(0, Number($('seatFee').value) || 0),
        status,
        joinDate: $('seatJoinDate').value || todayISO(),
        idVerified: $('seatIdVerified').checked,
        receiptId
      };
      logAudit(existing.name ? 'Seat Updated' : 'Student Check-In', `Seat #${seatNo} • ${state.tenantData.seats[seatNo].name}`);
      closeModal('seatModal');
      renderAll();
      showToast(`Seat #${seatNo} saved!`, 'success');
    });

    $('btnSeatVacate').addEventListener('click', () => {
      const seatNo = Number($('seatNumberHidden').value);
      const existing = state.tenantData.seats[seatNo];
      if (!existing) return;
      delete state.tenantData.seats[seatNo];
      logAudit('Seat Vacated', `Seat #${seatNo} (${existing.name}) vacated.`);
      closeModal('seatModal');
      renderAll();
      showToast(`Seat #${seatNo} vacated.`, 'info');
    });

    $('btnSeatReceipt').addEventListener('click', () => {
      const seatNo = Number($('seatNumberHidden').value);
      openReceiptModal(seatNo);
    });

    $('btnPrintReceipt').addEventListener('click', () => window.print());

    // Close modal helpers
    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        ['seatModal', 'receiptModal', 'adminKeyModal', 'adminConsoleModal'].forEach(closeModal);
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        openAdminPrompt();
      }
    });

    // Triple-tap / click trigger for hidden Super Admin Console
    let tapCount = 0;
    let tapTimer = null;
    const registerAdminTap = () => {
      tapCount++;
      clearTimeout(tapTimer);
      tapTimer = setTimeout(() => { tapCount = 0; }, 700);
      if (tapCount >= 3) {
        tapCount = 0;
        openAdminPrompt();
      }
    };
    ['authBrandTrigger', 'authFooterTrigger', 'sidebarBrandTrigger'].forEach((id) => {
      $(id)?.addEventListener('click', registerAdminTap);
    });

    $('adminKeyForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const inputHash = await sha256($('adminKeyInput').value.trim());
      const storedHash = await getAdminKeyHash();
      if (inputHash !== storedHash) {
        $('adminKeyError').classList.remove('hidden');
        return;
      }
      closeModal('adminKeyModal');
      renderAdminConsole();
      $('adminConsoleModal').classList.remove('hidden');
    });

    $('rotateKeyForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const next = $('rotateKeyInput').value.trim();
      if (!/^\d{6}$/.test(next)) return showToast('Key must be exactly 6 digits.', 'error');
      const nextHash = await sha256(next);
      localStorage.setItem(ADMIN_KEY_HASH_KEY, nextHash);
      $('rotateKeyInput').value = '';
      showToast('Admin control key rotated!', 'success');
    });

    // Redraw chart on resize
    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.currentView === 'overview' && state.tenantData) drawProfitChart();
      }, 100);
    });
  }

  /* -------------------- Bootstrap -------------------- */
  function init() {
    bindEvents();
    setLanguage(state.lang);

    const existingSession = loadSession();
    if (existingSession) {
      state.session = existingSession;
      const account = getActiveAccount();
      if (account) {
        openApp(account);
        return;
      }
      clearSession();
      state.session = null;
    }
    setAuthMode('signin');
  }

  init();
})();
