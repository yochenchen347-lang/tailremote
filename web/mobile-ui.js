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
    body.append(row, dragLockBtn, scrollStrip, modeBtn, opacity);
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

    let dragLocked = false;
    const setDragLock = (on) => {
      if (dragLocked === on) return;
      dragLocked = on;
      dragLockBtn.classList.toggle('active', on);
      dragLockBtn.setAttribute('aria-pressed', String(on));
      leftBtn.classList.toggle('held', on);
      if (on) input.mouseButtonDown(0);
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
      const release = (e) => {
        if (activeId == null || (e?.pointerId != null && e.pointerId !== activeId)) return;
        activeId = null;
        if (!(code === 0 && dragLocked)) {
          btn.classList.remove('held');
          input.mouseButtonUp(code);
        }
      };
      btn.addEventListener('pointerdown', (e) => {
        stop(e);
        if (activeId != null || (code === 0 && dragLocked)) return;
        activeId = e.pointerId;
        btn.classList.add('held');
        try { btn.setPointerCapture?.(e.pointerId); } catch {}
        input.mouseButtonDown(code);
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
