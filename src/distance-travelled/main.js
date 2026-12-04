/**
 * 1000 Distance Travelled — exhibition runtime
 * Wires INPUT (moments) → OUTPUT (kaleidoscope) → FEEDBACK (loop) together,
 * plus the caption, controls and file handling. See SPEC.md.
 */

import { loadManifest, loadFiles, placeholderMoments, makeMoment, JOURNEY } from './moments.js'
import { Kaleidoscope } from './kaleidoscope.js'
import { FeedbackLoop, fitness } from './feedback.js'

const params = new URLSearchParams(location.search)
const DURATION = (+params.get('duration') || 24) * 1000
const EXPLORE = params.has('explore') ? +params.get('explore') : 0.35
const MANIFEST = params.get('manifest') || '../moments/manifest.json'
const ECHO_SIZE = 768

const $ = (id) => document.getElementById(id)
const ui = {
    hud: $('hud'),
    km: $('km'),
    kmTo: $('km-to'),
    places: $('places'),
    swatches: $('swatches'),
    combo: $('combo'),
    mode: $('mode'),
    score: $('score'),
    progress: $('progress-bar'),
    toast: $('toast'),
    board: $('board'),
    boardList: $('board-list'),
    momentList: $('moment-list'),
    drop: $('drop'),
    hint: $('hint'),
    file: $('file'),
    count: $('count'),
}

const k = new Kaleidoscope($('stage'))
const loop = new FeedbackLoop({ explore: EXPLORE })
if (params.get('reset') === '1') loop.reset()

let moments = []
let byId = new Map()
let current = null

// ─────────────────────────────────────────────────────────────────────────────
// Moments
// ─────────────────────────────────────────────────────────────────────────────

function setMoments(list) {
    moments = list
    byId = new Map(moments.map((m) => [m.id, m]))
    const photos = moments.filter((m) => m.kind !== 'echo').length
    const echoes = moments.length - photos
    ui.count.textContent = `${photos} moment${photos === 1 ? '' : 's'}${echoes ? ` · ${echoes} echo${echoes === 1 ? '' : 'es'}` : ''}`
    ui.hint.hidden = moments.some((m) => m.kind === 'photo')
}

async function restoreEchoes(base) {
    const out = []
    const placeholderRun = base.every((m) => m.kind === 'placeholder')
    for (const e of loop.echoes) {
        if (e.fromPlaceholder && !placeholderRun) continue
        try {
            const img = await new Promise((res, rej) => {
                const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = e.dataUrl
            })
            out.push(await makeMoment(img, { ...e, kind: 'echo' }))
        } catch { /* skip broken echo */ }
    }
    return out
}

async function useMoments(base) {
    const echoes = await restoreEchoes(base)
    setMoments([...base, ...echoes])
}

// ─────────────────────────────────────────────────────────────────────────────
// Showing + feedback
// ─────────────────────────────────────────────────────────────────────────────

function advance() {
    if (moments.length < 2) return
    const { genome, mode } = loop.next(moments)
    const list = genome.moments.map((id) => byId.get(id)).filter(Boolean)
    k.show(genome, list)
    current = { genome, mode, list, start: performance.now(), kept: false, interactions: 0, lastInteract: 0 }
    renderMeta()
}

function finish({ skipped = false } = {}) {
    if (!current) return
    const dwellMs = performance.now() - current.start
    const { echo } = loop.record(current.genome, {
        kept: current.kept,
        completed: !skipped,
        skipped,
        interactions: current.interactions,
        dwellMs,
        durationMs: DURATION,
    })
    if (echo && loop.canEcho(current.genome, byId)) makeEcho(current)
    advance()
}

function keep() {
    if (!current || current.kept) return
    current.kept = true
    toast('Kept')
    renderMeta()
}

function skip() {
    toast('Skipped')
    finish({ skipped: true })
}

function interacted() {
    if (!current) return
    const now = performance.now()
    if (now - current.lastInteract < 2000) return
    current.lastInteract = now
    current.interactions++
}

/** Output becomes input: capture the kept combination as a new moment. */
async function makeEcho(show) {
    const canvas = k.capture(ECHO_SIZE, ECHO_SIZE)
    const src = show.list
    const echo = {
        id: 'e-' + show.genome.id,
        source: show.genome.id,
        km: src.reduce((s, m) => s + m.km, 0) / src.length,
        depth: Math.max(...src.map((m) => m.depth || 0)) + 1,
        place: 'Echo',
        caption: src.map((m) => m.place || m.id).join(' + '),
        fromPlaceholder: src.some((m) => m.kind === 'placeholder' || m.fromPlaceholder),
        dataUrl: canvas.toDataURL('image/jpeg', 0.85),
    }
    loop.addEcho(echo)
    const moment = await makeMoment(canvas, { ...echo, kind: 'echo' })
    setMoments([...moments, moment])
    toast('Echo made: this kaleidoscope joins the moments', 3200)
}

// ─────────────────────────────────────────────────────────────────────────────
// Caption
// ─────────────────────────────────────────────────────────────────────────────

const pad = (n) => String(Math.round(n)).padStart(4, '0')
const label = (m) => (m.kind === 'echo' ? `Echo · ${m.caption}` : m.place || m.caption || m.id)

function renderMeta() {
    const g = current.genome
    ui.combo.textContent = `G${g.generation} · ${g.id}`
    ui.mode.textContent = { explore: 'new combination', breed: `bred from ${g.parents.length} parents`, encore: 'encore' }[current.mode]
    const entry = loop.find(g.id)
    const shows = entry?.stats.shows || 0
    ui.score.textContent = shows
        ? `score ${fitness(entry).toFixed(2)} · seen ${shows}×${current.kept ? ' · kept' : ''}`
        : `first showing${current.kept ? ' · kept' : ''}`
    ui.swatches.innerHTML = ''
    for (const m of current.list) {
        const c = m.features.palette[0] || [0, 0, 0]
        const s = document.createElement('span')
        s.style.background = `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`
        s.title = label(m)
        ui.swatches.append(s)
    }
}

let lastPlaces = ''
function renderJourney() {
    const pos = k.journeyPosition()
    if (!pos || !current) return
    const { from, to, t } = pos
    // the tunnel loops: after the furthest moment it returns to the first (↺)
    const km = from.km + (to.km - from.km) * t
    ui.km.textContent = pad(Math.min(JOURNEY, Math.max(0, km)))
    ui.kmTo.textContent = (to.km < from.km ? '↺ ' : '') + pad(to.km)
    const places = `${label(from)}  →  ${label(to)}`
    if (places !== lastPlaces) { ui.places.textContent = places; lastPlaces = places }
    ui.progress.style.transform = `scaleX(${Math.min(1, (performance.now() - current.start) / DURATION)})`
}

let toastTimer
function toast(text, ms = 1400) {
    ui.toast.textContent = text
    ui.toast.classList.add('on')
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => ui.toast.classList.remove('on'), ms)
}

function renderBoard() {
    ui.boardList.innerHTML = ''
    for (const p of loop.leaderboard(8)) {
        const li = document.createElement('li')
        const names = p.genome.moments.map((id) => (byId.get(id) ? label(byId.get(id)) : id)).join(' + ')
        li.innerHTML = `<b>${fitness(p).toFixed(2)}</b><span>G${p.genome.generation} · ${p.stats.keeps} kept · ${p.stats.shows} seen</span><em></em>`
        li.querySelector('em').textContent = names
        ui.boardList.append(li)
    }
    if (!ui.boardList.children.length) ui.boardList.innerHTML = '<li class="empty">Nothing scored yet</li>'
    ui.momentList.innerHTML = ''
    const scores = loop.momentScores()
    Object.entries(scores).sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([id, s]) => {
        const m = byId.get(id)
        if (!m) return
        const li = document.createElement('li')
        li.innerHTML = `<b>${s.toFixed(2)}</b><span>km ${pad(m.km)}</span><em></em>`
        li.querySelector('em').textContent = label(m)
        ui.momentList.append(li)
    })
}

// ─────────────────────────────────────────────────────────────────────────────
// Controls
// ─────────────────────────────────────────────────────────────────────────────

function download(name, blobOrUrl) {
    const a = document.createElement('a')
    a.download = name
    a.href = typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl)
    a.click()
}

function saveStill() {
    const w = 3840
    const h = Math.round(w * innerHeight / innerWidth)
    const canvas = k.capture(w, h)
    canvas.toBlob((b) => download(`1000dt-${current?.genome.id || 'still'}.png`, b), 'image/png')
    toast('4K still saved')
}

function exportLoop() {
    const blob = new Blob([JSON.stringify(loop.export(), null, 2)], { type: 'application/json' })
    download(`1000dt-loop-${new Date().toISOString().slice(0, 10)}.json`, blob)
    toast('Loop exported')
}

async function ingest(files) {
    toast('Reading photographs…', 4000)
    const photos = await loadFiles(files)
    if (!photos.length) return toast('No images found')
    const keep = moments.filter((m) => m.kind === 'photo')
    const merged = [...keep, ...photos]
    const base = merged.length ? merged : photos
    await useMoments(base)
    toast(`${photos.length} moment${photos.length === 1 ? '' : 's'} added`)
    finish({ skipped: false })
}

function toggleBoard(force) {
    const on = force ?? ui.board.hidden
    ui.board.hidden = !on
    if (on) renderBoard()
}

addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    switch (e.key) {
        case 'k': case 'K': case 'ArrowUp': keep(); break
        case ' ': case 'ArrowRight': e.preventDefault(); skip(); break
        case 'h': case 'H': ui.hud.classList.toggle('off'); break
        case 's': case 'S': saveStill(); break
        case 'o': case 'O': ui.file.click(); break
        case 'e': case 'E': exportLoop(); break
        case 'l': case 'L': toggleBoard(); break
        case 'Escape': toggleBoard(false); break
        case 'f': case 'F':
            if (document.fullscreenElement) document.exitFullscreen()
            else document.documentElement.requestFullscreen?.()
            break
        default: interacted()
    }
})

addEventListener('pointermove', interacted, { passive: true })
$('stage').addEventListener('pointerup', (e) => {
    const x = e.clientX / innerWidth
    if (x < 1 / 3) skip()
    else if (x > 2 / 3) keep()
    else ui.hud.classList.toggle('off')
})
$('btn-skip').addEventListener('click', skip)
$('btn-keep').addEventListener('click', keep)
$('btn-open').addEventListener('click', () => ui.file.click())
$('btn-board').addEventListener('click', () => toggleBoard())
$('board-close').addEventListener('click', () => toggleBoard(false))
ui.file.addEventListener('change', () => { if (ui.file.files.length) ingest(ui.file.files); ui.file.value = '' })

addEventListener('dragover', (e) => { e.preventDefault(); ui.drop.classList.add('on') })
addEventListener('dragleave', (e) => { if (!e.relatedTarget) ui.drop.classList.remove('on') })
addEventListener('drop', (e) => {
    e.preventDefault()
    ui.drop.classList.remove('on')
    if (e.dataTransfer?.files?.length) ingest(e.dataTransfer.files)
})

addEventListener('resize', () => k.resize())

if (params.get('hud') === '0') ui.hud.classList.add('off')

// ─────────────────────────────────────────────────────────────────────────────
// Run
// ─────────────────────────────────────────────────────────────────────────────

let last = performance.now()
function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    k.update(dt)
    k.render()
    renderJourney()
    if (current && now - current.start > DURATION) finish()
    requestAnimationFrame(frame)
}

;(async () => {
    const fromManifest = await loadManifest(MANIFEST)
    await useMoments(fromManifest.length >= 2 ? fromManifest : await placeholderMoments())
    advance()
    requestAnimationFrame(frame)
    window.__dt = { loop, k, get moments() { return moments }, keep, skip, finish }
})()
