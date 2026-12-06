export function drawRoleDust(canvas: HTMLCanvasElement, x = 0.5, y = 0.4, phase = 0) {
  const w = Math.max(1, Math.round(canvas.clientWidth));
  const h = Math.max(1, Math.round(canvas.clientHeight));
  if (w < 2 || h < 2) return;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const g = canvas.getContext('2d');
  if (!g) return;
  g.clearRect(0, 0, w, h);

  const isUr = canvas.closest('.coverbtn')?.classList.contains('UR') === true;
  const count = isUr ? 120 : 68;

  for (let j = 0; j < count; j++) {
    let f = Math.sin(j * 13.331 + 4) * 21436.354;
    f -= Math.floor(f);
    const u = ((j * 53) % 119) / 119;
    const dep = ((j * 31) % 97) / 97;

    let px, py;
    if (isUr) {
      // UR：聚宝盆流沙弧线 + 升腾金尘
      px = (u + Math.sin(phase * 0.85 + dep * 12) * (0.005 + dep * 0.007) + (x - 0.5) * 0.032 * dep) * w;
      py = (0.93 - 0.26 * Math.pow(2 * Math.abs(u - 0.5), 2.5) - dep * dep * 0.22 + Math.sin(phase + u * 10) * 0.01 + (y - 0.4) * 0.035 * dep) * h;
    } else {
      // SSR：全画幅悬浮幻彩星芒
      const vPos = ((j * 71) % 107) / 107;
      px = (u + Math.sin(phase * 0.7 + j) * 0.008 + (x - 0.5) * 0.028 * dep) * w;
      py = (vPos + Math.cos(phase * 0.65 + j * 1.3) * 0.01 + (y - 0.4) * 0.028 * dep) * h;
    }

    const twinkle = 0.5 + 0.5 * Math.cos(j * 1.7 + phase * 1.6);
    const a = (isUr ? 0.28 : 0.2) + (isUr ? 0.65 : 0.58) * twinkle;

    if (isUr) {
      g.fillStyle = `rgba(255, ${212 + (j % 40)}, ${130 + (j % 70)}, ${a})`;
    } else {
      const hues = [`228,175,255`, `135,245,255`, `255,182,238`, `255,255,255`];
      g.fillStyle = `rgba(${hues[j % 4]}, ${a})`;
    }

    g.beginPath();
    g.arc(px, py, (isUr ? 0.45 : 0.4) + f * 1.05, 0, Math.PI * 2);
    g.fill();

    // 绘制璀璨十字星耀光芒
    if (j % (isUr ? 16 : 14) === 0 && twinkle > 0.55) {
      const l = (isUr ? 2.2 : 2.0) + f * 2.8 * twinkle;
      g.strokeStyle = isUr ? `rgba(255, 250, 220, ${a})` : `rgba(245, 238, 255, ${a})`;
      g.lineWidth = 0.85;
      g.beginPath();
      g.moveTo(px - l, py); g.lineTo(px + l, py);
      g.moveTo(px, py - l); g.lineTo(px, py + l);
      g.stroke();
    }
  }
}

let activeStop: (() => void) | undefined

/** Own the canvas and input listeners for one mounted card face. */
export function attachRoleHolo(cover: HTMLElement): () => void {
  const doc = cover.ownerDocument
  const parent = cover.parentElement
  const surface = cover.querySelector<HTMLCanvasElement>('canvas.dust')
  const view = doc.defaultView
  if (!parent || !view) return () => {}
  const button = parent
  const canvas = surface
  const win = view
  const reduced = win.matchMedia?.('(prefers-reduced-motion: reduce)')
  const abort = new win.AbortController()
  const options = { signal: abort.signal }
  let frame = 0
  let touchTimeout: number | undefined
  let phaseStart = 0
  let position = { x: 0.5, y: 0.4 }

  function stop() {
    win.clearTimeout(touchTimeout)
    if (frame) win.cancelAnimationFrame(frame)
    frame = 0
    if (activeStop !== stop) return
    activeStop = undefined
    cover.classList.remove('activeHolo')
    for (const name of ['px', 'py', 'rotX', 'rotY', 'shiftX', 'shiftY', 'angle']) {
      cover.style.removeProperty('--' + name)
    }
    if (canvas) drawRoleDust(canvas)
  }

  const bound = (value: number) => Math.min(1, Math.max(0, value))
  function point(x: number, y: number) {
    if (reduced?.matches || doc.hidden) return
    if (activeStop !== stop) {
      activeStop?.()
      activeStop = stop
      phaseStart = win.performance.now()
      cover.classList.add('activeHolo')
    }
    position = { x: bound(x), y: bound(y) }
    x = position.x
    y = position.y
    const set = (key: string, value: string) => cover.style.setProperty('--' + key, value)
    set('px', (x * 100).toFixed(1) + '%')
    set('py', (y * 100).toFixed(1) + '%')
    set('rotX', ((y - 0.5) * -6.5).toFixed(2) + 'deg')
    set('rotY', ((x - 0.5) * 6.5).toFixed(2) + 'deg')
    set('shiftX', ((x - 0.5) * 6).toFixed(1) + 'px')
    set('shiftY', ((y - 0.5) * 4.5).toFixed(1) + 'px')
    set('angle', (115 + (x - 0.5) * 90 + (y - 0.5) * 45).toFixed(1) + 'deg')
    if (canvas && !frame && typeof win.requestAnimationFrame === 'function') {
      const paint = (time: number) => {
        if (!cover.isConnected || reduced?.matches || doc.hidden || activeStop !== stop) {
          stop()
          return
        }
        drawRoleDust(canvas, position.x, position.y, (time - phaseStart) * 0.0018)
        frame = win.requestAnimationFrame(paint)
      }
      frame = win.requestAnimationFrame(paint)
    }
  }

  function pointer(e: PointerEvent) {
    const rect = button.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) point((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height)
  }

  button.addEventListener('pointermove', pointer, options)
  button.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') { win.clearTimeout(touchTimeout); pointer(e) }
  }, options)
  button.addEventListener('pointerup', e => {
    if (e.pointerType === 'touch' && activeStop === stop) {
      win.clearTimeout(touchTimeout)
      touchTimeout = win.setTimeout(stop, 1250)
    }
  }, options)
  button.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') stop() }, options)
  button.addEventListener('pointercancel', stop, options)
  button.addEventListener('focus', () => point(0.7, 0.4), options)
  button.addEventListener('blur', stop, options)
  button.addEventListener('keydown', e => {
    const directions: Record<string, [number, number]> = {
      ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12],
    }
    const move = directions[e.key]
    if (!move || reduced?.matches) return
    e.preventDefault()
    point(position.x + move[0], position.y + move[1])
  }, options)
  const reset = () => { if (doc.hidden || reduced?.matches) stop() }
  doc.addEventListener('visibilitychange', reset, options)
  reduced?.addEventListener?.('change', reset, options)
  const resize = () => { if (canvas) drawRoleDust(canvas) }
  const observer = win.ResizeObserver ? new win.ResizeObserver(resize) : undefined
  if (observer) observer.observe(cover)
  else win.addEventListener('resize', resize, options)
  resize()
  return () => { abort.abort(); observer?.disconnect(); stop() }
}
