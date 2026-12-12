// In-page helpers for Moodbook: drag-to-select, pick-an-element, measuring an image, and the toast.
// Injected on demand with chrome.scripting (never runs on its own). Everything lives in a closed shadow root
// so the page's CSS cannot touch it, and the overlay is removed before the screenshot is taken.
(() => {
  if (window.__moodbook) return;

  const Z = '2147483647';
  const ACCENT = '#3ce0cf'; // turquoise
  const ON_ACCENT = '#062a26';
  const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
  let active = null; // teardown function of the running picker
  let lastElement = null;

  function host(id) {
    const el = document.createElement('moodbook-ui');
    el.id = id;
    el.style.cssText = `all: initial; position: fixed; inset: 0; z-index: ${Z}; pointer-events: none;`;
    const root = el.attachShadow({ mode: 'closed' });
    (document.documentElement || document.body).appendChild(el);
    return { el, root };
  }

  const nextPaint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 40))));

  function viewportInfo() {
    const de = document.documentElement;
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scroll: { x: window.scrollX, y: window.scrollY },
      doc: {
        width: Math.max(de.scrollWidth, document.body ? document.body.scrollWidth : 0, window.innerWidth),
        height: Math.max(de.scrollHeight, document.body ? document.body.scrollHeight : 0, window.innerHeight),
      },
      dpr: window.devicePixelRatio || 1,
    };
  }

  function rectOf(el) {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  }

  function send(msg) {
    try { chrome.runtime.sendMessage(msg); } catch { /* extension reloaded */ }
  }

  const BASE_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font: 12px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; }
    .hint { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); background: #17181a; color: #ecebe6;
      padding: 7px 12px; border-radius: 8px; border: 1px solid #2a2c2f; box-shadow: 0 4px 16px rgba(0,0,0,.4); white-space: nowrap; pointer-events: none; }
    .hint b { color: ${ACCENT}; font-weight: 600; font-family: ${MONO}; }
    .label { position: fixed; background: ${ACCENT}; color: ${ON_ACCENT}; font: 500 11px/1.3 ${MONO}; padding: 2px 6px; border-radius: 4px; white-space: nowrap;
      pointer-events: none; font-variant-numeric: tabular-nums; }
  `;

  // ---- select area -------------------------------------------------------
  async function selectArea(session, recordSeconds = 0) {
    const record = Number(recordSeconds) > 0;
    stop();
    await hideToast();
    const { el, root } = host('moodbook-select');
    el.style.pointerEvents = 'auto';
    el.style.cursor = 'crosshair';
    root.innerHTML = `<style>${BASE_CSS}
      .shade { position: fixed; inset: 0; background: rgba(15,16,17,.55); }
      .box { position: fixed; display: none; outline: 1px solid ${ACCENT}; box-shadow: 0 0 0 100vmax rgba(15,16,17,.55); }
    </style><div class="shade"></div><div class="box"></div><div class="label" style="display:none"></div>
    <div class="hint">${record ? `Drag to record up to ${recordSeconds}s · Enter saves early` : 'Drag to select an area'} · <b>Esc</b> to cancel</div>`;
    const shade = root.querySelector('.shade');
    const box = root.querySelector('.box');
    const label = root.querySelector('.label');
    let start = null; let rect = null;

    const toRect = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
    const draw = () => {
      shade.style.display = 'none';
      Object.assign(box.style, { display: 'block', left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
      label.style.display = 'block';
      label.textContent = `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
      const below = rect.y + rect.height + 24 < window.innerHeight;
      label.style.left = `${Math.min(rect.x, window.innerWidth - 90)}px`;
      label.style.top = `${below ? rect.y + rect.height + 6 : Math.max(4, rect.y - 24)}px`;
    };
    const down = (e) => { if (e.button !== 0 || (record && !e.isTrusted)) return; e.preventDefault(); start = { x: e.clientX, y: e.clientY }; rect = null; };
    const move = (e) => { if (!start || (record && !e.isTrusted)) return; e.preventDefault(); rect = toRect(start, { x: e.clientX, y: e.clientY }); draw(); };
    const up = async (e) => {
      if (!start || (record && !e.isTrusted)) return;
      e.preventDefault();
      const r = rect; start = null;
      if (!r || r.width < 4 || r.height < 4) { rect = null; box.style.display = 'none'; label.style.display = 'none'; shade.style.display = 'block'; return; }
      const info = viewportInfo();
      teardown();
      if (record) return recordArea(session, r, info);
      await nextPaint();
      send({ type: 'tv-picked', session, mode: 'region', rect: r, ...info });
    };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(session); } };
    el.addEventListener('mousedown', down);
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
    window.addEventListener('keydown', key, true);
    function teardown() {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', up, true);
      window.removeEventListener('keydown', key, true);
      el.remove();
      active = null;
    }
    active = teardown;
  }

  function recordArea(session, rect, info) {
    const port = chrome.runtime.connect({ name: 'record-area' });
    const { el, root } = host('moodbook-record');
    const { x, y, width, height } = rect;
    const hint = document.createElement('div');
    root.innerHTML = `<style>${BASE_CSS}</style><div style="position:fixed;left:${x}px;top:${y}px;width:${width}px;height:${height}px;outline:2px solid #ff5656;outline-offset:3px"></div>`;
    hint.className = 'hint';
    hint.style.boxShadow = 'none';
    hint.textContent = 'Starting recording… · Esc cancels';
    // Keep all instructions outside the crop, even for a full-height selection.
    if (y >= 54) hint.style.top = '8px';
    else if (innerHeight - y - height >= 54) { hint.style.top = 'auto'; hint.style.bottom = '8px'; }
    else hint.hidden = true;
    root.append(hint);
    let timer, ready = false;
    const cancel = () => {
      cleanup();
      port.disconnect();
      toast('Recording cancelled.');
    };
    const key = (e) => {
      if (!e.isTrusted || !['Enter', 'Escape'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') return cancel();
      if (ready) {
        ready = false;
        clearInterval(timer);
        hint.textContent = 'Finishing…';
        port.postMessage({ type: 'stop' });
      }
    };
    function cleanup() {
      clearInterval(timer);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', cancel);
      window.removeEventListener('pagehide', cancel);
      document.removeEventListener('visibilitychange', cancel);
      el.remove();
      if (active === cancel) active = null;
    }
    active = cancel;
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', cancel);
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', cancel);
    port.onDisconnect.addListener(cleanup);
    port.onMessage.addListener((msg) => {
      if (msg.type === 'saving') { cleanup(); return; }
      ready = true;
      const end = Date.now() + msg.seconds * 1000;
      const tick = () => {
        const left = Math.ceil((end - Date.now()) / 1000);
        hint.textContent = left > 0 ? `● REC · ${left}s · Enter saves · Esc cancels` : 'Finishing…';
      };
      tick();
      timer = setInterval(tick, 250);
    });
    port.postMessage({ type: 'start', session, rect, ...info });
  }

  // ---- pick element ------------------------------------------------------
  async function pickElement(session) {
    stop();
    await hideToast();
    const { el, root } = host('moodbook-pick');
    root.innerHTML = `<style>${BASE_CSS}
      .hl { position: fixed; display: none; outline: 2px solid ${ACCENT}; background: rgba(60,224,207,.12); border-radius: 2px; }
    </style><div class="hl"></div><div class="label" style="display:none"></div>
    <div class="hint">Click an element to save it · <b>↑</b> parent · <b>↓</b> back · <b>Esc</b> to cancel</div>`;
    const hl = root.querySelector('.hl');
    const label = root.querySelector('.label');
    let current = null; const trail = [];
    const prevCursor = document.documentElement.style.cursor;
    document.documentElement.style.cursor = 'crosshair';

    const show = (target) => {
      current = target;
      if (!target) { hl.style.display = 'none'; label.style.display = 'none'; return; }
      const r = target.getBoundingClientRect();
      Object.assign(hl.style, { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      const name = target.tagName.toLowerCase() + (target.id ? `#${target.id}` : '')
        + (typeof target.className === 'string' && target.className.trim() ? `.${target.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '');
      label.textContent = `${name.slice(0, 60)}  ${Math.round(r.width)} × ${Math.round(r.height)}`;
      label.style.display = 'block';
      label.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - 220))}px`;
      label.style.top = `${r.top > 26 ? r.top - 22 : Math.min(window.innerHeight - 22, r.bottom + 4)}px`;
    };
    const targetAt = (x, y) => {
      const t = document.elementFromPoint(x, y);
      return t && t !== el && t !== document.documentElement ? t : null;
    };
    const move = (e) => { trail.length = 0; show(targetAt(e.clientX, e.clientY)); };
    const scroll = () => { if (current) show(current); };
    const block = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    const click = async (e) => {
      block(e);
      const target = current || targetAt(e.clientX, e.clientY);
      if (!target) return;
      teardown();
      lastElement = target;
      await capture(session, target);
    };
    const key = (e) => {
      if (e.key === 'Escape') { block(e); cancel(session); return; }
      if (e.key === 'ArrowUp' && current && current.parentElement && current.parentElement !== document.documentElement) {
        block(e); trail.push(current); show(current.parentElement);
      } else if (e.key === 'ArrowDown' && trail.length) {
        block(e); show(trail.pop());
      } else if (e.key === 'Enter' && current) {
        click(e);
      }
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('click', click, true);
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'dblclick']) window.addEventListener(t, block, true);
    window.addEventListener('keydown', key, true);
    function teardown() {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('click', click, true);
      for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'dblclick']) window.removeEventListener(t, block, true);
      window.removeEventListener('keydown', key, true);
      document.documentElement.style.cursor = prevCursor;
      el.remove();
      active = null;
    }
    active = teardown;
  }

  /** Brings the element on screen when it can fit, then reports its box. */
  async function capture(session, target) {
    const r0 = target.getBoundingClientRect();
    if (r0.width <= window.innerWidth && r0.height <= window.innerHeight) {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    await nextPaint();
    send({ type: 'tv-picked', session, mode: 'element', rect: rectOf(target), ...viewportInfo() });
  }

  function cancel(session) {
    stop();
    send({ type: 'tv-cancelled', session });
  }

  function stop() {
    if (active) active();
  }

  /** Finds the image the user right-clicked (by its address) and reports its box like a picked element. */
  async function measureImage(session, src) {
    const imgs = [...document.images];
    const target = imgs.find((i) => i.currentSrc === src || i.src === src)
      || [...document.querySelectorAll('picture source, video')].map((s) => s.closest('picture')?.querySelector('img') || s).find((s) => s.currentSrc === src || s.poster === src);
    if (!target) return { ok: false };
    lastElement = target;
    capture(session, target);
    return { ok: true };
  }

  /** Box of the last picked element in document coordinates (measured again, after the page may have moved). */
  function measureLast() {
    if (!lastElement || !lastElement.isConnected) return null;
    return { rect: rectOf(lastElement), ...viewportInfo() };
  }

  // ---- toast -------------------------------------------------------------
  let toastEl = null; let toastTimer = 0;
  function toast(text, kind = 'ok', link = '') {
    if (toastEl) toastEl.remove();
    clearTimeout(toastTimer);
    const { el, root } = host('moodbook-toast');
    el.style.inset = 'auto 16px 16px auto';
    root.innerHTML = `<style>${BASE_CSS}
      .t { pointer-events: auto; display: flex; gap: 8px; align-items: center; max-width: 360px; padding: 10px 14px; border-radius: 10px;
        background: #17181a; color: #ecebe6; border: 1px solid #2a2c2f; box-shadow: 0 6px 24px rgba(0,0,0,.45); font-size: 13px; animation: in .18s ease-out; }
      .t.err { border-color: #ff6b6b; }
      .t.err .dot { background: #ff6b6b; border-color: #ff6b6b; }
      .dot { width: 12px; height: 12px; border-radius: 50%; border: 2.5px solid ${ACCENT}; flex: none; }
      a { color: ${ACCENT}; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
      @keyframes in { from { transform: translateY(8px); opacity: 0; } }
    </style><div class="t"><span class="dot"></span><span class="msg"></span></div>`;
    const t = root.querySelector('.t');
    if (kind === 'error') t.classList.add('err');
    const msg = root.querySelector('.msg');
    msg.textContent = text;
    if (link) {
      const a = document.createElement('a');
      a.textContent = 'Open';
      a.href = link; a.target = '_blank'; a.rel = 'noopener';
      msg.append(' · ', a);
    }
    toastEl = el;
    toastTimer = setTimeout(() => { el.remove(); if (toastEl === el) toastEl = null; }, kind === 'error' ? 5000 : 2500);
  }

  /** Removes the toast so it does not end up in the next screenshot; waits for the repaint if there was one. */
  async function hideToast() {
    if (!toastEl) return;
    clearTimeout(toastTimer);
    toastEl.remove(); toastEl = null;
    await nextPaint();
  }

  window.__moodbook = { selectArea, pickElement, measureImage, measureLast, toast, hideToast, stop };
})();
