const $ = (selector) => document.querySelector(selector);
const MAX_UPLOAD_BYTES = 128 * 1024 * 1024;

let runtime = {
  source: { mode: 'idle', label: '未连接', connected: false, status: { code: 'idle' } },
  recording: { active: false },
  replay: { active: false },
  defaults: {
    record_directory: 'recordings',
    segment_mb: 64,
    mock_available: false,
    display_port: 21919,
    display_host: null,
  },
};
let feedback = '';
let feedbackTimer = null;
let replayStageSignature = '';
let scrubTimer = null;
let settingsDirty = false;
let notificationsDirty = false;
let settingsFeedbackTimer = null;

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatClock(milliseconds) {
  const total = Math.max(0, Math.floor((Number(milliseconds) || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

function defaultRecordingName() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `flight-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function showFeedback(message) {
  feedback = String(message || '');
  $('#feedback').textContent = feedback;
  if (feedbackTimer) clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => {
    feedback = '';
    $('#feedback').textContent = '';
  }, 3600);
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `请求失败 (${response.status})`);
  }
  return data;
}

function sourceStateLabel(source) {
  const code = source.status?.code || '';
  if (source.mode === 'live') {
    if (source.connected) return '实时遥测已连接';
    if (code === 'unauthenticated') return '口令被拒绝';
    if (code === 'connecting') return '正在连接游戏';
    return '实时遥测离线';
  }
  if (source.mode === 'demo') return '交互 Demo';
  if (source.mode === 'mock') return '模拟遥测';
  if (source.mode === 'replay') return runtime.replay?.playing ? '回放播放中' : '回放已暂停';
  return '未连接';
}

function renderConnection() {
  const source = runtime.source || {};
  const loading = source.mode === 'loading';
  const label = loading ? '正在载入回放' : sourceStateLabel(source);
  $('#replay-load').textContent = loading ? '解析中…' : '载入回放';
  $('#replay-load').disabled = loading || !$('#replay-file-select').value;
  $('#status-label').textContent = label;
  const dot = $('#status-dot');
  dot.className = 'status-dot';
  if (source.mode === 'live' && (source.connected || source.status?.code === 'connecting')) dot.classList.add('is-live');
  else if (['mock', 'demo'].includes(source.mode)) dot.classList.add('is-mock');
  else if (source.mode === 'replay') dot.classList.add('is-replay');
  if (source.status?.code === 'unauthenticated' || runtime.error) dot.classList.add('is-error');
  $('#source-mode').textContent = String(source.mode || 'idle').toUpperCase();
  $('#source-detail').textContent = source.label ? `当前来源 · ${source.label}` : '等待遥测源';
  $('#demo-source').disabled = source.mode === 'demo';
  $('#mock-source').hidden = !runtime.defaults?.mock_available;
  $('#disconnect-source').disabled = source.mode === 'idle';
  $('#forget-passphrase').hidden = !runtime.passphrase_saved;
  $('#passphrase-input').placeholder = runtime.passphrase_saved ? '已保存，留空重连或输入新口令' : '输入游戏遥测口令';
  const error = runtime.config_error || runtime.error || runtime.recording?.error || '';
  $('#telemetry-error').hidden = !error;
  $('#telemetry-error').textContent = error;
}

function renderRecording() {
  const recording = runtime.recording || {};
  if (recording.active) {
    const megabytes = (Number(recording.current_bytes || 0) / 1024 / 1024).toFixed(1);
    $('#recording-status').textContent = `录制中 · ${megabytes} MB · 第 ${recording.segment_index || 1} 段`;
  } else if (recording.stopped) {
    $('#recording-status').textContent = `已停止 · ${recording.frames || 0} 帧`;
  } else {
    $('#recording-status').textContent = '未录制';
  }
  const mode = runtime.source?.mode;
  $('#recording-start').disabled = !['live', 'mock'].includes(mode) || Boolean(recording.active);
  $('#recording-stop').disabled = !recording.active;
}

const mainStages = new Set([
  'start', 'game', 'seat-enter', 'seat-leave', 'seat-change', 'vehicle',
  'takeoff', 'landing', 'eva', 'quantum-travel', 'quantum-travel-end', 'vehicle-destroyed',
]);

function visibleStages(replay) {
  const stages = Array.isArray(replay.stages) ? replay.stages : [];
  return $('#replay-scope').value === 'all' ? stages : stages.filter(stage => mainStages.has(stage.kind));
}

function renderReplayTransport() {
  const replay = runtime.replay || { active: false };
  const active = Boolean(replay.active);
  $('#transport-empty').hidden = active;
  $('#transport-body').hidden = !active;
  $('#replay-exit').disabled = !active;
  if (!active) {
    $('#replay-filename').textContent = '未载入';
    replayStageSignature = '';
    return;
  }

  $('#replay-filename').textContent = replay.name || '录制';
  const frameCount = Math.max(1, Number(replay.frame_count || 1));
  const position = Math.max(0, Math.min(frameCount - 1, Number(replay.position || 0)));
  const progress = $('#replay-progress');
  progress.max = String(frameCount - 1);
  if (!progress.matches(':active')) progress.value = String(position);
  if (!scrubTimer) {
    $('#replay-time').textContent = `${formatClock(replay.position_ms)} / ${formatClock(replay.duration_ms)}`;
  }
  $('#replay-toggle').textContent = replay.playing ? '暂停' : replay.state === 'ended' ? '重播' : '播放';
  const speed = $('#replay-speed');
  if (document.activeElement !== speed) speed.value = String(replay.speed || 1);
  const part = replay.segment_count > 1 ? `分片 ${replay.segment} / ${replay.segment_count} · ` : '';
  $('#replay-frame-info').textContent = `${part}第 ${position + 1} / ${frameCount} 帧`;

  const stages = visibleStages(replay);
  const signature = JSON.stringify(stages.map((stage) => [stage.index, stage.offset_ms, stage.label]));
  const stageSelect = $('#replay-stage');
  if (signature !== replayStageSignature) {
    replayStageSignature = signature;
    stageSelect.replaceChildren();
    if (!stages.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = '这个文件没有可跳转阶段';
      stageSelect.append(option);
      stageSelect.disabled = true;
    } else {
      stages.forEach((stage) => {
        const option = document.createElement('option');
        option.value = String(stage.index);
        option.textContent = `${formatClock(stage.offset_ms)} · ${stage.label}`;
        stageSelect.append(option);
      });
      stageSelect.disabled = false;
    }
  }
  if (stages.length) {
    let activeStage = 0;
    stages.forEach((stage, index) => {
      if (Number(stage.index) <= position) activeStage = index;
    });
    const activeFrame = String(stages[activeStage].index);
    if (stageSelect.value !== activeFrame && document.activeElement !== stageSelect) stageSelect.value = activeFrame;
    $('#replay-prev-stage').disabled = !stages.some((stage) => Number(stage.index) < position);
    $('#replay-next-stage').disabled = !stages.some((stage) => Number(stage.index) > position);
    $('#replay-stage-info').textContent = `阶段 ${activeStage + 1} / ${stages.length}`;
  } else {
    $('#replay-prev-stage').disabled = true;
    $('#replay-next-stage').disabled = true;
    $('#replay-stage-info').textContent = '阶段 0 / 0';
  }
}

function renderDisplayLink() {
  const port = Number(runtime.defaults?.display_port) || 21919;
  const localHost = location.hostname || '127.0.0.1';
  const localUrl = `${location.protocol}//${localHost}:${port}/`;
  $('#display-quick-link').href = localUrl;
  $('#display-endpoint').textContent = `本机展示页 · ${localUrl}`;
  for (const kind of ['mdns', 'lan']) {
    const url = runtime.display?.[`${kind}_url`];
    const link = $(`#display-${kind}-link`);
    const qr = $(`#${kind}-qr`);
    qr.hidden = !url;
    $(`#copy-${kind}-link`).disabled = !url;
    if (url) {
      if (link.getAttribute('href') === url) continue;
      link.href = url;
      link.textContent = url;
      qr.src = `/api/${kind}-qr.svg?v=${encodeURIComponent(url)}`;
    } else {
      link.removeAttribute('href');
      qr.removeAttribute('src');
      link.textContent = runtime.display?.bound === false ? '展示页未启动'
        : kind === 'mdns' ? '固定地址暂不可用，请用直连地址' : '未检测到局域网地址';
    }
  }
}

function renderSettings() {
  const settings = runtime.settings || {};
  const defaults = runtime.defaults || {};
  if (!settingsDirty) {
    $('#setting-display-port').value = String(settings.display_port ?? defaults.display_port ?? 21919);
    $('#setting-display-host').value = settings.display_host || '';
    $('#setting-telemetry-host').value = settings.telemetry_host || '127.0.0.1';
    $('#setting-telemetry-port').value = String(settings.telemetry_port ?? 2942);
    $('#setting-pad-tcp-enabled').checked = Boolean(settings.pad_tcp_enabled);
    $('#setting-pad-port').value = String(settings.pad_port ?? 3950);
    $('#setting-pad-serial-enabled').checked = Boolean(settings.pad_serial_enabled);
    $('#setting-pad-serial-port').value = settings.pad_serial_port || '';
    $('#setting-pad-baud').value = String(settings.pad_baud ?? 921600);
  }
  const display = runtime.display || {};
  $('#display-bind-status').textContent = display.bound
    ? `正在监听 0.0.0.0:${display.port}`
    : (display.error || '展示页尚未监听');
  const padTcp = runtime.pad?.tcp || {};
  $('#pad-tcp-status').textContent = !padTcp.enabled
    ? '未启用'
    : padTcp.bound
      ? `正在监听 127.0.0.1:${padTcp.port}`
      : (padTcp.error || 'Pad 端口尚未监听');
  const padSerial = runtime.pad?.serial || {};
  $('#pad-serial-status').textContent = !padSerial.enabled
    ? '未启用'
    : padSerial.running
      ? `正在连接 ${padSerial.port} @ ${padSerial.baud}，等待设备响应`
      : '串口连接尚未启动';
  $('#settings-status').textContent = settingsDirty ? '有未保存修改' : '已同步';
}

function bindDisplaySwitch(id, path, onMessage, offMessage) {
  const button = $(`#${id}-toggle`);
  button.addEventListener('click', async () => {
    const next = button.getAttribute('aria-checked') !== 'true';
    button.disabled = true;
    try {
      await postJson(`/api/settings/${path}`, { enabled: next });
      const response = await fetch('/api/session');
      const session = await response.json();
      runtime = isObject(session.runtime) ? session.runtime : runtime;
      renderDisplaySwitches();
      showFeedback(next ? onMessage : offMessage);
    } catch (error) {
      showFeedback(error.message || String(error));
    } finally {
      button.disabled = false;
    }
  });
}

function renderDisplaySwitches() {
  renderSwitch('sdr', Boolean(runtime.settings?.sdr_wide_gamut));
  const debug = Boolean(runtime.settings?.show_server_debug);
  renderSwitch('debug', debug);
  $('#debug-hint').hidden = !debug;
}

function renderSwitch(id, enabled) {
  const button = $(`#${id}-toggle`);
  if (!button) return;
  button.setAttribute('aria-checked', String(enabled));
  const state = $(`#${id}-state`);
  if (state) {
    state.textContent = enabled ? '开启' : '关闭';
    state.classList.toggle('is-on', enabled);
  }
}

function showSettingsFeedback(message, error = false) {
  const element = $('#settings-feedback');
  element.textContent = message;
  element.classList.toggle('is-error', error);
  if (settingsFeedbackTimer) clearTimeout(settingsFeedbackTimer);
  settingsFeedbackTimer = setTimeout(() => {
    element.textContent = '';
    element.classList.remove('is-error');
  }, 4200);
}

async function refreshSerialPorts() {
  try {
    const response = await fetch('/api/serial/ports');
    const data = await response.json();
    if (!response.ok || data.ok === false) throw new Error(data.error || '扫描串口失败');
    const list = $('#serial-port-list');
    list.replaceChildren(...(data.ports || []).map((name) => {
      const option = document.createElement('option');
      option.value = name;
      return option;
    }));
    showSettingsFeedback((data.ports || []).length ? `检测到 ${data.ports.length} 个串口` : '未检测到可用串口');
  } catch (error) {
    showSettingsFeedback(error.message || String(error), true);
  }
}

function renderNotifications() {
  const saved = runtime.notifications;
  if (!saved) return;
  if (!notificationsDirty) {
    $('#bark-enabled').checked = saved.enabled;
    $('#arrival-enabled').checked = saved.arrival;
    $('#arrival-lead').value = saved.lead_seconds;
    $('#arrival-ignore').value = saved.ignore_seconds;
  }
  $('#clear-bark-row').hidden = !saved.address_saved;
  $('#bark-address').placeholder = saved.address_saved
    ? '已保存，留空复用或粘贴新地址' : 'https://api.day.app/设备密钥';
  $('#notification-status').textContent = notificationsDirty ? '有未保存修改'
    : saved.enabled && saved.arrival ? '量子抵达提醒已开启' : '自动提醒已关闭';
}

function bindNotifications() {
  const form = $('#notifications');
  const address = $('#bark-address');
  const clear = $('#clear-bark');
  const feedback = $('#notification-feedback');
  const test = $('#test-bark');
  const enabled = $('#bark-enabled');
  form.addEventListener('input', () => {
    notificationsDirty = true;
    feedback.textContent = '';
    renderNotifications();
  });
  clear.addEventListener('change', () => {
    if (clear.checked) {
      address.value = '';
      enabled.checked = false;
    }
    address.disabled = enabled.disabled = test.disabled = clear.checked;
  });

  async function submit(testing) {
    const payload = {
      enabled: enabled.checked,
      arrival: $('#arrival-enabled').checked,
      lead_seconds: Number($('#arrival-lead').value),
      ignore_seconds: Number($('#arrival-ignore').value),
    };
    if (clear.checked || address.value.trim()) payload.address = address.value.trim();
    feedback.classList.remove('is-error');
    feedback.textContent = testing ? '正在发送…' : '正在保存…';
    const controls = [...form.querySelectorAll('fieldset, button[type="submit"]')];
    controls.forEach(el => { el.disabled = true; });
    try {
      if (testing) {
        await postJson('/api/notifications/test', { address: address.value.trim() });
        feedback.textContent = 'Bark 已接受测试通知，请在手机上查看';
      } else {
        await postJson('/api/notifications', payload);
        const session = await (await fetch('/api/session')).json();
        runtime = session.runtime;
        notificationsDirty = false;
        address.value = '';
        clear.checked = address.disabled = enabled.disabled = test.disabled = false;
        renderNotifications();
        feedback.textContent = '通知设置已保存并应用';
      }
    } catch (error) {
      feedback.classList.add('is-error');
      feedback.textContent = error.message;
    } finally {
      controls.forEach(el => { el.disabled = false; });
    }
  }

  test.addEventListener('click', () => submit(true));
  form.addEventListener('submit', event => {
    event.preventDefault();
    submit(false);
  });
}

function render() {
  renderConnection();
  renderRecording();
  renderReplayTransport();
  renderDisplayLink();
  renderDisplaySwitches();
  renderSettings();
  renderNotifications();
}

async function refreshRecordings(preferredPath = '') {
  const select = $('#replay-file-select');
  const previous = select.value;
  const wanted = preferredPath || previous;
  try {
    const data = await postJson('/api/recordings', {
      directory: $('#record-directory').value.trim(),
    });
    select.replaceChildren();
    if (!data.files?.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = '目录中没有录制文件';
      select.append(option);
    } else {
      data.files.forEach((file) => {
        const option = document.createElement('option');
        option.value = file.path;
        const megabytes = Math.max(0, Number(file.size_bytes || 0) / 1024 / 1024);
        const parts = file.parts?.length > 1 ? ` · ${file.parts.length} 片` : '';
        const warning = file.incomplete ? ' · 缺片' : '';
        option.textContent = `${file.name}${parts}${warning} · ${megabytes.toFixed(1)} MB`;
        select.append(option);
      });
      const match = data.files.find(file => file.path === wanted || file.parts?.includes(wanted));
      if (match) select.value = match.path;
    }
  } catch (error) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = error.message || '读取录制目录失败';
    select.replaceChildren(option);
    showFeedback(option.textContent);
  }
  $('#replay-load').disabled = runtime.source?.mode === 'loading' || !select.value;
}

function uploadRecording(file, directory, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const query = new URLSearchParams({
      directory,
      filename: file.name,
    });
    xhr.open('POST', `/api/recordings/upload?${query}`);
    xhr.responseType = 'json';
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    });
    xhr.addEventListener('load', () => {
      const data = xhr.response || {};
      if (xhr.status >= 200 && xhr.status < 300 && data.ok !== false) {
        resolve(data);
      } else {
        reject(new Error(data.error || `上传失败 (${xhr.status})`));
      }
    });
    xhr.addEventListener('error', () => reject(new Error('上传失败，请检查控制面连接')));
    xhr.addEventListener('abort', () => reject(new Error('上传已取消')));
    xhr.send(file);
  });
}

function stepStage(direction) {
  const replay = runtime.replay || {};
  const stages = visibleStages(replay);
  const position = Number(replay.position || 0);
  const target = direction < 0
    ? [...stages].reverse().find((stage) => Number(stage.index) < position)
    : stages.find((stage) => Number(stage.index) > position);
  if (!target) return;
  postJson('/api/replay', { action: 'seek_frame', index: target.index })
    .catch((error) => showFeedback(error.message));
}

function bindControls() {
  bindNotifications();
  const settingInputs = [
    '#setting-display-port', '#setting-display-host',
    '#setting-telemetry-host', '#setting-telemetry-port',
    '#setting-pad-tcp-enabled', '#setting-pad-port',
    '#setting-pad-serial-enabled', '#setting-pad-serial-port', '#setting-pad-baud',
  ];
  settingInputs.forEach((selector) => {
    $(selector).addEventListener('input', () => {
      settingsDirty = true;
      $('#settings-status').textContent = '有未保存修改';
    });
    $(selector).addEventListener('change', () => {
      settingsDirty = true;
      $('#settings-status').textContent = '有未保存修改';
    });
  });
  $('#refresh-serial-ports').addEventListener('click', refreshSerialPorts);
  bindDisplaySwitch('sdr', 'sdr-wide-gamut', 'SDR 广色域已开启，刷新展示页后生效', 'SDR 广色域已关闭，刷新展示页后生效');
  bindDisplaySwitch('debug', 'server-debug', '调试信息已开启', '调试信息已关闭');
  $('#save-settings').addEventListener('click', async () => {
    const button = $('#save-settings');
    const payload = {
      display_port: Number($('#setting-display-port').value),
      display_host: $('#setting-display-host').value.trim(),
      telemetry_host: $('#setting-telemetry-host').value.trim(),
      telemetry_port: Number($('#setting-telemetry-port').value),
      pad_tcp_enabled: $('#setting-pad-tcp-enabled').checked,
      pad_port: Number($('#setting-pad-port').value),
      pad_serial_enabled: $('#setting-pad-serial-enabled').checked,
      pad_serial_port: $('#setting-pad-serial-port').value.trim(),
      pad_baud: Number($('#setting-pad-baud').value),
      record_directory: runtime.settings?.record_directory || runtime.defaults?.record_directory || 'recordings',
      record_segment_mb: Number(runtime.settings?.record_segment_mb || runtime.defaults?.segment_mb || 64),
      show_server_debug: $('#debug-toggle').getAttribute('aria-checked') === 'true',
      sdr_wide_gamut: $('#sdr-toggle').getAttribute('aria-checked') === 'true',
    };
    button.disabled = true;
    try {
      await postJson('/api/settings', payload);
      const response = await fetch('/api/session');
      const session = await response.json();
      runtime = isObject(session.runtime) ? session.runtime : runtime;
      settingsDirty = false;
      render();
      showSettingsFeedback('设置已保存并应用');
    } catch (error) {
      showSettingsFeedback(error.message || String(error), true);
    } finally {
      button.disabled = false;
    }
  });
  for (const kind of ['mdns', 'lan']) {
    $(`#copy-${kind}-link`).addEventListener('click', async () => {
      const url = $(`#display-${kind}-link`).href;
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        showFeedback('已复制局域网展示页地址');
      } catch {
        showFeedback('复制失败，请手动选择地址');
      }
    });
  }
  $('#live-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('#passphrase-input');
    if (!input.value.trim() && !runtime.passphrase_saved) {
      showFeedback('请输入游戏遥测口令');
      return;
    }
    try {
      await postJson('/api/source/live', { passphrase: input.value });
      input.value = '';
      showFeedback('正在连接实时遥测');
    } catch (error) {
      showFeedback(error.message);
    }
  });
  $('#forget-passphrase').addEventListener('click', () => {
    postJson('/api/source/forget').catch(error => showFeedback(error.message));
  });
  $('#demo-source').addEventListener('click', () => {
    postJson('/api/source/demo')
      .then(() => showFeedback('已切换到交互 Demo'))
      .catch(error => showFeedback(error.message));
  });
  $('#mock-source').addEventListener('click', () => {
    postJson('/api/source/mock')
      .then(() => showFeedback('已切换到模拟遥测'))
      .catch((error) => showFeedback(error.message));
  });
  $('#disconnect-source').addEventListener('click', () => {
    postJson('/api/source/disconnect')
      .then(() => showFeedback('遥测源已断开'))
      .catch((error) => showFeedback(error.message));
  });
  $('#recording-start').addEventListener('click', async () => {
    try {
      await postJson('/api/recordings/start', {
        directory: $('#record-directory').value.trim(),
        name: $('#record-name').value.trim(),
        segment_mb: Number($('#record-segment').value),
      });
      showFeedback('录制已开始');
    } catch (error) {
      showFeedback(error.message);
    }
  });
  $('#recording-stop').addEventListener('click', async () => {
    try {
      await postJson('/api/recordings/stop');
      await refreshRecordings();
      showFeedback('录制已停止');
    } catch (error) {
      showFeedback(error.message);
    }
  });
  $('#refresh-recordings').addEventListener('click', () => refreshRecordings());
  $('#record-directory').addEventListener('change', () => refreshRecordings());
  const uploadInput = $('#replay-upload-input');
  const uploadButton = $('#replay-upload');
  uploadButton.addEventListener('click', () => uploadInput.click());
  uploadInput.addEventListener('change', async () => {
    const files = Array.from(uploadInput.files || []);
    uploadInput.value = '';
    if (!files.length) return;
    const invalid = files.find((file) => !file.name.toLowerCase().endsWith('.jsonl'));
    if (invalid) {
      showFeedback(`只能上传 .jsonl 文件：${invalid.name}`);
      return;
    }
    const oversized = files.find((file) => file.size === 0 || file.size > MAX_UPLOAD_BYTES);
    if (oversized) {
      showFeedback(`${oversized.name} 是空文件或超过 128 MB`);
      return;
    }
    const directory = $('#record-directory').value.trim();
    let uploaded = 0;
    let lastUploadedPath = '';
    uploadButton.disabled = true;
    try {
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        uploadButton.textContent = `上传中 ${index + 1}/${files.length}`;
        const result = await uploadRecording(file, directory, (ratio) => {
          showFeedback(`正在上传 ${file.name} · ${Math.round(ratio * 100)}%`);
        });
        uploaded += 1;
        lastUploadedPath = result.file?.path || '';
      }
      await refreshRecordings(lastUploadedPath);
      showFeedback(`已上传 ${uploaded} 个录制文件`);
    } catch (error) {
      if (uploaded > 0) await refreshRecordings(lastUploadedPath);
      showFeedback(error.message || String(error));
    } finally {
      uploadButton.disabled = false;
      uploadButton.textContent = '上传文件';
    }
  });
  $('#replay-file-select').addEventListener('change', (event) => {
    $('#replay-load').disabled = runtime.source?.mode === 'loading' || !event.target.value;
  });
  $('#replay-load').addEventListener('click', async () => {
    const path = $('#replay-file-select').value;
    if (!path) return;
    try {
      await postJson('/api/replay', { action: 'load', path, speed: 1 });
    } catch (error) {
      showFeedback(error.message);
    }
  });
  $('#replay-exit').addEventListener('click', () => {
    postJson('/api/replay', { action: 'stop' })
      .then(() => showFeedback('已退出回放'))
      .catch((error) => showFeedback(error.message));
  });
  $('#replay-toggle').addEventListener('click', () => {
    postJson('/api/replay', {
      action: runtime.replay?.playing ? 'pause' : 'play',
    }).catch((error) => showFeedback(error.message));
  });
  $('#replay-speed').addEventListener('change', (event) => {
    postJson('/api/replay', { action: 'speed', speed: Number(event.target.value) })
      .catch((error) => showFeedback(error.message));
  });
  const progress = $('#replay-progress');
  progress.addEventListener('input', () => {
    const replay = runtime.replay || {};
    const max = Math.max(1, Number(replay.frame_count || 1) - 1);
    const positionMs = (Number(progress.value) / max) * Number(replay.duration_ms || 0);
    $('#replay-time').textContent = `${formatClock(positionMs)} / ${formatClock(replay.duration_ms)}`;
    const part = replay.segment_count > 1 ? `分片 ${replay.segment} / ${replay.segment_count} · ` : '';
  $('#replay-frame-info').textContent = `${part}第 ${Number(progress.value) + 1} / ${Number(replay.frame_count || 1)} 帧`;
    if (scrubTimer) clearTimeout(scrubTimer);
    scrubTimer = setTimeout(() => { scrubTimer = null; }, 250);
  });
  progress.addEventListener('change', () => {
    if (scrubTimer) clearTimeout(scrubTimer);
    scrubTimer = setTimeout(() => { scrubTimer = null; }, 180);
    postJson('/api/replay', { action: 'seek_frame', index: Number(progress.value) })
      .catch((error) => showFeedback(error.message));
  });
  $('#replay-scope').addEventListener('change', renderReplayTransport);
  $('#replay-stage').addEventListener('change', (event) => {
    if (event.target.value === '') return;
    event.target.blur();
    postJson('/api/replay', { action: 'seek_frame', index: Number(event.target.value) })
      .catch((error) => showFeedback(error.message));
  });
  $('#replay-prev-stage').addEventListener('click', () => stepStage(-1));
  $('#replay-next-stage').addEventListener('click', () => stepStage(1));
}

function connectEvents() {
  const events = new EventSource('/events');
  events.addEventListener('runtime', (event) => {
    try {
      runtime = JSON.parse(event.data);
      render();
    } catch (error) {
      console.warn('Invalid runtime event', error);
    }
  });
  events.onerror = () => showFeedback('控制面连接中断，正在重连');
}

async function initialize() {
  bindControls();
  try {
    const response = await fetch('/api/session');
    if (!response.ok) throw new Error(`控制面不可用 (${response.status})`);
    const session = await response.json();
    runtime = isObject(session.runtime) ? session.runtime : runtime;
    const defaults = runtime.defaults || {};
    $('#record-directory').value = defaults.record_directory || 'recordings';
    $('#record-name').value = defaultRecordingName();
    $('#record-segment').value = String(defaults.segment_mb || 64);
    render();
    connectEvents();
    await refreshRecordings();
    await refreshSerialPorts();
  } catch (error) {
    showFeedback(error.message || String(error));
    render();
  }
}

window.addEventListener('beforeunload', () => {
  if (scrubTimer) clearTimeout(scrubTimer);
});

initialize();
