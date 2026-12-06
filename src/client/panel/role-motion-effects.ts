const smooth = (a: number, b: number, value: number) => {
  const t = Math.max(0, Math.min(1, (value - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const fractional = (v: number) => v - Math.floor(v)

/** A single, slow transformation pulse; no flashing or rotating card-border effects. */
export function drawRoleTransformation(canvas: HTMLCanvasElement, seconds: number) {
  const g = canvas.getContext('2d')
  if (!g) return
  const width = canvas.width, height = canvas.height
  g.clearRect(0, 0, width, height)
  if (width < 2 || height < 2 || !Number.isFinite(seconds)) return
  const time = (seconds % 24 + 24) % 24
  const charge = smooth(10.7, 12.3, time) * (1 - smooth(13.5, 14.3, time))
  const ultimate = smooth(13.1, 14.3, time) * (1 - smooth(22, 23.6, time))
  const returning = smooth(22, 22.6, time) * (1 - smooth(23.1, 24, time))
  const strength = charge + ultimate * .24 + returning * .32
  if (strength < .002) return
  const h = Math.min(height, width * 1.5) * .965
  const w = h / 1.5
  const ox = (width - w) / 2, oy = (height - h) / 2
  g.save()
  g.translate(ox, oy)
  g.scale(w, h)
  g.globalCompositeOperation = 'screen'

  // The narrow rising veil follows the character, leaving the face readable.
  if (charge > .02) {
    const p = smooth(11.8, 13.8, time)
    const y = .95 - .92 * p
    const veil = g.createLinearGradient(0, y - .11, 0, y + .1)
    veil.addColorStop(0, '#9cfbde00')
    veil.addColorStop(.46, `rgba(161,255,222,${charge * .13})`)
    veil.addColorStop(.5, `rgba(234,255,222,${charge * .5})`)
    veil.addColorStop(.55, `rgba(129,255,216,${charge * .18})`)
    veil.addColorStop(1, '#9cfbde00')
    g.fillStyle = veil
    g.beginPath()
    g.moveTo(.32, y - .1); g.bezierCurveTo(.44, y - .12, .69, y + .08, .79, y + .1)
    g.lineTo(.22, y + .1); g.closePath(); g.fill()
  }

  // Fine energy filaments gather from below, then slowly relax in the ultimate form.
  for (let j = 0; j < 9; j++) {
    const side = j % 2 ? 1 : -1
    const pulse = .5 + .5 * Math.sin(seconds * .8 + j * 1.4)
    const spread = .2 + j * .017
    const x = .5 + side * spread
    g.strokeStyle = `rgba(${j % 3 === 0 ? '237,249,199' : '133,252,216'},${strength * (.09 + pulse * .11)})`
    g.lineWidth = .0012
    g.beginPath()
    g.moveTo(.5 + side * .13, .94)
    g.bezierCurveTo(x + side * .07, .7, x - side * .09, .49, x + Math.sin(seconds + j) * .018, .2 + j * .035)
    g.stroke()
  }
  for (let j = 0; j < 52; j++) {
    const seed = fractional(Math.sin(j * 92.131 + 7) * 13849.33)
    const progress = fractional(seconds * (.07 + seed * .035) + j * .618)
    const side = j % 2 ? 1 : -1
    const x = .5 + side * (.12 + seed * .32) + Math.sin(seconds * .6 + j) * .018
    const y = .96 - progress * .92
    const alpha = Math.sin(progress * Math.PI) * strength * (.28 + seed * .35)
    g.fillStyle = `rgba(${j % 3 === 0 ? '247,246,199' : '174,255,222'},${alpha})`
    const size = .0015 + seed * .0019
    g.beginPath()
    if (j % 9 === 0) {
      const length = size * 3
      g.moveTo(x, y - length); g.lineTo(x + size, y); g.lineTo(x, y + length); g.lineTo(x - size, y)
    } else g.ellipse(x, y, size, size * .65, 0, 0, 2 * Math.PI)
    g.fill()
  }
  g.restore()
}
