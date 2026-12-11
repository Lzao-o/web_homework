<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

const musicUrl = '/music/home-bgm.mp3'
const audio = ref(null)
const playing = ref(false)
const blocked = ref(false)
const available = ref(true)
let unlockArmed = true

function removeUnlock() {
  document.removeEventListener('pointerdown', unlock)
  document.removeEventListener('keydown', unlock)
}

function disarm() {
  unlockArmed = false
  removeUnlock()
}

function unlock() {
  if (!unlockArmed) return
  disarm()
  if (available.value && audio.value?.paused) play()
}

async function play() {
  if (!audio.value) return
  audio.value.volume = 0.55
  try {
    await audio.value.play()
    blocked.value = false
  } catch {
    blocked.value = true
    playing.value = false
  }
}

function stopEvent(event) {
  event.stopPropagation()
}

async function toggle() {
  if (!audio.value) return
  disarm()
  if (!audio.value.paused) {
    audio.value.pause()
    return
  }
  await play()
}

onMounted(() => {
  play()
  document.addEventListener('pointerdown', unlock, { passive: true })
  document.addEventListener('keydown', unlock)
})

onBeforeUnmount(removeUnlock)
</script>

<template>
  <span class="music-player">
    <audio
      ref="audio"
      :src="musicUrl"
      loop
      preload="auto"
      hidden
      @play="playing = true; blocked = false"
      @pause="playing = false"
      @error="available = false"
    />
    <button
      v-if="available"
      type="button"
      class="music-toggle"
      :class="{ 'is-playing': playing }"
      :aria-pressed="playing"
      :aria-label="playing ? '暂停背景音乐' : '播放背景音乐'"
      :title="playing ? '暂停背景音乐' : blocked ? '浏览器阻止了自动播放，点击开始' : '播放背景音乐'"
      @pointerdown.stop="stopEvent"
      @keydown.stop="stopEvent"
      @click="toggle"
    >
      <span v-if="playing" class="music-bars" aria-hidden="true"><i /><i /><i /></span>
      <span v-else class="music-note" aria-hidden="true">♫</span>
    </button>
  </span>
</template>

<style scoped>
.music-player { display: inline-flex; flex: none; }
.music-toggle { display: inline-flex; align-items: center; justify-content: center; width: 38px; height: 38px; padding: 0; color: #245c95; background: #fff; border: 1px solid #c5ddf4; border-radius: 50%; box-shadow: 0 3px 12px #24486c1a; transition: color .18s ease, background .18s ease, border-color .18s ease; }
.music-toggle:hover { background: #eef7ff; }
.music-toggle.is-playing { color: #fff; background: #275f9d; border-color: #275f9d; }
.music-note { font-size: 1.1rem; line-height: 1; }
.music-bars { display: flex; align-items: flex-end; gap: 2px; height: 15px; }
.music-bars i { display: block; width: 3px; height: 100%; background: currentColor; border-radius: 2px; transform-origin: bottom; animation: music-bar .9s ease-in-out infinite; }
.music-bars i:nth-child(1) { animation-delay: -.35s; }
.music-bars i:nth-child(2) { animation-delay: -.15s; }
.music-bars i:nth-child(3) { animation-delay: -.5s; }
@keyframes music-bar {
  0%, 100% { transform: scaleY(.45); }
  50% { transform: scaleY(1); }
}
@media (max-width: 620px) {
  .music-toggle { width: 34px; height: 34px; }
}
@media (prefers-reduced-motion: reduce) {
  .music-bars i { animation: none; }
}
</style>
