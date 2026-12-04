/**
 * moments.js — INPUT
 * Loads moments (manifest, dropped photos, placeholders), reads EXIF,
 * places each on the 0–1000 journey and analyses the pixels that drive
 * the kaleidoscope genome.
 */

export const JOURNEY = 1000
const ANALYSIS_SIZE = 64
const TEXTURE_MAX = 1600

// ─────────────────────────────────────────────────────────────────────────────
// Loading
// ─────────────────────────────────────────────────────────────────────────────

/** Load a manifest. Returns [] if it is missing or empty. */
export async function loadManifest(url) {
    try {
        const res = await fetch(url, { cache: 'no-store' })
        if (!res.ok) return []
        const json = await res.json()
        const base = new URL(url, location.href)
        const entries = Array.isArray(json) ? json : json.moments || []
        const out = []
        for (const [i, e] of entries.entries()) {
            try {
                const img = await loadImage(new URL(e.src, base).href)
                out.push(await makeMoment(img, {
                    id: e.id || stem(e.src) || `m${i + 1}`,
                    km: num(e.km),
                    takenAt: e.takenAt ? Date.parse(e.takenAt) : null,
                    place: e.place || '',
                    caption: e.caption || '',
                    kind: 'photo',
                }))
            } catch (err) {
                console.warn('[moments] could not load', e.src, err)
            }
        }
        if (out.some((m) => m.km == null)) placeByTime(out)
        return out
    } catch {
        return []
    }
}

/** Turn dropped/picked files into moments, using EXIF time + GPS for distance. */
export async function loadFiles(files) {
    const imgs = [...files].filter((f) => f.type.startsWith('image/'))
    const out = []
    for (const file of imgs) {
        const buf = await file.arrayBuffer()
        const exif = readExif(buf)
        const url = URL.createObjectURL(file)
        try {
            const img = await loadImage(url)
            out.push(await makeMoment(img, {
                id: stem(file.name),
                km: null,
                takenAt: exif.time ?? file.lastModified,
                gps: exif.gps,
                place: '',
                caption: stem(file.name).replace(/[-_]+/g, ' '),
                kind: 'photo',
            }))
        } catch (err) {
            console.warn('[moments] skipped', file.name, err)
        }
    }
    placeOnJourney(out)
    return out
}

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.onload = () => resolve(img)
        img.onerror = reject
        img.src = src
    })
}

// ─────────────────────────────────────────────────────────────────────────────
// Placing moments on the 0–1000 journey
// ─────────────────────────────────────────────────────────────────────────────

/** GPS → cumulative distance; otherwise even spacing in time order. */
export function placeOnJourney(moments) {
    moments.sort((a, b) => (a.takenAt ?? 0) - (b.takenAt ?? 0))
    const withGps = moments.filter((m) => m.gps)
    if (withGps.length >= 2 && withGps.length === moments.length) {
        let total = 0
        moments[0].rawKm = 0
        for (let i = 1; i < moments.length; i++) {
            total += haversine(moments[i - 1].gps, moments[i].gps)
            moments[i].rawKm = total
        }
        for (const m of moments) m.km = total > 0 ? (m.rawKm / total) * JOURNEY : 0
        return moments
    }
    return placeByTime(moments)
}

function placeByTime(moments) {
    moments.sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity) || (a.takenAt ?? 0) - (b.takenAt ?? 0))
    const n = moments.length
    moments.forEach((m, i) => {
        if (m.km == null) m.km = n > 1 ? (i / (n - 1)) * JOURNEY : 0
    })
    return moments
}

function haversine(a, b) {
    const R = 6371
    const toR = Math.PI / 180
    const dLat = (b.lat - a.lat) * toR
    const dLon = (b.lon - a.lon) * toR
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2
    return 2 * R * Math.asin(Math.sqrt(h))
}

// ─────────────────────────────────────────────────────────────────────────────
// Moment construction + analysis
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build a moment from an image or canvas.
 * `source` is downscaled to a texture canvas (≤1600px) and a 64px analysis copy.
 */
export async function makeMoment(source, meta) {
    const w = source.naturalWidth || source.width
    const h = source.naturalHeight || source.height
    const s = Math.min(1, TEXTURE_MAX / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(w * s)
    canvas.height = Math.round(h * s)
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height)
    return {
        km: null,
        takenAt: null,
        place: '',
        caption: '',
        kind: 'photo',
        depth: 0,
        ...meta,
        canvas,
        features: analyse(canvas),
    }
}

/** Pixel features that seed the genome. */
export function analyse(canvas) {
    const N = ANALYSIS_SIZE
    const c = document.createElement('canvas')
    c.width = c.height = N
    const ctx = c.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(canvas, 0, 0, N, N)
    const d = ctx.getImageData(0, 0, N, N).data

    const L = new Float32Array(N * N)
    let lumaSum = 0, satSum = 0, warm = 0
    const buckets = new Map()
    for (let i = 0; i < N * N; i++) {
        const r = d[i * 4] / 255, g = d[i * 4 + 1] / 255, b = d[i * 4 + 2] / 255
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
        L[i] = l
        lumaSum += l
        satSum += mx === 0 ? 0 : (mx - mn) / mx
        warm += r - b
        const key = ((r * 4.99) | 0) * 25 + ((g * 4.99) | 0) * 5 + ((b * 4.99) | 0)
        const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 }
        e.n++; e.r += r; e.g += g; e.b += b
        buckets.set(key, e)
    }

    // Sobel edge energy + focus = centroid weighted by local contrast
    let edgeSum = 0, fx = 0, fy = 0, fw = 0
    for (let y = 1; y < N - 1; y++) {
        for (let x = 1; x < N - 1; x++) {
            const p = (xx, yy) => L[yy * N + xx]
            const gx = -p(x - 1, y - 1) - 2 * p(x - 1, y) - p(x - 1, y + 1) + p(x + 1, y - 1) + 2 * p(x + 1, y) + p(x + 1, y + 1)
            const gy = -p(x - 1, y - 1) - 2 * p(x, y - 1) - p(x + 1, y - 1) + p(x - 1, y + 1) + 2 * p(x, y + 1) + p(x + 1, y + 1)
            const m = Math.hypot(gx, gy)
            edgeSum += m
            const wgt = m * m
            fx += x * wgt; fy += y * wgt; fw += wgt
        }
    }
    const inner = (N - 2) * (N - 2)
    const focus = fw > 0
        ? { u: clamp(fx / fw / N, 0.3, 0.7), v: clamp(1 - fy / fw / N, 0.3, 0.7) }
        : { u: 0.5, v: 0.5 }

    const palette = [...buckets.values()]
        .sort((a, b) => b.n - a.n)
        .slice(0, 3)
        .map((e) => [e.r / e.n, e.g / e.n, e.b / e.n])

    return {
        luma: lumaSum / (N * N),
        sat: satSum / (N * N),
        edge: clamp(edgeSum / inner / 1.2, 0, 1),
        warmth: clamp(warm / (N * N) * 2, -1, 1),
        focus,
        palette,
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Placeholder moments — so the system runs before photos are loaded
// ─────────────────────────────────────────────────────────────────────────────

const PLACEHOLDERS = [
    { place: 'Departure', sky: ['#070726', '#3850ff'], ground: '#0c0d4a', sun: '#f72e62' },
    { place: 'Coast road', sky: ['#5a78ff', '#d3dcff'], ground: '#11156f', sun: '#ffffff' },
    { place: 'Salt flats', sky: ['#f5f7ff', '#a9b8ff'], ground: '#e7ebff', sun: '#f72e62' },
    { place: 'Pass', sky: ['#201fff', '#f72e62'], ground: '#070726', sun: '#ffd27a' },
    { place: 'Forest edge', sky: ['#0c3a2a', '#7fbf8a'], ground: '#06140f', sun: '#e8f5c8' },
    { place: 'Night bus', sky: ['#000000', '#161c94'], ground: '#1e1e1e', sun: '#ffb000' },
    { place: 'Harbour', sky: ['#ff8a5c', '#ffd9b0'], ground: '#1b2a4a', sun: '#ffffff' },
    { place: 'Arrival', sky: ['#f72e62', '#ffe1ea'], ground: '#201fff', sun: '#ffffff' },
]

export async function placeholderMoments() {
    const out = []
    for (const [i, p] of PLACEHOLDERS.entries()) {
        const canvas = paintPlaceholder(p, i)
        out.push(await makeMoment(canvas, {
            id: `p${String(i + 1).padStart(2, '0')}`,
            km: (i / (PLACEHOLDERS.length - 1)) * JOURNEY,
            place: p.place,
            caption: 'placeholder moment',
            kind: 'placeholder',
        }))
    }
    return out
}

function paintPlaceholder(p, seed) {
    const W = 1024, H = 768
    const c = document.createElement('canvas')
    c.width = W; c.height = H
    const g = c.getContext('2d')
    const rnd = mulberry(seed * 977 + 13)

    const sky = g.createLinearGradient(0, 0, 0, H * 0.65)
    sky.addColorStop(0, p.sky[0]); sky.addColorStop(1, p.sky[1])
    g.fillStyle = sky; g.fillRect(0, 0, W, H)

    // sun
    const sx = W * (0.25 + rnd() * 0.5), sy = H * (0.25 + rnd() * 0.25), sr = 50 + rnd() * 70
    const glow = g.createRadialGradient(sx, sy, 0, sx, sy, sr * 3)
    glow.addColorStop(0, p.sun); glow.addColorStop(0.3, p.sun + 'aa'); glow.addColorStop(1, p.sun + '00')
    g.fillStyle = glow; g.fillRect(0, 0, W, H)

    // ridges
    for (let layer = 0; layer < 4; layer++) {
        const base = H * (0.5 + layer * 0.1)
        g.beginPath(); g.moveTo(0, H)
        let y = base
        for (let x = 0; x <= W; x += 16) {
            y += (rnd() - 0.5) * 28 * (1 - layer * 0.2)
            y = Math.min(Math.max(y, base - 90), base + 40)
            g.lineTo(x, y)
        }
        g.lineTo(W, H); g.closePath()
        g.globalAlpha = 0.45 + layer * 0.18
        g.fillStyle = p.ground; g.fill()
    }
    g.globalAlpha = 1

    // grain + a few lights for texture in the mirrors
    for (let i = 0; i < 160; i++) {
        g.fillStyle = `rgba(255,255,255,${rnd() * 0.5})`
        g.fillRect(rnd() * W, H * 0.55 + rnd() * H * 0.45, 2 + rnd() * 3, 2 + rnd() * 3)
    }
    // road line — gives the tunnel a strong vanishing structure
    g.strokeStyle = p.sun; g.lineWidth = 6; g.globalAlpha = 0.8
    g.beginPath(); g.moveTo(W * 0.5, H * 0.62); g.lineTo(W * 0.15, H); g.moveTo(W * 0.5, H * 0.62); g.lineTo(W * 0.85, H); g.stroke()
    g.globalAlpha = 1
    return c
}

// ─────────────────────────────────────────────────────────────────────────────
// Minimal JPEG EXIF reader: DateTimeOriginal + GPS
// ─────────────────────────────────────────────────────────────────────────────

export function readExif(buf) {
    const out = { time: null, gps: null }
    try {
        const v = new DataView(buf)
        if (v.getUint16(0) !== 0xffd8) return out
        let off = 2
        while (off < v.byteLength - 4) {
            const marker = v.getUint16(off)
            const len = v.getUint16(off + 2)
            if (marker === 0xffe1 && v.getUint32(off + 4) === 0x45786966) {
                return parseTiff(v, off + 10, out)
            }
            if ((marker & 0xff00) !== 0xff00) break
            off += 2 + len
        }
    } catch { /* not a JPEG with EXIF */ }
    return out
}

function parseTiff(v, t, out) {
    const le = v.getUint16(t) === 0x4949
    const u16 = (o) => v.getUint16(t + o, le)
    const u32 = (o) => v.getUint32(t + o, le)
    const ifd = (o) => {
        const tags = {}
        const n = u16(o)
        for (let i = 0; i < n; i++) {
            const e = o + 2 + i * 12
            tags[u16(e)] = { type: u16(e + 2), count: u32(e + 4), valueOff: e + 8 }
        }
        return tags
    }
    const str = (tag) => {
        const o = tag.count > 4 ? u32(tag.valueOff) : tag.valueOff
        let s = ''
        for (let i = 0; i < tag.count - 1; i++) s += String.fromCharCode(v.getUint8(t + o + i))
        return s
    }
    const rationals = (tag) => {
        const o = u32(tag.valueOff)
        const r = []
        for (let i = 0; i < tag.count; i++) r.push(u32(o + i * 8) / (u32(o + i * 8 + 4) || 1))
        return r
    }

    const ifd0 = ifd(u32(4))
    if (ifd0[0x8769]) {
        const sub = ifd(u32(ifd0[0x8769].valueOff))
        const dt = sub[0x9003] || sub[0x9004]
        if (dt) {
            const m = str(dt).match(/(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/)
            if (m) out.time = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
        }
    }
    if (ifd0[0x8825]) {
        const g = ifd(u32(ifd0[0x8825].valueOff))
        if (g[2] && g[4]) {
            const dms = (r) => r[0] + r[1] / 60 + r[2] / 3600
            let lat = dms(rationals(g[2]))
            let lon = dms(rationals(g[4]))
            if (g[1] && String.fromCharCode(v.getUint8(t + g[1].valueOff)) === 'S') lat = -lat
            if (g[3] && String.fromCharCode(v.getUint8(t + g[3].valueOff)) === 'W') lon = -lon
            if (Number.isFinite(lat) && Number.isFinite(lon)) out.gps = { lat, lon }
        }
    }
    return out
}

// ─────────────────────────────────────────────────────────────────────────────
// helpers
// ─────────────────────────────────────────────────────────────────────────────

export function mulberry(a) {
    return () => {
        a |= 0; a = (a + 0x6d2b79f5) | 0
        let t = Math.imul(a ^ (a >>> 15), 1 | a)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const num = (x) => (x == null || x === '' || isNaN(+x) ? null : +x)
const stem = (s = '') => s.split('/').pop().replace(/\.[^.]+$/, '')
