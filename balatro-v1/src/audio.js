// 全局音频管理（Web Audio API，原生无依赖）
// - 双总线：sfxGain / bgmGain，分别由 settings.sfxVolume / bgmVolume 控制
// - autoplay 合规：首次用户交互（pointerdown/keydown）后才创建/resume AudioContext
// - SFX 用预加载的 AudioBuffer 播放；BGM 用 <audio> 元素循环 + 场景切换淡入淡出

const BASE = import.meta.env.BASE_URL || '/'

const SFX_FILES = {
  whoosh: 'whoosh.wav',
  chip: 'chip.wav',
  joker: 'joker.wav',
  formula: 'formula.wav',
  scoreTick: 'score_tick.wav',
  select: 'select.wav',
  discard: 'discard.wav',
  deal: 'deal.wav',
  sort: 'sort.wav',
  buy: 'buy.wav',
  error: 'error.wav',
  skip: 'skip.wav',
  win: 'win.wav',
  lose: 'lose.wav',
  aiThink: 'ai_think.wav',
  ui: 'ui.wav',
}

const BGM_FILES = {
  main: 'bgm_main.mp3',
  shop: 'bgm_shop.mp3',
}

// 部分素材偏长，按用途裁剪播放时长（秒）。未列出的播完整。
const SFX_MAX_DURATION = {
  formula: 0.7,
  joker: 0.9,
  whoosh: 0.6,
  skip: 0.9,
}

let ctx = null
let sfxGain = null
let bgmGain = null
const buffers = new Map() // key -> AudioBuffer
let ready = false
let pendingPreload = false

// BGM 用 HTMLAudio + MediaElementSource，方便长曲循环和淡入淡出
const bgmAudios = {} // key -> { el, source }
let currentBgmKey = null

let _sfxVol = 0.7
let _bgmVol = 0.5

function clamp01(v) {
  return Math.max(0, Math.min(1, v))
}

// 首次交互前调用：注册一次性解锁
function armAudioUnlock() {
  const unlock = () => {
    ensureContext()
    preloadSfx()
    flushPendingBgm()
    window.removeEventListener('pointerdown', unlock)
    window.removeEventListener('keydown', unlock)
  }
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)
}

function ensureContext() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return
    ctx = new AC()
    sfxGain = ctx.createGain()
    bgmGain = ctx.createGain()
    sfxGain.gain.value = _sfxVol
    bgmGain.gain.value = _bgmVol
    sfxGain.connect(ctx.destination)
    bgmGain.connect(ctx.destination)
    if (pendingPreload) preloadSfx()
  }
  if (ctx.state === 'suspended') ctx.resume()
  ready = true
  // 连接此前因 ctx 未就绪而创建的 bgm 元素
  for (const key in bgmAudios) wireBgmSource(key)
}

async function loadBuffer(key, file) {
  try {
    const res = await fetch(BASE + 'audio/' + file)
    const arr = await res.arrayBuffer()
    const buf = await ctx.decodeAudioData(arr)
    buffers.set(key, buf)
  } catch (e) {
    // 静默失败：缺素材不应中断游戏
  }
}

function preloadSfx() {
  if (!ctx) { pendingPreload = true; return }
  pendingPreload = false
  for (const [key, file] of Object.entries(SFX_FILES)) {
    if (!buffers.has(key)) loadBuffer(key, file)
  }
}

// 音量设置（0–100）。可在 ctx 创建前调用，值会被缓存。
export function setSfxVolume(v0to100) {
  _sfxVol = clamp01(v0to100 / 100)
  if (sfxGain) sfxGain.gain.value = _sfxVol
}

export function setBgmVolume(v0to100) {
  _bgmVol = clamp01(v0to100 / 100)
  if (bgmGain && currentBgmKey) bgmGain.gain.value = _bgmVol
}

// 初始化：读取初始音量并预约解锁 + 预加载
export function initAudio({ sfxVolume, bgmVolume } = {}) {
  if (typeof sfxVolume === 'number') _sfxVol = clamp01(sfxVolume / 100)
  if (typeof bgmVolume === 'number') _bgmVol = clamp01(bgmVolume / 100)
  armAudioUnlock()
  pendingPreload = true
  // 若浏览器已允许（极少数情况），尝试立即就绪
  // 否则等待首次交互
}

// 播放一次性 SFX。semitone 可选，用于 chip 音高渐升。
export function playSfx(key, { semitone = 0, gain = 1 } = {}) {
  if (!ready || !ctx) return
  const buf = buffers.get(key)
  if (!buf) return
  if (_sfxVol <= 0) return // 静音时直接跳过，避免无谓节点
  const src = ctx.createBufferSource()
  src.buffer = buf
  if (semitone) src.playbackRate.value = Math.pow(2, semitone / 12)
  let node = src
  if (gain !== 1) {
    const g = ctx.createGain()
    g.gain.value = gain
    src.connect(g)
    node = g
  }
  node.connect(sfxGain)
  const maxDur = SFX_MAX_DURATION[key]
  if (maxDur) src.start(0, 0, maxDur)
  else src.start(0)
}

// 循环 SFX（如 AI 思考），返回停止函数
let aiLoopSrc = null
export function startAiThinkLoop() {
  if (!ready || !ctx || _sfxVol <= 0) return
  if (aiLoopSrc) return
  const buf = buffers.get('aiThink')
  if (!buf) return
  const src = ctx.createBufferSource()
  src.buffer = buf
  src.loop = true
  const g = ctx.createGain()
  g.gain.value = 0.5
  src.connect(g)
  g.connect(sfxGain)
  src.start(0)
  aiLoopSrc = src
}

export function stopAiThinkLoop() {
  if (aiLoopSrc) {
    try { aiLoopSrc.stop() } catch {}
    aiLoopSrc = null
  }
}

// ===== BGM =====
function wireBgmSource(key) {
  if (!ctx || !bgmAudios[key] || bgmAudios[key].source) return
  try {
    const source = ctx.createMediaElementSource(bgmAudios[key].el)
    source.connect(bgmGain)
    bgmAudios[key].source = source
  } catch (e) {}
}

function getBgmAudio(key) {
  if (!bgmAudios[key]) {
    const el = new Audio(BASE + 'audio/' + BGM_FILES[key])
    el.loop = true
    el.preload = 'auto'
    el.crossOrigin = 'anonymous'
    bgmAudios[key] = { el, source: null }
    wireBgmSource(key)
  }
  return bgmAudios[key]
}

function fadeBgmGain(to, ms = 500) {
  if (!bgmGain || !ctx) return
  const now = ctx.currentTime
  bgmGain.gain.cancelScheduledValues(now)
  bgmGain.gain.setValueAtTime(bgmGain.gain.value, now)
  bgmGain.gain.linearRampToValueAtTime(to, now + ms / 1000)
}

// 切换 BGM 曲目，带淡入淡出。key 为 BGM_FILES 的键，传 null 停止。
export function playBgm(key) {
  if (key && !BGM_FILES[key]) return
  if (currentBgmKey === key) return
  if (!ready || !ctx) {
    // 尚未解锁：记录目标，解锁后由 onReady 再触发
    currentBgmKey = key
    return
  }
  const prevKey = currentBgmKey
  currentBgmKey = key

  if (prevKey && bgmAudios[prevKey]) {
    const prev = bgmAudios[prevKey].el
    // 简单淡出后暂停（共用同一 bgmGain，故先降增益再切源）
    setTimeout(() => { try { prev.pause(); prev.currentTime = 0 } catch {} }, 320)
  }

  if (!key) {
    fadeBgmGain(0, 300)
    return
  }

  const { el } = getBgmAudio(key)
  // 先把 gain 拉到 0，play 后淡入到目标音量
  fadeBgmGain(0, 0)
  el.play().then(() => {
    fadeBgmGain(_bgmVol, 500)
  }).catch(() => {})
}

// AudioContext 就绪后，补播此前请求但未能播放的 BGM
function flushPendingBgm() {
  if (currentBgmKey) {
    const target = currentBgmKey
    currentBgmKey = null
    playBgm(target)
  }
}
