/* WeightMate AI agent demo front-end (v1.2)
 * Chat over SSE / WebSocket (server-side sessions), confirmation cards, voice
 * (Web Speech ASR + speechSynthesis with stop), editable food-photo estimate,
 * validated video key-frame analysis, daily reports panel. */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  // Page may be served at "/" or "/agent/" behind nginx — resolve API paths relative to it.
  const ROOT = (() => {
    let p = location.pathname;
    if (p.endsWith('/')) p = p.slice(0, -1);
    else if (/\/[^/]+\.html?$/.test(p)) p = p.replace(/\/[^/]+$/, '');
    return p; // "" for "/", "/agent" for "/agent/"
  })();
  const url = (path) => `${ROOT}/${path}`.replace(/\/{2,}/g, '/');

  const els = {
    messages: $('messages'),
    input: $('input-text'),
    send: $('btn-send'),
    mic: $('btn-mic'),
    imageInput: $('file-image'),
    videoInput: $('file-video'),
    btnImage: $('btn-image'),
    btnVideo: $('btn-video'),
    transport: $('transport'),
    tts: $('tts-toggle'),
    ttsStop: $('tts-stop'),
    voiceAuto: $('voice-auto'),
    status: $('conn-status'),
    hint: $('hint'),
    chips: $('quick-chips'),
  };

  let token = '';
  let currentUser = null; // { username, displayName, isDemo }
  let busy = false;
  const history = []; // {role, content} kept in memory for the request payload
  let ws = null;
  let sessionId = loadSessionId();

  const IMAGE_MAX_MB = 20;
  const VIDEO_MAX_MB = 50;
  const VIDEO_MAX_SECONDS = 120;
  const VIDEO_FRAME_COUNT = 4;

  const TOOL_LABEL = {
    log_meal: '记录饮食',
    log_weight: '记录体重',
    today_summary: '今日汇总',
    calculate_bmr: '计算代谢',
    search_knowledge: '知识库检索',
    search_my_documents: '检索我的资料',
    web_search: '联网搜索',
    get_user_profile: '查询资料',
    update_user_profile: '更新资料',
    get_weight_history: '体重趋势',
    get_meal_history: '饮食记录',
    analyze_daily_calories: '热量分析',
    add_exercise_record: '记录运动',
    get_step_count: '步数',
    generate_daily_summary: '每日总结',
    remember_preference: '记住偏好',
  };

  const MEAL_LABELS = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐', meal: '其他' };

  // ------------------------------------------------------------------ utils

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function loadSessionId() {
    try {
      const saved = localStorage.getItem('wm.agent.session.v1');
      if (saved) return saved;
      const fresh = `s-${Date.now().toString(36)}`;
      localStorage.setItem('wm.agent.session.v1', fresh);
      return fresh;
    } catch (_) {
      return 'default';
    }
  }

  async function api(path, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(options.json);
    }
    const resp = await fetch(url(path), Object.assign({}, options, { headers }));
    if (resp.status === 401 && token && !path.startsWith('api/auth/')) {
      expireAuth();
      openAuth('login', '登录已过期，请重新登录。');
      throw new Error('请先登录');
    }
    if (!resp.ok) {
      let detail = `${resp.status}`;
      try {
        const data = await resp.json();
        detail = data.detail || data.message || JSON.stringify(data);
      } catch (_) { /* ignore */ }
      throw new Error(detail);
    }
    return resp;
  }

  function scrollToBottom() {
    els.messages.scrollTop = els.messages.scrollHeight;
  }

  function addUserBubble(text, imageUrl) {
    const div = el('div', 'msg user');
    if (imageUrl) {
      const img = el('img');
      img.src = imageUrl;
      img.style.maxWidth = '180px';
      img.style.borderRadius = '10px';
      img.style.display = 'block';
      img.style.marginBottom = '6px';
      div.appendChild(img);
    }
    if (text) div.appendChild(el('span', '', text));
    els.messages.appendChild(div);
    scrollToBottom();
    return div;
  }

  function addBotBubble() {
    const div = el('div', 'msg bot');
    const text = el('div', 'text typing', '正在思考…');
    const meta = el('div', 'meta');
    div.appendChild(text);
    div.appendChild(meta);
    els.messages.appendChild(div);
    scrollToBottom();
    return { div, text, meta };
  }

  function addBotNote(text) {
    const bubble = addBotBubble();
    bubble.text.classList.remove('typing');
    bubble.text.textContent = text;
    return bubble;
  }

  function setBubbleTool(bubble, evt) {
    const name = evt.name || '';
    const ok = evt.ok !== false;
    const chip = el('span', ok ? 'tool-chip' : 'tool-chip tool-chip-fail', `工具 · ${TOOL_LABEL[name] || name} ${ok ? '已执行' : '失败'}`);
    if (!ok) chip.title = (evt.result && (evt.result.error || evt.result.message)) || '执行失败';
    bubble.meta.appendChild(chip);
    scrollToBottom();
  }

  function setBubbleCitation(bubble, citation) {
    const title = String(citation.source || '').split(' › ').pop() || '知识库';
    const chip = el('span', 'cite-chip', `来源 · ${title}`);
    chip.title = citation.snippet || '';
    bubble.meta.appendChild(chip);
  }

  function renderConfirm(bubble, evt) {
    if (!bubble.confirmBox) {
      bubble.confirmBox = el('div', 'confirm-card');
      bubble.div.appendChild(bubble.confirmBox);
    }
    const card = bubble.confirmBox;
    card.innerHTML = '';
    card.appendChild(el('div', 'confirm-title', `请确认：${TOOL_LABEL[evt.tool] || evt.tool}`));
    card.appendChild(el('div', 'confirm-text', evt.preview || JSON.stringify(evt.arguments || {})));
    const row = el('div', 'confirm-actions');
    const okBtn = el('button', 'small-btn confirm-ok', '确认');
    const cancelBtn = el('button', 'small-btn confirm-cancel', '取消');
    row.appendChild(okBtn);
    row.appendChild(cancelBtn);
    card.appendChild(row);

    const settle = async (approve) => {
      okBtn.disabled = true;
      cancelBtn.disabled = true;
      try {
        const resp = await api('api/chat/confirm', { method: 'POST', json: { token: evt.token, approve } });
        const data = await resp.json();
        card.remove();
        bubble.confirmBox = null;
        addBotNote(data.message || (approve ? '已确认。' : '已取消。'));
        if (data.ok && approve) await loadSummary();
      } catch (e) {
        okBtn.disabled = false;
        cancelBtn.disabled = false;
        let line = card.querySelector('.confirm-error');
        if (!line) {
          line = el('div', 'confirm-error');
          card.appendChild(line);
        }
        line.textContent = `操作失败：${e.message}`;
      }
    };
    cancelBtn.onclick = () => void settle(false);
    okBtn.onclick = () => void settle(true);
    scrollToBottom();
  }

  // -------------------------------------------------------------------- TTS

  let speaking = false;

  function updateTtsUI() {
    if (els.ttsStop) els.ttsStop.hidden = !speaking;
  }

  function stopSpeaking() {
    try {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch (_) { /* noop */ }
    speaking = false;
    updateTtsUI();
  }

  function speak(text) {
    if (!els.tts.checked || !('speechSynthesis' in window)) return;
    const clean = String(text).replace(/```[\s\S]*?```/g, '').replace(/[*#`>]/g, '').trim().slice(0, 600);
    if (!clean) return;
    stopSpeaking();
    try {
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = 'zh-CN';
      u.rate = 1.05;
      u.onstart = () => { speaking = true; updateTtsUI(); };
      u.onend = () => { speaking = false; updateTtsUI(); };
      u.onerror = () => { speaking = false; updateTtsUI(); };
      window.speechSynthesis.speak(u);
    } catch (_) { /* noop */ }
  }

  // ------------------------------------------------------------------- chat

  async function sendMessage(rawText) {
    if (!token || !currentUser) {
      openAuth('login', '登录或注册后即可开始对话。');
      return;
    }
    const text = (rawText ?? els.input.value).trim();
    if (!text || busy) return;
    stopSpeaking();
    busy = true;
    els.send.disabled = true;
    els.input.value = '';

    const userEl = addUserBubble(text);
    const bubble = addBotBubble();
    let replyText = '';
    let finished = false;

    const release = () => {
      busy = false;
      els.send.disabled = false;
    };

    const handleEvent = (evt) => {
      if (!evt || !evt.type) return;
      if (evt.type === 'tool') {
        setBubbleTool(bubble, evt);
      } else if (evt.type === 'confirm') {
        renderConfirm(bubble, evt);
      } else if (evt.type === 'citation') {
        setBubbleCitation(bubble, evt);
      } else if (evt.type === 'delta') {
        bubble.text.classList.remove('typing', 'rich');
        replyText += evt.text || '';
        bubble.text.textContent = replyText;
        scrollToBottom();
      } else if (evt.type === 'done') {
        finished = true;
        replyText = evt.reply || replyText || '（无回复）';
        renderBotReply(bubble, replyText);
        addBubbleActions(bubble, replyText);
        addFollowups(bubble);
        if (replyText) {
          const userEntry = { role: 'user', content: text };
          const botEntry = { role: 'assistant', content: replyText };
          userEl.__entry = userEntry;
          userEl.__serverId = evt.user_message_id ?? null;
          bubble.div.__entry = botEntry;
          bubble.div.__serverId = evt.assistant_message_id ?? null;
          history.push(userEntry, botEntry);
          if (history.length > 16) history.splice(0, history.length - 16);
          speak(replyText);
        }
        release();
        void loadSessions();
        void loadDashboard();
      } else if (evt.type === 'error') {
        finished = true;
        bubble.text.classList.remove('typing', 'rich');
        bubble.text.textContent = `出错了：${evt.message || '未知错误'}`;
        release();
      }
    };

    try {
      if (els.transport.value === 'ws') {
        await chatViaWebSocket(text, handleEvent);
      } else {
        await chatViaSse(text, handleEvent);
      }
      if (!finished) {
        bubble.text.classList.remove('typing', 'rich');
        bubble.text.textContent = replyText || '连接中断，请重试';
        release();
      }
      if (replyText) await loadSummary();
    } catch (err) {
      bubble.text.classList.remove('typing', 'rich');
      bubble.text.textContent = `请求失败：${err.message}`;
      release();
    }
  }

  function chatPayload(text) {
    return { message: text, history: history.slice(-8), session_id: sessionId };
  }

  async function chatViaSse(text, onEvent) {
    const resp = await api('api/chat/stream', { method: 'POST', json: chatPayload(text) });
    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const dataLine = chunk.split('\n').find((l) => l.startsWith('data:'));
        if (!dataLine) continue;
        try { onEvent(JSON.parse(dataLine.slice(5).trim())); } catch (_) { /* ignore */ }
      }
    }
  }

  function chatViaWebSocket(text, onEvent) {
    return new Promise((resolve, reject) => {
      try {
        const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${wsProto}//${location.host}${url('ws/chat')}?token=${encodeURIComponent(token)}`;
        if (ws) { try { ws.close(); } catch (_) {} }
        ws = new WebSocket(wsUrl);
        let settled = false;
        const finish = (err) => {
          if (settled) return;
          settled = true;
          try { ws && ws.close(); } catch (_) {}
          if (err) reject(err); else resolve();
        };
        const timer = setTimeout(() => finish(new Error('WebSocket 超时')), 90000);
        ws.onopen = () => ws.send(JSON.stringify(chatPayload(text)));
        ws.onmessage = (ev) => {
          let evt;
          try { evt = JSON.parse(ev.data); } catch (_) { return; }
          onEvent(evt);
          if (evt.type === 'done' || evt.type === 'error') {
            clearTimeout(timer);
            finish();
          }
        };
        ws.onerror = () => { clearTimeout(timer); finish(new Error('WebSocket 连接失败')); };
        ws.onclose = () => { clearTimeout(timer); finish(); };
      } catch (e) { reject(e); }
    });
  }

  // ----------------------------------------------------------------- vision

  async function handleImageFile(file) {
    if (busy) return;
    if (!file.type || !file.type.startsWith('image/')) {
      addUserBubble(`上传了文件：${file.name}`);
      addBotNote('只能识别图片文件（jpg / png / webp 等），请重新选择。');
      return;
    }
    if (file.size > IMAGE_MAX_MB * 1024 * 1024) {
      addUserBubble(`上传了图片：${file.name}`);
      addBotNote(`图片超过 ${IMAGE_MAX_MB}MB 限制，请压缩后再上传。`);
      return;
    }
    const previewUrl = URL.createObjectURL(file);
    addUserBubble(`识别这张食物图片：${file.name}`, previewUrl);
    const bubble = addBotBubble();
    bubble.text.textContent = '正在识别图片中的食物…';
    busy = true;
    try {
      const form = new FormData();
      form.append('file', file);
      const resp = await api('api/vision/food?save=false', { method: 'POST', body: form });
      const data = await resp.json();
      renderFoodCard(bubble, data);
    } catch (e) {
      bubble.text.classList.remove('typing');
      bubble.text.textContent = `图片识别失败：${e.message}`;
    } finally {
      busy = false;
      URL.revokeObjectURL(previewUrl);
    }
  }

  function inputField(labelText, inputEl) {
    const wrap = el('label', 'field');
    wrap.appendChild(el('span', 'field-label', labelText));
    wrap.appendChild(inputEl);
    return wrap;
  }

  function renderFoodCard(bubble, data) {
    bubble.text.classList.remove('typing');
    bubble.text.innerHTML = '';
    const card = el('div', 'media-card');
    card.appendChild(el('h3', '', `食物识别 · ${data.dish || '未识别'}`));

    if (!(data.kcal > 0)) {
      card.appendChild(el('p', 'estimate-note', '未能从这张图片识别出食物，没有可保存的估算。可以换一张更清晰的图片，或直接打字告诉我吃了什么。'));
      if (data.advice) card.appendChild(el('p', '', `说明：${data.advice}`));
      bubble.text.appendChild(card);
      return;
    }

    const confidence = Math.round((data.confidence || 0) * 100);
    card.appendChild(el('p', 'estimate-note', `AI 估算，仅供参考（置信度 ${confidence}%）；不是营养检测结果，可修改后再保存。`));

    const grid = el('div', 'form-grid');
    const nameInput = el('input'); nameInput.type = 'text'; nameInput.maxLength = 120; nameInput.value = data.dish || '';
    const kcalInput = el('input'); kcalInput.type = 'number'; kcalInput.min = '0'; kcalInput.max = '5000'; kcalInput.step = '1'; kcalInput.value = Math.round(data.kcal);
    const proteinInput = el('input'); proteinInput.type = 'number'; proteinInput.min = '0'; proteinInput.step = '0.1'; proteinInput.value = Math.round(data.protein_g || 0);
    const carbsInput = el('input'); carbsInput.type = 'number'; carbsInput.min = '0'; carbsInput.step = '0.1'; carbsInput.value = Math.round(data.carbs_g || 0);
    const fatInput = el('input'); fatInput.type = 'number'; fatInput.min = '0'; fatInput.step = '0.1'; fatInput.value = Math.round(data.fat_g || 0);
    const mealSelect = el('select');
    ['lunch', 'breakfast', 'dinner', 'snack', 'meal'].forEach((value) => {
      const opt = el('option', '', MEAL_LABELS[value]);
      opt.value = value;
      mealSelect.appendChild(opt);
    });

    grid.appendChild(inputField('食物名称', nameInput));
    grid.appendChild(inputField('热量（千卡）', kcalInput));
    grid.appendChild(inputField('蛋白质（g）', proteinInput));
    grid.appendChild(inputField('碳水（g）', carbsInput));
    grid.appendChild(inputField('脂肪（g）', fatInput));
    grid.appendChild(inputField('餐次', mealSelect));
    card.appendChild(grid);
    if (data.advice) card.appendChild(el('p', '', `建议：${data.advice}`));

    const actions = el('div', 'confirm-actions');
    const saveBtn = el('button', 'small-btn confirm-ok', '确认并记录');
    const discardBtn = el('button', 'small-btn confirm-cancel', '不记录');
    actions.appendChild(saveBtn);
    actions.appendChild(discardBtn);
    card.appendChild(actions);
    const errorLine = el('div', 'confirm-error');
    card.appendChild(errorLine);

    discardBtn.onclick = () => {
      actions.remove();
      card.appendChild(el('p', 'estimate-note', '已放弃本次识别结果，未写入记录。'));
    };
    saveBtn.onclick = async () => {
      errorLine.textContent = '';
      const payload = {
        food_name: nameInput.value.trim(),
        kcal: Number(kcalInput.value),
        protein_g: Number(proteinInput.value || 0),
        carbs_g: Number(carbsInput.value || 0),
        fat_g: Number(fatInput.value || 0),
        meal_type: mealSelect.value,
        source: 'vision',
      };
      if (!payload.food_name) { errorLine.textContent = '请填写食物名称。'; return; }
      if (!Number.isFinite(payload.kcal) || payload.kcal < 0 || payload.kcal > 5000) { errorLine.textContent = '热量需在 0–5000 千卡之间。'; return; }
      saveBtn.disabled = true;
      try {
        await api('api/logs/meals', { method: 'POST', json: payload });
        actions.remove();
        card.appendChild(el('p', 'estimate-note', '已按你确认的数值记入今日饮食（来源：图片估算）。'));
        await loadSummary();
      } catch (e) {
        saveBtn.disabled = false;
        errorLine.textContent = `保存失败：${e.message}`;
      }
    };
    bubble.text.appendChild(card);
    scrollToBottom();
  }

  function loadVideo(url) {
    return new Promise((resolve, reject) => {
      const video = document.createElement('video');
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;
      video.src = url;
      video.onloadedmetadata = () => resolve(video);
      video.onerror = () => reject(new Error('无法读取视频文件，请换一个 mp4 / webm 文件'));
    });
  }

  async function extractVideoFrames(file, count = VIDEO_FRAME_COUNT) {
    const objectUrl = URL.createObjectURL(file);
    try {
      const video = await loadVideo(objectUrl);
      const duration = video.duration;
      if (!Number.isFinite(duration) || duration <= 0) throw new Error('无法读取视频时长');
      if (duration > VIDEO_MAX_SECONDS) {
        throw new Error(`视频约 ${Math.round(duration)} 秒，超过 ${VIDEO_MAX_SECONDS} 秒限制，请裁剪后再试`);
      }
      if (!video.videoWidth || !video.videoHeight) throw new Error('无法读取视频画面');
      const positions = [0.05, 0.35, 0.65, 0.95];
      const frames = [];
      for (let i = 0; i < count; i += 1) {
        const ratio = positions[i] !== undefined ? positions[i] : 0.05 + (0.9 * i) / Math.max(1, count - 1);
        const t = Math.max(0, Math.min(duration - 0.05, duration * ratio));
        await new Promise((resolve) => {
          const onSeeked = () => { video.removeEventListener('seeked', onSeeked); resolve(); };
          video.addEventListener('seeked', onSeeked);
          video.currentTime = t;
        });
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 720 / Math.max(1, video.videoWidth));
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        frames.push({ mime: 'image/jpeg', data: canvas.toDataURL('image/jpeg', 0.8).split(',')[1] });
      }
      return frames;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  async function handleVideoFile(file) {
    if (busy) return;
    const looksVideo = (file.type && file.type.startsWith('video/')) || /\.(mp4|webm|mov|m4v|mkv)$/i.test(file.name || '');
    if (!looksVideo) {
      addUserBubble(`上传了文件：${file.name}`);
      addBotNote('只支持视频文件（mp4 / webm / mov），请重新选择。');
      return;
    }
    if (file.size > VIDEO_MAX_MB * 1024 * 1024) {
      addUserBubble(`上传了视频：${file.name}`);
      addBotNote(`视频超过 ${VIDEO_MAX_MB}MB 限制，请裁剪到 1 分钟以内再试。`);
      return;
    }
    addUserBubble(`分析这段视频：${file.name}`);
    const bubble = addBotBubble();
    bubble.text.textContent = '正在校验视频并抽取关键帧…';
    busy = true;
    try {
      const frames = await extractVideoFrames(file, VIDEO_FRAME_COUNT);
      bubble.text.textContent = `已抽取 ${frames.length} 帧，正在分析动作…`;
      const resp = await api('api/vision/video', { method: 'POST', json: { frames, question: '' } });
      const data = await resp.json();
      renderVideoCard(bubble, data, frames.length);
    } catch (e) {
      bubble.text.classList.remove('typing');
      bubble.text.textContent = `视频分析失败：${e.message}`;
    } finally {
      busy = false;
    }
  }

  function renderVideoCard(bubble, data, frameCount) {
    bubble.text.classList.remove('typing');
    bubble.text.innerHTML = '';
    const card = el('div', 'media-card');
    card.appendChild(el('h3', '', `视频关键帧分析（${frameCount} 帧）`));
    const activity = data.activity || {};
    const name = activity.name || '无法确认';
    const confidence = Math.round((data.confidence || 0) * 100);
    const known = name !== '无法确认' && confidence >= 30;
    const badge = el('div', `activity-badge ${known ? '' : 'activity-unknown'}`,
      known ? `识别：${name}${confidence ? `（置信度 ${confidence}%）` : ''}` : '无法从画面确认具体动作');
    card.appendChild(badge);
    if (data.summary) card.appendChild(el('p', '', data.summary));
    if (Array.isArray(data.issues) && data.issues.length) {
      card.appendChild(el('div', 'list-title', '观察到的问题'));
      const ul = el('ul', 'analysis-list');
      data.issues.forEach((item) => ul.appendChild(el('li', '', item)));
      card.appendChild(ul);
    }
    if (Array.isArray(data.suggestions) && data.suggestions.length) {
      card.appendChild(el('div', 'list-title', '建议'));
      const ul = el('ul', 'analysis-list');
      data.suggestions.forEach((item) => ul.appendChild(el('li', '', item)));
      card.appendChild(ul);
    }
    if (data.disclaimer) card.appendChild(el('p', 'estimate-note', data.disclaimer));

    if (known && activity.is_exercise) {
      const actions = el('div', 'confirm-actions');
      const recordBtn = el('button', 'small-btn confirm-ok', '记为运动');
      actions.appendChild(recordBtn);
      card.appendChild(actions);
      const form = el('div', 'form-grid video-exercise-form');
      const durInput = el('input'); durInput.type = 'number'; durInput.min = '1'; durInput.max = '600'; durInput.value = '20';
      const intensitySelect = el('select');
      [['low', '低强度'], ['moderate', '中等强度'], ['high', '高强度']].forEach(([value, label]) => {
        const opt = el('option', '', label); opt.value = value; intensitySelect.appendChild(opt);
      });
      form.appendChild(inputField('分钟', durInput));
      form.appendChild(inputField('强度', intensitySelect));
      form.hidden = true;
      card.appendChild(form);
      const noteLine = el('div', 'confirm-error');
      card.appendChild(noteLine);
      recordBtn.onclick = () => { form.hidden = !form.hidden; recordBtn.textContent = form.hidden ? '记为运动' : '取消记录'; };
      const saveBtn = el('button', 'small-btn confirm-ok', '保存运动记录');
      saveBtn.onclick = async () => {
        noteLine.textContent = '';
        const minutes = Number(durInput.value);
        if (!Number.isFinite(minutes) || minutes < 1 || minutes > 600) { noteLine.textContent = '时长需在 1–600 分钟之间。'; return; }
        saveBtn.disabled = true;
        try {
          await api('api/logs/exercises', {
            method: 'POST',
            json: { activity: name, duration_min: Math.round(minutes), intensity: intensitySelect.value, note: '视频关键帧分析' },
          });
          form.remove();
          actions.remove();
          card.appendChild(el('p', 'estimate-note', '已记为运动（消耗按公式估算）。'));
          await loadSummary();
        } catch (e) {
          saveBtn.disabled = false;
          noteLine.textContent = `保存失败：${e.message}`;
        }
      };
      form.appendChild(saveBtn);
    }
    bubble.text.appendChild(card);
    scrollToBottom();
  }

  // ------------------------------------------------------------- side panel

  async function loadSummary() {
    try {
      const resp = await api('api/summary/today');
      const s = await resp.json();
      $('sum-kcal').textContent = Math.round(s.kcal || 0);
      $('sum-protein').textContent = Math.round(s.protein_g || 0);
      $('sum-meals').textContent = s.meals || 0;
      $('sum-weight').textContent = s.latest_weight_kg != null ? s.latest_weight_kg : '–';
      $('nightly-text').textContent = s.nightly_text || '今晚 21:00 会自动生成小结。';

      try {
        const stepsData = await (await api('api/steps')).json();
        const stepNode = $('sum-steps');
        if (stepNode) stepNode.textContent = (stepsData.steps || 0).toLocaleString();
      } catch (_) {
        const stepNode = $('sum-steps');
        if (stepNode) stepNode.textContent = '–';
      }

      const exNode = $('sum-exercise');
      if (exNode) {
        try {
          const rows = (await (await api('api/logs/exercises')).json()) || [];
          const todayKey = new Date().toLocaleDateString('sv-SE');
          const todaysEx = rows.filter((x) => String(x.started_at || x.created_at || '').slice(0, 10) === todayKey);
          const minutes = todaysEx.reduce((sum, x) => sum + (Number(x.duration_min) || 0), 0);
          const burned = todaysEx.reduce((sum, x) => sum + (Number(x.kcal_burned) || 0), 0);
          exNode.textContent = todaysEx.length
            ? `今日运动：${todaysEx.length} 项 · ${minutes} 分钟 · 约 ${Math.round(burned)} 千卡`
            : '今日运动：暂无记录';
        } catch (_) {
          exNode.textContent = '今日运动：–';
        }
      }

      const todayKey = new Date().toLocaleDateString('sv-SE');
      const mealsResp = await api(`api/logs/meals?day=${todayKey}`);
      const meals = await mealsResp.json();
      const list = $('meal-list');
      list.innerHTML = '';
      const todays = meals.slice(0, 8);
      if (!todays.length) {
        list.appendChild(el('li', 'empty', '今天还没有饮食记录，点右上角「+ 添加」'));
      } else {
        todays.forEach((m) => {
          const li = el('li', 'meal-item');
          const main = el('div', 'meal-main');
          main.appendChild(el('span', 'meal-name', m.food_name));
          const meta = [MEAL_LABELS[m.meal_type] || m.meal_type || '餐', `${Math.round(m.kcal)} kcal`];
          if (m.protein_g) meta.push(`蛋白 ${Math.round(m.protein_g)} g`);
          main.appendChild(el('span', 'meal-sub', meta.join(' · ')));
          li.appendChild(main);

          const del = el('button', 'meal-del');
          del.type = 'button';
          del.title = '删除这条记录';
          del.setAttribute('aria-label', '删除这条记录');
          del.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
          del.onclick = () => void deleteMeal(m.id, del);
          li.appendChild(del);
          list.appendChild(li);
        });
      }
      void loadDashboard();
    } catch (e) {
      $('nightly-text').textContent = `加载失败：${e.message}`;
    }
  }

  async function deleteMeal(id, btn) {
    if (!id || !token) return;
    if (btn) btn.disabled = true;
    try {
      await api(`api/logs/meals/${id}`, { method: 'DELETE' });
      await loadSummary();
      els.hint.textContent = '已删除这条饮食记录。';
    } catch (e) {
      if (btn) btn.disabled = false;
      els.hint.textContent = `删除失败：${e.message}`;
    }
  }

  async function loadReports() {
    const list = $('report-list');
    const detail = $('report-detail');
    if (!list) return;
    try {
      const resp = await api('api/reports/daily?days=7');
      const rows = await resp.json();
      list.innerHTML = '';
      detail.hidden = true;
      detail.textContent = '';
      if (!rows.length) {
        list.appendChild(el('li', 'empty', '还没有历史报告，点「生成今日」'));
        return;
      }
      rows.forEach((row) => {
        const li = el('li', 'report-item');
        li.appendChild(el('span', 'report-day', row.day));
        li.appendChild(el('span', 'report-kcal', `${Math.round(row.kcal || 0)} kcal${row.missing && row.missing.length ? ' · 缺数据' : ''}`));
        li.onclick = () => {
          detail.hidden = false;
          detail.textContent = row.text || '（无内容）';
        };
        list.appendChild(li);
      });
    } catch (e) {
      list.innerHTML = '';
      list.appendChild(el('li', 'empty', `加载失败：${e.message}`));
    }
  }

  async function generateTodayReport() {
    const todayKey = new Date().toLocaleDateString('sv-SE');
    try {
      const resp = await api(`api/reports/daily/${todayKey}`, { method: 'PUT' });
      const data = await resp.json();
      $('nightly-text').textContent = data.text || '';
      await loadReports();
      const detail = $('report-detail');
      detail.hidden = false;
      detail.textContent = data.text || '';
      await loadSummary();
    } catch (e) {
      $('nightly-text').textContent = `生成失败：${e.message}`;
    }
  }

  // ------------------------------------------------------------------ voice

  let recognizer = null;
  const voice = { mode: 'idle', finalText: '', error: '' };

  const VOICE_ERRORS = {
    'not-allowed': '麦克风权限被拒绝，请在浏览器地址栏允许麦克风后重试。',
    'service-not-allowed': '浏览器禁止使用语音服务，请检查权限或改用文字输入。',
    'no-speech': '没有听到声音，请靠近麦克风再试一次。',
    'audio-capture': '未检测到麦克风设备，请检查麦克风连接。',
    network: '语音识别服务网络异常，请稍后重试或改用文字输入。',
    aborted: '已取消语音识别。',
  };

  function setMicUI() {
    const active = voice.mode === 'listening' || voice.mode === 'starting';
    els.mic.classList.toggle('recording', active);
    els.mic.innerHTML = `<svg class="ico" aria-hidden="true"><use href="#i-${active ? 'stop' : 'mic'}" /></svg>`;
    els.mic.title = active ? '点击停止录音' : '语音输入';
    els.mic.disabled = busy && active;
  }

  function setupSpeechRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      els.mic.title = '当前浏览器不支持语音识别';
      return;
    }
    recognizer = new SR();
    recognizer.lang = 'zh-CN';
    recognizer.interimResults = true;
    recognizer.continuous = false;

    recognizer.onstart = () => {
      voice.mode = 'listening';
      voice.finalText = '';
      voice.error = '';
      setMicUI();
      els.hint.textContent = '正在聆听…说完会自动结束，再次点击麦克风按钮可提前停止。';
    };
    recognizer.onresult = (event) => {
      let finalText = '';
      let interim = '';
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (result.isFinal) finalText += result[0].transcript;
        else interim += result[0].transcript;
      }
      voice.finalText = finalText;
      els.input.value = `${finalText}${interim}`.trim();
    };
    recognizer.onerror = (event) => {
      const code = (event && event.error) || 'unknown';
      voice.error = VOICE_ERRORS[code] || `语音识别出错（${code}），请重试或改用文字输入。`;
      els.hint.textContent = voice.error;
    };
    recognizer.onend = () => {
      const wasActive = voice.mode === 'listening' || voice.mode === 'starting';
      voice.mode = 'idle';
      setMicUI();
      if (!wasActive) return;
      if (voice.error) return; // keep whatever was recognised in the input for manual edit
      const text = (voice.finalText || els.input.value || '').trim();
      if (!text) {
        els.hint.textContent = '没有识别到内容，请再试一次或直接打字。';
        return;
      }
      if (els.voiceAuto && els.voiceAuto.checked) {
        if (busy) {
          els.hint.textContent = '上一条还在处理中，识别结果已填入输入框，请稍后手动发送。';
          return;
        }
        els.hint.textContent = '识别完成，已自动发送。';
        void sendMessage(text);
      } else {
        els.hint.textContent = '识别完成，可修改后点击「发送」。';
      }
    };
  }

  function toggleMic() {
    if (!recognizer) {
      els.hint.textContent = '当前浏览器不支持 Web Speech 语音识别，请使用 Chrome / Edge（HTTPS 或 localhost）。';
      return;
    }
    if (voice.mode === 'listening' || voice.mode === 'starting') {
      try { recognizer.stop(); } catch (_) { /* noop */ }
      return;
    }
    stopSpeaking();
    voice.error = '';
    try {
      voice.mode = 'starting';
      setMicUI();
      recognizer.start();
    } catch (e) {
      voice.mode = 'idle';
      setMicUI();
      els.hint.textContent = '无法开始录音：请确认麦克风权限后重试。';
    }
  }

  // ----------------------------------------------------------- rich helpers

  function escHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function formatRich(text) {
    return escHtml(text).split('\n').map((line) => {
      let out = line;
      if (/^#{1,3}\s+/.test(out)) out = `<strong>${out.replace(/^#{1,3}\s+/, '')}</strong>`;
      else if (/^\s*[-*•]\s+/.test(out)) out = `<span class="md-li">• ${out.replace(/^\s*[-*•]\s+/, '')}</span>`;
      return out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
    }).join('<br>');
  }

  function renderBotReply(bubble, text) {
    bubble.text.classList.remove('typing');
    bubble.text.classList.add('rich');
    bubble.text.innerHTML = formatRich(text || '（无回复）');
  }

  function addBubbleActions(bubble, rawText) {
    if (!bubble || !bubble.meta || !rawText) return;
    const copy = el('button', 'meta-btn', '复制');
    copy.type = 'button';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(rawText);
        copy.textContent = '已复制';
        setTimeout(() => { copy.textContent = '复制'; }, 1200);
      } catch (_) {
        copy.textContent = '复制失败';
      }
    };
    const again = el('button', 'meta-btn', '再次朗读');
    again.type = 'button';
    again.onclick = () => speak(rawText);
    bubble.meta.appendChild(copy);
    bubble.meta.appendChild(again);
  }

  function addFollowups(bubble) {
    const old = bubble.div.querySelector('.followups');
    if (old) old.remove();
    const wrap = el('div', 'followups');
    ['帮我分析今天的热量', '推荐一顿清淡的高蛋白晚餐', '我最近 30 天体重趋势怎么样'].forEach((q) => {
      const btn = el('button', 'chip followup-chip', q);
      btn.type = 'button';
      btn.onclick = () => { if (!busy && token) void sendMessage(q); };
      wrap.appendChild(btn);
    });
    bubble.div.appendChild(wrap);
  }

  // ------------------------------------------------- message delete (web)
  let msgMenu = null;
  let msgMenuTarget = null;
  let touchTimer = 0;
  let touchStart = null;

  function hideMsgMenu() {
    if (msgMenu) msgMenu.hidden = true;
    msgMenuTarget = null;
  }

  function ensureMsgMenu() {
    if (msgMenu) return msgMenu;
    msgMenu = el('div', 'ctx-menu');
    msgMenu.id = 'msg-menu';
    msgMenu.hidden = true;
    const del = el('button', 'ctx-item', '删除这条对话');
    del.type = 'button';
    del.onclick = (e) => {
      e.stopPropagation();
      const target = msgMenuTarget;
      hideMsgMenu();
      if (target) void deleteBubble(target);
    };
    msgMenu.appendChild(del);
    document.body.appendChild(msgMenu);
    document.addEventListener('pointerdown', (e) => {
      if (msgMenu && !msgMenu.hidden && !msgMenu.contains(e.target)) hideMsgMenu();
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hideMsgMenu();
    });
    window.addEventListener('resize', hideMsgMenu);
    document.addEventListener('scroll', hideMsgMenu, true);
    return msgMenu;
  }

  function openMsgMenu(target, x, y) {
    const menu = ensureMsgMenu();
    msgMenuTarget = target;
    menu.hidden = false;
    const pad = 8;
    const w = menu.offsetWidth || 150;
    const h = menu.offsetHeight || 40;
    menu.style.left = `${Math.max(pad, Math.min(x, window.innerWidth - w - pad))}px`;
    menu.style.top = `${Math.max(pad, Math.min(y, window.innerHeight - h - pad))}px`;
  }

  async function deleteBubble(target) {
    const entry = target.__entry || null;
    const serverId = target.__serverId || null;
    const preview = ((entry && entry.content) || target.textContent || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
    const question = `删除这条对话？\n\n${preview}${preview.length >= 60 ? '…' : ''}\n\n删除后无法恢复。`;
    if (!window.confirm(question)) return;
    if (serverId) {
      try {
        await api(`api/chat/message/${encodeURIComponent(String(serverId))}`, { method: 'DELETE' });
      } catch (err) {
        const msg = err && err.message ? String(err.message) : '';
        const gone = msg.includes('404') || msg.includes('不存在');
        if (!gone) {
          els.hint.textContent = `删除失败：${msg || '请稍后重试'}`;
          return;
        }
      }
    }
    target.remove();
    if (entry) {
      const idx = history.indexOf(entry);
      if (idx >= 0) history.splice(idx, 1);
    }
    els.hint.textContent = '已删除这条对话。';
    void loadSessions();
  }

  function setupMessageDelete() {
    els.messages.addEventListener('contextmenu', (e) => {
      const target = e.target && e.target.closest ? e.target.closest('.msg') : null;
      if (!target || !els.messages.contains(target)) return;
      if (target.classList.contains('greeting')) return;
      e.preventDefault();
      openMsgMenu(target, e.clientX, e.clientY);
    });
    els.messages.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      const target = e.target && e.target.closest ? e.target.closest('.msg') : null;
      if (!target || target.classList.contains('greeting')) return;
      touchStart = { x: e.clientX, y: e.clientY, target };
      clearTimeout(touchTimer);
      touchTimer = window.setTimeout(() => {
        touchTimer = 0;
        openMsgMenu(target, touchStart.x, touchStart.y);
      }, 550);
    });
    els.messages.addEventListener('pointermove', (e) => {
      if (!touchTimer || !touchStart) return;
      if (Math.abs(e.clientX - touchStart.x) > 10 || Math.abs(e.clientY - touchStart.y) > 10) {
        clearTimeout(touchTimer);
        touchTimer = 0;
      }
    });
    ['pointerup', 'pointercancel'].forEach((type) => {
      els.messages.addEventListener(type, () => {
        if (touchTimer) {
          clearTimeout(touchTimer);
          touchTimer = 0;
        }
      });
    });
  }

  // -------------------------------------------------------------- dashboard

  const GOAL_LABEL = { lose: '减脂', maintain: '保持', gain: '增重' };

  function renderDashboard(data) {
    const today = data.today || {};
    const targets = data.targets;
    const wg = data.weight_goal;
    const energy = $('dash-energy');
    const rows = $('dash-rows');
    const sub = $('dash-goal-sub');
    if (sub) sub.textContent = wg && GOAL_LABEL[wg.goal_type] ? `目标：${GOAL_LABEL[wg.goal_type]}` : '目标未设置';
    if (!targets) {
      if (energy) energy.innerHTML = '<p class="dash-empty">完善「档案与目标」（性别、年龄、身高）后，这里会显示你的每日热量与蛋白质目标。</p>';
      if (rows) rows.innerHTML = '';
    } else {
      const eaten = Math.round(Number(today.kcal) || 0);
      const intake = targets.intake_kcal;
      const pct = Math.max(0, Math.min(100, intake > 0 ? Math.round((eaten / intake) * 100) : 0));
      const over = eaten > intake;
      if (energy) {
        energy.innerHTML = `
          <div class="energy-big"><strong>${eaten}</strong><span>/ ${intake} 千卡 · ${pct}%</span></div>
          <div class="progress-track"><div class="progress-fill ${over ? 'over' : ''}" style="width:${pct}%"></div></div>
          <p class="dash-note">${over ? `已超出约 ${eaten - intake} 千卡` : `还可摄入约 ${intake - eaten} 千卡`} · BMR ${targets.bmr_kcal} · TDEE ${targets.tdee_kcal}</p>`;
      }
      const protein = Math.round(Number(today.protein_g) || 0);
      const ppct = Math.min(100, Math.round((protein / Math.max(1, targets.protein_g)) * 100));
      const steps = Math.round(Number(today.steps) || 0);
      const spct = Math.min(100, Math.round((steps / 8000) * 100));
      let wHtml = '';
      if (wg) {
        const cur = wg.latest_weight_kg == null ? '–' : `${wg.latest_weight_kg}`;
        const extra = wg.progress_pct == null ? `目标 ${wg.target_weight_kg} kg` : `已完成 ${wg.progress_pct}%`;
        wHtml = `<div><div class="dash-row-head"><span>体重目标</span><b>${cur} / ${wg.target_weight_kg} kg</b></div><div class="mini-track"><div class="mini-fill weight" style="width:${wg.progress_pct ?? 0}%"></div></div><div class="dash-note" style="margin-top:3px">${extra}</div></div>`;
      }
      if (rows) {
        rows.innerHTML = `
          <div><div class="dash-row-head"><span>蛋白质</span><b>${protein} / ${targets.protein_g} g</b></div><div class="mini-track"><div class="mini-fill protein" style="width:${ppct}%"></div></div></div>
          <div><div class="dash-row-head"><span>今日步数（手机同步）</span><b>${steps.toLocaleString()} 步</b></div><div class="mini-track"><div class="mini-fill" style="width:${spct}%"></div></div></div>
          ${wHtml}`;
      }
    }
    renderWeightChart((data.series && data.series.weight) || []);
    renderKcalChart((data.series && data.series.days) || [], targets ? targets.intake_kcal : null);
  }

  function renderWeightChart(points) {
    const box = $('weight-chart');
    if (!box) return;
    if (!points.length) {
      box.innerHTML = '<p class="dash-empty">还没有体重记录。点右侧「记录体重」或在聊天里说「体重 70.5kg」。</p>';
      return;
    }
    const w = 360, h = 168, pl = 36, pr = 14, pt = 16, pb = 24;
    const kgs = points.map((p) => Number(p.kg)).filter((n) => Number.isFinite(n));
    let min = Math.min(...kgs), max = Math.max(...kgs);
    if (max - min < 1) { max += 0.5; min -= 0.5; }
    const padV = (max - min) * 0.12;
    max += padV; min -= padV;
    const x = (i) => (points.length === 1 ? pl + (w - pl - pr) / 2 : pl + (i * (w - pl - pr)) / (points.length - 1));
    const y = (kg) => pt + ((max - kg) * (h - pt - pb)) / (max - min);
    const coords = points.map((p, i) => [x(i), y(Number(p.kg))]);
    const line = coords.map(([cx, cy], i) => `${i ? 'L' : 'M'}${cx.toFixed(1)} ${cy.toFixed(1)}`).join(' ');
    const area = `${line} L${coords[coords.length - 1][0].toFixed(1)} ${h - pb} L${coords[0][0].toFixed(1)} ${h - pb} Z`;
    let grid = '';
    for (let g = 0; g < 4; g += 1) {
      const gy = pt + ((h - pt - pb) * g) / 3;
      const val = max - ((max - min) * g) / 3;
      grid += `<line class="chart-grid" x1="${pl}" y1="${gy.toFixed(1)}" x2="${w - pr}" y2="${gy.toFixed(1)}"/><text class="chart-axis" x="${pl - 5}" y="${(gy + 3).toFixed(1)}" text-anchor="end">${val.toFixed(1)}</text>`;
    }
    const dots = coords.map(([cx, cy], i) => `<circle class="chart-dot" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3"><title>${escHtml(points[i].day)} · ${escHtml(points[i].kg)} kg</title></circle>`);
    const last = coords[coords.length - 1];
    const firstDay = String(points[0].day || '').slice(5);
    const lastDay = String(points[points.length - 1].day || '').slice(5);
    box.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="体重趋势">
      ${grid}
      <path class="chart-area" d="${area}"/>
      <path class="chart-line" d="${line}"/>
      ${dots.join('')}
      <text class="chart-label" x="${Math.min(w - 30, last[0]).toFixed(1)}" y="${Math.max(11, last[1] - 8).toFixed(1)}" text-anchor="middle">${escHtml(points[points.length - 1].kg)}</text>
      <text class="chart-axis" x="${pl}" y="${h - 7}">${escHtml(firstDay)}</text>
      <text class="chart-axis" x="${w - pr}" y="${h - 7}" text-anchor="end">${escHtml(lastDay)}</text>
    </svg>`;
  }

  function renderKcalChart(days, target) {
    const box = $('kcal-chart');
    const sub = $('dash-kcal-sub');
    if (!box) return;
    if (sub) sub.textContent = target ? `虚线：目标 ${target} 千卡` : '近 7 天';
    const w = 360, h = 168, pl = 30, pr = 10, pt = 18, pb = 24;
    const maxVal = Math.max(100, target || 0, ...days.map((d) => Number(d.kcal) || 0));
    const innerW = w - pl - pr, innerH = h - pt - pb;
    const step = innerW / 7;
    const bw = step * 0.56;
    let bars = '';
    days.forEach((d, i) => {
      const val = Number(d.kcal) || 0;
      const bh = Math.max(val > 0 ? 3 : 0, (val / maxVal) * innerH);
      const bx = pl + i * step + (step - bw) / 2;
      const by = pt + innerH - bh;
      const over = target && val > target;
      bars += `<rect class="bar-rect ${over ? 'over' : ''} ${val <= 0 ? 'bar-empty' : ''}" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="4"><title>${escHtml(d.day)} · ${val} 千卡${d.steps ? ` · ${d.steps} 步` : ''}</title></rect>`;
      bars += `<text class="bar-value" x="${(bx + bw / 2).toFixed(1)}" y="${Math.max(10, by - 4).toFixed(1)}">${val > 0 ? Math.round(val) : ''}</text>`;
      bars += `<text class="bar-label" x="${(bx + bw / 2).toFixed(1)}" y="${h - 8}">${escHtml(String(d.label || d.day || '').slice(0, 5))}</text>`;
    });
    const ty = target ? pt + innerH - (Math.min(target, maxVal) / maxVal) * innerH : 0;
    const targetLine = target ? `<line class="target-line" x1="${pl}" y1="${ty.toFixed(1)}" x2="${w - pr}" y2="${ty.toFixed(1)}"/>` : '';
    const baseline = `<line class="chart-grid" x1="${pl}" y1="${pt + innerH}" x2="${w - pr}" y2="${pt + innerH}"/>`;
    box.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="近 7 日热量">${baseline}${bars}${targetLine}</svg>`;
  }

  async function loadDashboard() {
    if (!token) return;
    try {
      const resp = await api('api/dashboard');
      renderDashboard(await resp.json());
    } catch (e) {
      const box = $('dash-energy');
      if (box) box.innerHTML = `<p class="dash-empty">看板加载失败：${escHtml(e.message)}</p>`;
    }
  }

  // ---------------------------------------------------------------- sessions

  async function loadSessions() {
    const list = $('session-list');
    if (!list) return;
    if (!token) {
      list.innerHTML = '<li class="empty">登录后查看会话</li>';
      return;
    }
    try {
      const data = await (await api('api/chat/sessions')).json();
      const rows = data.sessions || [];
      list.innerHTML = '';
      if (!rows.length) {
        list.appendChild(el('li', 'empty', '还没有会话，在下方开始聊天吧'));
        return;
      }
      rows.forEach((s) => {
        const li = el('li', 'session-item' + (s.session_id === sessionId ? ' active' : ''));
        const main = el('div', 'session-main');
        main.appendChild(el('span', 'session-preview', s.preview || '（空会话）'));
        main.appendChild(el('span', 'session-sub', `${s.count} 条 · ${s.session_id === sessionId ? '当前会话' : '点击切换'}`));
        main.onclick = () => void switchSession(s.session_id);
        const del = el('button', 'meal-del');
        del.type = 'button';
        del.title = '删除这个会话';
        del.setAttribute('aria-label', '删除这个会话');
        del.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
        del.onclick = (e) => { e.stopPropagation(); void deleteSession(s.session_id); };
        li.appendChild(main);
        li.appendChild(del);
        list.appendChild(li);
      });
    } catch (e) {
      list.innerHTML = `<li class="empty">会话加载失败：${escHtml(e.message)}</li>`;
    }
  }

  async function switchSession(id) {
    if (!id || id === sessionId || busy) return;
    stopSpeaking();
    sessionId = id;
    try { localStorage.setItem('wm.agent.session.v1', sessionId); } catch (_) { /* ignore */ }
    history.length = 0;
    els.messages.innerHTML = '';
    await restoreHistory();
    els.hint.textContent = '已切换到历史会话。';
    await loadSessions();
  }

  async function deleteSession(id) {
    if (!id) return;
    try {
      await api(`api/chat/history?session_id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (id === sessionId) {
        await startNewSession();
      }
      await loadSessions();
    } catch (e) {
      els.hint.textContent = `删除会话失败：${e.message}`;
    }
  }

  // ---------------------------------------------------------- profile modal

  function openProfileModal() {
    if (!token) { openAuth('login', '请先登录后编辑档案与目标。'); return; }
    const modal = $('profile-modal');
    if (!modal) return;
    modal.hidden = false;
    $('profile-error').hidden = true;
    void (async () => {
      try {
        const data = await (await api('api/profile')).json();
        $('pf-sex').value = data.sex || '';
        $('pf-age').value = data.age ?? '';
        $('pf-height').value = data.height_cm ?? '';
        $('pf-activity').value = data.activity_level || 'light';
        $('pf-goal').value = data.goal_type || 'lose';
        $('pf-target').value = data.target_weight_kg ?? '';
        $('pf-rate').value = data.weekly_rate_kg ?? '';
      } catch (_) { /* keep blank */ }
      setTimeout(() => { try { $('pf-age').focus(); } catch (_) { /* ignore */ } }, 30);
    })();
  }

  function closeProfileModal() {
    const modal = $('profile-modal');
    if (modal) modal.hidden = true;
  }

  async function submitProfile() {
    const err = $('profile-error');
    const fail = (msg) => { err.textContent = msg; err.hidden = false; };
    err.hidden = true;
    const payload = {};
    const sex = $('pf-sex').value;
    if (sex) payload.sex = sex;
    const ageRaw = $('pf-age').value.trim();
    if (ageRaw !== '') {
      const n = Number(ageRaw);
      if (!Number.isFinite(n) || n < 10 || n > 120) return fail('年龄需在 10–120 之间。');
      payload.age = Math.round(n);
    }
    const heightRaw = $('pf-height').value.trim();
    if (heightRaw !== '') {
      const n = Number(heightRaw);
      if (!Number.isFinite(n) || n < 100 || n > 250) return fail('身高需在 100–250 cm 之间。');
      payload.height_cm = n;
    }
    const activity = $('pf-activity').value;
    if (activity) payload.activity_level = activity;
    const goal = $('pf-goal').value;
    if (goal) payload.goal_type = goal;
    const targetRaw = $('pf-target').value.trim();
    if (targetRaw !== '') {
      const n = Number(targetRaw);
      if (!Number.isFinite(n) || n < 20 || n > 400) return fail('目标体重需在 20–400 kg 之间。');
      payload.target_weight_kg = n;
    }
    const rateRaw = $('pf-rate').value.trim();
    if (rateRaw !== '') {
      const n = Number(rateRaw);
      if (!Number.isFinite(n) || n < 0 || n > 1.5) return fail('每周变化需在 0–1.5 kg 之间。');
      payload.weekly_rate_kg = n;
    }
    const btn = $('profile-submit');
    btn.disabled = true;
    try {
      await api('api/profile', { method: 'PUT', json: payload });
      closeProfileModal();
      els.hint.textContent = '档案与目标已保存，看板已更新，手机同步后也会生效。';
      await loadDashboard();
      void loadSummary();
    } catch (e) {
      fail(`保存失败：${e.message}`);
    } finally {
      btn.disabled = false;
    }
  }

  // --------------------------------------------------------- export & KB

  async function exportCsv() {
    if (!token) { openAuth('login', '请先登录后导出数据。'); return; }
    try {
      const resp = await api('api/export.csv');
      const blob = await resp.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = `weightmate-${new Date().toLocaleDateString('sv-SE')}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 2000);
      els.hint.textContent = '已导出 CSV（含饮食、体重、运动与每日步数）。';
    } catch (e) {
      els.hint.textContent = `导出失败：${e.message}`;
    }
  }

  async function searchKb() {
    if (!token) { openAuth('login', '请先登录后检索知识库。'); return; }
    const q = $('kb-q').value.trim();
    if (!q) return;
    const box = $('kb-results');
    box.innerHTML = '<p class="kb-empty">检索中…</p>';
    try {
      const resp = await api(`api/knowledge/search?q=${encodeURIComponent(q)}&k=4`);
      const data = await resp.json();
      const hits = data.hits || data.results || [];
      if (!hits.length) {
        box.innerHTML = '<p class="kb-empty">没有找到相关条目，换个说法试试。</p>';
        return;
      }
      box.innerHTML = hits.map((h) => `<article class="kb-hit">
          <div class="kb-hit-head"><strong>${escHtml(h.title || h.source || '知识条目')}</strong><span>${escHtml(h.source || '')} · 相关度 ${Number(h.score || 0).toFixed(2)}</span></div>
          <p>${escHtml(h.snippet || h.content || '')}</p>
        </article>`).join('');
    } catch (e) {
      box.innerHTML = `<p class="kb-empty">检索失败：${escHtml(e.message)}</p>`;
    }
  }

  // ------------------------------------------------------------ docs viewer

  function renderInlineMd(text) {
    let s = escHtml(text);
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return s;
  }

  function renderMarkdown(md) {
    const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    const listRe = /^\s*([-+*]|\d+\.)\s+(.*)$/;
    const splitRow = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    const specialStart = (ln) => /^\s*$/.test(ln) || /^#{1,6}\s+/.test(ln) || /^```/.test(ln) || /^\s*>/.test(ln) || listRe.test(ln) || /^\s*(-{3,}|\*{3,})\s*$/.test(ln);
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      if (/^```/.test(line)) {
        const buf = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++; }
        if (i < lines.length) i++;
        out.push(`<pre><code>${escHtml(buf.join('\n'))}</code></pre>`);
        continue;
      }
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) {
        const lvl = h[1].length;
        out.push(`<h${lvl}>${renderInlineMd(h[2])}</h${lvl}>`);
        i++;
        continue;
      }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
        const head = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(splitRow(lines[i])); i++; }
        const thead = head.map((c) => `<th>${renderInlineMd(c)}</th>`).join('');
        const tbody = rows.map((r) => `<tr>${head.map((_, k) => `<td>${renderInlineMd(r[k] || '')}</td>`).join('')}</tr>`).join('');
        out.push(`<div class="md-table-wrap"><table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></div>`);
        continue;
      }
      if (/^\s*>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
        out.push(`<blockquote><p>${buf.map(renderInlineMd).join('<br>')}</p></blockquote>`);
        continue;
      }
      if (listRe.test(line)) {
        const ordered = /^\s*\d+\./.test(line);
        const items = [];
        while (i < lines.length && listRe.test(lines[i])) { items.push(listRe.exec(lines[i])[2]); i++; }
        out.push(`<${ordered ? 'ol' : 'ul'}>${items.map((t) => `<li>${renderInlineMd(t)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
        continue;
      }
      const para = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !specialStart(lines[i])) { para.push(lines[i]); i++; }
      out.push(`<p>${para.map(renderInlineMd).join('<br>')}</p>`);
    }
    return out.join('\n');
  }

  let docsLoaded = false;

  async function loadDocs() {
    const box = $('docs-list');
    if (!box) return;
    try {
      const resp = await fetch(url('api/docs'));
      const data = await resp.json();
      const docs = data.docs || [];
      if (!docs.length) {
        box.innerHTML = '<p class="kb-empty">文档目录暂未配置，请稍后再试。</p>';
        return;
      }
      box.innerHTML = '';
      docs.forEach((d) => {
        const card = el('button', 'doc-card');
        card.type = 'button';
        const top = el('div', 'doc-card-top');
        top.appendChild(el('span', 'doc-card-tag', d.group || 'DOC'));
        top.appendChild(el('span', 'doc-card-meta', d.bytes ? `${Math.max(1, Math.round(d.bytes / 1024))} KB` : ''));
        card.appendChild(top);
        card.appendChild(el('h3', '', d.title || d.slug));
        card.appendChild(el('p', '', d.summary || ''));
        card.appendChild(el('span', 'doc-card-cta', '点击阅读 →'));
        card.onclick = () => void openDoc(d.slug);
        box.appendChild(card);
      });
      docsLoaded = true;
    } catch (e) {
      box.innerHTML = `<p class="kb-empty">文档加载失败：${escHtml(e.message)}</p>`;
    }
  }

  function closeDocModal() {
    const modal = $('docs-modal');
    if (modal) modal.hidden = true;
  }

  async function openDoc(slug) {
    const modal = $('docs-modal');
    if (!modal) return;
    const win = modal.querySelector('.modal-doc');
    modal.hidden = false;
    if (win) win.scrollTop = 0;
    $('doc-title').textContent = '加载中…';
    $('doc-group').textContent = 'DOC';
    $('doc-meta').textContent = '';
    $('doc-body').innerHTML = '<p class="kb-empty">读取文档中…</p>';
    try {
      const resp = await fetch(url(`api/docs/${encodeURIComponent(slug)}`));
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || '文档不存在');
      $('doc-title').textContent = data.title || slug;
      $('doc-group').textContent = data.group || 'DOC';
      const when = data.updated_at ? new Date(data.updated_at).toLocaleDateString('zh-CN') : '';
      const size = data.bytes ? `${Math.max(1, Math.round(data.bytes / 1024))} KB` : '';
      $('doc-meta').textContent = [data.summary || '', when ? `更新于 ${when}` : '', size].filter(Boolean).join(' · ');
      $('doc-body').innerHTML = renderMarkdown(data.markdown || '');
      if (win) win.scrollTop = 0;
    } catch (e) {
      $('doc-title').textContent = '文档加载失败';
      $('doc-body').innerHTML = `<p class="kb-empty">${escHtml(e.message)}</p>`;
    }
  }

  // ------------------------------------------------------- private files

  let pfFile = null;

  function fmtBytes(n) {
    const v = Number(n) || 0;
    if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1)} MB`;
    if (v >= 1024) return `${Math.round(v / 1024)} KB`;
    return `${v} B`;
  }

  function setFileMsg(text, isError) {
    const node = $('pf-msg');
    if (!node) return;
    node.textContent = text || '';
    node.hidden = !text;
    node.classList.toggle('err', !!isError);
  }

  function resetFilePicker() {
    pfFile = null;
    const input = $('pf-file');
    if (input) input.value = '';
    const picked = $('pf-picked');
    if (picked) picked.textContent = '未选择文件';
    const title = $('pf-title');
    if (title) title.value = '';
    const kind = $('pf-kind');
    if (kind) kind.value = 'auto';
  }

  async function loadMyFiles() {
    const list = $('pf-list');
    const count = $('files-count');
    if (!list) return;
    if (!token) {
      if (count) count.textContent = '登录后可用';
      list.innerHTML = '<p class="kb-empty">登录后可上传并查看你的私有资料（每位用户独立）。</p>';
      return;
    }
    try {
      const resp = await api('api/files');
      const data = await resp.json();
      const files = data.files || [];
      if (count) count.textContent = `${files.length} / ${data.max || 20} 份`;
      if (!files.length) {
        list.innerHTML = '<p class="kb-empty">还没有私有资料。上传体检报告或术后康复计划后，在对话里问「根据我的资料，下一步怎么做」。</p>';
        return;
      }
      list.innerHTML = '';
      files.forEach((f) => {
        const card = el('article', 'file-card');
        const top = el('div', 'file-card-top');
        top.appendChild(el('span', 'doc-card-tag', f.kind_label || '私有资料'));
        const when = f.created_at ? new Date(f.created_at).toLocaleDateString('zh-CN') : '';
        top.appendChild(el('span', 'doc-card-meta', [fmtBytes(f.size_bytes), when].filter(Boolean).join(' · ')));
        card.appendChild(top);
        card.appendChild(el('h3', '', f.title || f.filename || '未命名资料'));
        card.appendChild(
          el('p', '', `${f.filename || ''} · ${f.text_chars || 0} 字 / ${f.chunks_count || 0} 段`)
        );
        const actions = el('div', 'file-card-actions');
        const view = el('button', 'link-btn', '查看原文');
        view.type = 'button';
        view.onclick = () => void openFilePreview(f.id);
        const del = el('button', 'link-btn danger', '删除');
        del.type = 'button';
        del.onclick = () => void deleteMyFile(f);
        actions.appendChild(view);
        actions.appendChild(del);
        card.appendChild(actions);
        list.appendChild(card);
      });
    } catch (e) {
      list.innerHTML = `<p class="kb-empty">私有资料加载失败：${escHtml(e.message)}</p>`;
    }
  }

  async function openFilePreview(id) {
    const modal = $('docs-modal');
    if (!modal) return;
    const win = modal.querySelector('.modal-doc');
    modal.hidden = false;
    if (win) win.scrollTop = 0;
    $('doc-title').textContent = '加载中…';
    $('doc-group').textContent = '我的私有资料';
    $('doc-meta').textContent = '';
    $('doc-body').innerHTML = '<p class="kb-empty">读取资料中…</p>';
    try {
      const resp = await api(`api/files/${encodeURIComponent(id)}`);
      const d = await resp.json();
      if (!resp.ok) throw new Error(d.detail || '资料不存在');
      $('doc-title').textContent = d.title || d.filename || '私有资料';
      $('doc-group').textContent = d.kind_label || '私有资料';
      const when = d.created_at ? new Date(d.created_at).toLocaleDateString('zh-CN') : '';
      $('doc-meta').textContent = `${d.filename || ''} · ${d.text_chars || 0} 字 / ${d.chunks_count || 0} 段 · ${fmtBytes(d.size_bytes)}${when ? ` · 上传于 ${when}` : ''}`;
      $('doc-body').innerHTML = `<div class="file-text">${escHtml(d.text || '')}</div>`;
      if (win) win.scrollTop = 0;
    } catch (e) {
      $('doc-title').textContent = '资料加载失败';
      $('doc-body').innerHTML = `<p class="kb-empty">${escHtml(e.message)}</p>`;
    }
  }

  async function deleteMyFile(f) {
    if (!f || !f.id) return;
    if (!window.confirm(`删除私有资料《${f.title || f.filename}》？删除后智能体将不再引用它，且无法恢复。`)) return;
    try {
      await api(`api/files/${encodeURIComponent(f.id)}`, { method: 'DELETE' });
      setFileMsg(`已删除《${f.title || f.filename}》。`);
      await loadMyFiles();
    } catch (e) {
      setFileMsg(`删除失败：${e.message}`, true);
    }
  }

  async function uploadMyFile() {
    if (!token) {
      openAuth('login', '请先登录后上传私有资料（每位用户的数据互相独立）。');
      return;
    }
    if (!pfFile) {
      setFileMsg('请先点击「选择文件」选择要上传的资料。', true);
      $('pf-file').click();
      return;
    }
    const btn = $('pf-upload');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = '解析中…';
    setFileMsg('正在上传并解析文件（图片 OCR 可能需要几秒）…');
    const fd = new FormData();
    fd.append('file', pfFile);
    fd.append('title', ($('pf-title').value || '').trim());
    fd.append('kind', $('pf-kind').value || 'auto');
    try {
      const resp = await fetch(url('api/files'), {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        expireAuth();
        signedOutState();
        openAuth('login', '登录已过期，请重新登录后再上传私有资料。');
        return;
      }
      if (!resp.ok) throw new Error(data.detail || `上传失败（${resp.status}）`);
      const f = data.file || {};
      setFileMsg(`已解析并保存《${f.title}》（${f.kind_label || '私有资料'}，${f.text_chars || 0} 字 / ${f.chunks_count || 0} 段）。现在可以在对话里问「根据我上传的${f.kind_label || '资料'}，接下来几步怎么做」。`);
      resetFilePicker();
      await loadMyFiles();
    } catch (e) {
      setFileMsg(`上传失败：${e.message}`, true);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  // ------------------------------------------------------------------ wiring

  function renderGreeting() {
    const hello = document.createElement('div');
    hello.className = 'msg bot greeting';
    hello.innerHTML = '<div class="text">你好，我是 <b>WeightMate AI 健康管理智能体</b>。你可以：\n· 直接告诉我「午饭吃了什么」，我会给出确认卡片，点「确认」后才写入记录；\n· 问我「最近一周体重降了吗」或「今天热量够不够」，我会查真实数据再回答；\n· 问我体质和养生功法，我会检索知识库并给出参考来源；\n· 点输入框旁的图片按钮上传食物照片（识别结果可修改）、点视频按钮上传练功视频做关键帧分析；\n· 点麦克风按钮用语音提问（识别后自动发送），开启「语音播报」后我会读给你听；\n· 右键点击任意一条对话（触屏长按）可以删除它。</div>';
    els.messages.appendChild(hello);
  }

  async function restoreHistory() {
    try {
      const resp = await api(`api/chat/history?session_id=${encodeURIComponent(sessionId)}&limit=20`);
      const data = await resp.json();
      const messages = data.messages || [];
      if (!messages.length) {
        renderGreeting();
        return;
      }
      messages.forEach((m) => {
        const entry = { role: m.role, content: m.content };
        if (m.role === 'user') {
          const div = addUserBubble(m.content);
          div.__entry = entry;
          div.__serverId = m.id ?? null;
        } else {
          const bubble = addBotBubble();
          renderBotReply(bubble, m.content);
          addBubbleActions(bubble, m.content);
          bubble.div.__entry = entry;
          bubble.div.__serverId = m.id ?? null;
        }
        history.push(entry);
      });
      if (history.length > 16) history.splice(0, history.length - 16);
    } catch (_) {
      renderGreeting();
    }
  }

  async function startNewSession() {
    try {
      await api(`api/chat/history?session_id=${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
    } catch (_) { /* clearing an empty session is fine */ }
    sessionId = `s-${Date.now().toString(36)}`;
    try { localStorage.setItem('wm.agent.session.v1', sessionId); } catch (_) { /* ignore */ }
    history.length = 0;
    els.messages.innerHTML = '';
    stopSpeaking();
    renderGreeting();
    els.hint.textContent = '已开始新会话。';
    void loadSessions();
  }

  // ------------------------------------------------------------- accounts

  const AUTH_KEY = 'wm.agent.auth.v1';
  let authMode = 'login';

  function readSavedAuth() {
    try {
      const raw = localStorage.getItem(AUTH_KEY);
      const data = raw ? JSON.parse(raw) : null;
      return data && typeof data.token === 'string' && data.token ? data : null;
    } catch (_) {
      return null;
    }
  }

  function persistAuth() {
    try {
      if (!token || !currentUser) {
        localStorage.removeItem(AUTH_KEY);
        return;
      }
      localStorage.setItem(AUTH_KEY, JSON.stringify({
        token,
        username: currentUser.username,
        displayName: currentUser.displayName,
        isDemo: !!currentUser.isDemo,
      }));
    } catch (_) { /* storage may be unavailable */ }
  }

  function updateAccountUI() {
    const loginBtn = $('btn-login');
    const menu = $('user-menu');
    if (!loginBtn || !menu) return;
    if (currentUser) {
      loginBtn.hidden = true;
      menu.hidden = false;
      $('user-name').textContent = currentUser.displayName || currentUser.username;
      $('user-avatar').textContent = String(currentUser.username || 'U').slice(0, 1).toUpperCase();
      menu.title = `当前账号：${currentUser.username}${currentUser.isDemo ? '（访客演示数据，不与个人账号同步）' : '（电脑与手机同步中）'}`;
    } else {
      loginBtn.hidden = false;
      menu.hidden = true;
    }
  }

  function clearAuthState() {
    token = '';
    currentUser = null;
    try { localStorage.removeItem(AUTH_KEY); } catch (_) { /* ignore */ }
    updateAccountUI();
  }

  function expireAuth() {
    clearAuthState();
  }

  function setAuthMode(mode) {
    authMode = mode === 'register' ? 'register' : 'login';
    const isReg = authMode === 'register';
    $('tab-login').classList.toggle('active', !isReg);
    $('tab-register').classList.toggle('active', isReg);
    $('tab-login').setAttribute('aria-selected', String(!isReg));
    $('tab-register').setAttribute('aria-selected', String(isReg));
    $('auth-title').textContent = isReg ? '注册 WeightMate 账号' : '登录你的健康账号';
    $('auth-submit').textContent = isReg ? '注册并开始使用' : '登录';
    $('auth-display-wrap').hidden = !isReg;
    $('auth-password').autocomplete = isReg ? 'new-password' : 'current-password';
    $('auth-error').hidden = true;
  }

  function openAuth(mode, message) {
    const modal = $('auth-modal');
    if (!modal) return;
    modal.hidden = false;
    $('auth-username').value = '';
    $('auth-password').value = '';
    $('auth-display').value = '';
    setAuthMode(mode || 'login');
    if (message) {
      $('auth-error').textContent = message;
      $('auth-error').hidden = false;
    }
    setTimeout(() => { try { $('auth-username').focus(); } catch (_) { /* ignore */ } }, 30);
  }

  function closeAuth() {
    const modal = $('auth-modal');
    if (modal) modal.hidden = true;
  }

  function signedOutState() {
    history.length = 0;
    els.messages.innerHTML = '';
    stopSpeaking();
    const mealList = $('meal-list');
    if (mealList) mealList.innerHTML = '<li class="empty">登录后查看今日记录</li>';
    const reportList = $('report-list');
    if (reportList) reportList.innerHTML = '<li class="empty">登录后查看历史报告</li>';
    const nightly = $('nightly-text');
    if (nightly) nightly.textContent = '登录后显示今日小结。';
    const exLine = $('sum-exercise');
    if (exLine) exLine.textContent = '今日运动：登录后查看';
    ['sum-kcal', 'sum-protein', 'sum-meals', 'sum-weight', 'sum-steps'].forEach((id) => {
      const node = $(id);
      if (node) node.textContent = '–';
    });
    const sessionList = $('session-list');
    if (sessionList) sessionList.innerHTML = '<li class="empty">登录后查看会话</li>';
    const dashEnergy = $('dash-energy');
    if (dashEnergy) dashEnergy.innerHTML = '<p class="dash-empty">登录后查看看板。</p>';
    const dashRows = $('dash-rows');
    if (dashRows) dashRows.innerHTML = '';
    const weightChart = $('weight-chart');
    if (weightChart) weightChart.innerHTML = '<p class="dash-empty">登录后查看体重曲线。</p>';
    const kcalChart = $('kcal-chart');
    if (kcalChart) kcalChart.innerHTML = '<p class="dash-empty">登录后查看每日热量。</p>';
    const goalSub = $('dash-goal-sub');
    if (goalSub) goalSub.textContent = '–';
    const kcalSub = $('dash-kcal-sub');
    if (kcalSub) kcalSub.textContent = '–';
    const kbResults = $('kb-results');
    if (kbResults) kbResults.innerHTML = '<p class="kb-empty">登录后可检索知识库。</p>';
    const filesCount = $('files-count');
    if (filesCount) filesCount.textContent = '登录后可用';
    const filesList = $('pf-list');
    if (filesList) filesList.innerHTML = '<p class="kb-empty">登录后可上传并查看你的私有资料（每位用户独立）。</p>';
    setFileMsg('');
  }

  async function applyAuth(data) {
    const username = String(data.username || '').trim().toLowerCase();
    token = data.token || '';
    currentUser = {
      username,
      displayName: data.display_name || username,
      isDemo: username === 'demo',
    };
    persistAuth();
    updateAccountUI();
    closeAuth();
    history.length = 0;
    els.messages.innerHTML = '';
    stopSpeaking();
    sessionId = `s-${Date.now().toString(36)}`;
    try { localStorage.setItem('wm.agent.session.v1', sessionId); } catch (_) { /* ignore */ }
    await restoreHistory();
    await loadSummary();
    await loadReports();
    await loadSessions();
    void loadDashboard();
    void loadMyFiles();
    els.hint.textContent = currentUser.isDemo
      ? '当前为访客体验（demo 共享演示数据）。注册登录后，数据只属于你自己并可在手机上同步。'
      : `已登录：${currentUser.displayName || currentUser.username}。数据保存在你的账号里，手机 App 登录同一账号即可同步。`;
  }

  async function submitAuth() {
    const username = $('auth-username').value.trim().toLowerCase();
    const password = $('auth-password').value;
    const display = $('auth-display').value.trim();
    const err = $('auth-error');
    const showErr = (msg) => { err.textContent = msg; err.hidden = false; };
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username) && username.length <= 64;
    const isLegacyName = /^[a-z0-9_]{3,20}$/.test(username);
    if (!isEmail && !isLegacyName) {
      showErr('请输入有效邮箱，例如 name@example.com（也支持 3–20 位字母、数字、下划线用户名）。');
      return;
    }
    if (password.length < 6) {
      showErr('密码至少 6 位。');
      return;
    }
    const btn = $('auth-submit');
    btn.disabled = true;
    try {
      const isReg = authMode === 'register';
      const body = isReg ? { username, password, display_name: display } : { username, password };
      const resp = await fetch(url(isReg ? 'api/auth/register' : 'api/auth/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.detail || data.message || `请求失败（${resp.status}）`);
      await applyAuth(data);
    } catch (e) {
      showErr(e.message || '网络异常，请稍后重试。');
    } finally {
      btn.disabled = false;
    }
  }

  async function enterGuest() {
    const btn = $('auth-guest');
    const err = $('auth-error');
    err.hidden = true;
    btn.disabled = true;
    try {
      const resp = await fetch(url('api/auth/token'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'demo' }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.detail || '访客登录失败');
      await applyAuth({ ...data, username: 'demo', display_name: '访客（演示数据）' });
    } catch (e) {
      err.textContent = e.message || '访客登录失败，请稍后再试。';
      err.hidden = false;
    } finally {
      btn.disabled = false;
    }
  }

  function logout() {
    clearAuthState();
    signedOutState();
    openAuth('login');
  }

  // --------------------------------------------------------- editable records

  async function submitMeal() {
    if (!token) { openAuth('login', '请先登录后再记录饮食。'); return; }
    const err = $('meal-error');
    const fail = (msg) => { err.textContent = msg; err.hidden = false; };
    const name = $('meal-name').value.trim();
    const kcal = Number($('meal-kcal').value);
    const protein = Number($('meal-protein').value || 0);
    if (!name) return fail('请填写食物名称。');
    if (!Number.isFinite(kcal) || kcal < 0 || kcal > 5000) return fail('热量需在 0–5000 千卡之间。');
    if (!Number.isFinite(protein) || protein < 0 || protein > 500) return fail('蛋白质需在 0–500 克之间。');
    try {
      await api('api/logs/meals', {
        method: 'POST',
        json: {
          food_name: name,
          kcal,
          protein_g: protein,
          meal_type: $('meal-type').value || 'meal',
          source: 'web',
        },
      });
      err.hidden = true;
      $('meal-form').reset();
      $('meal-form').hidden = true;
      await loadSummary();
      els.hint.textContent = '已保存饮食记录。';
    } catch (e) {
      fail(`保存失败：${e.message}`);
    }
  }

  async function submitWeight() {
    if (!token) { openAuth('login', '请先登录后再记录体重。'); return; }
    const err = $('weight-error');
    const fail = (msg) => { err.textContent = msg; err.hidden = false; };
    const value = Number($('weight-input').value);
    if (!Number.isFinite(value) || value <= 20 || value >= 400) {
      return fail('体重需在 20–400 kg 之间。');
    }
    try {
      await api('api/logs/weights', { method: 'POST', json: { weight_kg: value } });
      err.hidden = true;
      $('weight-form').reset();
      $('weight-form').hidden = true;
      await loadSummary();
      els.hint.textContent = '已记录体重。';
    } catch (e) {
      fail(`保存失败：${e.message}`);
    }
  }

  async function init() {
    setupSpeechRecognition();
    setupMessageDelete();
    void loadDocs();
    void loadMyFiles();

    try {
      const health = await fetch(url('api/health')).then((r) => r.json());
      els.status.textContent = health.llm_configured
        ? `在线 · ${health.model}`
        : '在线（模型未配置）';
      els.status.className = 'pill ' + (health.llm_configured ? 'pill-ok' : 'pill-warn');
    } catch (_) {
      els.status.textContent = '离线';
      els.status.className = 'pill pill-err';
    }

    updateAccountUI();
    signedOutState();

    const saved = readSavedAuth();
    if (saved) {
      token = saved.token;
      try {
        const resp = await fetch(url('api/me'), { headers: { Authorization: `Bearer ${token}` } });
        if (resp.ok) {
          const me = await resp.json();
          currentUser = { username: me.username, displayName: me.display_name || me.username, isDemo: !!me.is_demo };
          persistAuth();
          updateAccountUI();
          await restoreHistory();
          await loadSummary();
          await loadReports();
          await loadSessions();
          void loadDashboard();
          void loadMyFiles();
          els.hint.textContent = currentUser.isDemo
            ? '当前为访客体验（demo 共享演示数据）。注册登录后，数据只属于你自己并可在手机上同步。'
            : `已登录：${currentUser.displayName || currentUser.username}。`;
          return;
        }
      } catch (_) { /* fall through to login */ }
      clearAuthState();
      signedOutState();
    }
    openAuth('login');
  }


  // account UI
  $('btn-login').addEventListener('click', () => openAuth('login'));
  $('btn-logout').addEventListener('click', logout);
  $('auth-close').addEventListener('click', closeAuth);
  $('auth-modal').addEventListener('click', (e) => { if (e.target.id === 'auth-modal') closeAuth(); });
  $('tab-login').addEventListener('click', () => setAuthMode('login'));
  $('tab-register').addEventListener('click', () => setAuthMode('register'));
  $('auth-form').addEventListener('submit', (e) => { e.preventDefault(); void submitAuth(); });
  $('auth-guest').addEventListener('click', () => void enterGuest());
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeAuth(); closeProfileModal(); closeDocModal(); } });

  // quick forms in the sidebar
  $('btn-add-meal').addEventListener('click', () => {
    const form = $('meal-form');
    const opening = form.hidden;
    form.hidden = !opening;
    $('meal-error').hidden = true;
    if (opening) $('meal-name').focus();
  });
  $('meal-cancel').addEventListener('click', () => { $('meal-form').hidden = true; $('meal-error').hidden = true; });
  $('meal-form').addEventListener('submit', (e) => { e.preventDefault(); void submitMeal(); });
  $('btn-weight-toggle').addEventListener('click', () => {
    const form = $('weight-form');
    const opening = form.hidden;
    form.hidden = !opening;
    $('weight-error').hidden = true;
    if (opening) $('weight-input').focus();
  });
  $('weight-cancel').addEventListener('click', () => { $('weight-form').hidden = true; $('weight-error').hidden = true; });
  $('weight-form').addEventListener('submit', (e) => { e.preventDefault(); void submitWeight(); });

  els.send.addEventListener('click', () => void sendMessage());
  els.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      void sendMessage();
    }
  });
  els.chips.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (btn && btn.dataset.text) void sendMessage(btn.dataset.text);
  });
  els.btnImage.addEventListener('click', () => els.imageInput.click());
  els.btnVideo.addEventListener('click', () => els.videoInput.click());
  els.imageInput.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) void handleImageFile(f);
    e.target.value = '';
  });
  els.videoInput.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) void handleVideoFile(f);
    e.target.value = '';
  });
  els.mic.addEventListener('click', toggleMic);
  if (els.ttsStop) els.ttsStop.addEventListener('click', stopSpeaking);
  els.tts.addEventListener('change', () => { if (!els.tts.checked) stopSpeaking(); });
  $('btn-refresh-summary').addEventListener('click', () => void loadSummary());
  $('btn-run-summary').addEventListener('click', () => void generateTodayReport());
  $('btn-gen-report').addEventListener('click', () => void generateTodayReport());
  $('btn-reports').addEventListener('click', () => void loadReports());
  $('btn-new-session').addEventListener('click', () => void startNewSession());

  // sessions / dashboard / knowledge / profile modal
  $('btn-refresh-sessions').addEventListener('click', () => void loadSessions());
  $('btn-profile-edit').addEventListener('click', openProfileModal);
  $('profile-close').addEventListener('click', closeProfileModal);
  $('profile-modal').addEventListener('click', (e) => { if (e.target.id === 'profile-modal') closeProfileModal(); });
  $('profile-form').addEventListener('submit', (e) => { e.preventDefault(); void submitProfile(); });
  $('btn-export').addEventListener('click', () => void exportCsv());
  $('kb-search-btn').addEventListener('click', () => void searchKb());
  $('kb-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void searchKb(); } });
  $('knowledge').addEventListener('click', (e) => {
    const chip = e.target.closest('.kb-chip');
    if (chip && chip.dataset.q) {
      $('kb-q').value = chip.dataset.q;
      void searchKb();
    }
  });

  // docs viewer
  $('doc-close').addEventListener('click', closeDocModal);
  $('docs-modal').addEventListener('click', (e) => { if (e.target.id === 'docs-modal') closeDocModal(); });

  // private files
  $('pf-pick').addEventListener('click', () => {
    if (!token) { openAuth('login', '请先登录后上传私有资料（每位用户独立）。'); return; }
    $('pf-file').click();
  });
  $('pf-file').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    pfFile = f || null;
    $('pf-picked').textContent = f ? `${f.name}（${fmtBytes(f.size)}）` : '未选择文件';
  });
  $('pf-upload').addEventListener('click', () => void uploadMyFile());

  void init();
})();
