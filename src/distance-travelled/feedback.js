/**
 * feedback.js — the FEEDBACK LOOP
 * Logs every showing, scores combinations and moments, chooses what to show
 * next (explore / exploit / encore), and decides when a combination is kept
 * enough to become an echo (a new moment).
 */

import { seedGenome, breed } from './genome.js'

const STORE = 'dt1000.loop.v1'
const ECHO_STORE = 'dt1000.echoes.v1'
const POP_CAP = 120
const ECHO_CAP = 24
const ECHO_KEEPS = 2
const ECHO_DEPTH = 3

export const WEIGHTS = { keep: 3, complete: 1, interaction: 0.25, interactionMax: 1, skip: -1.5 }

export class FeedbackLoop {
    constructor({ explore = 0.35, rnd = Math.random } = {}) {
        this.baseExplore = explore
        this.rnd = rnd
        this.population = []   // [{ genome, stats }]
        this.log = []          // showings
        this.momentShows = {}  // id → count
        this.echoes = []       // [{ id, dataUrl, km, place, caption, depth, source }]
        this.lastId = null
        this.load()
    }

    // ── choosing ─────────────────────────────────────────────────────────────

    get exploreRate() {
        const grow = Math.max(0, 1 - this.population.length / 60)
        return 0.15 + (this.baseExplore - 0.15) * grow
    }

    /** Returns { genome, mode } for the next showing. */
    next(moments) {
        const byId = new Map(moments.map((m) => [m.id, m]))
        const valid = this.population.filter((p) => p.genome.moments.every((id) => byId.has(id)))
        const shown = valid.filter((p) => p.stats.shows > 0)
        const r = this.rnd()

        let genome, mode
        if (shown.length < 4 || r < this.exploreRate) {
            mode = 'explore'
            genome = seedGenome(this.pickFresh(moments), this.rnd)
        } else if (r < this.exploreRate + 0.2) {
            mode = 'encore'
            genome = this.tournament(shown.filter((p) => p.genome.id !== this.lastId)).genome
        } else {
            mode = 'breed'
            const a = this.tournament(shown)
            let b = this.tournament(shown)
            for (let i = 0; i < 4 && b === a; i++) b = this.tournament(shown)
            genome = breed(a.genome, b.genome, byId, this.rnd, this.bestMoments(6))
        }
        if (!this.find(genome.id)) this.population.push({ genome, stats: emptyStats() })
        this.lastId = genome.id
        this.prune()
        return { genome, mode }
    }

    /** 2–4 moments, weighted toward those shown least. Echoes weigh less. */
    pickFresh(moments) {
        const n = Math.min(moments.length, 2 + Math.floor(this.rnd() * 3))
        const pool = moments.map((m) => ({
            m,
            w: (m.kind === 'echo' ? 0.6 : 1) / ((this.momentShows[m.id] || 0) + 1),
        }))
        const picked = []
        while (picked.length < n && pool.length) {
            const total = pool.reduce((s, p) => s + p.w, 0)
            let x = this.rnd() * total
            const i = pool.findIndex((p) => (x -= p.w) <= 0)
            picked.push(pool.splice(i < 0 ? 0 : i, 1)[0].m)
        }
        return picked
    }

    tournament(entries, k = 3) {
        let best = null
        for (let i = 0; i < k; i++) {
            const e = entries[Math.floor(this.rnd() * entries.length)]
            if (!best || fitness(e) > fitness(best)) best = e
        }
        return best
    }

    // ── recording ────────────────────────────────────────────────────────────

    /**
     * Record one showing.
     * signal = { kept, completed, skipped, interactions, dwellMs, durationMs }
     * Returns { fitness, echo } where echo is true when it should become a moment.
     */
    record(genome, signal) {
        let entry = this.find(genome.id)
        if (!entry) {
            entry = { genome, stats: emptyStats() }
            this.population.push(entry)
        }
        const s = entry.stats
        const progress = Math.min(1, signal.dwellMs / signal.durationMs)
        let score = 0
        if (signal.kept) { score += WEIGHTS.keep; s.keeps++ }
        if (signal.completed) { score += WEIGHTS.complete; s.completes++ }
        if (signal.skipped) { score += WEIGHTS.skip * (1 - 0.5 * progress); s.skips++ }
        score += Math.min(WEIGHTS.interactionMax, signal.interactions * WEIGHTS.interaction)
        s.shows++
        s.signal += score
        s.dwellMs += signal.dwellMs

        for (const id of genome.moments) this.momentShows[id] = (this.momentShows[id] || 0) + 1

        this.log.push({
            combinationId: genome.id,
            generation: genome.generation,
            moments: genome.moments,
            shownAt: new Date(Date.now() - signal.dwellMs).toISOString(),
            dwellMs: Math.round(signal.dwellMs),
            outcome: signal.kept ? 'keep' : signal.skipped ? 'skip' : 'complete',
            interactions: signal.interactions,
            score: +score.toFixed(3),
        })
        if (this.log.length > 5000) this.log.splice(0, this.log.length - 5000)

        const echo = s.keeps >= ECHO_KEEPS && !s.echoed && this.echoes.length < ECHO_CAP
        this.save()
        return { fitness: fitness(entry), echo }
    }

    /** Can this combination still produce an echo? (depth limit) */
    canEcho(genome, momentsById) {
        const depth = Math.max(0, ...genome.moments.map((id) => momentsById.get(id)?.depth || 0))
        return depth + 1 <= ECHO_DEPTH
    }

    addEcho(echo) {
        this.echoes.push(echo)
        const entry = this.find(echo.source)
        if (entry) entry.stats.echoed = true
        this.save()
    }

    // ── scores ───────────────────────────────────────────────────────────────

    find(id) {
        return this.population.find((p) => p.genome.id === id)
    }

    fitnessOf(id) {
        const e = this.find(id)
        return e ? fitness(e) : 0
    }

    /** Mean fitness of the shown combinations each moment appeared in. */
    momentScores() {
        const acc = {}
        for (const p of this.population) {
            if (!p.stats.shows) continue
            const f = fitness(p)
            for (const id of p.genome.moments) {
                acc[id] ??= { sum: 0, n: 0 }
                acc[id].sum += f; acc[id].n++
            }
        }
        return Object.fromEntries(Object.entries(acc).map(([id, a]) => [id, a.sum / a.n]))
    }

    bestMoments(n) {
        return Object.entries(this.momentScores()).sort((a, b) => b[1] - a[1]).slice(0, n).map(([id]) => id)
    }

    leaderboard(n = 8) {
        return this.population
            .filter((p) => p.stats.shows > 0)
            .sort((a, b) => fitness(b) - fitness(a))
            .slice(0, n)
    }

    prune() {
        if (this.population.length <= POP_CAP) return
        const removable = this.population
            .filter((p) => p.stats.shows >= 2 && p.genome.id !== this.lastId)
            .sort((a, b) => fitness(a) - fitness(b))
        while (this.population.length > POP_CAP && removable.length) {
            const r = removable.shift()
            this.population.splice(this.population.indexOf(r), 1)
        }
        // still over (e.g. many unshown children): drop oldest unshown
        while (this.population.length > POP_CAP) {
            const i = this.population.findIndex((p) => p.stats.shows === 0 && p.genome.id !== this.lastId)
            if (i < 0) break
            this.population.splice(i, 1)
        }
    }

    // ── persistence ──────────────────────────────────────────────────────────

    save() {
        try {
            localStorage.setItem(STORE, JSON.stringify({
                population: this.population, log: this.log, momentShows: this.momentShows,
            }))
        } catch (err) { console.warn('[loop] could not save', err) }
        try {
            localStorage.setItem(ECHO_STORE, JSON.stringify(this.echoes))
        } catch (err) { console.warn('[loop] could not save echoes', err) }
    }

    load() {
        try {
            const s = JSON.parse(localStorage.getItem(STORE) || 'null')
            if (s) {
                this.population = s.population || []
                this.log = s.log || []
                this.momentShows = s.momentShows || {}
            }
            this.echoes = JSON.parse(localStorage.getItem(ECHO_STORE) || '[]')
        } catch { /* fresh start */ }
    }

    reset() {
        try { localStorage.removeItem(STORE); localStorage.removeItem(ECHO_STORE) } catch {}
        this.population = []; this.log = []; this.momentShows = {}; this.echoes = []
    }

    export() {
        return {
            exportedAt: new Date().toISOString(),
            weights: WEIGHTS,
            population: this.population.map((p) => ({ ...p, fitness: +fitness(p).toFixed(4) })),
            momentScores: this.momentScores(),
            momentShows: this.momentShows,
            echoes: this.echoes.map(({ dataUrl, ...rest }) => rest),
            log: this.log,
        }
    }
}

export function fitness(entry) {
    const s = entry.stats
    return (s.signal + 0.5) / (s.shows + 1)
}

function emptyStats() {
    return { shows: 0, keeps: 0, skips: 0, completes: 0, signal: 0, dwellMs: 0, echoed: false }
}
