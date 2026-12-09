import * as THREE from 'three';
import './style.css';

'use strict';

      const DURATION = 90.0;
      const SPHERE_RADIUS = 14.0;

      // DOM Elements
      const stageEl = document.getElementById('stage');
      const canvas = document.getElementById('biosphere-canvas');
      const startScreen = document.getElementById('start-screen');
      const playBtn = document.getElementById('play-btn');
      const restartBtn = document.getElementById('restart-btn');
      const replayBtn = document.getElementById('replay-btn');
      const soundBtn = document.getElementById('sound-btn');
      const volumeSlider = document.getElementById('volume-slider');
      const fullscreenBtn = document.getElementById('fullscreen-btn');
      const hudEl = document.getElementById('hud');
      const progressFill = document.getElementById('progress-fill');
      const timeLabel = document.getElementById('time-label');
      const finaleBlackout = document.getElementById('finale-blackout');
      const finaleOverlay = document.getElementById('finale-overlay');

      // Playback State
      let isPlaying = false;
      let elapsed = 0;
      let lastTimestamp = 0;
      let idleTimer = null;
      let previewTime = 0;

      // Utility Math
      const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
      const lerp = (a, b, t) => a + (b - a) * t;
      const smoothstep = (e0, e1, x) => {
        const t = clamp((x - e0) / (e1 - e0), 0, 1);
        return t * t * (3 - 2 * t);
      };
      const smootherstep = (e0, e1, x) => {
        const t = clamp((x - e0) / (e1 - e0), 0, 1);
        return t * t * t * (t * (t * 6 - 15) + 10);
      };

      // Deterministic PRNG
      function mulberry32(seed) {
        let a = seed >>> 0;
        return () => {
          a |= 0;
          a = (a + 0x6D2B79F5) | 0;
          let t = Math.imul(a ^ (a >>> 15), 1 | a);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      }
      const rand = mulberry32(42197);

      // Simple 3D Value Noise for Terrain & Organic Sculpting
      function hash3(x, y, z) {
        let h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
        return h - Math.floor(h);
      }
      function noise3(x, y, z) {
        const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
        const fx = x - ix, fy = y - iy, fz = z - iz;
        const ux = fx * fx * (3 - 2 * fx);
        const uy = fy * fy * (3 - 2 * fy);
        const uz = fz * fz * (3 - 2 * fz);
        const n000 = hash3(ix, iy, iz), n100 = hash3(ix + 1, iy, iz);
        const n010 = hash3(ix, iy + 1, iz), n110 = hash3(ix + 1, iy + 1, iz);
        const n001 = hash3(ix, iy, iz + 1), n101 = hash3(ix + 1, iy, iz + 1);
        const n011 = hash3(ix, iy + 1, iz + 1), n111 = hash3(ix + 1, iy + 1, iz + 1);
        const nx00 = lerp(n000, n100, ux), nx10 = lerp(n010, n110, ux);
        const nx01 = lerp(n001, n101, ux), nx11 = lerp(n011, n111, ux);
        const nxy0 = lerp(nx00, nx10, uy), nxy1 = lerp(nx01, nx11, uy);
        return lerp(nxy0, nxy1, uz);
      }
      function fbm3(x, y, z) {
        let v = 0, amp = 0.5, freq = 1;
        for (let i = 0; i < 4; i++) {
          v += amp * noise3(x * freq, y * freq, z * freq);
          freq *= 2.03;
          amp *= 0.5;
        }
        return v;
      }

      // =========================================================================
      // WEB AUDIO API PROCEDURAL CINEMATIC SOUNDSCAPE
      // =========================================================================
      class SoundEngine {
        constructor() {
          this.ctx = null;
          this.masterGain = null;
          this.reverbNode = null;
          this.muted = false;
          this.volume = 0.8;
          this.initialized = false;
          this.nodes = {};
          this.triggeredEntry = false;
          this.triggeredFinale = false;
          this.nextSparkleTime = 0;
        }

        init() {
          if (this.initialized) return;
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (!AudioCtx) return;

          this.ctx = new AudioCtx();
          this.masterGain = this.ctx.createGain();
          this.masterGain.gain.value = this.muted ? 0 : this.volume;

          const compressor = this.ctx.createDynamicsCompressor();
          compressor.threshold.value = -14;
          compressor.knee.value = 18;
          compressor.ratio.value = 4;
          compressor.attack.value = 0.01;
          compressor.release.value = 0.25;

          this.masterGain.connect(compressor);
          compressor.connect(this.ctx.destination);

          // Procedural Stereo Impulse Response (3.8s deep space / crystal hall)
          const sr = this.ctx.sampleRate;
          const len = Math.floor(sr * 3.8);
          const irBuffer = this.ctx.createBuffer(2, len, sr);
          for (let ch = 0; ch < 2; ch++) {
            const data = irBuffer.getChannelData(ch);
            for (let i = 0; i < len; i++) {
              const t = i / len;
              const env = Math.pow(1 - t, 2.7) * Math.min(1, i / (sr * 0.03));
              data[i] = (Math.random() * 2 - 1) * env;
            }
          }
          this.reverbNode = this.ctx.createConvolver();
          this.reverbNode.buffer = irBuffer;
          const reverbGain = this.ctx.createGain();
          reverbGain.gain.value = 0.45;
          this.reverbNode.connect(reverbGain);
          reverbGain.connect(this.masterGain);

          this.dryBus = this.ctx.createGain();
          this.dryBus.gain.value = 0.78;
          this.dryBus.connect(this.masterGain);
          this.dryBus.connect(this.reverbNode);

          this._buildContinuousLayers();
          this.initialized = true;
        }

        _buildContinuousLayers() {
          const ctx = this.ctx;
          const now = ctx.currentTime;

          // 1. Deep Space Sub Drone (36Hz + 54Hz + 72Hz)
          const droneGain = ctx.createGain();
          droneGain.gain.value = 0.0001;
          const droneFilter = ctx.createBiquadFilter();
          droneFilter.type = 'lowpass';
          droneFilter.frequency.value = 120;
          droneFilter.Q.value = 1.8;

          const droneOscs = [36, 54, 72.15].map((freq, idx) => {
            const osc = ctx.createOscillator();
            osc.type = idx === 0 ? 'sine' : 'triangle';
            osc.frequency.value = freq;
            const g = ctx.createGain();
            g.gain.value = idx === 0 ? 0.34 : 0.14;
            osc.connect(g);
            g.connect(droneFilter);
            osc.start(now);
            return osc;
          });
          droneFilter.connect(droneGain);
          droneGain.connect(this.dryBus);

          // 2. Subtle Mechanical Artifact Hum
          const humGain = ctx.createGain();
          humGain.gain.value = 0.0001;
          const humFilter = ctx.createBiquadFilter();
          humFilter.type = 'bandpass';
          humFilter.frequency.value = 115;
          humFilter.Q.value = 4.5;
          const humOsc = ctx.createOscillator();
          humOsc.type = 'sawtooth';
          humOsc.frequency.value = 58;
          humOsc.connect(humFilter);
          humFilter.connect(humGain);
          humGain.connect(this.dryBus);
          humOsc.start(now);

          // 3. Delicate Glass Resonance (harmonic sine cluster)
          const glassGain = ctx.createGain();
          glassGain.gain.value = 0.0001;
          [528, 792, 1056, 1584.5].forEach((freq, i) => {
            const osc = ctx.createOscillator();
            osc.type = 'sine';
            osc.frequency.value = freq;
            const g = ctx.createGain();
            g.gain.value = 0.045 / (i + 1);
            osc.connect(g);
            g.connect(glassGain);
            osc.start(now);
          });
          glassGain.connect(this.reverbNode);

          // 4. Rising Electronic Swell (for Discovery & Entry Approach)
          const riserGain = ctx.createGain();
          riserGain.gain.value = 0.0001;
          const riserFilter = ctx.createBiquadFilter();
          riserFilter.type = 'lowpass';
          riserFilter.frequency.value = 260;
          riserFilter.Q.value = 3.2;
          const riserOsc1 = ctx.createOscillator();
          const riserOsc2 = ctx.createOscillator();
          riserOsc1.type = 'sawtooth';
          riserOsc2.type = 'triangle';
          riserOsc1.frequency.value = 110;
          riserOsc2.frequency.value = 165;
          riserOsc1.connect(riserFilter);
          riserOsc2.connect(riserFilter);
          riserFilter.connect(riserGain);
          riserGain.connect(this.dryBus);
          riserOsc1.start(now);
          riserOsc2.start(now);

          // 5. Organic Ecosystem Pad (Lydian shimmer inside biosphere)
          const ecoGain = ctx.createGain();
          ecoGain.gain.value = 0.0001;
          const ecoFilter = ctx.createBiquadFilter();
          ecoFilter.type = 'lowpass';
          ecoFilter.frequency.value = 680;
          [146.83, 220.0, 293.66, 369.99, 440.0].forEach((freq, i) => {
            const osc = ctx.createOscillator();
            osc.type = i % 2 === 0 ? 'sine' : 'triangle';
            osc.frequency.value = freq;
            const g = ctx.createGain();
            g.gain.value = 0.04;
            osc.connect(g);
            g.connect(ecoFilter);
            osc.start(now);
          });
          ecoFilter.connect(ecoGain);
          ecoGain.connect(this.dryBus);

          this.nodes = {
            droneGain, droneFilter, droneOscs,
            humGain, humFilter,
            glassGain,
            riserGain, riserFilter, riserOsc1, riserOsc2,
            ecoGain, ecoFilter
          };
        }

        resetSequence() {
          this.triggeredEntry = false;
          this.triggeredFinale = false;
          this.nextSparkleTime = 43.0;
          if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume();
          }
        }

        setMuted(mute) {
          this.muted = mute;
          if (this.masterGain && this.ctx) {
            this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.06);
          }
        }

        setVolume(v) {
          this.volume = clamp(v, 0, 1);
          if (this.masterGain && this.ctx && !this.muted) {
            this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
          }
        }

        _triggerEntryTransition() {
          if (!this.ctx) return;
          const ctx = this.ctx;
          const now = ctx.currentTime;

          // Deep sub drop
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(115, now);
          osc.frequency.exponentialRampToValueAtTime(30, now + 1.8);
          g.gain.setValueAtTime(0.001, now);
          g.gain.linearRampToValueAtTime(0.55, now + 0.08);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);
          osc.connect(g);
          g.connect(this.dryBus);
          osc.start(now);
          osc.stop(now + 2.5);

          // Filtered glass-air whoosh
          const len = Math.floor(ctx.sampleRate * 2.2);
          const buf = ctx.createBuffer(1, len, ctx.sampleRate);
          const d = buf.getChannelData(0);
          for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
          const src = ctx.createBufferSource();
          src.buffer = buf;
          const filt = ctx.createBiquadFilter();
          filt.type = 'bandpass';
          filt.Q.value = 2.4;
          filt.frequency.setValueAtTime(220, now);
          filt.frequency.exponentialRampToValueAtTime(2200, now + 0.55);
          filt.frequency.exponentialRampToValueAtTime(320, now + 2.1);
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.001, now);
          ng.gain.linearRampToValueAtTime(0.24, now + 0.3);
          ng.gain.exponentialRampToValueAtTime(0.0001, now + 2.15);
          src.connect(filt);
          filt.connect(ng);
          ng.connect(this.dryBus);
          src.start(now);
        }

        _triggerSparkle() {
          if (!this.ctx) return;
          const ctx = this.ctx;
          const now = ctx.currentTime;
          const notes = [880, 1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093];
          const freq = notes[Math.floor(Math.random() * notes.length)];
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now);
          osc.frequency.exponentialRampToValueAtTime(freq * 1.015, now + 0.45);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(0.032, now + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 1.1);
          osc.connect(g);
          g.connect(this.reverbNode);
          osc.start(now);
          osc.stop(now + 1.15);
        }

        _triggerFinaleImpact() {
          if (!this.ctx) return;
          const ctx = this.ctx;
          const now = ctx.currentTime;

          // Massive cinematic bass impact
          const sub = ctx.createOscillator();
          const subG = ctx.createGain();
          sub.type = 'sine';
          sub.frequency.setValueAtTime(98, now);
          sub.frequency.exponentialRampToValueAtTime(25, now + 2.8);
          subG.gain.setValueAtTime(0.001, now);
          subG.gain.linearRampToValueAtTime(0.75, now + 0.04);
          subG.gain.exponentialRampToValueAtTime(0.0001, now + 4.2);
          sub.connect(subG);
          subG.connect(this.dryBus);
          sub.start(now);
          sub.stop(now + 4.3);

          // Harmonic crystalline shockwave chord
          [293.66, 440, 587.33, 880].forEach((f) => {
            const o = ctx.createOscillator();
            const g = ctx.createGain();
            o.type = 'triangle';
            o.frequency.value = f;
            g.gain.setValueAtTime(0.001, now);
            g.gain.linearRampToValueAtTime(0.08, now + 0.08);
            g.gain.exponentialRampToValueAtTime(0.0001, now + 4.5);
            o.connect(g);
            g.connect(this.reverbNode);
            o.start(now);
            o.stop(now + 4.6);
          });
        }

        update(t) {
          if (!this.initialized || !this.ctx) return;
          const now = this.ctx.currentTime;
          const n = this.nodes;

          const masterFadeOut = 1 - smoothstep(86.0, 89.8, t);

          // Drone intensity
          const droneLevel = (0.14 + 0.16 * smoothstep(2, 14, t)) * masterFadeOut;
          n.droneGain.gain.setTargetAtTime(droneLevel, now, 0.08);
          n.droneFilter.frequency.setTargetAtTime(95 + 140 * Math.sin(t * 0.25) * 0.5 + 80 * smoothstep(34, 41, t), now, 0.1);

          // Mechanical hum (outside sphere)
          const outsideFactor = (1 - smoothstep(38, 42, t)) + smoothstep(74, 78, t);
          const humLevel = clamp(outsideFactor, 0, 1) * 0.11 * smoothstep(1, 6, t) * masterFadeOut;
          n.humGain.gain.setTargetAtTime(humLevel, now, 0.1);

          // Glass resonance (orbit & entry/exit)
          const glassOrbit = smoothstep(14, 20, t) * (1 - smoothstep(42, 46, t));
          const glassExit = smoothstep(72, 76, t) * (1 - smoothstep(80, 84, t));
          n.glassGain.gain.setTargetAtTime((glassOrbit * 0.18 + glassExit * 0.16) * masterFadeOut, now, 0.12);

          // Rising electronic swell during Discovery (8-16s) and Entry Approach (34-40.5s)
          const rise1 = smoothstep(7, 15.5, t) * (1 - smoothstep(15.5, 18, t));
          const rise2 = smoothstep(34, 40.3, t) * (1 - smoothstep(40.3, 42.5, t));
          const riserLevel = Math.max(rise1 * 0.12, rise2 * 0.22) * masterFadeOut;
          n.riserGain.gain.setTargetAtTime(riserLevel, now, 0.06);
          const riserPitch = 110 + 130 * smoothstep(34, 40.5, t) + 45 * smoothstep(7, 16, t);
          n.riserOsc1.frequency.setTargetAtTime(riserPitch, now, 0.08);
          n.riserOsc2.frequency.setTargetAtTime(riserPitch * 1.5, now, 0.08);
          n.riserFilter.frequency.setTargetAtTime(240 + 1400 * smoothstep(34, 40.5, t), now, 0.08);

          // Organic ecosystem pad (inside sphere: 40-75s)
          const ecoEnv = smoothstep(39.5, 44.0, t) * (1 - smoothstep(72.0, 77.5, t));
          n.ecoGain.gain.setTargetAtTime(ecoEnv * 0.28 * masterFadeOut, now, 0.15);
          n.ecoFilter.frequency.setTargetAtTime(520 + 340 * Math.sin(t * 0.35), now, 0.15);

          // One-shot synchronized events
          if (!this.triggeredEntry && t >= 40.2) {
            this.triggeredEntry = true;
            this._triggerEntryTransition();
          }
          if (!this.triggeredFinale && t >= 81.4) {
            this.triggeredFinale = true;
            this._triggerFinaleImpact();
          }
          if (t >= 43.0 && t <= 72.0 && t >= this.nextSparkleTime) {
            this._triggerSparkle();
            this.nextSparkleTime = t + 0.55 + Math.random() * 1.15;
          }
        }
      }

      const sound = new SoundEngine();

      // =========================================================================
      // THREE.JS RENDERER & CUSTOM POST-PROCESSING PIPELINE
      // =========================================================================
      const renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        powerPreference: 'high-performance'
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.toneMapping = THREE.NoToneMapping; // Handled in final composite shader
      renderer.outputEncoding = THREE.LinearEncoding;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x02040a);
      scene.fog = new THREE.FogExp2(0x02050d, 0.011);

      const camera = new THREE.PerspectiveCamera(50, 9 / 16, 0.1, 220);
      camera.position.set(0, 2, 62);

      // Procedural Environment Map for Realistic Glass & Reflections
      function createProceduralEnvMap() {
        const pmrem = new THREE.PMREMGenerator(renderer);
        const envScene = new THREE.Scene();
        envScene.background = new THREE.Color(0x02040a);

        const panels = [
          { color: 0x38f2ff, pos: [18, 12, 10], scale: [12, 24, 1] },
          { color: 0x2563eb, pos: [-20, 6, -12], scale: [14, 22, 1] },
          { color: 0xa855f7, pos: [0, 24, -14], scale: [22, 10, 1] },
          { color: 0xf5c869, pos: [12, -16, 14], scale: [10, 10, 1] },
          { color: 0x10b981, pos: [-14, -12, 16], scale: [8, 14, 1] }
        ];
        panels.forEach((p) => {
          const m = new THREE.Mesh(
            new THREE.PlaneGeometry(p.scale[0], p.scale[1]),
            new THREE.MeshBasicMaterial({ color: p.color, side: THREE.DoubleSide })
          );
          m.position.set(p.pos[0], p.pos[1], p.pos[2]);
          m.lookAt(0, 0, 0);
          envScene.add(m);
        });
        const rt = pmrem.fromScene(envScene, 0.04);
        pmrem.dispose();
        return rt.texture;
      }
      scene.environment = createProceduralEnvMap();

      // Post-Processing Render Targets & Shaders
      const postScene = new THREE.Scene();
      const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const quadGeo = new THREE.PlaneGeometry(2, 2);

      let rtWidth = 540, rtHeight = 960;
      const rtOpts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, type: THREE.HalfFloatType || THREE.UnsignedByteType };
      let sceneRT = new THREE.WebGLRenderTarget(rtWidth, rtHeight, rtOpts);
      let brightRT = new THREE.WebGLRenderTarget(rtWidth >> 1, rtHeight >> 1, rtOpts);
      let blurRT1 = new THREE.WebGLRenderTarget(rtWidth >> 1, rtHeight >> 1, rtOpts);
      let blurRT2 = new THREE.WebGLRenderTarget(rtWidth >> 1, rtHeight >> 1, rtOpts);

      const brightMat = new THREE.ShaderMaterial({
        uniforms: {
          tDiffuse: { value: null },
          uThreshold: { value: 0.62 }
        },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }`,
        fragmentShader: `
          uniform sampler2D tDiffuse;
          uniform float uThreshold;
          varying vec2 vUv;
          void main() {
            vec3 c = texture2D(tDiffuse, vUv).rgb;
            float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
            float soft = smoothstep(uThreshold - 0.15, uThreshold + 0.25, l);
            gl_FragColor = vec4(c * soft, 1.0);
          }
        `
      });

      const blurMat = new THREE.ShaderMaterial({
        uniforms: {
          tDiffuse: { value: null },
          uDir: { value: new THREE.Vector2(1 / 270, 0) }
        },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }`,
        fragmentShader: `
          uniform sampler2D tDiffuse;
          uniform vec2 uDir;
          varying vec2 vUv;
          void main() {
            vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.227027;
            sum += texture2D(tDiffuse, vUv + uDir * 1.384615).rgb * 0.316216;
            sum += texture2D(tDiffuse, vUv - uDir * 1.384615).rgb * 0.316216;
            sum += texture2D(tDiffuse, vUv + uDir * 3.230769).rgb * 0.070270;
            sum += texture2D(tDiffuse, vUv - uDir * 3.230769).rgb * 0.070270;
            gl_FragColor = vec4(sum, 1.0);
          }
        `
      });

      const compositeMat = new THREE.ShaderMaterial({
        uniforms: {
          tScene: { value: null },
          tBloom: { value: null },
          uBloomStrength: { value: 0.95 },
          uGlassPass: { value: 0.0 },
          uPulseFlash: { value: 0.0 },
          uDofAmount: { value: 0.0 },
          uTime: { value: 0.0 }
        },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }`,
        fragmentShader: `
          uniform sampler2D tScene;
          uniform sampler2D tBloom;
          uniform float uBloomStrength;
          uniform float uGlassPass;
          uniform float uPulseFlash;
          uniform float uDofAmount;
          uniform float uTime;
          varying vec2 vUv;

          vec3 acesFilmic(vec3 x) {
            float a = 2.51;
            float b = 0.03;
            float c = 2.43;
            float d = 0.59;
            float e = 0.14;
            return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
          }

          void main() {
            vec2 centered = vUv - 0.5;
            float dist = length(centered);

            // Glass boundary traversal refraction & dispersion wave
            vec2 uv = vUv;
            if (uGlassPass > 0.001) {
              float wave = sin(dist * 24.0 - uTime * 8.0) * 0.018 * uGlassPass;
              uv += normalize(centered + 0.0001) * wave;
            }

            // Subtle chromatic aberration near edges + glass pass
            float ca = (0.0012 + uGlassPass * 0.008) * dist;
            vec3 col;
            col.r = texture2D(tScene, uv + vec2(ca, 0.0)).r;
            col.g = texture2D(tScene, uv).g;
            col.b = texture2D(tScene, uv - vec2(ca, 0.0)).b;

            // Subtle peripheral Depth-of-Field softness
            vec3 bloom = texture2D(tBloom, uv).rgb;
            float edgeDof = smoothstep(0.25, 0.72, dist) * uDofAmount;
            col = mix(col, mix(col, bloom * 1.4, 0.45), edgeDof);

            // Additive Bloom
            col += bloom * uBloomStrength;

            // Glass pass cyan-gold shimmer
            col += vec3(0.18, 0.78, 1.0) * (uGlassPass * 0.28 * (1.0 - dist));

            // Finale light pulse surge
            col += vec3(0.42, 0.85, 1.0) * (uPulseFlash * 0.55);

            // Filmic Tone Mapping + Gamma
            col = acesFilmic(col * 1.12);
            col = pow(col, vec3(1.0 / 2.2));

            // Cinematic Vignette
            float vig = smoothstep(0.92, 0.28, dist);
            col *= mix(0.66, 1.0, vig);

            // Subtle film grain
            float grain = (fract(sin(dot(vUv * uTime, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.018;
            col += grain;

            gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
          }
        `
      });

      const postQuad = new THREE.Mesh(quadGeo, brightMat);
      postScene.add(postQuad);

      function handleResize() {
        const w = stageEl.clientWidth || 540;
        const h = stageEl.clientHeight || 960;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();

        rtWidth = Math.max(2, Math.floor(w * dpr));
        rtHeight = Math.max(2, Math.floor(h * dpr));
        sceneRT.setSize(rtWidth, rtHeight);
        brightRT.setSize(rtWidth >> 1, rtHeight >> 1);
        blurRT1.setSize(rtWidth >> 1, rtHeight >> 1);
        blurRT2.setSize(rtWidth >> 1, rtHeight >> 1);
      }
      window.addEventListener('resize', handleResize);
      handleResize();

      // =========================================================================
      // LIGHTING & ATMOSPHERE
      // =========================================================================
      const ambientLight = new THREE.AmbientLight(0x0b1a34, 0.75);
      scene.add(ambientLight);

      const corePointLight = new THREE.PointLight(0x38f2ff, 3.2, 36, 1.4);
      corePointLight.position.set(0, 3.5, 0);
      scene.add(corePointLight);

      const canopyVioletLight = new THREE.PointLight(0xa855f7, 2.2, 28, 1.5);
      canopyVioletLight.position.set(-4, 6, 3);
      scene.add(canopyVioletLight);

      const basinGoldLight = new THREE.PointLight(0xf5c869, 1.6, 22, 1.6);
      basinGoldLight.position.set(3, -3.5, 3);
      scene.add(basinGoldLight);

      const rimDirLight1 = new THREE.DirectionalLight(0x38f2ff, 1.5);
      rimDirLight1.position.set(20, 26, -18);
      scene.add(rimDirLight1);

      const rimDirLight2 = new THREE.DirectionalLight(0xa855f7, 1.1);
      rimDirLight2.position.set(-22, -14, -12);
      scene.add(rimDirLight2);

      // =========================================================================
      // OUTER VOID: STARFIELD & FUTURISTIC CONTAINMENT RINGS
      // =========================================================================
      const voidStarsCount = 1400;
      const starPos = new Float32Array(voidStarsCount * 3);
      const starCol = new Float32Array(voidStarsCount * 3);
      for (let i = 0; i < voidStarsCount; i++) {
        const r = 28 + rand() * 85;
        const theta = rand() * Math.PI * 2;
        const phi = Math.acos(2 * rand() - 1);
        starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        starPos[i * 3 + 1] = r * Math.cos(phi);
        starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

        const cPick = rand();
        const c = new THREE.Color(cPick < 0.5 ? 0x9bdcff : cPick < 0.85 ? 0xc4b5fd : 0xfde68a);
        starCol[i * 3] = c.r;
        starCol[i * 3 + 1] = c.g;
        starCol[i * 3 + 2] = c.b;
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
      const starMat = new THREE.PointsMaterial({
        size: 0.26,
        vertexColors: true,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const starField = new THREE.Points(starGeo, starMat);
      scene.add(starField);

      // Futuristic Containment Halos around the Sphere
      const haloGroup = new THREE.Group();
      const haloSpecs = [
        { r: 17.6, tube: 0.045, color: 0x38f2ff, rot: [Math.PI * 0.44, 0.2, 0] },
        { r: 19.2, tube: 0.032, color: 0xa855f7, rot: [Math.PI * 0.56, -0.3, 0.1] },
        { r: 21.0, tube: 0.025, color: 0x3b82f6, rot: [Math.PI * 0.35, 0.45, -0.2] }
      ];
      const haloMeshes = haloSpecs.map((spec) => {
        const mesh = new THREE.Mesh(
          new THREE.TorusGeometry(spec.r, spec.tube, 12, 160),
          new THREE.MeshBasicMaterial({
            color: spec.color,
            transparent: true,
            opacity: 0.28,
            blending: THREE.AdditiveBlending
          })
        );
        mesh.rotation.set(spec.rot[0], spec.rot[1], spec.rot[2]);
        haloGroup.add(mesh);
        return mesh;
      });
      scene.add(haloGroup);

      // =========================================================================
      // THE GLASS BIOSPHERE SHELL (Physical + Custom Fresnel/Scientific Grid)
      // =========================================================================
      const glassGroup = new THREE.Group();
      scene.add(glassGroup);

      // Physical specular glass layer
      const glassPhysMat = new THREE.MeshPhysicalMaterial({
        color: 0xaeeaff,
        metalness: 0.05,
        roughness: 0.04,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        reflectivity: 1.0,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        side: THREE.FrontSide
      });
      const glassPhysSphere = new THREE.Mesh(
        new THREE.SphereGeometry(SPHERE_RADIUS, 72, 72),
        glassPhysMat
      );
      glassPhysSphere.renderOrder = 10;
      glassGroup.add(glassPhysSphere);

      // Custom Fresnel + Iridescent Sci-Fi Containment Shader Shell
      const glassShaderMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 1.0 },
          uPulse: { value: 0.0 }
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        vertexShader: `
          varying vec3 vNormalW;
          varying vec3 vViewDir;
          varying vec3 vLocalPos;
          void main() {
            vLocalPos = position;
            vec4 worldPos = modelMatrix * vec4(position, 1.0);
            vNormalW = normalize(mat3(modelMatrix) * normal);
            vViewDir = normalize(cameraPosition - worldPos.xyz);
            gl_Position = projectionMatrix * viewMatrix * worldPos;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uOpacity;
          uniform float uPulse;
          varying vec3 vNormalW;
          varying vec3 vViewDir;
          varying vec3 vLocalPos;

          void main() {
            float ndotv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
            float fresnel = pow(1.0 - ndotv, 3.4);

            // Subtle latitude/longitude scientific containment lines
            float lat = abs(sin(vLocalPos.y * 2.2));
            float lon = abs(sin(atan(vLocalPos.z, vLocalPos.x) * 12.0));
            float grid = smoothstep(0.985, 1.0, lat) * 0.25 + smoothstep(0.992, 1.0, lon) * 0.15;

            // Shimmering energy band
            float band = exp(-pow(vLocalPos.y - sin(uTime * 0.6) * 8.0, 2.0) * 0.35) * 0.12;

            vec3 c1 = vec3(0.18, 0.88, 1.0);
            vec3 c2 = vec3(0.62, 0.32, 0.96);
            vec3 c3 = vec3(0.96, 0.78, 0.41);

            vec3 col = mix(c1, c2, 0.45 + 0.45 * sin(vLocalPos.y * 0.25 + uTime * 0.5));
            col = mix(col, c3, uPulse * 0.6);

            float alpha = (fresnel * 0.72 + grid * fresnel + band + uPulse * 0.45) * uOpacity;
            gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
          }
        `
      });
      const glassShaderSphere = new THREE.Mesh(
        new THREE.SphereGeometry(SPHERE_RADIUS + 0.04, 72, 72),
        glassShaderMat
      );
      glassShaderSphere.renderOrder = 11;
      glassGroup.add(glassShaderSphere);

      // =========================================================================
      // ALIEN ECOSYSTEM INTERIOR
      // =========================================================================
      const ecosystem = new THREE.Group();
      scene.add(ecosystem);

      // 1. Floating Organic Island Basin
      function createFloatingIsland() {
        const group = new THREE.Group();
        const geo = new THREE.CylinderGeometry(10.8, 2.2, 5.2, 64, 16);
        const pos = geo.attributes.position;
        const colors = new Float32Array(pos.count * 3);

        for (let i = 0; i < pos.count; i++) {
          let x = pos.getX(i);
          let y = pos.getY(i);
          let z = pos.getZ(i);
          const r = Math.sqrt(x * x + z * z);

          // Top surface sculpting (organic hills + central pool depression)
          if (y > 1.8) {
            const n = fbm3(x * 0.22 + 3.1, 0, z * 0.22 + 1.7);
            const poolDip = Math.exp(-(r * r) / 14.0) * 1.15;
            const rimLift = Math.exp(-Math.pow(r - 6.8, 2) / 6.0) * 0.85;
            y += (n - 0.45) * 1.65 - poolDip + rimLift;
          } else {
            // Jagged stalactite underside
            const n = fbm3(x * 0.35, y * 0.35, z * 0.35);
            x *= 0.82 + n * 0.36;
            z *= 0.82 + n * 0.36;
            y -= n * 1.8 * (1 - smoothstep(-2.6, 2.0, y));
          }
          // Keep inside sphere
          const len = Math.sqrt(x * x + (y - 5.2) * (y - 5.2) + z * z);
          if (len > SPHERE_RADIUS - 0.9) {
            const s = (SPHERE_RADIUS - 0.9) / len;
            x *= s;
            z *= s;
          }
          pos.setXYZ(i, x, y, z);

          // Bioluminescent moss & obsidian vertex colors
          const vein = smoothstep(0.62, 0.78, fbm3(x * 0.45, y * 0.45, z * 0.45));
          const c = new THREE.Color(0x091322);
          if (y > 1.2) {
            c.lerp(new THREE.Color(0x0b2c3d), 0.65);
            c.lerp(new THREE.Color(0x16a394), vein * 0.55);
          }
          colors[i * 3] = c.r;
          colors[i * 3 + 1] = c.g;
          colors[i * 3 + 2] = c.b;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geo.computeVertexNormals();

        const mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.72,
          metalness: 0.18
        });
        const islandMesh = new THREE.Mesh(geo, mat);
        islandMesh.position.y = -6.8;
        group.add(islandMesh);

        // Glowing Bioluminescent Pool at Basin Center
        const poolGeo = new THREE.CircleGeometry(3.8, 48);
        poolGeo.rotateX(-Math.PI / 2);
        const poolMat = new THREE.ShaderMaterial({
          uniforms: { uTime: { value: 0 } },
          transparent: true,
          vertexShader: `
            varying vec2 vUv;
            void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
          `,
          fragmentShader: `
            uniform float uTime;
            varying vec2 vUv;
            void main() {
              vec2 p = vUv - 0.5;
              float r = length(p);
              float ripple = sin(r * 28.0 - uTime * 2.4) * 0.5 + 0.5;
              vec3 c = mix(vec3(0.03, 0.38, 0.55), vec3(0.22, 0.95, 1.0), ripple * 0.55 + (1.0 - r * 2.0) * 0.4);
              float alpha = smoothstep(0.5, 0.34, r) * 0.85;
              gl_FragColor = vec4(c * 1.35, alpha);
            }
          `
        });
        const poolMesh = new THREE.Mesh(poolGeo, poolMat);
        poolMesh.position.y = -4.95;
        group.add(poolMesh);
        group.userData.poolMat = poolMat;

        return group;
      }
      const island = createFloatingIsland();
      ecosystem.add(island);

      // 2. Enormous Glowing Alien Trees (Hero Mother Tree + Secondary Trees)
      const glowingTendrils = [];
      const barkMat = new THREE.MeshStandardMaterial({
        color: 0x0d1b2a,
        emissive: 0x0c4a6e,
        emissiveIntensity: 0.45,
        roughness: 0.58,
        metalness: 0.25
      });

      function createAlienTree(rootPos, heightScale, radiusBase, isHero) {
        const treeGroup = new THREE.Group();
        treeGroup.position.copy(rootPos);

        const frondMat = new THREE.MeshStandardMaterial({
          color: isHero ? 0x38f2ff : 0x60a5fa,
          emissive: isHero ? 0x22d3ee : 0x7c3aed,
          emissiveIntensity: isHero ? 1.4 : 1.05,
          roughness: 0.25,
          transparent: true,
          opacity: 0.82,
          side: THREE.DoubleSide
        });

        const tipMat = new THREE.MeshBasicMaterial({
          color: isHero ? 0xf5c869 : 0x38f2ff,
          transparent: true,
          opacity: 0.9
        });

        function buildBranch(start, dir, length, radius, depth) {
          const mid = start.clone().addScaledVector(dir, length * 0.52);
          mid.x += (rand() - 0.5) * length * 0.32;
          mid.z += (rand() - 0.5) * length * 0.32;
          const end = start.clone().addScaledVector(dir, length);
          end.x += (rand() - 0.5) * length * 0.38;
          end.z += (rand() - 0.5) * length * 0.38;

          const curve = new THREE.CatmullRomCurve3([start, mid, end]);
          const tubeGeo = new THREE.TubeGeometry(curve, depth === 0 ? 14 : 8, radius, 8, false);
          const tube = new THREE.Mesh(tubeGeo, barkMat);
          treeGroup.add(tube);

          if (depth >= (isHero ? 2 : 1)) {
            // Glowing Canopy Bell / Leaf Cluster
            const clusterCount = isHero ? 3 : 2;
            for (let c = 0; c < clusterCount; c++) {
              const leafGeo = new THREE.ConeGeometry(0.42 * heightScale, 0.95 * heightScale, 7, 1, true);
              leafGeo.rotateX(Math.PI);
              const leaf = new THREE.Mesh(leafGeo, frondMat);
              leaf.position.copy(end).add(new THREE.Vector3((rand() - 0.5) * 0.9, (rand() - 0.3) * 0.5, (rand() - 0.5) * 0.9));
              leaf.rotation.set((rand() - 0.5) * 0.4, rand() * Math.PI, (rand() - 0.5) * 0.4);
              treeGroup.add(leaf);

              // Hanging luminous filament
              const filamentLen = (0.9 + rand() * 1.4) * heightScale;
              const filGeo = new THREE.CylinderGeometry(0.015, 0.005, filamentLen, 5);
              const fil = new THREE.Mesh(filGeo, tipMat);
              fil.position.copy(leaf.position).add(new THREE.Vector3(0, -filamentLen * 0.5 - 0.2, 0));
              treeGroup.add(fil);
              glowingTendrils.push({ mesh: fil, baseX: fil.position.x, phase: rand() * Math.PI * 2 });
            }
          }

          if (depth < (isHero ? 3 : 2)) {
            const branches = depth === 0 ? (isHero ? 4 : 3) : 2;
            for (let b = 0; b < branches; b++) {
              const angle = (b / branches) * Math.PI * 2 + rand() * 0.7;
              const spread = 0.42 + rand() * 0.35;
              const newDir = new THREE.Vector3(
                Math.cos(angle) * spread,
                0.78 + rand() * 0.3,
                Math.sin(angle) * spread
              ).normalize();
              buildBranch(end, newDir, length * 0.68, radius * 0.58, depth + 1);
            }
          }
        }

        buildBranch(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0), 4.6 * heightScale, radiusBase, 0);
        return treeGroup;
      }

      // Hero Mother Tree
      const motherTree = createAlienTree(new THREE.Vector3(0, -5.2, -0.4), 1.25, 0.46, true);
      ecosystem.add(motherTree);

      // Secondary Alien Trees
      [
        { pos: new THREE.Vector3(-4.8, -5.0, -2.5), scale: 0.72, r: 0.25 },
        { pos: new THREE.Vector3(5.0, -4.8, -1.8), scale: 0.68, r: 0.24 },
        { pos: new THREE.Vector3(-3.6, -5.1, 3.8), scale: 0.58, r: 0.21 },
        { pos: new THREE.Vector3(3.9, -4.9, 3.6), scale: 0.62, r: 0.22 }
      ].forEach((t) => {
        ecosystem.add(createAlienTree(t.pos, t.scale, t.r, false));
      });

      // 3. Bioluminescent Mushrooms
      const mushrooms = [];
      function createMushrooms() {
        const capPoints = [
          new THREE.Vector2(0.0, 0.35),
          new THREE.Vector2(0.28, 0.32),
          new THREE.Vector2(0.55, 0.16),
          new THREE.Vector2(0.62, 0.0),
          new THREE.Vector2(0.45, -0.05)
        ];
        const capGeo = new THREE.LatheGeometry(capPoints, 16);
        const stemGeo = new THREE.CylinderGeometry(0.05, 0.09, 0.75, 8);

        const palette = [0x38f2ff, 0xa855f7, 0x3b82f6, 0xf5c869];
        const stemMat = new THREE.MeshStandardMaterial({ color: 0x16293d, emissive: 0x0e3b52, emissiveIntensity: 0.4 });

        for (let i = 0; i < 36; i++) {
          const angle = rand() * Math.PI * 2;
          const dist = 1.6 + rand() * 6.4;
          const x = Math.cos(angle) * dist;
          const z = Math.sin(angle) * dist;
          const y = -4.9 + (rand() - 0.3) * 0.45;
          const s = 0.45 + rand() * 1.15;

          const col = palette[i % palette.length];
          const capMat = new THREE.MeshStandardMaterial({
            color: col,
            emissive: col,
            emissiveIntensity: 1.3,
            roughness: 0.3,
            transparent: true,
            opacity: 0.9
          });

          const mGroup = new THREE.Group();
          const stem = new THREE.Mesh(stemGeo, stemMat);
          stem.position.y = 0.35;
          const cap = new THREE.Mesh(capGeo, capMat);
          cap.position.y = 0.72;

          mGroup.add(stem, cap);
          mGroup.position.set(x, y, z);
          mGroup.scale.setScalar(s);
          mGroup.rotation.set((rand() - 0.5) * 0.28, rand() * Math.PI, (rand() - 0.5) * 0.28);
          ecosystem.add(mGroup);
          mushrooms.push({ mat: capMat, phase: rand() * Math.PI * 2, baseIntensity: 1.1 + rand() * 0.6 });
        }
      }
      createMushrooms();

      // 4. Strange Luminous Plants (Spiral Coils & Glowing Reed Clusters)
      function createLuminousFlora() {
        const reedMat = new THREE.MeshBasicMaterial({ color: 0x38f2ff, transparent: true, opacity: 0.75 });
        const bulbMat = new THREE.MeshStandardMaterial({
          color: 0xa855f7,
          emissive: 0xc084fc,
          emissiveIntensity: 1.5,
          roughness: 0.2
        });

        for (let i = 0; i < 24; i++) {
          const angle = rand() * Math.PI * 2;
          const dist = 2.2 + rand() * 5.8;
          const x = Math.cos(angle) * dist;
          const z = Math.sin(angle) * dist;
          const y = -4.85;

          const pts = [];
          const h = 1.2 + rand() * 1.9;
          for (let j = 0; j <= 10; j++) {
            const f = j / 10;
            pts.push(new THREE.Vector3(Math.sin(f * 4.5) * 0.18, f * h, Math.cos(f * 4.5) * 0.18));
          }
          const curve = new THREE.CatmullRomCurve3(pts);
          const stalk = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.03, 6, false), reedMat);
          stalk.position.set(x, y, z);

          const bulb = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 1), bulbMat);
          bulb.position.copy(pts[pts.length - 1]).add(new THREE.Vector3(x, y, z));

          ecosystem.add(stalk, bulb);
        }
      }
      createLuminousFlora();

      // 5. Floating Jellyfish-like Sky-Mantas (Creatures)
      const creatures = [];
      function createCreatures() {
        const bellPts = [
          new THREE.Vector2(0.0, 0.45),
          new THREE.Vector2(0.32, 0.38),
          new THREE.Vector2(0.55, 0.14),
          new THREE.Vector2(0.58, -0.04),
          new THREE.Vector2(0.42, -0.02)
        ];
        const bellGeo = new THREE.LatheGeometry(bellPts, 20);
        const tailGeo = new THREE.CylinderGeometry(0.015, 0.002, 1.5, 5);

        const colors = [0x38f2ff, 0xc084fc, 0xf5c869, 0x60a5fa];
        for (let i = 0; i < 5; i++) {
          const cGroup = new THREE.Group();
          const col = colors[i % colors.length];
          const bellMat = new THREE.MeshStandardMaterial({
            color: col,
            emissive: col,
            emissiveIntensity: 1.35,
            transparent: true,
            opacity: 0.78,
            side: THREE.DoubleSide
          });
          const bell = new THREE.Mesh(bellGeo, bellMat);
          cGroup.add(bell);

          for (let t = 0; t < 4; t++) {
            const a = (t / 4) * Math.PI * 2;
            const tail = new THREE.Mesh(tailGeo, bellMat);
            tail.position.set(Math.cos(a) * 0.22, -0.75, Math.sin(a) * 0.22);
            cGroup.add(tail);
          }

          cGroup.scale.setScalar(0.65 + rand() * 0.55);
          ecosystem.add(cGroup);
          creatures.push({
            group: cGroup,
            orbitR: 2.8 + rand() * 4.5,
            baseY: -1.2 + rand() * 6.5,
            speed: 0.22 + rand() * 0.2,
            phase: rand() * Math.PI * 2
          });
        }
      }
      createCreatures();

      // 6. Mysterious Energy Core & Volumetric Light Beams
      const energyCoreGroup = new THREE.Group();
      energyCoreGroup.position.set(0, 3.8, -0.2);
      ecosystem.add(energyCoreGroup);

      const coreCrystal = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.72, 1),
        new THREE.MeshBasicMaterial({ color: 0xb8f7ff, wireframe: false })
      );
      const coreHalo = new THREE.Mesh(
        new THREE.SphereGeometry(1.35, 24, 24),
        new THREE.MeshBasicMaterial({
          color: 0x38f2ff,
          transparent: true,
          opacity: 0.28,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      energyCoreGroup.add(coreCrystal, coreHalo);

      // Volumetric-Looking Light Beams descending from upper sphere
      const beamMat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x38f2ff) } },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            vUv = uv;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vNormal = normalize(mat3(modelMatrix) * normal);
            vView = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform vec3 uColor;
          varying vec2 vUv;
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            float edge = pow(abs(dot(vNormal, vView)), 1.8);
            float vert = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.15, vUv.y);
            float streak = 0.7 + 0.3 * sin(vUv.x * 18.0 + uTime * 0.8);
            float alpha = edge * vert * streak * 0.16;
            gl_FragColor = vec4(uColor, alpha);
          }
        `
      });
      const beamCone = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 7.5, 16, 24, 1, true), beamMat);
      beamCone.position.set(0, 2.2, 0);
      ecosystem.add(beamCone);

      // 7. Suspended Glowing Particles & Tiny Flying Organisms (Custom Shader)
      const particleCount = 1800;
      const pPos = new Float32Array(particleCount * 3);
      const pPhase = new Float32Array(particleCount);
      const pSize = new Float32Array(particleCount);
      const pCol = new Float32Array(particleCount * 3);
      const pPalette = [new THREE.Color(0x38f2ff), new THREE.Color(0x60a5fa), new THREE.Color(0xc084fc), new THREE.Color(0xf5c869)];

      for (let i = 0; i < particleCount; i++) {
        // Uniformly inside sphere radius 12.6
        const u = rand();
        const r = Math.cbrt(u) * (SPHERE_RADIUS - 1.3);
        const theta = rand() * Math.PI * 2;
        const phi = Math.acos(2 * rand() - 1);
        pPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        pPos[i * 3 + 1] = r * Math.cos(phi);
        pPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

        pPhase[i] = rand() * 100.0;
        pSize[i] = 0.4 + rand() * 1.4;
        const c = pPalette[Math.floor(rand() * pPalette.length)];
        pCol[i * 3] = c.r;
        pCol[i * 3 + 1] = c.g;
        pCol[i * 3 + 2] = c.b;
      }

      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
      pGeo.setAttribute('aPhase', new THREE.BufferAttribute(pPhase, 1));
      pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1));
      pGeo.setAttribute('aColor', new THREE.BufferAttribute(pCol, 3));

      const particleMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) }
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `
          attribute float aPhase;
          attribute float aSize;
          attribute vec3 aColor;
          uniform float uTime;
          uniform float uPixelRatio;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vColor = aColor;
            vec3 pos = position;
            pos.x += sin(uTime * 0.45 + aPhase) * 0.35;
            pos.y += cos(uTime * 0.35 + aPhase * 1.3) * 0.4;
            pos.z += sin(uTime * 0.4 + aPhase * 0.7) * 0.35;

            vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
            gl_PointSize = aSize * uPixelRatio * (110.0 / max(1.0, -mvPosition.z));
            vAlpha = 0.45 + 0.55 * sin(uTime * 1.6 + aPhase);
            gl_Position = projectionMatrix * mvPosition;
          }
        `,
        fragmentShader: `
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            float d = length(gl_PointCoord - 0.5);
            float glow = smoothstep(0.5, 0.05, d);
            gl_FragColor = vec4(vColor * 1.35, glow * vAlpha * 0.85);
          }
        `
      });
      const bioParticles = new THREE.Points(pGeo, particleMat);
      ecosystem.add(bioParticles);

      // Finale Expanding Pulse Shockwave Sphere
      const pulseMat = new THREE.MeshBasicMaterial({
        color: 0x38f2ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const pulseWave = new THREE.Mesh(new THREE.SphereGeometry(SPHERE_RADIUS, 48, 48), pulseMat);
      scene.add(pulseWave);

      // =========================================================================
      // 90-SECOND CAMERA CHOREOGRAPHY (9:16 VERTICAL FRAMING)
      // =========================================================================
      const camTarget = new THREE.Vector3(0, 0, 0);

      function updateCinematic(t) {
        // Scene 1: Discovery (0 - 16s)
        // Scene 2: Orbit (16 - 34s)
        // Scene 3: Entry (34 - 44s)
        // Scene 4: Alien World (44 - 72s)
        // Scene 5: Final Reveal (72 - 90s)

        const pos = new THREE.Vector3();
        const look = new THREE.Vector3(0, 0, 0);

        if (t < 16.0) {
          const p = smootherstep(0, 16, t);
          pos.set(0, lerp(1.5, 3.0, p), lerp(64, 34, p));
          look.set(0, 0.2, 0);
        } else if (t < 34.0) {
          const p = (t - 16) / 18;
          const angle = p * Math.PI * 2;
          const r = lerp(34, 26, smootherstep(0, 1, p));
          pos.set(Math.sin(angle) * r, 3.0 + Math.sin(p * Math.PI * 2) * 3.5, Math.cos(angle) * r);
          look.set(0, 0, 0);
        } else if (t < 44.0) {
          const p = smootherstep(34, 44, t);
          // Smoothly pierce the glass at z = 14 around t = 40.5s
          pos.set(lerp(0, -1.8, p), lerp(3.0, -1.5, p), lerp(26, 7.2, p));
          look.set(lerp(0, 0.5, p), lerp(0, -1.2, p), lerp(0, -1.0, p));
        } else if (t < 72.0) {
          if (t < 54.0) {
            // Glide between glowing mushrooms & flora
            const p = smootherstep(44, 54, t);
            pos.set(lerp(-1.8, 3.8, p), lerp(-1.5, -2.6, p), lerp(7.2, 3.2, p));
            look.set(lerp(0.5, -0.4, p), lerp(-1.2, -2.0, p), lerp(-1.0, -0.2, p));
          } else if (t < 64.0) {
            // Sweeping vertical ascent around the Mother Tree
            const p = smootherstep(54, 64, t);
            const a = p * Math.PI * 1.45;
            const r = lerp(5.2, 4.4, p);
            pos.set(Math.cos(a) * r, lerp(-2.6, 4.8, p), Math.sin(a) * r);
            look.set(0, lerp(-1.0, 3.2, p), -0.3);
          } else {
            // Intimate close-up near energy core & turning outward
            const p = smootherstep(64, 72, t);
            pos.set(lerp(-1.6, 0.0, p), lerp(4.8, 1.8, p), lerp(-4.2, 5.5, p));
            look.set(0, lerp(3.2, 0.5, p), lerp(-0.2, 0, p));
          }
        } else {
          // Scene 5: Pull back out of the sphere & frame complete biosphere
          const p = smootherstep(72, 82, t);
          pos.set(0, lerp(1.8, 1.5, p), lerp(5.5, 42.0, p));
          look.set(0, 0, 0);
        }

        camera.position.copy(pos);
        camTarget.lerp(look, 0.14);
        camera.lookAt(camTarget);

        // Lighting & Discovery Reveal (0-12s)
        const discoverReveal = smoothstep(1.2, 11.5, t);
        const coreIgnition = smoothstep(0.3, 3.0, t);
        corePointLight.intensity = (0.35 + 2.85 * discoverReveal) * coreIgnition;
        canopyVioletLight.intensity = 2.2 * discoverReveal;
        basinGoldLight.intensity = 1.6 * discoverReveal;
        rimDirLight1.intensity = 1.5 * smoothstep(3.5, 13.0, t);
        rimDirLight2.intensity = 1.1 * smoothstep(4.5, 14.0, t);
        ambientLight.intensity = 0.75 * smoothstep(2.0, 12.0, t);
        starMat.opacity = 0.65 * smoothstep(2.0, 10.0, t);
        haloMeshes.forEach((h) => { h.material.opacity = 0.28 * smoothstep(4.0, 14.0, t); });

        // Glass shell visibility (fade softly when camera is right at/inside shell)
        const camDist = camera.position.length();
        const insideFade = smoothstep(12.2, 15.6, camDist);
        glassPhysMat.opacity = 0.16 * insideFade;
        glassShaderMat.uniforms.uOpacity.value = 0.25 + 0.75 * insideFade;

        // Glass Entry Transition Wave (t ~ 40.5s & Exit ~ 75.8s)
        const entryWave = Math.exp(-Math.pow((t - 40.4) / 0.85, 2));
        const exitWave = Math.exp(-Math.pow((t - 75.8) / 0.75, 2)) * 0.55;
        compositeMat.uniforms.uGlassPass.value = Math.max(entryWave, exitWave);

        // Depth of Field subtly stronger inside ecosystem
        const insideDof = smoothstep(38, 44, t) * (1 - smoothstep(72, 76, t));
        compositeMat.uniforms.uDofAmount.value = 0.25 + 0.55 * insideDof;

        // Finale Light Pulse (81.4s - 85.0s)
        let pulseFlash = 0;
        if (t >= 81.4 && t <= 85.5) {
          const fp = (t - 81.4) / 3.6;
          pulseWave.scale.setScalar(1 + fp * 2.4);
          pulseMat.opacity = Math.sin(clamp(fp, 0, 1) * Math.PI) * 0.75;
          pulseFlash = Math.exp(-Math.pow((t - 81.7) / 0.45, 2));
          glassShaderMat.uniforms.uPulse.value = pulseFlash;
        } else {
          pulseWave.scale.setScalar(1);
          pulseMat.opacity = 0;
          glassShaderMat.uniforms.uPulse.value = 0;
        }
        compositeMat.uniforms.uPulseFlash.value = pulseFlash;
        compositeMat.uniforms.uBloomStrength.value = 0.92 + pulseFlash * 0.85;

        // Fade to Black (84.0s - 86.5s) & Finale Typography (86.5s - 90.0s)
        const blackout = smoothstep(83.8, 86.3, t);
        finaleBlackout.style.opacity = blackout.toFixed(3);
        if (t >= 86.4) {
          finaleOverlay.classList.add('visible');
        } else {
          finaleOverlay.classList.remove('visible');
        }
        if (t >= 89.2) {
          replayBtn.classList.add('ready');
        } else {
          replayBtn.classList.remove('ready');
        }
      }

      function animateWorld(worldTime) {
        // Animate Halo Rings
        haloMeshes[0].rotation.z = worldTime * 0.08;
        haloMeshes[1].rotation.z = -worldTime * 0.06;
        haloMeshes[2].rotation.y = worldTime * 0.05;

        // Animate Creatures (Sky-Mantas)
        creatures.forEach((c) => {
          const a = worldTime * c.speed + c.phase;
          c.group.position.set(
            Math.cos(a) * c.orbitR,
            c.baseY + Math.sin(a * 1.7) * 0.85,
            Math.sin(a) * c.orbitR
          );
          const pulse = 1 + Math.sin(worldTime * 3.2 + c.phase) * 0.1;
          c.group.scale.y = (0.65 + (c.phase % 0.4)) * pulse;
          c.group.rotation.y = -a;
        });

        // Animate Tendrils & Mushrooms
        glowingTendrils.forEach((gt) => {
          gt.mesh.position.x = gt.baseX + Math.sin(worldTime * 1.4 + gt.phase) * 0.06;
        });
        mushrooms.forEach((m) => {
          m.mat.emissiveIntensity = m.baseIntensity + Math.sin(worldTime * 1.8 + m.phase) * 0.35;
        });

        // Rotate Energy Core
        energyCoreGroup.rotation.y = worldTime * 0.55;
        energyCoreGroup.rotation.x = Math.sin(worldTime * 0.4) * 0.25;
        coreHalo.scale.setScalar(1 + Math.sin(worldTime * 2.2) * 0.1);

        // Update Shaders
        glassShaderMat.uniforms.uTime.value = worldTime;
        island.userData.poolMat.uniforms.uTime.value = worldTime;
        beamMat.uniforms.uTime.value = worldTime;
        particleMat.uniforms.uTime.value = worldTime;
        compositeMat.uniforms.uTime.value = worldTime;
      }

      // =========================================================================
      // RENDER PIPELINE & MAIN LOOP
      // =========================================================================
      function renderFrame() {
        // 1. Render 3D scene to sceneRT
        renderer.setRenderTarget(sceneRT);
        renderer.render(scene, camera);

        // 2. Extract bright highlights
        postQuad.material = brightMat;
        brightMat.uniforms.tDiffuse.value = sceneRT.texture;
        renderer.setRenderTarget(brightRT);
        renderer.render(postScene, postCam);

        // 3. Separable Gaussian Blur (Horizontal + Vertical)
        postQuad.material = blurMat;
        blurMat.uniforms.tDiffuse.value = brightRT.texture;
        blurMat.uniforms.uDir.value.set(1.6 / Math.max(1, brightRT.width), 0);
        renderer.setRenderTarget(blurRT1);
        renderer.render(postScene, postCam);

        blurMat.uniforms.tDiffuse.value = blurRT1.texture;
        blurMat.uniforms.uDir.value.set(0, 1.6 / Math.max(1, brightRT.height));
        renderer.setRenderTarget(blurRT2);
        renderer.render(postScene, postCam);

        // 4. Composite to Screen
        postQuad.material = compositeMat;
        compositeMat.uniforms.tScene.value = sceneRT.texture;
        compositeMat.uniforms.tBloom.value = blurRT2.texture;
        renderer.setRenderTarget(null);
        renderer.render(postScene, postCam);
      }

      function formatTime(sec) {
        const s = Math.floor(clamp(sec, 0, DURATION));
        const m = Math.floor(s / 60);
        const r = s % 60;
        return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
      }

      function loop(now) {
        requestAnimationFrame(loop);
        if (!lastTimestamp) lastTimestamp = now;
        const dt = Math.min(0.05, (now - lastTimestamp) / 1000);
        lastTimestamp = now;

        if (isPlaying) {
          elapsed = Math.min(DURATION, elapsed + dt);
          updateCinematic(elapsed);
          animateWorld(elapsed);
          sound.update(elapsed);

          progressFill.style.width = `${(elapsed / DURATION) * 100}%`;
          timeLabel.textContent = `${formatTime(elapsed)} / 01:30`;

          if (elapsed >= DURATION) {
            isPlaying = false;
          }
        } else {
          previewTime += dt;
          if (elapsed === 0) {
            // Subtle idle preview behind start screen
            camera.position.set(Math.sin(previewTime * 0.15) * 4, 2, 46);
            camera.lookAt(0, 0, 0);
            corePointLight.intensity = 1.6;
            canopyVioletLight.intensity = 1.2;
            rimDirLight1.intensity = 0.9;
            animateWorld(previewTime);
          }
        }

        renderFrame();
      }

      // =========================================================================
      // PLAYBACK CONTROLS & AUTO-HIDE UI
      // =========================================================================
      function showControlsTemporarily() {
        if (!isPlaying && elapsed === 0) return;
        hudEl.classList.add('controls-visible');
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          hudEl.classList.remove('controls-visible');
        }, 2500);
      }

      function startCinematic() {
        sound.init();
        sound.resetSequence();
        elapsed = 0;
        isPlaying = true;
        startScreen.classList.add('hidden');
        finaleBlackout.style.opacity = '0';
        finaleOverlay.classList.remove('visible');
        replayBtn.classList.remove('ready');
        hudEl.classList.add('active');
        hudEl.classList.remove('controls-visible');
        progressFill.style.width = '0%';
        timeLabel.textContent = '00:00 / 01:30';
      }

      playBtn.addEventListener('click', startCinematic);
      restartBtn.addEventListener('click', startCinematic);
      replayBtn.addEventListener('click', startCinematic);

      soundBtn.addEventListener('click', () => {
        const nextMuted = !sound.muted;
        sound.setMuted(nextMuted);
        soundBtn.textContent = nextMuted ? 'Sound: Off' : 'Sound: On';
        showControlsTemporarily();
      });

      volumeSlider.addEventListener('input', (e) => {
        sound.setVolume(parseFloat(e.target.value));
        if (sound.muted && parseFloat(e.target.value) > 0) {
          sound.setMuted(false);
          soundBtn.textContent = 'Sound: On';
        }
        showControlsTemporarily();
      });

      fullscreenBtn.addEventListener('click', () => {
        if (!document.fullscreenElement) {
          if (stageEl.requestFullscreen) {
            stageEl.requestFullscreen().catch(() => {});
          }
        } else {
          if (document.exitFullscreen) {
            document.exitFullscreen().catch(() => {});
          }
        }
        showControlsTemporarily();
      });

      stageEl.addEventListener('mousemove', showControlsTemporarily);
      stageEl.addEventListener('touchstart', showControlsTemporarily, { passive: true });

      requestAnimationFrame(loop);
