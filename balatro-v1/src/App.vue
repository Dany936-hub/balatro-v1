<script setup>
import { ref, computed, reactive, nextTick, onMounted, watch } from 'vue'
import gsap from 'gsap'
import {
  initAudio, playSfx, playBgm, setSfxVolume, setBgmVolume,
  startAiThinkLoop, stopAiThinkLoop,
} from './audio.js'

// ===== CONSTANTS =====
const SUITS = ['♠', '♥', '♦', '♣']
const RANKS = ['2','3','4','5','6','7','8','9','10','J','Q','K','A']
const BLINDS = [
  { name: '小盲注', target: 300 },
  { name: '中盲注', target: 500 },
  { name: '大盲注', target: 800 },
]

function cardValue(rank) {
  if (rank === 'A') return 11
  if (['J','Q','K'].includes(rank)) return 10
  return parseInt(rank)
}

const HAND_TYPES = [
  { name: '同花顺', chips: 100, mult: 8 },
  { name: '四条',   chips: 60,  mult: 7 },
  { name: '葫芦',   chips: 40,  mult: 4 },
  { name: '同花',   chips: 35,  mult: 4 },
  { name: '顺子',   chips: 30,  mult: 4 },
  { name: '三条',   chips: 30,  mult: 3 },
  { name: '两对',   chips: 20,  mult: 2 },
  { name: '对子',   chips: 10,  mult: 2 },
  { name: '高牌',   chips: 5,   mult: 1 },
]

const JOKER_DEFS = [
  { id: 'jester',    name: '小丑',     rarity: 'common', price: 3,  art: '🃏', effect: '每手 +4 倍率' },
  { id: 'scholar',   name: '学者',     rarity: 'common', price: 3,  art: '📖', effect: '打出的牌每张A：+4倍率' },
  { id: 'heart',     name: '红心收藏家', rarity: 'rare',  price: 5,  art: '❤️', effect: '含♥时倍率×4' },
  { id: 'club',      name: '梅花爱好者', rarity: 'rare',  price: 5,  art: '♣',  effect: '含♣时倍率×4' },
  { id: 'royal',     name: '皇家头牌', rarity: 'rare',   price: 5,  art: '👑', effect: '含J/Q/K时倍率×10' },
  { id: 'sfmaster',  name: '同花顺大师', rarity: 'legend', price: 8, art: '🔥', effect: '打出同花顺时+50倍率' },
]

const RARITY_COLOR = { common: '#6cb4d3', rare: '#e34b6f', legend: '#b577ff' }

// ===== HELPERS =====
function createDeck() {
  const deck = []
  let id = 0
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ id: id++, suit, rank, value: cardValue(rank) })
    }
  }
  return shuffle(deck)
}

function shuffle(arr) {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function identifyHand(cards) {
  if (!cards.length) return { name: '高牌', chips: 5, mult: 1 }
  const ranks = cards.map(c => c.rank)
  const suits = cards.map(c => c.suit)
  const rankCounts = {}
  for (const r of ranks) rankCounts[r] = (rankCounts[r] || 0) + 1
  const counts = Object.values(rankCounts).sort((a,b) => b - a)
  const isFlush = new Set(suits).size === 1 && cards.length === 5
  const values = [...new Set(cards.map(c => c.value))].sort((a,b) => a-b)
  const isStraight = cards.length === 5 &&
    values.length === 5 &&
    (values[4] - values[0] === 4 ||
     (values.join(',') === '2,3,4,5,11')) // A-low straight

  if (isFlush && isStraight) return HAND_TYPES[0]  // 同花顺
  if (counts[0] === 4) return HAND_TYPES[1]         // 四条
  if (counts[0] === 3 && counts[1] === 2) return HAND_TYPES[2] // 葫芦
  if (isFlush) return HAND_TYPES[3]                 // 同花
  if (isStraight) return HAND_TYPES[4]              // 顺子
  if (counts[0] === 3) return HAND_TYPES[5]         // 三条
  if (counts[0] === 2 && counts[1] === 2) return HAND_TYPES[6] // 两对
  if (counts[0] === 2) return HAND_TYPES[7]         // 对子
  return HAND_TYPES[8]                              // 高牌
}

function calcScore(cards, handType, jokers) {
  let chips = handType.chips + cards.reduce((s, c) => s + c.value, 0)
  let mult = handType.mult

  for (const j of jokers) {
    if (j.id === 'jester') { mult += 4 }
    if (j.id === 'scholar') { mult += cards.filter(c => c.rank === 'A').length * 4 }
    if (j.id === 'heart' && cards.some(c => c.suit === '♥')) { mult *= 4 }
    if (j.id === 'club' && cards.some(c => c.suit === '♣')) { mult *= 4 }
    if (j.id === 'royal' && cards.some(c => ['J','Q','K'].includes(c.rank))) { mult *= 10 }
    if (j.id === 'sfmaster' && handType.name === '同花顺') { mult += 50 }
  }

  return chips * mult
}

function bestPlay(hand, jokers) {
  let best = { cards: [], score: 0 }
  const n = hand.length
  for (let mask = 1; mask < (1 << n); mask++) {
    if (mask.toString(2).split('1').length - 1 > 5) continue
    const selected = hand.filter((_, i) => mask & (1 << i))
    const ht = identifyHand(selected)
    const score = calcScore(selected, ht, jokers)
    if (score > best.score) best = { cards: selected, score }
  }
  return best.cards
}

// ===== STATE =====
const cardBackUrl = import.meta.env.BASE_URL + 'card-back.jpg'
const gameState = ref('playing') // playing | shop | won | lost
const currentBlindIndex = ref(0)
const blindScore = ref(0)
const handsLeft = ref(4)
const discardsLeft = ref(3)
const coins = ref(4)
const ownedJokers = ref([])
const deck = ref([])
const hand = ref([])
const playArea = ref([])
const selected = ref([])
const sortMode = ref('rank') // rank | suit
const isAnimating = ref(false)
const aiThinking = ref(false)
const currentHandType = ref(null)
const displayChips = ref(0)
const displayMult = ref(0)
const showFormula = ref(false)
const formulaText = ref('')

// Settings
const showSettings = ref(false)
const settings = reactive({
  bgmVolume: 50,
  sfxVolume: 70,
  animSpeed: 'normal',
  showFormulaPreview: true,
})

// Shop
const shopItems = ref([])
const soldItems = ref([])

// Deck position ref (for animation)
const deckRef = ref(null)
const handAreaRef = ref(null)
const cardRefs = ref([])
const jokerRefs = ref([])
const chipsBlockRef = ref(null)
const multBlockRef = ref(null)
const playAreaRef = ref(null)

function animDelay(base) {
  const s = settings.animSpeed
  if (s === 'slow') return base * 1.5
  if (s === 'fast') return base * 0.6
  return base
}

// ===== INIT =====
function initGame() {
  deck.value = createDeck()
  hand.value = []
  playArea.value = []
  selected.value = []
  blindScore.value = 0
  handsLeft.value = 4
  discardsLeft.value = 3
  coins.value = 4
  ownedJokers.value = []
  currentBlindIndex.value = 0
  gameState.value = 'playing'
  currentHandType.value = null
  displayChips.value = 0
  displayMult.value = 0
  showFormula.value = false
  dealCards(8)
}

function dealCards(count) {
  const newCards = []
  for (let i = 0; i < count && deck.value.length > 0; i++) {
    newCards.push(deck.value.pop())
  }
  hand.value = sortHand([...hand.value, ...newCards])
  nextTick(() => animateDealIn(newCards))
  newCards.forEach((_, i) => {
    setTimeout(() => playSfx('deal', { gain: 0.5 }), animDelay(60) * i)
  })
}

function sortHand(cards) {
  if (sortMode.value === 'rank') {
    return [...cards].sort((a, b) => b.value - a.value)
  } else {
    const suitOrder = { '♠': 0, '♥': 1, '♦': 2, '♣': 3 }
    return [...cards].sort((a, b) => suitOrder[a.suit] - suitOrder[b.suit] || b.value - a.value)
  }
}

function toggleSelect(card) {
  if (isAnimating.value) return
  const idx = selected.value.findIndex(c => c.id === card.id)
  if (idx >= 0) {
    selected.value.splice(idx, 1)
    playSfx('select', { semitone: -2 }) // 取消选中音调略低
  } else if (selected.value.length < 5) {
    selected.value.push(card)
    playSfx('select')
  }
}

const currentBlind = computed(() => BLINDS[currentBlindIndex.value])
const isWon = computed(() => gameState.value === 'won')
const isLost = computed(() => gameState.value === 'lost')

const previewHandType = computed(() => {
  if (!selected.value.length) return null
  return identifyHand(selected.value)
})

const previewScore = computed(() => {
  if (!selected.value.length || !settings.showFormulaPreview) return null
  const ht = previewHandType.value
  if (!ht) return null
  const chips = ht.chips + selected.value.reduce((s, c) => s + c.value, 0)
  const mult = ht.mult
  return { chips, mult, score: chips * mult, handName: ht.name }
})

async function handlePlay() {
  if (isAnimating.value || !selected.value.length || handsLeft.value <= 0) return
  isAnimating.value = true

  const cards = [...selected.value]
  const handType = identifyHand(cards)
  const score = calcScore(cards, handType, ownedJokers.value)

  // Step 1: Move cards to play area (fly animation)
  playArea.value = [...cards]
  hand.value = hand.value.filter(c => !cards.find(x => x.id === c.id))
  selected.value = []
  playSfx('whoosh')

  currentHandType.value = handType
  displayChips.value = handType.chips + cards.reduce((s,c)=>s+c.value, 0)
  displayMult.value = handType.mult

  await sleep(animDelay(350))

  // Step 3: Highlight cards with chips flyout
  for (let i = 0; i < cards.length; i++) {
    await sleep(animDelay(150))
    flyNumber(cards[i].value, 'chips', i)
    playSfx('chip', { semitone: i }) // 每张音高升一个半音，强化连击感
  }

  // Step 4: Joker triggers
  for (const joker of ownedJokers.value) {
    await sleep(animDelay(300))
    let multDelta = 0, chipsDelta = 0
    if (joker.id === 'jester') { multDelta = 4; displayMult.value += 4 }
    if (joker.id === 'scholar') {
      const aces = cards.filter(c => c.rank === 'A').length
      multDelta = aces * 4; displayMult.value += aces * 4
    }
    if (joker.id === 'heart' && cards.some(c => c.suit === '♥')) {
      displayMult.value *= 4; multDelta = displayMult.value
    }
    if (joker.id === 'club' && cards.some(c => c.suit === '♣')) {
      displayMult.value *= 4; multDelta = displayMult.value
    }
    if (joker.id === 'royal' && cards.some(c => ['J','Q','K'].includes(c.rank))) {
      displayMult.value *= 10; multDelta = displayMult.value
    }
    if (joker.id === 'sfmaster' && handType.name === '同花顺') {
      multDelta = 50; displayMult.value += 50
    }
    if (multDelta || chipsDelta) {
      triggerJokerAnimation(joker.id)
      flyNumber(multDelta || chipsDelta, 'mult', 0)
      playSfx('joker')
    }
  }

  await sleep(animDelay(300))

  // Step 5: Formula burst
  showFormula.value = true
  formulaText.value = `${displayChips.value} × ${displayMult.value} = ${score}`
  playSfx('formula')
  await sleep(animDelay(800))
  showFormula.value = false

  // Step 6: Accumulate score
  await animateScoreCount(blindScore.value, blindScore.value + score)
  blindScore.value += score
  handsLeft.value -= 1

  // Check win/lose
  if (blindScore.value >= currentBlind.value.target) {
    await sleep(animDelay(400))
    const isLastBlind = currentBlindIndex.value >= BLINDS.length - 1
    if (isLastBlind) {
      gameState.value = 'won'
    } else {
      // Award coins
      coins.value += 5 + handsLeft.value
      // Go to shop
      setupShop()
      gameState.value = 'shop'
    }
    isAnimating.value = false
    return
  }

  if (handsLeft.value <= 0) {
    await sleep(animDelay(400))
    gameState.value = 'lost'
    isAnimating.value = false
    return
  }

  // Step 7: Deal replacement cards
  playArea.value = []
  currentHandType.value = null
  displayChips.value = 0
  displayMult.value = 0
  await sleep(animDelay(200))
  dealCards(cards.length)

  isAnimating.value = false
}

async function handleDiscard() {
  if (isAnimating.value || !selected.value.length || discardsLeft.value <= 0) return
  const toDiscard = [...selected.value]
  hand.value = hand.value.filter(c => !toDiscard.find(x => x.id === c.id))
  selected.value = []
  discardsLeft.value -= 1
  playSfx('discard')
  await sleep(animDelay(200))
  dealCards(toDiscard.length)
}

function toggleSort() {
  sortMode.value = sortMode.value === 'rank' ? 'suit' : 'rank'
  hand.value = sortHand(hand.value)
  playSfx('sort')
}

async function handleAiPlay() {
  if (isAnimating.value || aiThinking.value) return
  aiThinking.value = true

  if (gameState.value === 'shop') {
    // In shop: highlight best joker
    aiThinking.value = false
    return
  }

  startAiThinkLoop()
  await sleep(animDelay(800))

  const best = bestPlay(hand.value, ownedJokers.value)
  selected.value = best.length ? best : [...hand.value].slice(0, Math.min(5, hand.value.length))

  aiThinking.value = false
  stopAiThinkLoop()
  await sleep(200)
  handlePlay()
}

// ===== SHOP =====
function setupShop() {
  const available = JOKER_DEFS.filter(j => !ownedJokers.value.find(o => o.id === j.id))
  const shuffled = shuffle(available)
  shopItems.value = shuffled.slice(0, 3)
  soldItems.value = []
}

function buyJoker(joker) {
  if (coins.value < joker.price || ownedJokers.value.length >= 5) {
    playSfx('error')
    return
  }
  coins.value -= joker.price
  ownedJokers.value.push({ ...joker })
  soldItems.value.push(joker.id)
  playSfx('buy')
}

function skipShop() {
  playSfx('skip')
  currentBlindIndex.value += 1
  // Reset for next blind
  handsLeft.value = 4
  discardsLeft.value = 3
  blindScore.value = 0
  playArea.value = []
  selected.value = []
  currentHandType.value = null
  displayChips.value = 0
  displayMult.value = 0
  showFormula.value = false
  // Re-deal
  const neededCards = 8 - hand.value.length
  if (neededCards > 0) dealCards(neededCards)
  gameState.value = 'playing'
}

// ===== ANIMATIONS =====
function flyNumber(value, type, cardIdx) {
  const el = document.createElement('div')
  el.className = 'fly-number'
  el.style.cssText = `
    position: fixed;
    z-index: 9999;
    font-family: 'Press Start 2P', monospace;
    font-size: 18px;
    font-weight: bold;
    color: ${type === 'chips' ? '#4dd6ff' : '#ff8844'};
    text-shadow: 0 0 8px currentColor;
    pointer-events: none;
    white-space: nowrap;
  `
  el.textContent = `+${value}`
  document.body.appendChild(el)

  const targetEl = type === 'chips' ? chipsBlockRef.value : multBlockRef.value
  const rect = playAreaRef.value?.getBoundingClientRect() || { left: window.innerWidth/2, top: window.innerHeight/2, width: 0, height: 0 }
  const startX = rect.left + rect.width * 0.1 + cardIdx * 80
  const startY = rect.top + rect.height * 0.4

  el.style.left = startX + 'px'
  el.style.top = startY + 'px'

  const targetRect = targetEl?.getBoundingClientRect()
  const endX = targetRect ? targetRect.left + targetRect.width / 2 : window.innerWidth / 2
  const endY = targetRect ? targetRect.top + targetRect.height / 2 : 100

  gsap.fromTo(el,
    { x: 0, y: 0, opacity: 1, scale: 1 },
    {
      x: endX - startX,
      y: endY - startY,
      opacity: 0,
      scale: 0.5,
      duration: animDelay(400) / 1000,
      ease: 'power2.in',
      onComplete: () => el.remove()
    }
  )
}

function triggerJokerAnimation(jokerId) {
  const idx = ownedJokers.value.findIndex(j => j.id === jokerId)
  if (idx < 0) return
  const el = jokerRefs.value[idx]
  if (!el) return
  gsap.timeline()
    .to(el, { y: -18, scale: 1.15, boxShadow: '0 0 16px 4px #ffc857', duration: 0.2 })
    .to(el, { y: 0, scale: 1, boxShadow: 'none', duration: 0.6, ease: 'elastic.out(1, 0.5)' })
}

async function animateScoreCount(from, to) {
  const dur = animDelay(600)
  const start = Date.now()
  let lastTickAt = 0
  return new Promise(resolve => {
    function tick() {
      const elapsed = Date.now() - start
      const t = Math.min(elapsed / dur, 1)
      blindScore.value = Math.round(from + (to - from) * t)
      // 分数滚动期间连续 tick 声，音高随进度上扬
      if (elapsed - lastTickAt >= 55 && t < 1) {
        lastTickAt = elapsed
        playSfx('scoreTick', { semitone: Math.round(t * 12), gain: 0.5 })
      }
      if (t < 1) requestAnimationFrame(tick)
      else { blindScore.value = to; resolve() }
    }
    requestAnimationFrame(tick)
  })
}

async function animateDealIn(newCards) {
  if (!deckRef.value) return
  const deckRect = deckRef.value.getBoundingClientRect()
  // Brief stagger - just trigger CSS transition
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms))
}

// ===== SETTINGS =====
function loadSettings() {
  try {
    const saved = localStorage.getItem('balatro.settings')
    if (saved) Object.assign(settings, JSON.parse(saved))
  } catch {}
}

function saveSettings() {
  localStorage.setItem('balatro.settings', JSON.stringify(settings))
}

function toggleSettings() {
  showSettings.value = !showSettings.value
  playSfx('ui')
}

function closeSettings() {
  showSettings.value = false
  playSfx('ui', { semitone: -2 })
}

// ===== AUDIO WIRING =====
// 音量滑块实时生效（v-model 已绑定 settings，watch 同步到音频总线）
watch(() => settings.sfxVolume, v => setSfxVolume(Number(v)))
watch(() => settings.bgmVolume, v => setBgmVolume(Number(v)))

// 场景切换：BGM 切换 + 胜负结果音
watch(gameState, (state) => {
  if (state === 'playing') playBgm('main')
  else if (state === 'shop') playBgm('shop')
  else if (state === 'won') { playBgm(null); playSfx('win') }
  else if (state === 'lost') { playBgm(null); playSfx('lose') }
})

// ===== LIFECYCLE =====
onMounted(() => {
  loadSettings()
  initAudio({ sfxVolume: settings.sfxVolume, bgmVolume: settings.bgmVolume })
  initGame()
  // 首次进入即为 playing，watch 不会触发，主动起 BGM（会等待首次交互解锁）
  playBgm('main')
})
</script>

<template>
  <div class="game-root">
    <!-- Settings Button -->
    <button
      class="px-btn px-btn-settings settings-trigger"
      @click="toggleSettings"
      aria-label="设置"
    >⚙️</button>

    <!-- Settings Modal -->
    <div v-if="showSettings" class="modal-overlay" @click.self="closeSettings">
      <div class="modal-box">
        <div class="modal-title font-ui">游戏设置</div>

        <div class="setting-row">
          <label class="font-ui">BGM音量</label>
          <input type="range" min="0" max="100" v-model="settings.bgmVolume" @change="saveSettings" />
          <span class="font-score">{{ settings.bgmVolume }}</span>
        </div>

        <div class="setting-row">
          <label class="font-ui">SFX音量</label>
          <input type="range" min="0" max="100" v-model="settings.sfxVolume" @change="saveSettings" />
          <span class="font-score">{{ settings.sfxVolume }}</span>
        </div>

        <div class="setting-row">
          <label class="font-ui">动画速度</label>
          <div class="radio-group">
            <label v-for="opt in [['slow','慢 1.5×'],['normal','普通 1×'],['fast','快 0.6×']]" :key="opt[0]" class="radio-label font-ui">
              <input type="radio" :value="opt[0]" v-model="settings.animSpeed" @change="saveSettings" />
              {{ opt[1] }}
            </label>
          </div>
        </div>

        <div class="setting-row">
          <label class="font-ui">显示出牌公式预览</label>
          <div
            class="toggle"
            :class="{ on: settings.showFormulaPreview }"
            @click="settings.showFormulaPreview = !settings.showFormulaPreview; saveSettings()"
          ></div>
        </div>

        <button class="px-btn px-btn-play font-ui" style="margin-top:16px;width:100%" @click="closeSettings">关闭</button>
      </div>
    </div>

    <!-- WON Screen -->
    <div v-if="gameState === 'won'" class="end-screen">
      <div class="end-icon">🎉</div>
      <div class="end-title font-ui">通关全部</div>
      <div class="end-sub font-ui">恭喜你击败了所有盲注！</div>
      <button class="px-btn px-btn-play font-ui" @click="initGame">再来一局</button>
    </div>

    <!-- LOST Screen -->
    <div v-else-if="gameState === 'lost'" class="end-screen">
      <div class="end-icon">💀</div>
      <div class="end-title font-ui">失败</div>
      <div class="end-sub font-ui">分数不够，下次再来！</div>
      <button class="px-btn px-btn-discard font-ui" @click="initGame">重新开始</button>
    </div>

    <!-- SHOP Screen -->
    <div v-else-if="gameState === 'shop'" class="shop-screen">
      <div class="shop-header">
        <div class="shop-title font-ui">🛒 商店</div>
        <div class="shop-sub font-ui">
          通过 {{ BLINDS[currentBlindIndex-1]?.name }}！
          下一关：{{ BLINDS[currentBlindIndex]?.name }}
          目标 <span class="font-score" style="color:var(--gold);font-size:1.4em">{{ BLINDS[currentBlindIndex]?.target }}</span>
        </div>
        <div class="shop-coins font-ui">
          金币：<span class="font-score" style="color:var(--gold);font-size:1.4em">💰{{ coins }}</span>
        </div>
      </div>

      <div class="shop-joker-owned" v-if="ownedJokers.length">
        <div class="font-ui" style="font-size:13px;color:var(--muted);margin-bottom:8px">已拥有的Joker</div>
        <div class="owned-jokers-row">
          <div v-for="j in ownedJokers" :key="j.id" class="owned-joker-chip font-ui"
            :style="`border-color:${RARITY_COLOR[j.rarity]}`">
            {{ j.art }} {{ j.name }}
          </div>
        </div>
      </div>

      <div class="shop-items">
        <div
          v-for="item in shopItems"
          :key="item.id"
          class="shop-card"
          :style="`--rarity-color: ${RARITY_COLOR[item.rarity]}`"
        >
          <div class="shop-card-art">{{ item.art }}</div>
          <div class="shop-card-name font-ui">{{ item.name }}</div>
          <div class="shop-card-rarity font-ui" :style="`color:${RARITY_COLOR[item.rarity]}`">
            {{ item.rarity === 'common' ? '普通' : item.rarity === 'rare' ? '稀有' : '传说' }}
          </div>
          <div class="shop-card-effect font-ui">{{ item.effect }}</div>
          <button
            class="px-btn font-ui shop-buy-btn"
            :class="{
              'px-btn-play': !soldItems.includes(item.id) && coins >= item.price && ownedJokers.length < 5,
              'sold': soldItems.includes(item.id),
              'cant-afford': !soldItems.includes(item.id) && coins < item.price,
              'slot-full': !soldItems.includes(item.id) && ownedJokers.length >= 5,
            }"
            :disabled="soldItems.includes(item.id) || (coins < item.price) || (ownedJokers.length >= 5)"
            @click="buyJoker(item)"
          >
            <span v-if="soldItems.includes(item.id)">已售出</span>
            <span v-else-if="ownedJokers.length >= 5">槽满了</span>
            <span v-else-if="coins < item.price">钱不够</span>
            <span v-else>购买 ${{ item.price }}</span>
          </button>
        </div>
      </div>

      <div class="shop-footer">
        <button class="px-btn px-btn-shop-skip font-ui" @click="skipShop">跳过 →</button>
      </div>
    </div>

    <!-- MAIN GAME -->
    <div v-else class="game-layout">
      <!-- Sidebar -->
      <div class="sidebar">
        <!-- Round Info -->
        <div class="sb-section">
          <div class="sb-label font-ui">ROUND</div>
          <div class="sb-blind-name font-ui">{{ currentBlind.name }}</div>
          <div class="blind-progress-wrap">
            <div class="blind-progress-bar">
              <div
                class="blind-progress-fill"
                :style="`width: ${Math.min(100, blindScore/currentBlind.target*100)}%`"
              ></div>
            </div>
          </div>
          <div class="sb-score-row">
            <span class="font-score sb-score-num" :class="{ 'score-win': blindScore >= currentBlind.target }">
              {{ blindScore }}
            </span>
            <span class="font-ui sb-score-sep">/</span>
            <span class="font-score sb-score-target">{{ currentBlind.target }}</span>
          </div>
        </div>

        <!-- Chips & Mult Display -->
        <div class="sb-section sb-chips-mult">
          <div ref="chipsBlockRef" class="chips-block">
            <div class="chips-label font-pixel">Chips</div>
            <div class="chips-value font-pixel">{{ displayChips || '—' }}</div>
          </div>
          <div class="mult-x font-pixel">×</div>
          <div ref="multBlockRef" class="mult-block">
            <div class="mult-label font-pixel">Mult</div>
            <div class="mult-value font-pixel">{{ displayMult || '—' }}</div>
          </div>
        </div>

        <!-- Hand Type Preview -->
        <div class="sb-section">
          <div v-if="previewHandType" class="hand-type-name font-ui" style="color: #a3e635;">
            {{ previewHandType.name }}
          </div>
          <div v-else class="hand-type-name font-ui" style="color:var(--muted)">
            未选择牌型
          </div>
          <div v-if="previewScore && settings.showFormulaPreview" class="preview-formula font-ui">
            预览: {{ previewScore.chips }} × {{ previewScore.mult }} ≈ {{ previewScore.score }}
          </div>
        </div>

        <!-- Hands & Discards -->
        <div class="sb-section sb-counters">
          <div class="sb-counter">
            <div class="sb-counter-icon">🃏</div>
            <div class="sb-counter-label font-ui">手数</div>
            <div class="sb-counter-val font-score">{{ handsLeft }}</div>
          </div>
          <div class="sb-counter">
            <div class="sb-counter-icon">🗑️</div>
            <div class="sb-counter-label font-ui">弃牌</div>
            <div class="sb-counter-val font-score">{{ discardsLeft }}</div>
          </div>
        </div>

        <!-- Coins -->
        <div class="sb-section">
          <div class="sb-coins-row">
            <span class="font-ui sb-coins-label">金币</span>
            <span class="font-score sb-coins-val">💰 {{ coins }}</span>
          </div>
        </div>

        <!-- Blind list -->
        <div class="sb-section sb-blind-list">
          <div class="font-ui sb-sub-title">盲注进度</div>
          <div v-for="(blind, i) in BLINDS" :key="i" class="blind-item font-ui"
            :class="{
              active: i === currentBlindIndex,
              done: i < currentBlindIndex,
            }">
            <span>{{ blind.name }}</span>
            <span class="font-score">{{ blind.target }}</span>
          </div>
        </div>
      </div>

      <!-- Main Area -->
      <div class="main-area">
        <!-- Row 1: Joker Zone (230px) -->
        <div class="joker-zone">
          <div class="joker-zone-title font-ui">
            JOKERS {{ ownedJokers.length }}/5
          </div>
          <div class="joker-slots">
            <div
              v-for="i in 5"
              :key="i"
              ref="jokerRefs"
              class="joker-slot"
              :class="{ filled: ownedJokers[i-1] }"
              :style="ownedJokers[i-1] ? `--rarity-color: ${RARITY_COLOR[ownedJokers[i-1].rarity]}` : ''"
            >
              <template v-if="ownedJokers[i-1]">
                <div class="joker-art">{{ ownedJokers[i-1].art }}</div>
                <div class="joker-name font-ui">{{ ownedJokers[i-1].name }}</div>
                <div class="joker-effect font-ui">{{ ownedJokers[i-1].effect }}</div>
              </template>
              <template v-else>
                <div class="joker-empty-plus">+</div>
                <div class="joker-empty-label font-ui">空槽</div>
              </template>
            </div>
          </div>
        </div>

        <!-- Row 2: Play Area (1fr) -->
        <div class="play-area-wrap" ref="playAreaRef">
          <!-- Formula overlay -->
          <Transition name="formula-pop">
            <div v-if="showFormula" class="formula-overlay font-score">
              {{ formulaText }}
            </div>
          </Transition>

          <div v-if="playArea.length" class="play-cards-row">
            <div
              v-for="card in playArea"
              :key="card.id"
              class="play-card"
              :class="{ 'red-card': ['♥','♦'].includes(card.suit) }"
            >
              <div class="card-top font-pixel">{{ card.rank }}</div>
              <div class="card-suit-center">{{ card.suit }}</div>
              <div class="card-bot font-pixel">{{ card.rank }}</div>
            </div>
          </div>

          <div v-else class="play-empty-hint font-ui">
            选择手牌组成牌型（1-5 张）
          </div>

          <!-- Deck pile (absolute) -->
          <div class="deck-pile" ref="deckRef" :style="{ '--card-back': `url(${cardBackUrl})` }">
            <div class="deck-layer deck-layer-3"></div>
            <div class="deck-layer deck-layer-2"></div>
            <div class="deck-layer deck-layer-1">
              <span class="font-score deck-count">{{ deck.length }}</span>
            </div>
          </div>
        </div>

        <!-- Row 3: Hand + Buttons (280px) -->
        <div class="hand-zone" ref="handAreaRef">
          <div class="hand-type-display font-ui" v-if="currentHandType">
            <span>{{ currentHandType.name }}</span>
          </div>

          <!-- Hand Cards -->
          <div class="hand-cards-row">
            <div
              v-for="(card, idx) in hand"
              :key="card.id"
              ref="cardRefs"
              class="hand-card"
              :class="{
                selected: selected.find(c=>c.id===card.id),
                'red-card': ['♥','♦'].includes(card.suit),
              }"
              @click="toggleSelect(card)"
            >
              <div class="card-rank-top font-pixel">{{ card.rank }}</div>
              <div class="card-suit-mid">{{ card.suit }}</div>
              <div class="card-rank-bot font-pixel">{{ card.rank }}</div>
            </div>
          </div>

          <!-- Action Buttons -->
          <div class="action-row">
            <button
              class="px-btn px-btn-play font-ui"
              :disabled="isAnimating || !selected.length"
              @click="handlePlay"
            >出牌 ({{ selected.length }})</button>

            <button
              class="px-btn px-btn-discard font-ui"
              :disabled="isAnimating || !selected.length || discardsLeft <= 0"
              @click="handleDiscard"
            >弃牌 ({{ discardsLeft }})</button>

            <button
              class="px-btn px-btn-sort font-ui"
              @click="toggleSort"
            >{{ sortMode === 'rank' ? '按花排序' : '按点排序' }}</button>

            <button
              class="px-btn px-btn-ai font-ui"
              :class="{ thinking: aiThinking }"
              :disabled="isAnimating || aiThinking"
              @click="handleAiPlay"
            >{{ aiThinking ? '🤔 AI 思考中…' : '🤖 AI 出牌' }}</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ===== Game Root ===== */
.game-root {
  width: 100%;
  height: 100vh;
  display: flex;
  overflow: hidden;
  position: relative;
}

/* ===== Settings Button ===== */
.settings-trigger {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 100;
  width: 44px;
  height: 44px;
  min-height: 44px;
  padding: 0;
  font-size: 20px;
}

/* ===== Modal ===== */
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.7);
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
}
.modal-box {
  min-width: 380px;
  background: linear-gradient(135deg, #0a1438, #1a2858);
  border: 2px solid var(--sb-blue);
  border-radius: 14px;
  padding: 28px 32px;
  color: var(--text);
}
.modal-title {
  font-size: 20px;
  font-weight: 800;
  margin-bottom: 24px;
  text-align: center;
  color: var(--gold);
}
.setting-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 18px;
  flex-wrap: wrap;
}
.setting-row label {
  flex: 0 0 140px;
  font-size: 14px;
  color: var(--muted);
}
.setting-row input[type=range] {
  flex: 1;
  accent-color: var(--sb-blue);
}
.radio-group {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}
.radio-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  cursor: pointer;
  flex: none;
}
.toggle {
  width: 48px;
  height: 26px;
  border-radius: 13px;
  background: #334;
  cursor: pointer;
  position: relative;
  transition: background 0.2s;
}
.toggle::after {
  content: '';
  position: absolute;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #fff;
  top: 3px;
  left: 3px;
  transition: transform 0.2s;
}
.toggle.on {
  background: var(--sb-blue);
}
.toggle.on::after {
  transform: translateX(22px);
}

/* ===== End Screens ===== */
.end-screen {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
}
.end-icon { font-size: 80px; }
.end-title { font-size: 40px; font-weight: 900; color: var(--gold); }
.end-sub { font-size: 18px; color: var(--muted); }

/* ===== Shop Screen ===== */
.shop-screen {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 40px 32px;
  gap: 24px;
  overflow-y: auto;
}
.shop-header { text-align: center; }
.shop-title { font-size: 32px; font-weight: 900; color: var(--gold); margin-bottom: 8px; }
.shop-sub { font-size: 16px; color: var(--muted); margin-bottom: 8px; }
.shop-coins { font-size: 18px; }
.shop-joker-owned { text-align: center; }
.owned-jokers-row { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
.owned-joker-chip {
  padding: 4px 12px;
  border-radius: 20px;
  border: 2px solid;
  font-size: 13px;
  background: rgba(255,255,255,0.05);
}
.shop-items {
  display: flex;
  gap: 24px;
  flex-wrap: wrap;
  justify-content: center;
}
.shop-card {
  width: 160px;
  background: linear-gradient(180deg, var(--bg-water), var(--bg-deep));
  border: 2px solid var(--rarity-color, var(--sb-blue));
  border-radius: 14px;
  padding: 20px 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  box-shadow: 0 0 12px rgba(74,107,255,0.2);
}
.shop-card-art { font-size: 40px; }
.shop-card-name { font-size: 15px; font-weight: 700; text-align: center; }
.shop-card-rarity { font-size: 12px; font-weight: 600; }
.shop-card-effect { font-size: 12px; color: var(--muted); text-align: center; line-height: 1.4; }
.shop-buy-btn { min-height: 40px; padding: 8px 16px; font-size: 13px; width: 100%; }
.shop-buy-btn.sold { background: rgba(255,255,255,0.1); color: var(--muted); border-color: transparent; }
.shop-buy-btn.cant-afford { background: rgba(255,50,50,0.15); color: #f87171; border-color: #f87171; }
.shop-buy-btn.slot-full { background: rgba(255,200,0,0.1); color: var(--gold); border-color: var(--gold); }
.shop-footer { margin-top: 16px; }

/* ===== Game Layout ===== */
.game-layout {
  flex: 1;
  display: flex;
  height: 100vh;
  overflow: hidden;
}

/* ===== Sidebar ===== */
.sidebar {
  width: min(28vw, 480px);
  min-width: 280px;
  background: rgba(10, 20, 56, 0.85);
  border-right: 2px solid rgba(74, 107, 255, 0.3);
  padding: 16px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
  overflow-x: hidden;
}
.sb-section {
  background: rgba(26, 40, 88, 0.6);
  border-radius: 10px;
  padding: 12px 14px;
  border: 1px solid rgba(74, 107, 255, 0.2);
}
.sb-label {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 2px;
  color: var(--muted);
  margin-bottom: 4px;
}
.sb-blind-name {
  font-size: 18px;
  font-weight: 800;
  color: var(--gold);
  margin-bottom: 8px;
}
.blind-progress-wrap { margin-bottom: 6px; }
.blind-progress-bar {
  height: 8px;
  background: rgba(255,255,255,0.1);
  border-radius: 4px;
  overflow: hidden;
}
.blind-progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #4dd6ff, #4a6bff);
  transition: width 0.4s ease;
  border-radius: 4px;
}
.sb-score-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
}
.sb-score-num {
  font-size: 36px;
  color: #4dd6ff;
  transition: color 0.3s;
}
.sb-score-num.score-win { color: #a3e635; }
.sb-score-sep { color: var(--muted); font-size: 18px; }
.sb-score-target { font-size: 24px; color: var(--muted); font-family: 'VT323', monospace; }
.sb-chips-mult {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: center;
}
.chips-block, .mult-block {
  flex: 1;
  border-radius: 10px;
  padding: 10px 12px;
  text-align: center;
}
.chips-block {
  background: linear-gradient(180deg, rgba(77,214,255,0.2), rgba(33,150,243,0.15));
  border: 2px solid #4dd6ff;
}
.mult-block {
  background: linear-gradient(180deg, rgba(255,136,68,0.2), rgba(255,51,68,0.15));
  border: 2px solid #ff8844;
}
.chips-label { font-size: 9px; color: #4dd6ff; margin-bottom: 2px; }
.chips-value { font-size: 20px; color: #4dd6ff; }
.mult-label { font-size: 9px; color: #ff8844; margin-bottom: 2px; }
.mult-value { font-size: 20px; color: #ff8844; }
.mult-x { font-size: 22px; color: var(--muted); font-family: 'Press Start 2P', monospace; }
.hand-type-name { font-size: 16px; font-weight: 700; margin-bottom: 4px; }
.preview-formula { font-size: 12px; color: var(--muted); }
.sb-counters { display: flex; gap: 12px; justify-content: space-around; }
.sb-counter { text-align: center; }
.sb-counter-icon { font-size: 22px; }
.sb-counter-label { font-size: 11px; color: var(--muted); margin: 2px 0; }
.sb-counter-val { font-size: 28px; color: var(--gold); font-family: 'VT323', monospace; }
.sb-coins-row { display: flex; align-items: center; gap: 8px; justify-content: center; }
.sb-coins-label { font-size: 13px; color: var(--muted); }
.sb-coins-val { font-size: 28px; color: var(--gold); font-family: 'VT323', monospace; }
.sb-sub-title { font-size: 11px; text-transform: uppercase; letter-spacing: 2px; color: var(--muted); margin-bottom: 6px; }
.blind-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 4px 6px;
  border-radius: 6px;
  font-size: 13px;
  margin-bottom: 2px;
  color: var(--muted);
  transition: all 0.2s;
}
.blind-item.active {
  background: rgba(74,107,255,0.3);
  color: white;
  font-weight: 700;
}
.blind-item.done {
  color: #a3e635;
  text-decoration: line-through;
  opacity: 0.6;
}
.blind-item .font-score { font-size: 18px; }

/* ===== Main Area ===== */
.main-area {
  flex: 1;
  display: grid;
  grid-template-rows: 230px 1fr 280px;
  overflow: hidden;
  min-width: 0;
}

/* ===== Joker Zone ===== */
.joker-zone {
  background: rgba(10, 20, 56, 0.7);
  border-bottom: 2px solid rgba(74, 107, 255, 0.25);
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
}
.joker-zone-title {
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 2px;
  color: var(--muted);
  margin-bottom: 10px;
}
.joker-slots {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  flex: 1;
  overflow-x: auto;
}
.joker-slot {
  width: 140px;
  height: 180px;
  min-width: 140px;
  border-radius: 12px;
  background: rgba(26, 40, 88, 0.5);
  border: 2px dashed rgba(138, 155, 191, 0.3);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 10px 8px;
  transition: box-shadow 0.3s;
  position: relative;
}
.joker-slot.filled {
  border-style: solid;
  border-color: var(--rarity-color, var(--sb-blue));
  background: linear-gradient(180deg, rgba(26,40,88,0.9), rgba(10,20,56,0.9));
  box-shadow: 0 0 10px rgba(74,107,255,0.2), inset 0 0 4px var(--rarity-color, var(--sb-blue));
}
.joker-art { font-size: 40px; margin-bottom: 6px; }
.joker-name { font-size: 12px; font-weight: 700; color: var(--gold); margin-bottom: 4px; }
.joker-effect { font-size: 11px; color: var(--muted); line-height: 1.4; }
.joker-empty-plus { font-size: 24px; color: var(--muted); margin-bottom: 6px; }
.joker-empty-label { font-size: 12px; color: var(--muted); }

/* ===== Play Area ===== */
.play-area-wrap {
  position: relative;
  background: rgba(10, 20, 56, 0.5);
  border-bottom: 2px solid rgba(74, 107, 255, 0.2);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.play-cards-row {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: center;
}
.play-empty-hint {
  font-size: 14px;
  color: var(--muted);
  opacity: 0.55;
  text-align: center;
}
.play-card {
  width: 80px;
  height: 115px;
  border-radius: 10px;
  background: linear-gradient(180deg, var(--paper-1), var(--paper-2));
  border: 2px solid rgba(0,0,0,0.2);
  box-shadow: 0 4px 12px rgba(0,0,0,0.4);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  padding: 6px;
  color: #1a2858;
  animation: cardFlyIn 0.3s ease-out;
}
.play-card.red-card { color: #c0392b; }
.card-top, .card-bot { font-size: 13px; width: 100%; }
.card-top { text-align: left; }
.card-bot { text-align: right; transform: rotate(180deg); }
.card-suit-center { font-size: 28px; }

/* Deck pile */
.deck-pile {
  position: absolute;
  bottom: 16px;
  right: 16px;
  width: 90px;
  height: 130px;
}
.deck-layer {
  position: absolute;
  width: 80px;
  height: 118px;
  border-radius: 9px;
  background-image: var(--card-back);
  background-size: cover;
  background-position: center;
  border: 2px solid rgba(74, 107, 255, 0.5);
}
.deck-layer-3 { top: 4px; left: 4px; opacity: 0.5; }
.deck-layer-2 { top: 2px; left: 2px; opacity: 0.75; }
.deck-layer-1 {
  top: 0; left: 0;
  box-shadow: 0 4px 12px rgba(0,0,0,0.5);
}
.deck-count {
  position: absolute;
  right: 4px;
  bottom: 4px;
  font-size: 18px;
  color: #fff;
  font-family: 'VT323', monospace;
  padding: 0 6px;
  border-radius: 6px;
  background: rgba(15, 32, 80, 0.9);
  border: 1px solid rgba(74, 107, 255, 0.6);
  text-shadow: 0 1px 2px rgba(0,0,0,0.8);
}

/* Formula overlay */
.formula-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: clamp(20px, 3vw, 36px);
  color: var(--gold);
  text-shadow: 0 0 20px var(--gold), 0 0 40px rgba(255,200,0,0.5);
  background: rgba(0,0,0,0.6);
  z-index: 10;
  font-family: 'VT323', monospace;
}
.formula-pop-enter-active { animation: formulaIn 0.3s ease-out; }
.formula-pop-leave-active { animation: formulaIn 0.3s ease-in reverse; }
@keyframes formulaIn {
  from { opacity: 0; transform: scale(0.5); }
  to { opacity: 1; transform: scale(1); }
}

/* ===== Hand Zone ===== */
.hand-zone {
  background: rgba(8, 16, 45, 0.9);
  border-top: 2px solid rgba(74, 107, 255, 0.2);
  display: flex;
  flex-direction: column;
  padding: 12px 16px 12px 16px;
  gap: 8px;
  overflow: hidden;
}
.hand-type-display {
  font-size: 13px;
  font-weight: 700;
  color: var(--gold);
  height: 18px;
}
.hand-cards-row {
  display: flex;
  gap: 8px;
  justify-content: center;
  align-items: center;
  flex: 1;
  overflow-x: auto;
  padding: 4px 0 8px 0;
}
.hand-card {
  width: 100px;
  height: 145px;
  min-width: 100px;
  border-radius: 12px;
  background: linear-gradient(180deg, var(--paper-1), var(--paper-2));
  border: 3px solid rgba(0,0,0,0.2);
  box-shadow: 0 4px 8px rgba(0,0,0,0.4);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  padding: 8px 6px;
  color: #1a2858;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
  user-select: none;
}
.hand-card:hover { transform: translateY(-8px); box-shadow: 0 8px 20px rgba(0,0,0,0.5); }
.hand-card.selected {
  transform: translateY(-18px);
  box-shadow: 0 0 20px rgba(77, 214, 255, 0.7), 0 8px 20px rgba(0,0,0,0.5);
  border-color: #4dd6ff;
}
.hand-card.red-card { color: #c0392b; }
.card-rank-top { font-size: 16px; width: 100%; text-align: left; }
.card-suit-mid { font-size: 36px; line-height: 1; }
.card-rank-bot { font-size: 16px; width: 100%; text-align: right; transform: rotate(180deg); }

/* ===== Action Row ===== */
.action-row {
  display: flex;
  gap: 8px;
  align-items: center;
  padding-right: 130px;
  flex-wrap: wrap;
}

/* Card fly in */
@keyframes cardFlyIn {
  from { opacity: 0; transform: translateY(-20px) scale(0.8); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

/* Play card hover for played area */
.play-card:hover {
  transform: translateY(-4px);
}
</style>
