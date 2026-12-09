<script setup>
import { onMounted, onUnmounted, ref, useTemplateRef } from 'vue'

defineProps({ active: Boolean })

const sourceUrl = `${import.meta.env.BASE_URL}images/guide-cutout.png`
const canvas = useTemplateRef('portrait-canvas')
const ready = ref(false)

// These coordinates use the original 1024 × 1536 illustration.
const crop = { x: 242, y: 0, width: 520, height: 1536 }
const eyes = [
  {
    opening: 'M424.5 249.4 C427.4 240.3 435.6 234.1 443.1 231.8 C450.5 229.2 458.8 231.1 463.3 236.5 C468.5 242.8 470.1 251.2 469.1 258.4 C464 263.8 457 266 450.1 268 C440.5 269.4 431.7 266.3 427.1 260.8 C424 257.1 423.3 253.2 424.5 249.4 Z',
    iris: 'M453.6 231.1 C462.8 229.6 468.3 239.3 469.2 250.3 C470.4 259.8 462.1 266.4 451.3 268.1 C444.1 265.7 438.4 258.5 436.3 250.6 C434.5 241.7 440.9 233.7 453.6 231.1 Z',
    lidArea: 'M412.8 247.8 C419.3 242.6 418.7 237.2 426.9 232.6 C434.2 225.5 449.9 222.7 458.6 225.4 C466.6 230.1 469.6 239.1 471.1 248.5 C472.9 256.8 471.2 262.7 464.7 266.3 C455.5 271.6 441.2 273 430 268.5 C423.6 264.3 419 258.1 412.8 247.8 Z',
    closedLine: 'M420.8 252.8 C432.8 262.1 450.9 260 466.2 251.5',
    x: 411, y: 222, width: 63, height: 52, closedY: 255,
  },
  {
    opening: 'M527.2 226.9 C529.2 218.9 535.7 211.9 542.7 209.1 C550.8 205.9 560.4 205.6 568.3 208.5 C573.9 211.1 577.1 214.3 578 217.5 C577.1 226 572.7 233.8 566.3 238 C561.1 241.7 554.9 244.2 547.7 244.8 C538.3 246.1 529 239.6 527.2 226.9 Z',
    iris: 'M546.6 208.5 C555.6 205.8 564.9 207.9 567.1 214.1 C570.7 220.8 569.3 230.4 564 237.9 C558.9 244.3 551.7 246.1 542.2 244.2 C537.9 240.1 534.7 233.6 533.9 227 C532.5 218.5 537.8 211.2 546.6 208.5 Z',
    lidArea: 'M521.3 218.3 C526 205.8 535.7 202 542.8 200.1 C552.5 197.4 569.8 198.8 575.7 204.1 C582.8 209.9 585.7 214.9 586.3 219.6 C582.1 224.3 577.6 235.6 566.1 242.1 C560.1 246.3 551.3 248.5 543.2 246.6 C530.5 243.7 525.6 232.4 521.3 218.3 Z',
    closedLine: 'M525.4 226.8 C541.8 236.9 561.6 234.3 578.9 223.4',
    x: 520, y: 197, width: 68, height: 52, closedY: 230,
  },
]

const original = new Image()
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
let context
let frame = 0
let blinkTimer = 0
let blinkStarted = 0
let currentX = 0
let currentY = 0
let targetX = 0
let targetY = 0

function drawEye(eye, x, y) {
  context.save()
  context.clip(eye.openingPath)

  const white = context.createLinearGradient(0, eye.y + 6, 0, eye.y + eye.height)
  white.addColorStop(0, '#b9adb9')
  white.addColorStop(.54, '#f2e5e5')
  white.addColorStop(1, '#fff5f2')
  context.fillStyle = white
  context.fillRect(eye.x, eye.y, eye.width, eye.height)

  // Move the original iris, including its highlights, behind the eyelid.
  context.translate(x, y)
  context.clip(eye.irisPath)
  context.drawImage(original, 0, 0)
  context.restore()
}

function drawBlink(eye, amount, x, y, moving) {
  context.save()
  context.clip(eye.lidPath)

  const skin = context.createLinearGradient(0, eye.y, 0, eye.y + eye.height)
  skin.addColorStop(0, '#f9ddcc')
  skin.addColorStop(.6, '#f8d1c1')
  skin.addColorStop(1, '#f3c4b5')
  context.fillStyle = skin
  context.fillRect(eye.x, eye.y, eye.width, eye.height)

  if (amount < .94) {
    context.save()
    context.translate(0, eye.closedY * amount)
    context.scale(1, 1 - amount)
    context.clip(eye.lidPath)
    context.drawImage(original, 0, 0)
    if (moving) drawEye(eye, x, y)
    context.restore()
  } else {
    context.strokeStyle = '#5d4853'
    context.lineWidth = 2.6
    context.lineCap = 'round'
    context.stroke(eye.closedPath)
  }
  context.restore()
}

function scheduleFrame() {
  if (context && !frame) frame = window.requestAnimationFrame(draw)
}

function draw(now) {
  frame = 0
  const seconds = blinkStarted ? (now - blinkStarted) / 185 : 1
  const blink = seconds < 1 ? Math.sin(Math.PI * seconds) ** 1.65 : 0
  if (seconds >= 1) blinkStarted = 0

  currentX += (targetX - currentX) * .24
  currentY += (targetY - currentY) * .24
  const moving = Math.abs(currentX) + Math.abs(currentY) > .32
  context.resetTransform()
  context.clearRect(0, 0, crop.width, crop.height)
  context.translate(-crop.x, -crop.y)
  context.drawImage(original, 0, 0)

  for (const eye of eyes) {
    if (blink > .015) drawBlink(eye, blink, currentX, currentY, moving)
    else if (moving) drawEye(eye, currentX, currentY)
  }

  const remaining = Math.abs(targetX - currentX) + Math.abs(targetY - currentY)
  if (blinkStarted || remaining > .08) scheduleFrame()
}

function moveEyes(event) {
  if (!context || reducedMotion.matches || event.pointerType === 'touch') return
  const box = canvas.value.getBoundingClientRect()
  const eyeX = box.left + box.width * .5
  const eyeY = box.top + box.height * .155
  targetX = Math.tanh((event.clientX - eyeX) / 180) * 7
  targetY = Math.tanh((event.clientY - eyeY) / 160) * 3.6
  scheduleFrame()
}

function returnGaze() {
  targetX = 0
  targetY = 0
  scheduleFrame()
}

function handlePointerOut(event) {
  if (!event.relatedTarget) returnGaze()
}

function scheduleBlink() {
  blinkTimer = window.setTimeout(() => {
    if (!document.hidden) {
      blinkStarted = performance.now()
      scheduleFrame()
    }
    scheduleBlink()
  }, 2600 + Math.random() * 3200)
}

function updateMotion() {
  window.clearTimeout(blinkTimer)
  if (!reducedMotion.matches && context) scheduleBlink()
  else {
    blinkStarted = 0
    currentX = currentY = targetX = targetY = 0
    scheduleFrame()
  }
}

onMounted(() => {
  original.onload = () => {
    context = canvas.value?.getContext('2d')
    if (!context) return
    for (const eye of eyes) {
      eye.openingPath = new Path2D(eye.opening)
      eye.irisPath = new Path2D(eye.iris)
      eye.lidPath = new Path2D(eye.lidArea)
      eye.closedPath = new Path2D(eye.closedLine)
    }
    draw(performance.now())
    ready.value = true
    updateMotion()
  }
  original.src = sourceUrl
  window.addEventListener('pointermove', moveEyes, { passive: true })
  window.addEventListener('pointerout', handlePointerOut, { passive: true })
  window.addEventListener('blur', returnGaze)
  reducedMotion.addEventListener('change', updateMotion)
})

onUnmounted(() => {
  original.onload = null
  window.clearTimeout(blinkTimer)
  window.cancelAnimationFrame(frame)
  window.removeEventListener('pointermove', moveEyes)
  window.removeEventListener('pointerout', handlePointerOut)
  window.removeEventListener('blur', returnGaze)
  reducedMotion.removeEventListener('change', updateMotion)
})
</script>

<template>
  <span class="guide-portrait" :class="{ 'portrait-active': active }" aria-hidden="true">
    <span class="portrait-inner">
      <span class="portrait-float">
        <canvas ref="portrait-canvas" v-show="ready" :width="crop.width" :height="crop.height"></canvas>
        <img v-if="!ready" class="portrait-fallback" :src="sourceUrl" alt="" draggable="false" />
      </span>
    </span>
  </span>
</template>

<style scoped>
.guide-portrait, .portrait-inner, .portrait-float {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
}
.guide-portrait {
  overflow: hidden;
  pointer-events: none;
}
.portrait-float {
  animation: portrait-float 5.4s ease-in-out infinite;
}
.portrait-active .portrait-inner {
  animation: portrait-greet .56s ease-in-out both;
}
.portrait-float canvas {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}
.portrait-fallback {
  max-width: none;
  position: absolute;
  width: 196.92%;
  height: 100%;
  inset: 0 auto auto -46.54%;
}
@keyframes portrait-float {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-1.6px); }
}
@keyframes portrait-greet {
  0%, 100% { transform: none; }
  45% { transform: translateY(-2px) rotate(-2deg); }
}
@media (prefers-reduced-motion: reduce) {
  .portrait-float, .portrait-active .portrait-inner { animation: none; }
}
</style>
