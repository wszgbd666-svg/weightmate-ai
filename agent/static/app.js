/* WeightMate AI agent demo front-end: SSE + WebSocket chat, voice (Web Speech),
 * TTS (speechSynthesis), food photo recognition and video key-frame analysis. */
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
    status: $('conn-status'),
    hint: $('hint'),
    chips: $('quick-chips'),
  };

  let token = '';
  let busy = false;
  const history = []; // {role, content}
  let ws = null;

  const TOOL_LABEL = {
    log_meal: '记录饮食',
    log_weight: '记录体重',
    today_summary: '今日汇总',
    calculate_bmr: '计算代谢',
    search_knowledge: '知识库检索',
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

  // ------------------------------------------------------------------ utils

  async function api(path, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(options.json);
    }
    const resp = await fetch(url(path), Object.assign({}, options, { headers }));
    if (!resp.ok) {
      let detail = `${resp.status}`;
      try {
        const data = await resp.json();
        detail = data.detail || JSON.stringify(data);
      } catch (_) { /* ignore */ }
      throw new Error(detail);
    }
    return resp;
  }

  function scrollToBottom() {
    els.messages.scrollTop = els.messages.scrollHeight;
  }

  function addUserBubble(text, imageUrl) {
    const div = document.createElement('div');
    div.className = 'msg user';
    if (imageUrl) {
      const img = document.createElement('img');
      img.src = imageUrl;
      img.style.maxWidth = '180px';
      img.style.borderRadius = '10px';
      img.style.display = 'block';
      img.style.marginBottom = '6px';
      div.appendChild(img);
    }
    if (text) {
      const span = document.createElement('span');
      span.textContent = text;
      div.appendChild(span);
    }
    els.messages.appendChild(div);
    scrollToBottom();
    return div;
  }

  function addBotBubble() {
    const div = document.createElement('div');
    div.className = 'msg bot';
    const text = document.createElement('div');
    text.className = 'text typing';
    text.textContent = '正在思考…';
    const meta = document.createElement('div');
    meta.className = 'meta';
    div.appendChild(text);
    div.appendChild(meta);
    els.messages.appendChild(div);
    scrollToBottom();
    return { div, text, meta };
  }

  function setBubbleTool(bubble, evt) {
    const name = evt.name || '';
    const ok = evt.ok !== false;
    const chip = document.createElement('span');
    chip.className = ok ? 'tool-chip' : 'tool-chip tool-chip-fail';
    chip.textContent = `🔧 ${TOOL_LABEL[name] || name} ${ok ? '✓' : '✗'}`;
    if (!ok) {
      const err = (evt.result && (evt.result.error || evt.result.message)) || '执行失败';
      chip.title = err;
    }
    bubble.meta.appendChild(chip);
    scrollToBottom();
  }

  function renderConfirm(bubble, evt) {
    if (!bubble.confirmBox) {
      bubble.confirmBox = document.createElement('div');
      bubble.confirmBox.className = 'confirm-card';
      bubble.div.appendChild(bubble.confirmBox);
    }
    const card = bubble.confirmBox;
    card.innerHTML = '';
    const title = document.createElement('div');
    title.className = 'confirm-title';
    title.textContent = `请确认：${TOOL_LABEL[evt.tool] || evt.tool}`;
    const text = document.createElement('div');
    text.className = 'confirm-text';
    text.textContent = evt.preview || JSON.stringify(evt.arguments || {});
    const row = document.createElement('div');
    row.className = 'confirm-actions';
    const okBtn = document.createElement('button');
    okBtn.className = 'small-btn confirm-ok';
    okBtn.textContent = '确认';
    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'small-btn confirm-cancel';
    cancelBtn.textContent = '取消';
    row.appendChild(okBtn);
    row.appendChild(cancelBtn);
    card.appendChild(title);
    card.appendChild(text);
    card.appendChild(row);

    const settle = async (approve) => {
      okBtn.disabled = true;
      cancelBtn.disabled = true;
      try {
        const resp = await api('api/chat/confirm', { method: 'POST', json: { token: evt.token, approve } });
        const data = await resp.json();
        card.remove();
        bubble.confirmBox = null;
        const note = addBotBubble();
        note.text.classList.remove('typing');
        note.text.textContent = data.message || (approve ? '已确认。' : '已取消。');
        if (data.ok && approve) await loadSummary();
      } catch (e) {
        okBtn.disabled = false;
        cancelBtn.disabled = false;
        const errLine = document.createElement('div');
        errLine.className = 'confirm-error';
        errLine.textContent = `操作失败：${e.message}`;
        card.appendChild(errLine);
      }
    };
    cancelBtn.onclick = () => void settle(false);
    okBtn.onclick = () => void settle(true);
    scrollToBottom();
  }

  function setBubbleCitation(bubble, citation) {
    const chip = document.createElement('span');
    chip.className = 'cite-chip';
    chip.title = citation.snippet || '';
    chip.textContent = `📚 ${String(citation.source || '').split(' › ').pop() || '知识库'}`;
    bubble.meta.appendChild(chip);
  }

  function speak(text) {
    if (!els.tts.checked || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const clean = String(text).replace(/```[\s\S]*?```/g, '').replace(/[*#`>]/g, '').slice(0, 600);
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = 'zh-CN';
      u.rate = 1.05;
      window.speechSynthesis.speak(u);
    } catch (_) { /* noop */ }
  }

  // ------------------------------------------------------------------- chat

  async function sendMessage(rawText) {
    const text = (rawText ?? els.input.value).trim();
    if (!text || busy) return;
    busy = true;
    els.send.disabled = true;
    els.input.value = '';

    addUserBubble(text);
    const bubble = addBotBubble();
    let replyText = '';
    let finished = false;

    const resetBubbleIfEmpty = () => {
      if (!finished) {
        bubble.text.classList.remove('typing');
        bubble.text.textContent = replyText || '（无回复）';
      }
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
        if (bubble.text.classList.contains('typing')) bubble.text.classList.remove('typing');
        replyText += evt.text || '';
        bubble.text.textContent = replyText;
        scrollToBottom();
      } else if (evt.type === 'done') {
        finished = true;
        bubble.text.classList.remove('typing');
        bubble.text.textContent = replyText || evt.reply || '（无回复）';
        replyText = evt.reply || replyText;
        if (replyText) {
          history.push({ role: 'user', content: text });
          history.push({ role: 'assistant', content: replyText });
          if (history.length > 16) history.splice(0, history.length - 16);
          speak(replyText);
        }
        busy = false;
        els.send.disabled = false;
      } else if (evt.type === 'error') {
        finished = true;
        bubble.text.classList.remove('typing');
        bubble.text.textContent = `出错了：${evt.message || '未知错误'}`;
        busy = false;
        els.send.disabled = false;
      }
    };

    try {
      if (els.transport.value === 'ws') {
        await chatViaWebSocket(text, handleEvent);
      } else {
        await chatViaSse(text, handleEvent);
      }
      if (!finished) {
        // Stream closed without a done event
        bubble.text.classList.remove('typing');
        bubble.text.textContent = replyText || '连接中断，请重试';
        busy = false;
        els.send.disabled = false;
      }
      if (replyText) { await loadSummary(); }
    } catch (err) {
      bubble.text.classList.remove('typing');
      bubble.text.textContent = `请求失败：${err.message}`;
      busy = false;
      els.send.disabled = false;
    }
  }

  async function chatViaSse(text, onEvent) {
    const resp = await api('api/chat/stream', {
      method: 'POST',
      json: { message: text, history: history.slice(-8) },
    });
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
          err ? reject(err) : resolve();
        };
        const timer = setTimeout(() => finish(new Error('WebSocket 超时')), 90000);
        ws.onopen = () => {
          ws.send(JSON.stringify({ message: text, history: history.slice(-8) }));
        };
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

  // ---------------------------------------------------------------- vision

  async function handleImageFile(file) {
    if (busy) return;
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
      bubble.text.classList.remove('typing');
      bubble.text.innerHTML = '';
      const card = document.createElement('div');
      card.className = 'media-card';
      const h = document.createElement('h3');
      h.textContent = `🍽 ${data.dish || '未识别'}`;
      card.appendChild(h);
      const p1 = document.createElement('p');
      p1.textContent = `约 ${Math.round(data.kcal)} 千卡 · 蛋白 ${Math.round(data.protein_g)}g · 碳水 ${Math.round(data.carbs_g)}g · 脂肪 ${Math.round(data.fat_g)}g（置信度 ${Math.round((data.confidence || 0) * 100)}%）`;
      card.appendChild(p1);
      if (data.advice) {
        const p2 = document.createElement('p');
        p2.textContent = `建议：${data.advice}`;
        card.appendChild(p2);
      }
      if (data.kcal > 0) {
        const btn = document.createElement('button');
        btn.className = 'small-btn';
        btn.textContent = '记录到今日饮食';
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            await api('api/logs/meals', {
              method: 'POST',
              json: {
                food_name: data.dish,
                kcal: data.kcal,
                protein_g: data.protein_g,
                carbs_g: data.carbs_g,
                fat_g: data.fat_g,
                meal_type: 'meal',
              },
            });
            btn.textContent = '已记录 ✓';
            await loadSummary();
          } catch (e) {
            btn.disabled = false;
            btn.textContent = `记录失败：${e.message}`;
          }
        };
        card.appendChild(btn);
      }
      bubble.text.appendChild(card);
    } catch (e) {
      bubble.text.classList.remove('typing');
      bubble.text.textContent = `图片识别失败：${e.message}`;
    } finally {
      busy = false;
      URL.revokeObjectURL(previewUrl);
    }
  }

  function loadVideo(url) {
    return new Promise((resolve, reject) => {
      const video = document.createElement('video');
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;
      video.src = url;
      video.onloadedmetadata = () => resolve(video);
      video.onerror = () => reject(new Error('无法读取视频'));
    });
  }

  async function extractVideoFrames(file, count = 3) {
    const objectUrl = URL.createObjectURL(file);
    try {
      const video = await loadVideo(objectUrl);
      const duration = Math.max(0.1, video.duration || 1);
      const frames = [];
      for (let i = 0; i < count; i += 1) {
        const t = Math.min(duration - 0.05, duration * (0.1 + (0.8 * i) / Math.max(1, count - 1)));
        await new Promise((resolve) => {
          const onSeeked = () => { video.removeEventListener('seeked', onSeeked); resolve(); };
          video.addEventListener('seeked', onSeeked);
          video.currentTime = Math.max(0, t);
        });
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 720 / Math.max(1, video.videoWidth || 720));
        canvas.width = Math.max(1, Math.round((video.videoWidth || 720) * scale));
        canvas.height = Math.max(1, Math.round((video.videoHeight || 1280) * scale));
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
    addUserBubble(`分析这段视频：${file.name}`);
    const bubble = addBotBubble();
    bubble.text.textContent = '正在抽取视频关键帧…';
    busy = true;
    try {
      const frames = await extractVideoFrames(file, 3);
      bubble.text.textContent = '关键帧已提取，正在让视觉模型分析…';
      const resp = await api('api/vision/video', { method: 'POST', json: { frames, question: '' } });
      const data = await resp.json();
      bubble.text.classList.remove('typing');
      bubble.text.textContent = `🎬 视频关键帧分析（${frames.length} 帧）\n\n${data.summary || '（无结果）'}`;
    } catch (e) {
      bubble.text.classList.remove('typing');
      bubble.text.textContent = `视频分析失败：${e.message}`;
    } finally {
      busy = false;
    }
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
      if (s.nightly_text) $('nightly-text').textContent = s.nightly_text;

      const todayKey = new Date().toLocaleDateString('sv-SE');
      const mealsResp = await api(`api/logs/meals?day=${todayKey}`);
      const meals = await mealsResp.json();
      const list = $('meal-list');
      list.innerHTML = '';
      const todays = meals.slice(0, 6);
      if (!todays.length) {
        const li = document.createElement('li');
        li.className = 'empty';
        li.textContent = '今天还没有饮食记录';
        list.appendChild(li);
      } else {
        todays.forEach((m) => {
          const li = document.createElement('li');
          const name = document.createElement('span');
          name.className = 'meal-name';
          name.textContent = m.food_name;
          const kcal = document.createElement('span');
          kcal.className = 'meal-kcal';
          kcal.textContent = `${Math.round(m.kcal)} kcal`;
          li.appendChild(name);
          li.appendChild(kcal);
          list.appendChild(li);
        });
      }
    } catch (e) {
      $('nightly-text').textContent = `加载失败：${e.message}`;
    }
  }

  // ------------------------------------------------------------------ voice

  let recognizer = null;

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
    recognizer.onresult = (event) => {
      let text = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        text += event.results[i][0].transcript;
      }
      els.input.value = text;
    };
    recognizer.onend = () => els.mic.classList.remove('recording');
    recognizer.onerror = () => els.mic.classList.remove('recording');
  }

  function toggleMic() {
    if (!recognizer) {
      els.hint.textContent = '当前浏览器不支持 Web Speech 语音识别，请使用 Chrome / Edge（HTTPS 或 localhost）。';
      return;
    }
    if (els.mic.classList.contains('recording')) {
      recognizer.stop();
      els.mic.classList.remove('recording');
      return;
    }
    try {
      recognizer.start();
      els.mic.classList.add('recording');
    } catch (_) {
      els.mic.classList.remove('recording');
    }
  }

  // ------------------------------------------------------------------ wiring

  async function init() {
    setupSpeechRecognition();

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

    try {
      const resp = await fetch(url('api/auth/token'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'demo' }),
      });
      const data = await resp.json();
      token = data.token || '';
    } catch (e) {
      els.status.textContent = '鉴权失败';
      els.status.className = 'pill pill-err';
    }

    // Greeting bubble
    const hello = document.createElement('div');
    hello.className = 'msg bot';
    hello.innerHTML = '<div class="text">你好，我是 <b>WeightMate AI 健康管理智能体</b>。你可以：\n· 直接告诉我「午饭吃了什么」，我会给出确认卡片，点「确认」后才写入记录；\n· 问我「最近一周体重降了吗」或「今天热量够不够」，我会查真实数据再回答；\n· 问我体质和养生功法，我会检索知识库并给出参考来源；\n· 点 📷 上传食物照片、点 🎬 上传练功视频做关键帧分析；\n· 点 🎤 用语音提问，开启「语音播报」后我会读给你听。</div>';
    els.messages.appendChild(hello);

    await loadSummary();
  }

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
  $('btn-refresh-summary').addEventListener('click', () => void loadSummary());
  $('btn-run-summary').addEventListener('click', async () => {
    try {
      const resp = await api('api/summary/run', { method: 'POST' });
      const data = await resp.json();
      if (data.mine) $('nightly-text').textContent = data.mine.text;
      await loadSummary();
    } catch (e) {
      $('nightly-text').textContent = `生成失败：${e.message}`;
    }
  });

  void init();
})();
