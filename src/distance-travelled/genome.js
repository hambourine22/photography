/**
 * genome.js — the COMBINATION
 * A combination is 2–4 moments plus the parameters of the kaleidoscope.
 * New ones are seeded from the moments' pixel analysis; bred ones come from
 * crossover + mutation of two parents.
 */

export const GENES = {
    segments: { min: 3, max: 16, int: true },
    twist:    { min: -0.6, max: 0.6 },
    speed:    { min: 0.05, max: 0.4 },
    zoom:     { min: 0.6, max: 2.0 },
    spin:     { min: -0.12, max: 0.12 },
    blend:    { min: 0, max: 2, int: true },
    hue:      { min: -0.5, max: 0.5 },
    sat:      { min: 0.6, max: 1.5 },
    seed:     { min: 0, max: 1 },
}

let counter = 0
const newId = () => 'c-' + (Date.now() % 1e6).toString(36) + (counter++).toString(36)

const byKm = (lookup) => (a, b) => (lookup(a)?.km ?? 0) - (lookup(b)?.km ?? 0)

/** A brand-new combination, parameters seeded from the chosen moments. */
export function seedGenome(moments, rnd = Math.random) {
    const f = avgFeatures(moments)
    const jitter = (x, amt) => x + (rnd() - 0.5) * 2 * amt
    const g = {
        id: newId(),
        generation: 0,
        parents: [],
        moments: moments.map((m) => m.id),
        // busy images read better with fewer, larger mirrors
        segments: Math.round(lerp(14, 4, f.edge) + (rnd() - 0.5) * 4),
        twist: jitter(0, 0.35),
        speed: jitter(lerp(0.08, 0.28, f.luma), 0.05),
        zoom: jitter(lerp(1.4, 0.9, f.edge), 0.3),
        spin: jitter(0, 0.06),
        blend: Math.floor(rnd() * 3),
        hue: jitter(f.warmth * 0.12, 0.1),
        sat: jitter(lerp(1.35, 0.95, f.sat), 0.1),
        seed: rnd(),
    }
    const map = new Map(moments.map((m) => [m.id, m]))
    g.moments.sort(byKm((id) => map.get(id)))
    return clampGenome(g)
}

/** Child of two parents: moments from both, each gene from one or the other. */
export function breed(a, b, momentsById, rnd = Math.random, bestMoments = []) {
    const pool = [...new Set([...a.moments, ...b.moments])].filter((id) => momentsById.has(id))
    shuffle(pool, rnd)
    const count = Math.min(pool.length, 2 + Math.floor(rnd() * 3))
    let moments = pool.slice(0, Math.max(2, count))

    // mutation: swap one moment for a high-scoring one
    if (rnd() < 0.15 && bestMoments.length) {
        const pick = bestMoments[Math.floor(rnd() * bestMoments.length)]
        if (!moments.includes(pick)) moments[Math.floor(rnd() * moments.length)] = pick
    }
    moments = [...new Set(moments)]

    const child = {
        id: newId(),
        generation: Math.max(a.generation, b.generation) + 1,
        parents: [a.id, b.id],
        moments,
    }
    for (const [k, spec] of Object.entries(GENES)) {
        let v = rnd() < 0.5 ? a[k] : b[k]
        if (rnd() < 0.3) {
            const span = spec.max - spec.min
            v += (rnd() - 0.5) * span * 0.25
        }
        child[k] = v
    }
    child.moments.sort(byKm((id) => momentsById.get(id)))
    return clampGenome(child)
}

export function clampGenome(g) {
    for (const [k, spec] of Object.entries(GENES)) {
        let v = Math.min(spec.max, Math.max(spec.min, g[k]))
        if (spec.int) v = Math.round(v)
        g[k] = v
    }
    return g
}

function avgFeatures(moments) {
    const n = moments.length || 1
    const s = { luma: 0, sat: 0, edge: 0, warmth: 0 }
    for (const m of moments) for (const k in s) s[k] += m.features[k]
    for (const k in s) s[k] /= n
    return s
}

export function shuffle(arr, rnd = Math.random) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1))
        ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
    return arr
}
const lerp = (a, b, t) => a + (b - a) * t
