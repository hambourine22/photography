/**
 * kaleidoscope.js — OUTPUT
 * Renders a combination as a 4D kaleidoscope:
 *   x, y  → polar fold into N mirrored segments
 *   z     → log-polar tunnel; each ring further in is the next moment
 *   d     → distance along the 1000-unit journey, advanced by travelling down z
 * Two layers crossfade between combinations.
 */

import * as THREE from 'three'

const MAX_MOMENTS = 4

const vertexShader = /* glsl */ `
void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

const fragmentShader = /* glsl */ `
precision highp float;

uniform sampler2D uT0;
uniform sampler2D uT1;
uniform sampler2D uT2;
uniform sampler2D uT3;
uniform vec2  uFocus[4];
uniform float uAspect[4];
uniform float uCount;

uniform vec2  uRes;
uniform float uTime;
uniform float uOpacity;

uniform float uSegments;
uniform float uTwist;
uniform float uSpeed;
uniform float uZoom;
uniform float uSpin;
uniform float uBlend;
uniform float uHue;
uniform float uSat;
uniform float uSeed;

const float TAU = 6.28318530718;

vec3 tex(int k, vec2 uv) {
    if (k == 0) return texture2D(uT0, uv).rgb;
    if (k == 1) return texture2D(uT1, uv).rgb;
    if (k == 2) return texture2D(uT2, uv).rgb;
    return texture2D(uT3, uv).rgb;
}
vec2 focusOf(int k) {
    if (k == 0) return uFocus[0];
    if (k == 1) return uFocus[1];
    if (k == 2) return uFocus[2];
    return uFocus[3];
}
float aspectOf(int k) {
    if (k == 0) return uAspect[0];
    if (k == 1) return uAspect[1];
    if (k == 2) return uAspect[2];
    return uAspect[3];
}

// Sample a wedge of moment k: angle a inside the mirror, radius rho in the image.
vec3 wedge(int k, float a, float rho) {
    float off = fract(uSeed * 7.31 + float(k) * 0.618) * TAU;
    // widen the sampled sector so narrow mirrors still carry image detail
    float spread = max(1.0, uSegments * 0.35);
    vec2 dir = vec2(cos(a * spread + off), sin(a * spread + off));
    vec2 uv = focusOf(k) + dir * rho * vec2(1.0 / aspectOf(k), 1.0);
    return tex(k, uv);
}

vec3 hueRotate(vec3 c, float h) {
    float a = h * TAU;
    const vec3 k = vec3(0.57735);
    float ca = cos(a);
    return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}

void main() {
    vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
    float r = max(length(p), 1e-4);

    // depth: log-polar tunnel, travelling forward over time
    float z = -log(r) * uZoom + uTime * uSpeed;

    // angle: spin + spiral twist, then fold into mirrored segments
    float a = atan(p.y, p.x) + uTime * uSpin + z * uTwist;
    float seg = TAU / uSegments;
    a = mod(a, seg);
    a = abs(a - 0.5 * seg);

    // which moment this ring belongs to — the journey order down the tunnel
    float ring = floor(z);
    float f = fract(z);
    int k0 = int(mod(ring, uCount));
    int k1 = int(mod(ring + 1.0, uCount));

    float rho0 = mix(0.48, 0.06, f);
    float rho1 = mix(0.48, 0.06, f - 1.0);
    vec3 c0 = wedge(k0, a, rho0);
    vec3 c1 = wedge(k1, a, rho1);
    vec3 col = mix(c0, c1, smoothstep(0.72, 1.0, f));

    // blend: 0 rings only · 1 screen the next moment through · 2 difference
    if (uBlend > 0.5) {
        // envelope keeps the overlay at zero on ring edges, so rings join seamlessly
        float env = sin(3.14159265 * f);
        vec3 o = wedge(k1, seg * 0.5 - a, mix(0.3, 0.12, f));
        if (uBlend < 1.5) col = 1.0 - (1.0 - col) * (1.0 - o * 0.55 * env);
        else col = mix(col, abs(col - o), 0.65 * env);
    }

    // grade
    col = hueRotate(col, uHue);
    float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = max(mix(vec3(l), col, uSat), 0.0);

    // depth: fade into the vanishing point, soft seam light, vignette
    col *= smoothstep(0.0, 0.09, r);
    float seam = smoothstep(0.015, 0.0, abs(a - 0.5 * seg) * r) * 0.12;
    col += seam;
    col *= 1.0 - smoothstep(0.55, 1.05, r) * 0.55;

    gl_FragColor = vec4(col, uOpacity);
    #include <colorspace_fragment>
}
`

export class Kaleidoscope {
    constructor(canvas) {
        this.canvas = canvas
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false })
        this.renderer.setClearColor(0x000000, 1)
        this.renderer.outputColorSpace = THREE.SRGBColorSpace
        this.scene = new THREE.Scene()
        this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
        this.textures = new Map()
        this.layers = [this.makeLayer(), this.makeLayer()]
        this.active = 0
        this.fade = 1
        this.fadeDur = 2
        this.time = 0
        this.resize()
    }

    makeLayer() {
        const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
        blank.needsUpdate = true
        const material = new THREE.ShaderMaterial({
            vertexShader,
            fragmentShader,
            transparent: true,
            depthTest: false,
            depthWrite: false,
            uniforms: {
                uT0: { value: blank }, uT1: { value: blank }, uT2: { value: blank }, uT3: { value: blank },
                uFocus: { value: Array.from({ length: MAX_MOMENTS }, () => new THREE.Vector2(0.5, 0.5)) },
                uAspect: { value: [1, 1, 1, 1] },
                uCount: { value: 1 },
                uRes: { value: new THREE.Vector2(1, 1) },
                uTime: { value: 0 },
                uOpacity: { value: 0 },
                uSegments: { value: 6 },
                uTwist: { value: 0 },
                uSpeed: { value: 0.15 },
                uZoom: { value: 1 },
                uSpin: { value: 0 },
                uBlend: { value: 0 },
                uHue: { value: 0 },
                uSat: { value: 1 },
                uSeed: { value: 0 },
            },
        })
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
        mesh.frustumCulled = false
        this.scene.add(mesh)
        return { mesh, material, genome: null, moments: [] }
    }

    textureFor(moment) {
        let t = this.textures.get(moment.id)
        if (!t) {
            t = new THREE.CanvasTexture(moment.canvas)
            t.colorSpace = THREE.SRGBColorSpace
            t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping
            t.minFilter = THREE.LinearMipmapLinearFilter
            t.anisotropy = 4
            this.textures.set(moment.id, t)
        }
        return t
    }

    /** Crossfade to a new combination. `moments` are the resolved moment objects in journey order. */
    show(genome, moments) {
        this.active = 1 - this.active
        const layer = this.layers[this.active]
        const u = layer.material.uniforms
        const list = moments.slice(0, MAX_MOMENTS)
        list.forEach((m, i) => {
            u['uT' + i].value = this.textureFor(m)
            u.uFocus.value[i].set(m.features.focus.u, m.features.focus.v)
            u.uAspect.value[i] = m.canvas.width / m.canvas.height
        })
        u.uCount.value = list.length
        u.uSegments.value = genome.segments
        u.uTwist.value = genome.twist
        u.uSpeed.value = genome.speed
        u.uZoom.value = genome.zoom
        u.uSpin.value = genome.spin
        u.uBlend.value = genome.blend
        u.uHue.value = genome.hue
        u.uSat.value = genome.sat
        u.uSeed.value = genome.seed
        layer.genome = genome
        layer.moments = list
        layer.startTime = this.time
        // the incoming layer draws on top
        layer.mesh.renderOrder = 1
        this.layers[1 - this.active].mesh.renderOrder = 0
        this.fade = 0
    }

    /** Ring position: which moment is at the reference radius, and how far through it. */
    journeyPosition() {
        const layer = this.layers[this.active]
        if (!layer.genome) return null
        const g = layer.genome
        const z = -Math.log(0.35) * g.zoom + this.time * g.speed
        const n = layer.moments.length
        const ring = Math.floor(z)
        const f = z - ring
        const a = layer.moments[((ring % n) + n) % n]
        const b = layer.moments[(((ring + 1) % n) + n) % n]
        return { from: a, to: b, t: f }
    }

    update(dt) {
        this.time += dt
        this.fade = Math.min(1, this.fade + dt / this.fadeDur)
        const ease = this.fade * this.fade * (3 - 2 * this.fade)
        this.layers.forEach((layer, i) => {
            const u = layer.material.uniforms
            u.uTime.value = this.time
            u.uOpacity.value = i === this.active ? ease : 1
            layer.mesh.visible = !!layer.genome && (i === this.active || this.fade < 1)
        })
    }

    render() {
        this.renderer.render(this.scene, this.camera)
    }

    resize(w = window.innerWidth, h = window.innerHeight, ratio = Math.min(window.devicePixelRatio, 2)) {
        this.renderer.setPixelRatio(ratio)
        this.renderer.setSize(w, h, false)
        const size = this.renderer.getDrawingBufferSize(new THREE.Vector2())
        for (const l of this.layers) l.material.uniforms.uRes.value.copy(size)
    }

    /** Render once at a given pixel size and return a canvas copy of the frame. */
    capture(width, height) {
        const prev = { w: window.innerWidth, h: window.innerHeight, r: this.renderer.getPixelRatio() }
        this.resize(width, height, 1)
        this.render()
        const out = document.createElement('canvas')
        out.width = width; out.height = height
        out.getContext('2d').drawImage(this.renderer.domElement, 0, 0)
        this.resize(prev.w, prev.h, prev.r)
        this.render()
        return out
    }
}
