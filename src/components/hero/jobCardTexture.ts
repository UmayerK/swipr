import * as THREE from 'three'
import type { Job } from '../../lib/jobs'

const W = 512
const H = 768
// supersample factor — renders the card at higher pixel density for crisp text
// while the on-screen plane size stays the same.
const SS = 3

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function hexToRgba(hex: string, a: number) {
  const h = hex.replace('#', '')
  const n = parseInt(h, 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return `rgba(${r}, ${g}, ${b}, ${a})`
}

/**
 * Renders a single job listing onto an offscreen canvas and returns it as a
 * THREE.CanvasTexture. Keeping the card content rasterised (rather than DOM)
 * lets us place crisp, fully-styled cards inside the 3D fan cheaply.
 */
export function createJobCardTexture(job: Job): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = W * SS
  canvas.height = H * SS
  const ctx = canvas.getContext('2d')!
  // draw in logical W×H coordinates; the backing store is SS× larger
  ctx.scale(SS, SS)

  // --- card background (dark glass) ---
  const grad = ctx.createLinearGradient(0, 0, W, H)
  grad.addColorStop(0, '#1c1a17')
  grad.addColorStop(1, '#0e0d0b')
  roundRect(ctx, 0, 0, W, H, 40)
  ctx.fillStyle = grad
  ctx.fill()

  // accent wash at the top
  const wash = ctx.createLinearGradient(0, 0, 0, 280)
  wash.addColorStop(0, hexToRgba(job.accent, 0.32))
  wash.addColorStop(1, hexToRgba(job.accent, 0))
  roundRect(ctx, 0, 0, W, H, 40)
  ctx.fillStyle = wash
  ctx.fill()

  // subtle border
  roundRect(ctx, 2, 2, W - 4, H - 4, 38)
  ctx.lineWidth = 2
  ctx.strokeStyle = hexToRgba(job.accent, 0.4)
  ctx.stroke()

  const pad = 46

  // --- logo chip ---
  roundRect(ctx, pad, pad, 110, 110, 28)
  ctx.fillStyle = hexToRgba(job.accent, 0.18)
  ctx.fill()
  roundRect(ctx, pad, pad, 110, 110, 28)
  ctx.lineWidth = 2
  ctx.strokeStyle = hexToRgba(job.accent, 0.6)
  ctx.stroke()
  ctx.fillStyle = job.accent
  ctx.font = '600 50px Inter, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(job.initials, pad + 55, pad + 58)

  // --- match badge ---
  ctx.textAlign = 'right'
  ctx.fillStyle = '#9ece6a'
  ctx.font = '600 30px Inter, sans-serif'
  ctx.fillText(`${job.match}% match`, W - pad, pad + 26)
  ctx.fillStyle = '#8a8377'
  ctx.font = '400 22px Inter, sans-serif'
  ctx.fillText('★ matched', W - pad, pad + 64)

  // --- role title (wrap up to 2 lines) ---
  ctx.textAlign = 'left'
  ctx.fillStyle = '#f5efe6'
  ctx.font = '600 52px "Cormorant Garamond", Georgia, serif'
  const titleY = 250
  wrapText(ctx, job.role, pad, titleY, W - pad * 2, 52, 2)

  // --- company · location ---
  ctx.fillStyle = '#cdbfa8'
  ctx.font = '500 30px Inter, sans-serif'
  ctx.fillText(job.company, pad, 410)
  ctx.fillStyle = '#8a8377'
  ctx.font = '400 26px Inter, sans-serif'
  ctx.fillText(job.location, pad, 452)

  // --- salary ---
  ctx.fillStyle = '#f5efe6'
  ctx.font = '600 36px Inter, sans-serif'
  ctx.fillText(job.salary, pad, 540)

  // --- tag pills ---
  let tx = pad
  const ty = 600
  ctx.font = '500 24px Inter, sans-serif'
  for (const tag of job.tags) {
    const tw = ctx.measureText(tag).width + 44
    roundRect(ctx, tx, ty, tw, 52, 26)
    ctx.fillStyle = hexToRgba(job.accent, 0.14)
    ctx.fill()
    ctx.fillStyle = '#e7ddcd'
    ctx.fillText(tag, tx + 22, ty + 27)
    tx += tw + 14
    if (tx > W - pad - 60) break
  }

  // --- swipe hint footer ---
  ctx.fillStyle = '#5a544b'
  ctx.font = '400 24px Inter, sans-serif'
  ctx.fillText('✕  skip', pad, H - 56)
  ctx.textAlign = 'right'
  ctx.fillStyle = job.accent
  ctx.fillText('apply  ✓', W - pad, H - 56)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 16
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number
) {
  const words = text.split(' ')
  let line = ''
  let lines = 0
  for (let i = 0; i < words.length; i++) {
    const test = line ? line + ' ' + words[i] : words[i]
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, y + lines * lineHeight)
      line = words[i]
      lines++
      if (lines >= maxLines - 1) {
        // last allowed line — dump the rest
        ctx.fillText(words.slice(i).join(' '), x, y + lines * lineHeight)
        return
      }
    } else {
      line = test
    }
  }
  ctx.fillText(line, x, y + lines * lineHeight)
}
