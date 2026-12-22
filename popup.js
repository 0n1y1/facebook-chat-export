// Messenger Chat Export — Popup Controller v2.0

const wrongPageEl = document.getElementById('wrong-page');
const mainPanelEl = document.getElementById('main-panel');
const chatNameEl = document.getElementById('chat-name');
const visibleBadgeEl = document.getElementById('visible-badge');
const statusEl = document.getElementById('status');
const warningBoxEl = document.getElementById('warning-box');
const controlsPanelEl = document.getElementById('controls-panel');
const progressPanelEl = document.getElementById('progress-panel');
const progTitleEl = document.getElementById('prog-title-text');
const progCountEl = document.getElementById('prog-count');
const progSubEl = document.getElementById('prog-sub');
const progBarEl = document.getElementById('prog-bar');

const formatSelect = document.getElementById('format');
const scopeSelect = document.getElementById('scroll-scope');
const embedImagesCheckbox = document.getElementById('embed-images');
const embedRowEl = document.getElementById('embed-row');

const btnScroll = document.getElementById('btn-scroll');
const btnExport = document.getElementById('btn-export');
const btnStopExport = document.getElementById('btn-stop-export');
const btnCancel = document.getElementById('btn-cancel');
const btnRefresh = document.getElementById('btn-refresh');
const btnOpenMessenger = document.getElementById('btn-open-messenger');

let activeTabId = null;

// ---- Persist user preferences in localStorage ----

function loadPrefs() {
  try {
    const savedFormat = localStorage.getItem('msgr_export_format');
    if (savedFormat && ['html', 'json', 'txt', 'md'].includes(savedFormat)) {
      formatSelect.value = savedFormat;
    }
    const savedScope = localStorage.getItem('msgr_export_scope');
    if (savedScope) {
      scopeSelect.value = savedScope;
    }
    const savedEmbed = localStorage.getItem('msgr_export_embed');
    if (savedEmbed !== null) {
      embedImagesCheckbox.checked = savedEmbed === '1';
    }
  } catch (_) {}
  updateEmbedVisibility();
}

function savePrefs() {
  try {
    localStorage.setItem('msgr_export_format', formatSelect.value);
    localStorage.setItem('msgr_export_scope', scopeSelect.value);
    localStorage.setItem('msgr_export_embed', embedImagesCheckbox.checked ? '1' : '0');
  } catch (_) {}
}

function updateEmbedVisibility() {
  embedRowEl.style.display = formatSelect.value === 'html' ? 'block' : 'none';
}

function parseScopeOption() {
  const val = scopeSelect.value || 'all';
  if (val.startsWith('days:')) {
    return { sinceDays: parseInt(val.slice(5), 10) || 0, maxMessages: 0 };
  }
  if (val.startsWith('max:')) {
    return { sinceDays: 0, maxMessages: parseInt(val.slice(4), 10) || 0 };
  }
  return { sinceDays: 0, maxMessages: 0 };
}

// ---- UI State Helpers ----

function setStatus(msg, cls = '') {
  statusEl.textContent = msg;
  statusEl.className = 'status-line' + (cls ? ' ' + cls : '');
}

function setWarning(msg) {
  if (msg) {
    warningBoxEl.textContent = msg;
    warningBoxEl.style.display = 'block';
  } else {
    warningBoxEl.style.display = 'none';
  }
}

function setBadge(text, cls = '') {
  visibleBadgeEl.textContent = text;
  visibleBadgeEl.className = 'badge' + (cls ? ' ' + cls : '');
}

function isRunningStatus(st) {
  return st === 'scrolling' || st === 'downloading_images' || st === 'exporting';
}

function renderJobState(job) {
  if (!job) return;
  if (job.warning) setWarning(job.warning);

  if (isRunningStatus(job.status)) {
    controlsPanelEl.style.display = 'none';
    progressPanelEl.classList.add('active');

    if (job.status === 'scrolling') {
      progTitleEl.textContent = 'Đang cuộn & thu thập tin nhắn...';
      progCountEl.innerHTML = `Đã thu thập: <b>${(job.collectedCount || 0).toLocaleString('vi-VN')}</b> tin nhắn`;
      progSubEl.textContent = job.oldestTimestamp
        ? `Mốc cũ nhất đã tải: ${job.oldestTimestamp}`
        : `Đang quét lượt ${job.scrollSteps || 1}...`;
      progBarEl.className = 'bar-fill indet';
      progBarEl.style.width = '';
      btnStopExport.style.display = '';
      btnStopExport.disabled = false;
      btnCancel.disabled = false;
      setStatus('Đang chạy ở tab Messenger...', 'ok');
    } else if (job.status === 'downloading_images') {
      const total = job.imageTotal || 1;
      const done = job.imageDone || 0;
      const pct = Math.min(100, Math.round((done / total) * 100));
      progTitleEl.textContent = 'Đang nhúng ảnh vào HTML...';
      progCountEl.innerHTML = `Ảnh: <b>${done}/${total}</b> (${pct}%)`;
      progSubEl.textContent = `Tổng ${(job.collectedCount || 0).toLocaleString('vi-VN')} tin nhắn`;
      progBarEl.className = 'bar-fill';
      progBarEl.style.width = `${pct}%`;
      btnStopExport.style.display = 'none';
      btnCancel.disabled = false;
      setStatus(`Đang tải ảnh offline (${pct}%)...`, 'ok');
    } else if (job.status === 'exporting') {
      progTitleEl.textContent = 'Đang đóng gói file...';
      progCountEl.innerHTML = `Tổng: <b>${(job.collectedCount || 0).toLocaleString('vi-VN')}</b> tin nhắn`;
      progSubEl.textContent = 'Trình duyệt sẽ tự tải file xuống ngay.';
      progBarEl.className = 'bar-fill indet';
      progBarEl.style.width = '';
      btnStopExport.style.display = 'none';
      btnCancel.disabled = true;
      setStatus('Đang tạo file xuất...', 'ok');
    }
    return;
  }

  // Idle / Done / Cancelled / Error
  progressPanelEl.classList.remove('active');
  controlsPanelEl.style.display = 'block';
  btnScroll.disabled = false;
  btnExport.disabled = false;

  if (job.status === 'done') {
    setStatus(
      `✓ Đã xuất ${(job.collectedCount || 0).toLocaleString('vi-VN')} tin nhắn${job.lastFilename ? ' (' + job.lastFilename + ')' : ''}`,
      'ok'
    );
  } else if (job.status === 'cancelled') {
    setStatus('Đã hủy quá trình xuất.', '');
  } else if (job.status === 'error') {
    setStatus(job.error || 'Có lỗi xảy ra khi xuất.', 'err');
  }
}

// ---- Chrome Messaging & Auto-Inject ----

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

function sendMsg(tabId, action, extra = {}) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, { action, ...extra }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

async function ensureConnected(tabId) {
  try {
    const ping = await sendMsg(tabId, 'ping');
    if (ping && ping.ok) return true;
  } catch (_) {
    // Not yet injected (e.g. tab opened before install/reload or SPA transition)
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['core.js', 'content.js'],
  });
  await new Promise((r) => setTimeout(r, 150));

  const retryPing = await sendMsg(tabId, 'ping');
  if (!retryPing || !retryPing.ok) {
    throw new Error('Không nhận được phản hồi từ trang.');
  }
  return true;
}

function isMessengerUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /^https:\/\/(www\.)?messenger\.com\//i.test(url) || /^https:\/\/www\.facebook\.com\/messages/i.test(url);
}

// ---- Connect & Sync State ----

async function initPopup() {
  btnScroll.disabled = true;
  btnExport.disabled = true;
  setWarning('');

  const tab = await getActiveTab();
  if (!tab || !tab.id || !isMessengerUrl(tab.url)) {
    mainPanelEl.style.display = 'none';
    wrongPageEl.style.display = 'block';
    return;
  }

  activeTabId = tab.id;
  wrongPageEl.style.display = 'none';
  mainPanelEl.style.display = 'block';
  chatNameEl.textContent = 'Đang kết nối...';
  setBadge('...');
  setStatus('Đang kết nối với cuộc trò chuyện...');

  try {
    await ensureConnected(activeTabId);
    const info = await sendMsg(activeTabId, 'get_status');

    chatNameEl.textContent = info.name || 'Cuộc trò chuyện';
    const visCount = info.visibleCount || 0;
    setBadge(`${visCount} tin hiện tại`, visCount > 0 ? '' : 'warn');
    setWarning(info.warning || (info.status && info.status.warning) || '');

    if (info.status && isRunningStatus(info.status.status)) {
      renderJobState(info.status);
    } else {
      progressPanelEl.classList.remove('active');
      controlsPanelEl.style.display = 'block';
      btnScroll.disabled = false;
      btnExport.disabled = false;
      if (visCount > 0) {
        setStatus('Sẵn sàng xuất. Chọn định dạng rồi nhấn bắt đầu.', 'ok');
      } else {
        setStatus('Chưa thấy tin nhắn — hãy chọn một cuộc trò chuyện bên trái.', '');
      }
    }
  } catch (err) {
    chatNameEl.textContent = 'Không thể kết nối';
    setBadge('Lỗi', 'err');
    setStatus('Hãy tải lại trang Messenger (F5) rồi mở lại tiện ích.', 'err');
  }
}

// ---- Live progress listener from content script ----

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.action !== 'job_progress') return;
  if (sender && sender.tab && activeTabId && sender.tab.id !== activeTabId) return;
  renderJobState(msg.status);
});

// ---- Event Listeners ----

formatSelect.addEventListener('change', () => {
  updateEmbedVisibility();
  savePrefs();
});
scopeSelect.addEventListener('change', savePrefs);
embedImagesCheckbox.addEventListener('change', savePrefs);

btnRefresh.addEventListener('click', () => {
  initPopup();
});

btnOpenMessenger.addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://www.messenger.com' });
  window.close();
});

btnExport.addEventListener('click', async () => {
  if (!activeTabId) return;
  btnExport.disabled = true;
  btnScroll.disabled = true;
  setStatus('Đang xuất các tin nhắn hiện tại...');

  try {
    const res = await sendMsg(activeTabId, 'export', {
      format: formatSelect.value,
      embedImages: embedImagesCheckbox.checked,
    });
    if (res && res.error) {
      setStatus(res.error, 'err');
    } else if (res && res.cancelled) {
      setStatus('Đã hủy xuất.', '');
    } else {
      setStatus(
        `✓ Đã xuất ${(res && res.count ? res.count : 0).toLocaleString('vi-VN')} tin nhắn${res && res.filename ? ' (' + res.filename + ')' : ''}`,
        'ok'
      );
    }
  } catch (err) {
    setStatus('Xuất thất bại. Hãy tải lại trang và thử lại.', 'err');
  } finally {
    progressPanelEl.classList.remove('active');
    controlsPanelEl.style.display = 'block';
    btnExport.disabled = false;
    btnScroll.disabled = false;
  }
});

btnScroll.addEventListener('click', async () => {
  if (!activeTabId) return;
  const { sinceDays, maxMessages } = parseScopeOption();

  renderJobState({
    status: 'scrolling',
    collectedCount: 0,
    scrollSteps: 1,
    oldestTimestamp: '',
  });

  try {
    const res = await sendMsg(activeTabId, 'scroll_and_export', {
      format: formatSelect.value,
      embedImages: embedImagesCheckbox.checked,
      sinceDays,
      maxMessages,
    });

    if (res && res.error) {
      renderJobState({ status: 'error', error: res.error });
    } else if (res && res.cancelled) {
      renderJobState({ status: 'cancelled' });
    } else {
      const note = res && res.stoppedEarly ? ' (đã dừng sớm)' : '';
      renderJobState({
        status: 'done',
        collectedCount: (res && res.count) || 0,
        lastFilename: (res && res.filename ? res.filename : '') + note,
      });
    }
  } catch (err) {
    // Tab might have navigated or channel closed; re-check live state
    initPopup();
  }
});

btnStopExport.addEventListener('click', async () => {
  if (!activeTabId) return;
  btnStopExport.disabled = true;
  progTitleEl.textContent = 'Đang dừng và xuất dữ liệu đã gom...';
  try {
    await sendMsg(activeTabId, 'stop_scroll');
  } catch (_) {}
});

btnCancel.addEventListener('click', async () => {
  if (!activeTabId) return;
  btnCancel.disabled = true;
  try {
    await sendMsg(activeTabId, 'cancel_scroll');
    renderJobState({ status: 'cancelled' });
  } catch (_) {
    initPopup();
  }
});

// ---- Boot ----

loadPrefs();
initPopup();
