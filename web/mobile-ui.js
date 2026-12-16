import { t } from './i18n.js';

const $ = (id) => document.getElementById(id);

function el(tag, text, css) {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  if (css) n.className = css;
  return n;
}

export function installMobileUI({
  touchViewer,
  zoom,
  input,
  getHost,
  getPrefs,
  save,
  closePanel,
}) {
  const mouseDock = $('mouseDock');
  const dockKeyboard = $('dockKeyboard');
  const mouseButton = $('mouseButton');
  const keyBar = $('keyBar');
  const softKeyboard = $('softKeyboard');
  let floatingBar = null;
  let updateFloatingMode = null;

  function refreshTouchMode() {
    if (!touchViewer) {
      if (floatingBar) floatingBar.hidden = true;
      mouseDock.hidden = true;
      if (dockKeyboard) dockKeyboard.hidden = true;
      return;
    }
    const prefs = getPrefs();
    if (!prefs) return;
    const mouseOn = prefs.touch !== 'direct';
    const kbOpen = !keyBar.hidden;
    mouseDock.hidden = !mouseOn || kbOpen;
    if (floatingBar) floatingBar.hidden = kbOpen;
    updateFloatingMode?.();
    if (dockKeyboard) dockKeyboard.hidden = !mouseOn || kbOpen;
    mouseButton.setAttribute('aria-pressed', String(mouseOn));
    if (mouseOn) input.showCursor();
    else input.syncCursor();
  }

  mouseButton.onclick = () => {
    const prefs = getPrefs();
    if (!prefs) return;
    prefs.touch = prefs.touch === 'direct' ? 'trackpad' : 'direct';
    save();
    refreshTouchMode();
  };

  let draggingCount = 0;
  for (const btn of mouseDock.querySelectorAll('[data-mouse-btn]')) {
    const code = Number(btn.dataset.mouseBtn);
    let activeDrag = null;
    const release = (e) => {
      if (activeDrag && e?.pointerId != null && e.pointerId !== activeDrag.id) return;
      const wasMoved = Boolean(activeDrag?.moved);
      activeDrag = null;
      if (wasMoved) {
        draggingCount = Math.max(0, draggingCount - 1);
        if (draggingCount === 0) {
          mouseDock.classList.remove('dragging');
          mouseDock.style.setProperty('--dock-tx', '0px');
          mouseDock.style.setProperty('--dock-ty', '0px');
          mouseDock.style.transition = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
          mouseDock.style.transform = '';
        }
      }
      if (!btn.classList.contains('held')) return;
      btn.classList.remove('held');
      if (e?.pointerId != null && btn.hasPointerCapture?.(e.pointerId)) {
        btn.releasePointerCapture(e.pointerId);
      }
      input.mouseButtonUp(code);
    };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activeDrag) return;
      btn.classList.add('held');
      try { btn.setPointerCapture?.(e.pointerId); } catch {}
      activeDrag = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        moved: false,
      };
      input.mouseButtonDown(code);
    });
    btn.addEventListener('pointermove', (e) => {
      if (!activeDrag || e.pointerId !== activeDrag.id) return;
      e.preventDefault();
      e.stopPropagation();
      const ox = e.clientX - activeDrag.startX;
      const oy = e.clientY - activeDrag.startY;
      if (!activeDrag.moved) {
        if (Math.hypot(ox, oy) < 3) return;
        activeDrag.moved = true;
        draggingCount += 1;
        mouseDock.classList.add('dragging');
      }
      const tx = (14 * Math.tanh(ox / 60)).toFixed(2);
      const ty = ((oy < 0 ? 6 : 2) * Math.tanh(oy / 50)).toFixed(2);
      mouseDock.style.setProperty('--dock-tx', tx + 'px');
      mouseDock.style.setProperty('--dock-ty', ty + 'px');
      mouseDock.style.transition = 'none';
      mouseDock.style.transform = `translate3d(calc(-50% + ${tx}px), ${ty}px, 0) scale(var(--dock-scale, 1))`;
      const dx = e.clientX - activeDrag.lastX;
      const dy = e.clientY - activeDrag.lastY;
      activeDrag.lastX = e.clientX;
      activeDrag.lastY = e.clientY;
      input.dragTrackpad(dx, dy);
    });
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
  }

  const mouseWheel = $('mouseWheel');
  if (mouseWheel) {
    let wheelDrag = null;
    let wheelOffset = 0;
    const tickWheelHold = (now) => {
      if (!wheelDrag) return;
      const dt = Math.min(0.05, Math.max(0, (now - wheelDrag.lastTickAt) / 1000));
      wheelDrag.lastTickAt = now;
      const offset = wheelDrag.currentY - wheelDrag.startY;
      const absOffset = Math.abs(offset);
      if (absOffset >= 20 && now - wheelDrag.lastMoveAt >= 280 && dt > 0) {
        const excess = Math.min(48, absOffset - 20);
        const speed = 110 + excess * 9;
        const step = Math.sign(offset) * speed * dt;
        wheelOffset = (wheelOffset + step * 0.45) % 600;
        mouseWheel.style.setProperty('--wheel-offset', wheelOffset.toFixed(1) + 'px');
        input.scroll(0, step);
      }
      wheelDrag.autoRaf = requestAnimationFrame(tickWheelHold);
    };
    const endWheel = (e, triggerTap) => {
      if (!wheelDrag || (e && wheelDrag.id !== e.pointerId)) return;
      const wasScrolled = wheelDrag.scrolled;
      if (wheelDrag.autoRaf) cancelAnimationFrame(wheelDrag.autoRaf);
      if (e?.pointerId != null && mouseWheel.hasPointerCapture?.(e.pointerId)) {
        mouseWheel.releasePointerCapture(e.pointerId);
      }
      mouseWheel.classList.remove('held', 'scrolling');
      wheelDrag = null;
      if (triggerTap && !wasScrolled) {
        input.mouseButtonDown(1);
        input.mouseButtonUp(1);
      }
    };
    mouseWheel.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      try { mouseWheel.setPointerCapture?.(e.pointerId); } catch {}
      mouseWheel.classList.add('held');
      const now = performance.now();
      wheelDrag = {
        id: e.pointerId,
        startY: e.clientY,
        lastY: e.clientY,
        currentY: e.clientY,
        scrolled: false,
        lastMoveAt: now,
        lastTickAt: now,
        autoRaf: 0,
      };
    });
    mouseWheel.addEventListener('pointermove', (e) => {
      if (!wheelDrag || wheelDrag.id !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      const dy = e.clientY - wheelDrag.lastY;
      wheelDrag.currentY = e.clientY;
      if (!wheelDrag.scrolled) {
        if (Math.abs(e.clientY - wheelDrag.startY) < 4) return;
        wheelDrag.scrolled = true;
        mouseWheel.classList.remove('held');
        mouseWheel.classList.add('scrolling');
        wheelDrag.lastTickAt = performance.now();
        wheelDrag.autoRaf = requestAnimationFrame(tickWheelHold);
      }
      if (Math.abs(dy) >= 0.5) {
        wheelDrag.lastMoveAt = performance.now();
      }
      wheelDrag.lastY = e.clientY;
      wheelOffset = (wheelOffset + dy) % 600;
      mouseWheel.style.setProperty('--wheel-offset', wheelOffset.toFixed(1) + 'px');
      input.scroll(0, dy * 2.2);
    });
    mouseWheel.addEventListener('pointerup', (e) => endWheel(e, true));
    mouseWheel.addEventListener('pointercancel', (e) => endWheel(e, false));
    mouseWheel.addEventListener('lostpointercapture', (e) => endWheel(e, false));
  }


  // OSLink-style floating mouse bar: draggable, collapsible, adjustable opacity.
  if (touchViewer && typeof document.createElement === 'function' && document.body) {
    const storeKey = 'tailremote.floatingMouse';
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(storeKey) || '{}'); } catch {}
    const persist = () => {
      try {
        localStorage.setItem(storeKey, JSON.stringify({
          left: floatingBar.style.left, top: floatingBar.style.top,
          opacity: Number(opacity.value), collapsed: floatingBar.classList.contains('collapsed'),
        }));
      } catch {}
    };
    floatingBar = el('div', null, 'floatingMouseBar touch-only');
    floatingBar.setAttribute('role', 'group');
    floatingBar.setAttribute('aria-label', 'Floating mouse controls');
    const header = el('div', null, 'fmbHeader');
    const grip = el('span', '⠿', 'fmbGrip');
    grip.setAttribute('aria-hidden', 'true');
    const collapseBtn = el('button', saved.collapsed ? '+' : '−', 'fmbCollapse');
    collapseBtn.type = 'button';
    collapseBtn.setAttribute('aria-label', 'Collapse or expand floating mouse bar');
    collapseBtn.setAttribute('aria-expanded', String(!saved.collapsed));
    header.append(grip, collapseBtn);
    const body = el('div', null, 'fmbBody');
    const row = el('div', null, 'fmbRow');
    const leftBtn = el('button', 'L', 'fmbBtn fmbLeft');
    const rightBtn = el('button', 'R', 'fmbBtn fmbRight');
    leftBtn.type = rightBtn.type = 'button';
    leftBtn.setAttribute('aria-label', 'Left click, hold to keep pressed');
    rightBtn.setAttribute('aria-label', 'Right click');
    row.append(leftBtn, rightBtn);
    const dragLockBtn = el('button', 'Drag', 'fmbBtn fmbDragLock');
    dragLockBtn.type = 'button';
    dragLockBtn.setAttribute('aria-label', 'Drag lock: keep left button held');
    dragLockBtn.setAttribute('aria-pressed', 'false');
    const scrollStrip = el('div', null, 'fmbScroll');
    scrollStrip.setAttribute('role', 'slider');
    scrollStrip.setAttribute('aria-label', 'Scroll strip');
    scrollStrip.setAttribute('aria-orientation', 'vertical');
    const scrollRidges = el('span', null, 'fmbScrollRidges');
    scrollRidges.setAttribute('aria-hidden', 'true');
    scrollStrip.append(scrollRidges);
    const modeBtn = el('button', '', 'fmbBtn fmbMode');
    modeBtn.type = 'button';
    modeBtn.setAttribute('aria-label', 'Toggle trackpad or direct touch mode');
    const opacity = document.createElement('input');
    opacity.type = 'range';
    opacity.min = '30';
    opacity.max = '100';
    opacity.step = '5';
    opacity.value = String(Math.min(100, Math.max(30, Number(saved.opacity) || 90)));
    opacity.className = 'fmbOpacity';
    opacity.setAttribute('aria-label', 'Floating mouse bar opacity');
    const fpsBtn = el('button', 'FPS', 'fmbBtn fmbFps');
    const padBtn = el('button', 'Pad', 'fmbBtn fmbPad');
    fpsBtn.type = padBtn.type = 'button';
    fpsBtn.setAttribute('aria-label', 'Toggle relative FPS mouse mode');
    fpsBtn.setAttribute('aria-pressed', 'false');
    padBtn.setAttribute('aria-label', 'Toggle on-screen gamepad');
    padBtn.setAttribute('aria-pressed', 'false');
    const fpsPadRow = el('div', null, 'fmbRow');
    fpsPadRow.append(fpsBtn, padBtn);
    body.append(row, dragLockBtn, scrollStrip, modeBtn, fpsPadRow, opacity);
    floatingBar.append(header, body);
    if (saved.collapsed) floatingBar.classList.add('collapsed');
    if (saved.left) floatingBar.style.left = saved.left;
    if (saved.top) floatingBar.style.top = saved.top;
    floatingBar.style.opacity = String(Number(opacity.value) / 100);
    ($('viewer') || document.body).append(floatingBar);

    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    collapseBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    collapseBtn.onclick = (e) => {
      e.stopPropagation();
      const collapsed = floatingBar.classList.toggle('collapsed');
      collapseBtn.textContent = collapsed ? '+' : '−';
      collapseBtn.setAttribute('aria-expanded', String(!collapsed));
      persist();
    };
    opacity.addEventListener('input', () => {
      floatingBar.style.opacity = String(Number(opacity.value) / 100);
      persist();
    });
    opacity.addEventListener('pointerdown', (e) => e.stopPropagation());

    // Drag the whole bar by its header, clamped to the viewport.
    let barDrag = null;
    header.addEventListener('pointerdown', (e) => {
      if (e.target === collapseBtn) return;
      stop(e);
      const r = floatingBar.getBoundingClientRect();
      barDrag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
      try { header.setPointerCapture?.(e.pointerId); } catch {}
    });
    header.addEventListener('pointermove', (e) => {
      if (!barDrag || e.pointerId !== barDrag.id) return;
      stop(e);
      const parent = floatingBar.offsetParent?.getBoundingClientRect() || { left: 0, top: 0, width: innerWidth, height: innerHeight };
      const maxLeft = Math.max(0, parent.width - floatingBar.offsetWidth);
      const maxTop = Math.max(0, parent.height - floatingBar.offsetHeight);
      const left = Math.min(maxLeft, Math.max(0, e.clientX - parent.left - barDrag.dx));
      const top = Math.min(maxTop, Math.max(0, e.clientY - parent.top - barDrag.dy));
      floatingBar.style.left = left + 'px';
      floatingBar.style.top = top + 'px';
      floatingBar.style.right = 'auto';
    });
    const endBarDrag = (e) => {
      if (!barDrag || e.pointerId !== barDrag.id) return;
      barDrag = null;
      persist();
    };
    header.addEventListener('pointerup', endBarDrag);
    header.addEventListener('pointercancel', endBarDrag);

    let fpsOn = false;
    let dragLocked = false;
    let dragLockRel = false;
    const setDragLock = (on) => {
      if (dragLocked === on) return;
      dragLocked = on;
      dragLockBtn.classList.toggle('active', on);
      dragLockBtn.setAttribute('aria-pressed', String(on));
      leftBtn.classList.toggle('held', on);
      if (on) {
        dragLockRel = fpsOn;
        if (dragLockRel) input.mouseBtnRelDown(0);
        else input.mouseButtonDown(0);
      } else if (dragLockRel) input.mouseBtnRelUp(0);
      else input.mouseButtonUp(0);
    };
    dragLockBtn.addEventListener('pointerdown', stop);
    dragLockBtn.onclick = (e) => { e.stopPropagation(); setDragLock(!dragLocked); };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && dragLocked) {
        dragLocked = false;
        dragLockBtn.classList.remove('active');
        dragLockBtn.setAttribute('aria-pressed', 'false');
        leftBtn.classList.remove('held');
      }
    });

    const bindButton = (btn, code) => {
      let activeId = null;
      let activeRel = false;
      const release = (e) => {
        if (activeId == null || (e?.pointerId != null && e.pointerId !== activeId)) return;
        activeId = null;
        if (!(code === 0 && dragLocked)) {
          btn.classList.remove('held');
          if (activeRel) input.mouseBtnRelUp(code);
          else input.mouseButtonUp(code);
        }
      };
      btn.addEventListener('pointerdown', (e) => {
        stop(e);
        if (activeId != null || (code === 0 && dragLocked)) return;
        activeId = e.pointerId;
        activeRel = fpsOn;
        btn.classList.add('held');
        try { btn.setPointerCapture?.(e.pointerId); } catch {}
        if (activeRel) input.mouseBtnRelDown(code);
        else input.mouseButtonDown(code);
      });
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    };
    bindButton(leftBtn, 0);
    bindButton(rightBtn, 2);

    let scrollDrag = null;
    let scrollOffset = 0;
    scrollStrip.addEventListener('pointerdown', (e) => {
      stop(e);
      scrollDrag = { id: e.pointerId, lastY: e.clientY };
      scrollStrip.classList.add('scrolling');
      try { scrollStrip.setPointerCapture?.(e.pointerId); } catch {}
    });
    scrollStrip.addEventListener('pointermove', (e) => {
      if (!scrollDrag || e.pointerId !== scrollDrag.id) return;
      stop(e);
      const dy = e.clientY - scrollDrag.lastY;
      scrollDrag.lastY = e.clientY;
      if (dy) {
        scrollOffset = (scrollOffset + dy) % 600;
        scrollStrip.style.setProperty('--fmb-scroll-offset', scrollOffset.toFixed(1) + 'px');
        input.scroll(0, dy * 2.2);
      }
    });
    const endScroll = (e) => {
      if (!scrollDrag || e.pointerId !== scrollDrag.id) return;
      scrollDrag = null;
      scrollStrip.classList.remove('scrolling');
    };
    scrollStrip.addEventListener('pointerup', endScroll);
    scrollStrip.addEventListener('pointercancel', endScroll);
    scrollStrip.addEventListener('lostpointercapture', endScroll);

    updateFloatingMode = () => {
      const prefs = getPrefs();
      modeBtn.textContent = prefs?.touch === 'direct' ? 'Direct' : 'Trackpad';
      modeBtn.setAttribute('aria-pressed', String(prefs?.touch !== 'direct'));
    };
    modeBtn.addEventListener('pointerdown', stop);
    modeBtn.onclick = (e) => {
      e.stopPropagation();
      const prefs = getPrefs();
      if (!prefs) return;
      prefs.touch = prefs.touch === 'direct' ? 'trackpad' : 'direct';
      save();
      refreshTouchMode();
    };
    updateFloatingMode();

    // ---- Relative / FPS mode touch layer ----
    const viewerEl = $('viewer') || document.body;
    const relLayer = el('div', null, 'relTouchLayer');
    relLayer.hidden = true;
    relLayer.setAttribute('aria-hidden', 'true');
    viewerEl.append(relLayer);
    let relDrag = null;
    relLayer.addEventListener('pointerdown', (e) => {
      stop(e);
      if (relDrag) return;
      relDrag = { id: e.pointerId, lastX: e.clientX, lastY: e.clientY };
      try { relLayer.setPointerCapture?.(e.pointerId); } catch {}
    });
    relLayer.addEventListener('pointermove', (e) => {
      if (!relDrag || e.pointerId !== relDrag.id) return;
      stop(e);
      const dx = (e.clientX - relDrag.lastX) * 1.6;
      const dy = (e.clientY - relDrag.lastY) * 1.6;
      relDrag.lastX = e.clientX;
      relDrag.lastY = e.clientY;
      if (dx || dy) input.mouseRel(dx, dy);
    });
    const endRelDrag = (e) => {
      if (relDrag && e.pointerId === relDrag.id) relDrag = null;
    };
    relLayer.addEventListener('pointerup', endRelDrag);
    relLayer.addEventListener('pointercancel', endRelDrag);
    relLayer.addEventListener('lostpointercapture', endRelDrag);
    // Belt and braces: keep raw touches from reaching the stage gesture handlers.
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'])
      relLayer.addEventListener(type, (e) => { e.preventDefault(); e.stopPropagation(); }, { passive: false });

    const setFps = (on) => {
      fpsOn = on;
      input.setRelativeMode(on);
      fpsBtn.classList.toggle('active', on);
      fpsBtn.setAttribute('aria-pressed', String(on));
      relLayer.hidden = !on;
      // The absolute-coordinate dock would fight relative mode; restore it on exit.
      if (on) mouseDock.hidden = true;
      else { relDrag = null; refreshTouchMode(); }
      viewerEl.classList?.toggle('relative-mode', on);
    };
    fpsBtn.addEventListener('pointerdown', stop);
    fpsBtn.onclick = (e) => { e.stopPropagation(); setFps(!fpsOn); };

    // ---- Virtual gamepad overlay (index 0) + physical gamepad polling ----
    const GP = {
      UP: 0x0001, DOWN: 0x0002, LEFT: 0x0004, RIGHT: 0x0008,
      START: 0x0010, BACK: 0x0020, LS: 0x0040, RS: 0x0080,
      LB: 0x0100, RB: 0x0200, A: 0x1000, B: 0x2000, X: 0x4000, Y: 0x8000,
    };
    const axisI16 = (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
    const vpad = { buttons: 0, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 };
    let padOn = false;
    let padResendTimer = 0;
    const sendVirtual = (flags = 1) => {
      input.sendGamepad({
        index: 0, buttons: vpad.buttons, lt: vpad.lt, rt: vpad.rt,
        lx: axisI16(vpad.lx), ly: axisI16(-vpad.ly),
        rx: axisI16(vpad.rx), ry: axisI16(-vpad.ry), flags,
      });
    };
    const padOverlay = el('div', null, 'vpadOverlay');
    padOverlay.hidden = true;
    padOverlay.setAttribute('role', 'group');
    padOverlay.setAttribute('aria-label', 'On-screen gamepad');
    viewerEl.append(padOverlay);

    const padButton = (label, css, onDown, onUp) => {
      const b = el('button', label, 'vpadBtn ' + css);
      b.type = 'button';
      b.setAttribute('aria-label', label);
      let activeId = null;
      const release = (e) => {
        if (activeId == null || (e?.pointerId != null && e.pointerId !== activeId)) return;
        activeId = null;
        b.classList.remove('held');
        onUp();
        if (padOn) sendVirtual();
      };
      b.addEventListener('pointerdown', (e) => {
        stop(e);
        if (activeId != null) return;
        activeId = e.pointerId;
        b.classList.add('held');
        try { b.setPointerCapture?.(e.pointerId); } catch {}
        onDown();
        if (padOn) sendVirtual();
      });
      b.addEventListener('pointerup', release);
      b.addEventListener('pointercancel', release);
      b.addEventListener('lostpointercapture', release);
      return b;
    };
    const bitButton = (label, css, bit) =>
      padButton(label, css, () => { vpad.buttons |= bit; }, () => { vpad.buttons &= ~bit; });
    const trigButton = (label, css, key) =>
      padButton(label, css, () => { vpad[key] = 255; }, () => { vpad[key] = 0; });

    const stick = (label, xKey, yKey) => {
      const base = el('div', null, 'vpadStick');
      base.setAttribute('role', 'slider');
      base.setAttribute('aria-label', label);
      const knob = el('span', label, 'vpadKnob');
      base.append(knob);
      let activeId = null;
      const update = (e) => {
        const r = base.getBoundingClientRect();
        const radius = Math.max(1, r.width / 2 - 6);
        let x = (e.clientX - (r.left + r.width / 2)) / radius;
        let y = (e.clientY - (r.top + r.height / 2)) / radius;
        const mag = Math.hypot(x, y);
        if (mag > 1) { x /= mag; y /= mag; }
        vpad[xKey] = x;
        vpad[yKey] = y;
        knob.style.transform = `translate(calc(-50% + ${(x * radius).toFixed(1)}px), calc(-50% + ${(y * radius).toFixed(1)}px))`;
        if (padOn) sendVirtual();
      };
      const release = (e) => {
        if (activeId == null || (e?.pointerId != null && e.pointerId !== activeId)) return;
        activeId = null;
        vpad[xKey] = 0;
        vpad[yKey] = 0;
        knob.style.transform = 'translate(-50%, -50%)';
        if (padOn) sendVirtual();
      };
      base.addEventListener('pointerdown', (e) => {
        stop(e);
        if (activeId != null) return;
        activeId = e.pointerId;
        try { base.setPointerCapture?.(e.pointerId); } catch {}
        update(e);
      });
      base.addEventListener('pointermove', (e) => {
        if (activeId == null || e.pointerId !== activeId) return;
        stop(e);
        update(e);
      });
      base.addEventListener('pointerup', release);
      base.addEventListener('pointercancel', release);
      base.addEventListener('lostpointercapture', release);
      return base;
    };

    const shoulders = el('div', null, 'vpadShoulders');
    shoulders.append(
      bitButton('LB', 'vpadShoulder', GP.LB),
      trigButton('LT', 'vpadShoulder', 'lt'),
      trigButton('RT', 'vpadShoulder', 'rt'),
      bitButton('RB', 'vpadShoulder', GP.RB),
    );
    const leftCluster = el('div', null, 'vpadCluster vpadLeft');
    const dpad = el('div', null, 'vpadDpad');
    dpad.append(
      el('span', null, 'vpadSpacer'),
      bitButton('▲', 'vpadDpadBtn', GP.UP),
      el('span', null, 'vpadSpacer'),
      bitButton('◀', 'vpadDpadBtn', GP.LEFT),
      el('span', null, 'vpadSpacer'),
      bitButton('▶', 'vpadDpadBtn', GP.RIGHT),
      el('span', null, 'vpadSpacer'),
      bitButton('▼', 'vpadDpadBtn', GP.DOWN),
      el('span', null, 'vpadSpacer'),
    );
    leftCluster.append(dpad, stick('LS', 'lx', 'ly'));
    const centerCluster = el('div', null, 'vpadCenter');
    centerCluster.append(
      bitButton('Back', 'vpadSmall', GP.BACK),
      bitButton('Start', 'vpadSmall', GP.START),
    );
    const rightCluster = el('div', null, 'vpadCluster vpadRight');
    const abxy = el('div', null, 'vpadAbxy');
    abxy.append(
      el('span', null, 'vpadSpacer'),
      bitButton('Y', 'vpadFace vpadY', GP.Y),
      el('span', null, 'vpadSpacer'),
      bitButton('X', 'vpadFace vpadX', GP.X),
      el('span', null, 'vpadSpacer'),
      bitButton('B', 'vpadFace vpadB', GP.B),
      el('span', null, 'vpadSpacer'),
      bitButton('A', 'vpadFace vpadA', GP.A),
      el('span', null, 'vpadSpacer'),
    );
    rightCluster.append(abxy, stick('RS', 'rx', 'ry'));
    padOverlay.append(shoulders, leftCluster, centerCluster, rightCluster);

    const setPad = (on) => {
      if (padOn === on) return;
      padOn = on;
      padBtn.classList.toggle('active', on);
      padBtn.setAttribute('aria-pressed', String(on));
      padOverlay.hidden = !on;
      if (on) {
        sendVirtual(1);
        // Re-send periodically so a dropped low-latency packet cannot stick a button.
        padResendTimer = setInterval(() => { if (!document.hidden && document.hasFocus?.() !== false) sendVirtual(1); }, 250);
      } else {
        clearInterval(padResendTimer);
        padResendTimer = 0;
        vpad.buttons = 0; vpad.lt = 0; vpad.rt = 0;
        vpad.lx = 0; vpad.ly = 0; vpad.rx = 0; vpad.ry = 0;
        sendVirtual(0);
      }
    };
    padBtn.addEventListener('pointerdown', stop);
    padBtn.onclick = (e) => { e.stopPropagation(); setPad(!padOn); };

    // Physical gamepad: index 0 normally, index 1 while the virtual pad owns index 0.
    const physMap = [
      [0, GP.A], [1, GP.B], [2, GP.X], [3, GP.Y], [4, GP.LB], [5, GP.RB],
      [8, GP.BACK], [9, GP.START], [10, GP.LS], [11, GP.RS],
      [12, GP.UP], [13, GP.DOWN], [14, GP.LEFT], [15, GP.RIGHT],
    ];
    let physRaf = 0;
    let physKey = null; // id + browser index of the pad we are streaming
    let physIndex = 0; // XInput index currently in use on the host
    let physLastSentKey = '';
    let physLastSentAt = 0;
    const physDisconnect = () => {
      if (physKey == null) return;
      physKey = null;
      physLastSentKey = '';
      input.sendGamepad({ index: physIndex, buttons: 0, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0, flags: 0 });
    };
    const deadAxis = (v) => {
      const n = Number(v) || 0;
      return Math.abs(n) < 0.03 ? 0 : Math.max(-1, Math.min(1, n));
    };
    const pollGamepad = () => {
      physRaf = 0;
      let pad = null;
      try {
        const pads = navigator.getGamepads?.() || [];
        pad = [...pads].find((g) => g && g.connected) || null;
      } catch {}
      if (!pad) {
        physDisconnect();
        return; // stop polling until gamepadconnected fires again
      }
      const key = pad.id + '#' + pad.index;
      const wantIndex = padOn ? 1 : 0;
      if (physKey != null && (physKey !== key || physIndex !== wantIndex)) physDisconnect();
      physKey = key;
      physIndex = wantIndex;
      let buttons = 0;
      for (const [i, bit] of physMap) if (pad.buttons?.[i]?.pressed) buttons |= bit;
      const trig = (i) => {
        const b = pad.buttons?.[i];
        const v = Math.round(Math.max(0, Math.min(1, b?.value || 0)) * 255);
        return v || (b?.pressed ? 255 : 0);
      };
      const state = {
        index: physIndex, buttons, lt: trig(6), rt: trig(7),
        lx: axisI16(deadAxis(pad.axes?.[0])),
        ly: axisI16(-deadAxis(pad.axes?.[1])),
        rx: axisI16(deadAxis(pad.axes?.[2])),
        ry: axisI16(-deadAxis(pad.axes?.[3])),
        flags: 1,
      };
      const sentKey = [state.buttons, state.lt, state.rt, state.lx, state.ly, state.rx, state.ry].join(',');
      const now = performance.now();
      if (sentKey !== physLastSentKey || now - physLastSentAt >= 250) {
        physLastSentKey = sentKey;
        physLastSentAt = now;
        input.sendGamepad(state);
      }
      physRaf = requestAnimationFrame(pollGamepad);
    };
    const ensureGamepadPolling = () => {
      if (physRaf || typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
      if (typeof requestAnimationFrame !== 'function') return;
      physRaf = requestAnimationFrame(pollGamepad);
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('gamepadconnected', ensureGamepadPolling);
      window.addEventListener('gamepaddisconnected', () => {
        // Poll once more: it sends flags=0 if our pad vanished, or keeps streaming another.
        ensureGamepadPolling();
        if (!physRaf) pollGamepad();
      });
      window.addEventListener('blur', () => {
        physDisconnect();
        if (padOn) sendVirtual(0);
      });
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        physDisconnect();
        if (padOn) sendVirtual(0);
      } else {
        if (padOn) sendVirtual(1);
        ensureGamepadPolling();
      }
    });
    ensureGamepadPolling();
  }

  function syncKeyBarPosition() {
    if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
    const vv = window.visualViewport;
    const kbOffset = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
    keyBar.style.setProperty('--kb-offset', kbOffset + 'px');
    const inset = keyBar.hidden ? 0 : kbOffset + (keyBar.offsetHeight || 44);
    zoom?.setKeyboardInset?.(inset, input.getAnchorClientY?.());
  }
  window.visualViewport?.addEventListener('resize', syncKeyBarPosition);
  window.visualViewport?.addEventListener('scroll', syncKeyBarPosition);

  const modButtons = new Map();
  input.onModifiersChange = () => {
    for (const [code, b] of modButtons) {
      b.setAttribute('aria-pressed', String(input.hasModifier(code)));
    }
  };

  function buildKeyBar() {
    keyBar.replaceChildren();
    modButtons.clear();
    const platform = getHost()?.platform;
    const isWin = platform === 'windows';
    const isLinux = platform === 'linux';
    const mods = isWin
      ? [
          ['ControlLeft', 'Ctrl'],
          ['MetaLeft', 'Win'],
          ['AltLeft', 'Alt'],
          ['ShiftLeft', 'Shift'],
        ]
      : isLinux
        ? [
            ['ControlLeft', 'Ctrl'],
            ['MetaLeft', 'Super'],
            ['AltLeft', 'Alt'],
            ['ShiftLeft', 'Shift'],
          ]
        : [
            ['ControlLeft', '⌃'],
            ['AltLeft', '⌥'],
            ['MetaLeft', '⌘'],
            ['ShiftLeft', '⇧'],
          ];
    const quickCombos =
      isWin || isLinux
        ? [
            ['ControlLeft', 'KeyC', '^C'],
            ['ControlLeft', 'KeyV', '^V'],
          ]
        : [
            ['MetaLeft', 'KeyC', '⌘C'],
            ['MetaLeft', 'KeyV', '⌘V'],
          ];

    const preventBlur = (btn) => {
      btn.addEventListener('pointerdown', (e) => e.preventDefault());
      btn.addEventListener('mousedown', (e) => e.preventDefault());
    };

    const addTap = (row, code, label) => {
      const b = el('button', label);
      b.type = 'button';
      preventBlur(b);
      b.onclick = () => input.keyTap(code);
      row.append(b);
    };

    const addMod = (row, code, label) => {
      const b = el('button', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(input.hasModifier(code)));
      preventBlur(b);
      b.onclick = () => input.toggleModifier(code);
      modButtons.set(code, b);
      row.append(b);
    };

    /* Row 1: Single-tap controls & grouped solid-triangle arrow cluster (zero horizontal scrolling) */
    const topRow = el('div', null, 'keyBarRow');
    addTap(topRow, 'Escape', 'Esc');
    addTap(topRow, 'Tab', 'Tab');
    const arrowGroup = el('div', null, 'keyBarArrows');
    for (const [code, label] of [
      ['ArrowUp', '▲'],
      ['ArrowDown', '▼'],
      ['ArrowLeft', '◀'],
      ['ArrowRight', '▶'],
    ]) {
      addTap(arrowGroup, code, label);
    }
    topRow.append(arrowGroup);
    addTap(topRow, 'Delete', 'Del');

    /* Row 2: One-shot sticky modifiers (physical keyboard order) + Copy/Paste + pinned Dismiss */
    const botRow = el('div', null, 'keyBarRow');
    for (const [code, label] of mods) addMod(botRow, code, label);
    for (const [modCode, keyCode, label] of quickCombos) {
      const b = el('button', label);
      b.type = 'button';
      preventBlur(b);
      b.onclick = () => input.keyCombo(modCode, keyCode);
      botRow.append(b);
    }

    const hideBtn = el('button', '⌄', 'keyBarHide');
    hideBtn.type = 'button';
    hideBtn.setAttribute('aria-label', t('keys.hide'));
    preventBlur(hideBtn);
    hideBtn.onclick = () => {
      input.closeSoftKeyboard();
      keyBar.hidden = true;
      $('keyboardButton').setAttribute('aria-pressed', 'false');
      zoom?.setKeyboardInset?.(0);
      refreshTouchMode();
    };
    botRow.append(hideBtn);
    keyBar.append(topRow, botRow);
  }

  softKeyboard.addEventListener('focus', () => {
    if (!touchViewer) return;
    buildKeyBar();
    keyBar.hidden = false;
    mouseDock.hidden = true;
    if (dockKeyboard) dockKeyboard.hidden = true;
    $('keyboardButton').setAttribute('aria-pressed', 'true');
    syncKeyBarPosition();
    setTimeout(syncKeyBarPosition, 120);
  });
  softKeyboard.addEventListener('blur', () => {
    keyBar.hidden = true;
    $('keyboardButton').setAttribute('aria-pressed', 'false');
    zoom?.setKeyboardInset?.(0);
    refreshTouchMode();
  });

  const toggleSoftKeyboard = () => {
    closePanel();
    if (input.isSoftKeyboardOpen()) {
      input.closeSoftKeyboard();
    } else {
      input.openSoftKeyboard();
    }
  };
  $('keyboardButton').onclick = toggleSoftKeyboard;
  if (dockKeyboard) {
    dockKeyboard.onclick = (e) => {
      e.stopPropagation();
      toggleSoftKeyboard();
    };
  }

  return { refreshTouchMode };
}
