document.addEventListener('DOMContentLoaded', () =>  {

let playerBestLap = null;
let currentLapStartTime = 0;
let formattedCurrentTime = "00:00.00";
const SCALE = 5.0;
let CAMERA_ZOOM = 0.6;   // ★ 鏡頭縮放 (1 = 原來大小, 0.8 = 拉遠少少)
const WORLD_SPEED_SCALE = 0.8;
const SPEED_UNIT_SCALE = 36 / 17;
const MOVE_SCALE = WORLD_SPEED_SCALE / SPEED_UNIT_SCALE;
let CARWIDTH = 120;
let CARHEIGHT = 150;
// Phase 2 (WebP + loading): grandstand and team logos are loaded on demand
// (when a race starts / when the pit boxes are drawn), not at page load.
let grandstandImg = null;
const TEAM_LOGO_PATHS = {
    "SUGO": "team/sugo.webp",
    "AOI": "team/aoi.webp",
    "UNION": "team/union_savior.webp",
    "STORMZENDER": "team/stormzender.webp",
    "MISSING": "team/missing_link.webp",
    "OTHERS": "team/single/Phoenix.webp"
};
function getTeamLogo(key) {
    return TEAM_LOGO_PATHS[key] ? getCachedImage(TEAM_LOGO_PATHS[key]) : null;
}

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

let raceStartTime = 0;
let raceStartWaypointIndex = 0;

let cyberSystemActive = false;
let cyberSystemTimer = 0;
const CYBER_DURATION = 300; // 5 seconds at 60fps
let offTrackFactor = 1.0;

// 讓 W / H 隨瀏覽器變
let W = canvas.width;
let H = canvas.height;

const AI_AVATAR_MAP = [
  {key: "asurada", img: "ai/AI_ASURADA.webp", name: "ASURADA"},
  {key: "garland", img: "ai/AI_Garland.webp", name: "GARLAND"},
  {key: "ogre", img: "ai/AI_OGRE.webp", name: "OGRE" },
  {key: "al-zard", img: "ai/AI_ZARD.webp", name: "AL-ZARD"},
  {key: "ex-zard", img: "ai/AI_ZARD.webp", name: "EX-ZARD"}];

let currentAIAvatarImg = new Image();
let currentAIAvatarPath = '';
let currentAIName = "";
const dashCanvas = document.getElementById('dashboardCanvas');
const dashCtx = dashCanvas.getContext('2d');
let player = null, allCars = [], gameState = 'title', mode = '', countdown = 0;
let selectedCar = 0, playerCarImg = new Image(), trackImg = null;
let keys =  {}, touch =  {},
lap = 0, totalLaps = 5, raceFinished = false, currentTrack = 0;

let boostParticles = [];
let tireMarks = [];
let dustParticles = [];

// ===== Phase-1 performance helpers =====
// Cache every Image by its relative path. The old code compared a relative
// path (with spaces, e.g. "1. SUGO/...") against img.src, which the browser
// returns URL-encoded/absolute, so the comparison almost never matched and
// a new Image was created nearly every frame for every AI car.
const imageCache = new Map();
function getCachedImage(path) {
    if (!path) return null;
    let img = imageCache.get(path);
    if (!img) {
        img = new Image();
        img.decoding = 'async';
        img.src = path;
        imageCache.set(path, img);
    }
    return img;
}
function carVariantPath(spec, suffix) {
    return spec.image.replace(/\.webp$/i, '') + suffix;
}
function preloadCarImages(car) {
    if (!car || !car.spec || !car.spec.image) return;
    const spec = car.spec;
    const suffixes = new Set(['.webp']);
    if (spec.hasAero) suffixes.add('_ABoost.webp');
    if (spec.hasBoost) {
        const special = spec.image.toUpperCase().includes('OGRE');
        suffixes.add((special || !spec.hasAero) ? '_Boost.webp' : '_ABoost.webp');
    }
    suffixes.forEach(suffix => getCachedImage(carVariantPath(spec, suffix)));
}
// Hot-path DOM cache (looked up once; script runs on DOMContentLoaded).
const hudEls = {};
['hud','lapHud','posHud','lapTimerDisplay','bestLapDisplay','boostBar','modeHUD','modeText',
 'radioHUD','radioDriverName','radioDriverImg','radioText','rankingList','rightUI','mobileControls',
 'rankingHUD','lapTimerHUD','quitBtn','pitHudPrompt','tireMonitorContainer','countdown',
 'gameOverText','gameOverScreen'].forEach(id => { hudEls[id] = document.getElementById(id); });
function setText(el, value) {
    if (el && el._lastText !== value) { el._lastText = value; el.textContent = value; }
}
function setDisplay(el, value) {
    if (el && el._lastDisplay !== value) { el._lastDisplay = value; el.style.display = value; }
}

// ===== Sound + vibration (WebAudio synthesized, no audio files) =====
let audioCtx = null, masterGain = null, engineNodes = null, boostNoiseGain = null;
let soundMuted = false;
try { soundMuted = localStorage.getItem('cfMuted') === '1'; } catch (e) {}
let lastVibrateAt = 0;
function vibratePulse(ms) {
    const now = Date.now();
    if (now - lastVibrateAt < 250) return; // throttle: never continuous
    lastVibrateAt = now;
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {}
}
function ensureAudio() {
    if (audioCtx) {
        if (audioCtx.state !== 'running' && !isPaused) { try { audioCtx.resume(); } catch (e) {} }
        startBgm();
        return audioCtx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
        audioCtx = new AC();
        masterGain = audioCtx.createGain();
        masterGain.gain.value = soundMuted ? 0 : 0.9;
        const comp = audioCtx.createDynamicsCompressor();
        masterGain.connect(comp); comp.connect(audioCtx.destination);
        // Engine: sawtooth + sub sine through lowpass, gain by speed.
        const engGain = audioCtx.createGain(); engGain.gain.value = 0;
        const engFilter = audioCtx.createBiquadFilter();
        engFilter.type = 'lowpass'; engFilter.frequency.value = 500; engFilter.Q.value = 2;
        const osc1 = audioCtx.createOscillator(); osc1.type = 'sawtooth'; osc1.frequency.value = 55;
        const osc2 = audioCtx.createOscillator(); osc2.type = 'square'; osc2.frequency.value = 28;
        const osc2Gain = audioCtx.createGain(); osc2Gain.gain.value = 0.5;
        osc1.connect(engFilter); osc2.connect(osc2Gain); osc2Gain.connect(engFilter);
        engFilter.connect(engGain); engGain.connect(masterGain);
        osc1.start(); osc2.start();
        // Boost: filtered noise loop, gain raised while boosting.
        const noiseBuf = audioCtx.createBuffer(1, audioCtx.sampleRate, audioCtx.sampleRate);
        const data = noiseBuf.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        const noise = audioCtx.createBufferSource(); noise.buffer = noiseBuf; noise.loop = true;
        const bp = audioCtx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.7;
        boostNoiseGain = audioCtx.createGain(); boostNoiseGain.gain.value = 0;
        noise.connect(bp); bp.connect(boostNoiseGain); boostNoiseGain.connect(masterGain);
        noise.start();
        engineNodes = { osc1, osc2, engFilter, engGain, noiseBuf };
        if (audioCtx.state !== 'running') { try { audioCtx.resume(); } catch (e) {} }
        startBgm();
    } catch (e) { audioCtx = null; }
    return audioCtx;
}
function playTone(freq, dur, type, vol, slideTo, delay) {
    if (!audioCtx || soundMuted) return;
    const t0 = audioCtx.currentTime + (delay || 0);
    const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
    osc.type = type || 'sine'; osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    g.gain.setValueAtTime(vol || 0.15, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(g); g.connect(masterGain);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
}
function playNoiseBurst(dur, vol, filterFreq) {
    if (!audioCtx || soundMuted || !engineNodes) return;
    const t0 = audioCtx.currentTime;
    const src = audioCtx.createBufferSource(); src.buffer = engineNodes.noiseBuf;
    src.playbackRate.value = 0.7 + Math.random() * 0.3;
    const f = audioCtx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filterFreq || 400;
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(masterGain);
    src.start(t0); src.stop(t0 + dur + 0.02);
}
const sfx = {
    click: () => playTone(880, 0.06, 'square', 0.05),
    countBeep: () => playTone(440, 0.18, 'square', 0.12),
    go: () => { playTone(880, 0.5, 'square', 0.16); playTone(1320, 0.5, 'sine', 0.10); },
    radio: () => { playTone(1560, 0.07, 'sine', 0.07); playTone(1560, 0.07, 'sine', 0.07, null, 0.11); },
    collision: () => { playNoiseBurst(0.16, 0.35, 320); playTone(70, 0.18, 'sine', 0.30, 40); },
    boostStart: () => playTone(300, 0.35, 'sawtooth', 0.06, 1200),
    pit: () => { playTone(660, 0.12, 'sine', 0.10); playTone(990, 0.16, 'sine', 0.10, null, 0.14); },
    finish: () => [523, 659, 784, 1046].forEach((f, i) => playTone(f, 0.32, 'triangle', 0.16, null, i * 0.16)),
};
let wasBoostingSfx = false;
function updateEngineSound() {
    if (!audioCtx || !engineNodes) return;
    const t = audioCtx.currentTime;
    const active = (gameState === 'racing') && !isPaused && !raceFinished && player;
    const speedRatio = active ? Math.min(1, Math.abs(player.forwardSpeed || 0) / 34) : 0;
    const freq = 55 + speedRatio * 165 + (isBoosting && active ? 40 : 0);
    engineNodes.osc1.frequency.setTargetAtTime(freq, t, 0.05);
    engineNodes.osc2.frequency.setTargetAtTime(freq / 2, t, 0.05);
    engineNodes.engFilter.frequency.setTargetAtTime(400 + speedRatio * 1400, t, 0.05);
    engineNodes.engGain.gain.setTargetAtTime(active ? 0.035 + speedRatio * 0.075 : 0, t, 0.08);
    const boostingNow = !!(active && isBoosting && boostMeter > 0 && boostCooldown <= 0);
    boostNoiseGain.gain.setTargetAtTime(boostingNow ? 0.10 : 0, t, 0.06);
    if (boostingNow && !wasBoostingSfx) { sfx.boostStart(); vibratePulse(30); }
    wasBoostingSfx = boostingNow;
}
function setMuted(m) {
    soundMuted = !!m;
    try { localStorage.setItem('cfMuted', soundMuted ? '1' : '0'); } catch (e) {}
    if (masterGain) masterGain.gain.value = soundMuted ? 0 : 0.9;
    const btn = document.getElementById('muteBtn');
    if (btn) btn.textContent = soundMuted ? '🔇' : '🔊';
}


// ===== BGM: self-contained MIDI parser + WebAudio synth (no libraries) =====
// Plays bgm/winners.mid on title/menu and through the race, looping.
// Routed through masterGain, so the 🔊 mute button controls BGM too.
let bgmGain = null;
let bgmSong = null;        // { notes:[{t,dur,note,vel,ch,prog,pan,vol,bend}], duration }
let bgmLoading = false;
let bgmTimer = null;
let bgmNextIdx = 0;
let bgmLoopStartAt = 0;    // audioCtx time of current loop's t=0
let bgmVoices = 0;
const BGM_MAX_VOICES = 24;
window.__CF_BGM__ = { started: false, notesScheduled: 0, loops: 0, loaded: false };

function parseMidi(buf) {
    const d = new Uint8Array(buf);
    const u32 = o => (d[o] * 16777216) + (d[o + 1] << 16) + (d[o + 2] << 8) + d[o + 3];
    const u16 = o => (d[o] << 8) + d[o + 1];
    if (d.length < 14 || String.fromCharCode(d[0], d[1], d[2], d[3]) !== 'MThd') throw new Error('not midi');
    const ntrk = u16(10);
    let division = u16(12);
    if (division & 0x8000) division = 480; // SMPTE division unsupported: fall back
    let pos = 14;
    const tempos = [];       // {tick, usPerQuarter}
    const rawNotes = [];     // {tick, endTick, note, vel, ch, prog, pan, vol, bend}
    let maxTick = 0;
    for (let tr = 0; tr < ntrk && pos + 8 <= d.length; tr++) {
        if (String.fromCharCode(d[pos], d[pos + 1], d[pos + 2], d[pos + 3]) !== 'MTrk') break;
        const len = u32(pos + 4);
        let p = pos + 8;
        const end = Math.min(d.length, p + len);
        let tick = 0, status = 0;
        const prog = new Array(16).fill(0);
        const chanVol = new Array(16).fill(100);
        const chanPan = new Array(16).fill(64);
        const bend = new Array(16).fill(0);      // semitones
        const pedal = new Array(16).fill(false);
        const active = new Map();                // key ch*128+note -> stack of note objs
        const heldByPedal = [];                  // notes waiting for pedal-up
        const vlq = () => {
            let v = 0;
            while (p < end) { const b = d[p++]; v = (v << 7) | (b & 0x7f); if (!(b & 0x80)) break; }
            return v;
        };
        while (p < end) {
            tick += vlq();
            if (p >= end) break;
            if (d[p] & 0x80) status = d[p++];
            const hi = status & 0xf0, ch = status & 0x0f;
            if (status === 0xff) {
                const type = d[p++]; const l = vlq();
                if (type === 0x51 && l === 3) tempos.push({ tick, us: (d[p] << 16) + (d[p + 1] << 8) + d[p + 2] });
                p += l; status = 0;
            } else if (status === 0xf0 || status === 0xf7) {
                p += vlq(); status = 0;
            } else if (hi === 0x90 || hi === 0x80) {
                const note = d[p], vel = d[p + 1]; p += 2;
                const key = ch * 128 + note;
                if (hi === 0x90 && vel > 0) {
                    const n = { tick, endTick: tick, note, vel, ch, prog: prog[ch],
                                pan: chanPan[ch], vol: chanVol[ch], bend: bend[ch] };
                    if (!active.has(key)) active.set(key, []);
                    active.get(key).push(n);
                    rawNotes.push(n);
                } else {
                    const stack = active.get(key);
                    if (stack && stack.length) {
                        const n = stack.shift();
                        if (pedal[ch]) heldByPedal.push(n); else n.endTick = tick;
                    }
                }
            } else if (hi === 0xb0) {
                const cc = d[p], val = d[p + 1]; p += 2;
                if (cc === 7) chanVol[ch] = val;
                else if (cc === 10) chanPan[ch] = val;
                else if (cc === 64) {
                    const down = val >= 64;
                    if (pedal[ch] && !down) {
                        for (let i = heldByPedal.length - 1; i >= 0; i--) {
                            if (heldByPedal[i].ch === ch) { heldByPedal[i].endTick = tick; heldByPedal.splice(i, 1); }
                        }
                    }
                    pedal[ch] = down;
                }
            } else if (hi === 0xc0) { prog[ch] = d[p++]; }
            else if (hi === 0xd0) { p += 1; }
            else if (hi === 0xe0) {
                const v = d[p] | (d[p + 1] << 7); p += 2;
                bend[ch] = (v - 8192) / 8192 * 2; // ±2 semitones (GM default)
            } else if (hi === 0xa0) { p += 2; }
            else break;
        }
        // Close any notes still sounding at track end.
        active.forEach(stack => stack.forEach(n => { if (n.endTick <= n.tick) n.endTick = tick; }));
        heldByPedal.forEach(n => { if (n.endTick <= n.tick) n.endTick = tick; });
        if (tick > maxTick) maxTick = tick;
        pos = end;
    }
    // Tempo map: tick -> seconds.
    tempos.sort((a, b) => a.tick - b.tick);
    if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, us: 500000 });
    const segs = [];
    let sec = 0;
    for (let i = 0; i < tempos.length; i++) {
        if (i > 0) sec += (tempos[i].tick - tempos[i - 1].tick) / division * tempos[i - 1].us / 1e6;
        segs.push({ tick: tempos[i].tick, sec, us: tempos[i].us });
    }
    const tickToSec = t => {
        let s = segs[0];
        for (const sg of segs) { if (sg.tick <= t) s = sg; else break; }
        return s.sec + (t - s.tick) / division * s.us / 1e6;
    };
    const notes = rawNotes.map(n => ({
        t: tickToSec(n.tick),
        dur: Math.max(0.05, tickToSec(n.endTick) - tickToSec(n.tick)),
        note: n.note, vel: n.vel, ch: n.ch, prog: n.prog,
        pan: (n.pan - 64) / 64, vol: n.vol / 127, bend: n.bend
    })).sort((a, b) => a.t - b.t);
    let duration = tickToSec(maxTick);
    if (notes.length) {
        const lastEnd = Math.max(...notes.map(n => n.t + n.dur));
        duration = Math.max(lastEnd, Math.min(duration, lastEnd + 0.5));
    }
    return { notes, duration };
}

function bgmVoiceType(prog) {
    if (prog < 8) return 'piano';          // piano family
    if (prog < 16) return 'bell';          // chromatic percussion
    if (prog < 24) return 'organ';
    if (prog < 32) return 'pluck';         // guitar
    if (prog < 40) return 'bass';
    if (prog < 56) return 'strings';       // strings / ensemble
    if (prog < 72) return 'lead';          // brass / reed
    if (prog < 80) return 'lead';          // pipe
    if (prog < 88) return 'lead';          // synth lead
    if (prog < 96) return 'pad';           // synth pad
    return 'pluck';
}

function bgmPlayNote(n, when) {
    if (bgmVoices >= BGM_MAX_VOICES) return;
    const ctx = audioCtx;
    const vel = Math.pow(n.vel / 127, 1.4);
    const out = ctx.createGain();
    let dest = bgmGain;
    if (ctx.createStereoPanner && Math.abs(n.pan) > 0.05) {
        const pan = ctx.createStereoPanner();
        pan.pan.value = Math.max(-0.8, Math.min(0.8, n.pan));
        pan.connect(bgmGain); dest = pan;
    }
    out.connect(dest);
    const done = () => { bgmVoices--; try { out.disconnect(); } catch (e) {} };
    bgmVoices++;
    window.__CF_BGM__.notesScheduled++;

    if (n.ch === 9) { // GM drums
        const isKick = (n.note === 35 || n.note === 36);
        const isHat = (n.note === 42 || n.note === 44 || n.note === 46);
        if (isKick) {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.type = 'sine';
            o.frequency.setValueAtTime(150, when);
            o.frequency.exponentialRampToValueAtTime(45, when + 0.12);
            g.gain.setValueAtTime(0.9 * vel, when);
            g.gain.exponentialRampToValueAtTime(0.001, when + 0.18);
            o.connect(g); g.connect(out); o.start(when); o.stop(when + 0.2);
            o.onended = done;
        } else {
            const src = ctx.createBufferSource(); src.buffer = engineNodes.noiseBuf;
            const f = ctx.createBiquadFilter();
            f.type = isHat ? 'highpass' : 'bandpass';
            f.frequency.value = isHat ? 7000 : 1800;
            const g = ctx.createGain();
            const dur = isHat ? 0.05 : 0.14;
            g.gain.setValueAtTime((isHat ? 0.25 : 0.5) * vel, when);
            g.gain.exponentialRampToValueAtTime(0.001, when + dur);
            src.connect(f); f.connect(g); g.connect(out);
            src.start(when); src.stop(when + dur + 0.02);
            src.onended = done;
        }
        return;
    }

    const freq = 440 * Math.pow(2, (n.note + (n.bend || 0) - 69) / 12);
    const type = bgmVoiceType(n.prog);
    const dur = n.dur;
    const peak = 0.22 * vel * (0.35 + 0.65 * n.vol);
    const mk = (wave, detune, gainScale) => {
        const o = ctx.createOscillator(); o.type = wave;
        o.frequency.value = freq; o.detune.value = detune || 0;
        const g = ctx.createGain(); g.gain.value = gainScale;
        o.connect(g); g.connect(out);
        return { o, g };
    };
    let stopAt;
    if (type === 'piano' || type === 'pluck' || type === 'bell') {
        // Struck string: bright attack, exponential decay past note-off.
        const tail = type === 'bell' ? 1.6 : 0.9;
        stopAt = when + Math.max(dur, 0.25) + tail;
        const decay = Math.max(dur + tail * 0.7, 0.4);
        out.gain.setValueAtTime(peak, when);
        out.gain.exponentialRampToValueAtTime(Math.max(0.0008, peak * 0.25), when + Math.min(0.35, decay * 0.4));
        out.gain.exponentialRampToValueAtTime(0.0008, when + decay);
        const a = mk('triangle', 0, 1);
        const b = mk('sine', 0, 0.45); b.o.frequency.value = freq * 2;
        const c = mk('sine', 4, 0.16); c.o.frequency.value = freq * 3;
        [a, b, c].forEach(v => { v.o.start(when); v.o.stop(stopAt); });
        a.o.onended = done;
    } else if (type === 'bass') {
        stopAt = when + dur + 0.08;
        out.gain.setValueAtTime(peak * 1.2, when);
        out.gain.setTargetAtTime(peak * 0.7, when, 0.06);
        out.gain.setTargetAtTime(0.0008, when + dur, 0.03);
        const a = mk('triangle', 0, 1);
        const b = mk('sine', 0, 0.7);
        [a, b].forEach(v => { v.o.start(when); v.o.stop(stopAt); });
        a.o.onended = done;
    } else { // organ / strings / lead / pad: sustained with soft edges
        const attack = type === 'pad' || type === 'strings' ? 0.09 : 0.02;
        stopAt = when + dur + 0.15;
        out.gain.setValueAtTime(0.0008, when);
        out.gain.exponentialRampToValueAtTime(peak * 0.8, when + attack);
        out.gain.setValueAtTime(peak * 0.8, Math.max(when + attack, when + dur - 0.03));
        out.gain.exponentialRampToValueAtTime(0.0008, when + dur + 0.12);
        const wave = type === 'organ' ? 'square' : (type === 'lead' ? 'sawtooth' : 'triangle');
        const a = mk(wave, -4, 0.6);
        const b = mk(wave, 4, 0.6);
        const f = ctx.createBiquadFilter(); f.type = 'lowpass';
        f.frequency.value = type === 'lead' ? 3200 : 1800;
        // reroute through filter
        a.g.disconnect(); b.g.disconnect();
        a.g.connect(f); b.g.connect(f); f.connect(out);
        [a, b].forEach(v => { v.o.start(when); v.o.stop(stopAt); });
        a.o.onended = done;
    }
}

function bgmSchedule() {
    if (!audioCtx || !bgmSong) return;
    window.__CF_BGM__.ctxState = audioCtx.state;
    window.__CF_BGM__.ctxTime = audioCtx.currentTime;
    window.__CF_BGM__.voices = bgmVoices;
    window.__CF_BGM__.idx = bgmNextIdx;
    window.__CF_BGM__.masterGain = masterGain ? masterGain.gain.value : null;
    window.__CF_BGM__.muted = soundMuted;
    const ahead = audioCtx.currentTime + 0.4;
    let guard = 0;
    while (guard++ < 512) {
        if (bgmNextIdx >= bgmSong.notes.length) {
            bgmLoopStartAt += bgmSong.duration;
            bgmNextIdx = 0;
            window.__CF_BGM__.loops++;
            if (bgmLoopStartAt > ahead) break;
            continue;
        }
        const n = bgmSong.notes[bgmNextIdx];
        const when = bgmLoopStartAt + n.t;
        if (when > ahead) break;
        if (when >= audioCtx.currentTime - 0.05) bgmPlayNote(n, Math.max(when, audioCtx.currentTime));
        bgmNextIdx++;
    }
}

window.__CF_BGM__.setMuted = m => setMuted(m);
window.__CF_BGM__.suspend = () => { if (audioCtx) audioCtx.suspend(); };
window.__CF_BGM__.resume = () => { if (audioCtx) audioCtx.resume(); };
window.__CF_BGM__.jumpNearLoopEnd = () => {
    if (audioCtx && bgmSong) {
        bgmNextIdx = bgmSong.notes.length - 2;
        bgmLoopStartAt = audioCtx.currentTime - bgmSong.duration + 0.3;
    }
};
// Embedded copy of bgm/winners.mid (base64) so BGM works from file://
// and even if the bgm/ folder was not uploaded. startBgm() tries fetching
// bgm/winners.mid first (so swapping that file still changes the song on
// http/https), and falls back to this embedded copy on any failure/timeout.
const BGM_MIDI_B64 =
    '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' +
    'AIEwsEAAAf8vAA==';
function bgmEmbeddedBuffer() {
    const bin = atob(BGM_MIDI_B64);
    const buf = new ArrayBuffer(bin.length);
    const view = new Uint8Array(buf);
    for (let i = 0; i < bin.length; i++) view[i] = bin.charCodeAt(i);
    return buf;
}
function startBgm() {
    if (!audioCtx || bgmTimer || bgmLoading) return;
    if (!bgmGain) {
        bgmGain = audioCtx.createGain();
        bgmGain.gain.value = 0.85; // preview measured mean -28dB at 0.5: too quiet on phone speakers
        bgmGain.connect(masterGain);
    }
    const begin = () => {
        if (bgmTimer || !bgmSong) return;
        bgmNextIdx = 0;
        bgmLoopStartAt = audioCtx.currentTime + 0.08;
        window.__CF_BGM__.started = true;
        bgmSchedule();
        bgmTimer = setInterval(bgmSchedule, 100);
    };
    if (bgmSong) { begin(); return; }
    bgmLoading = true;
    const useBuffer = (buf, source) => {
        bgmSong = parseMidi(buf);
        window.__CF_BGM__.loaded = true;
        window.__CF_BGM__.source = source;
        window.__CF_BGM__.duration = bgmSong.duration;
        window.__CF_BGM__.noteCount = bgmSong.notes.length;
        bgmLoading = false;
        begin();
    };
    const useEmbedded = () => { try { useBuffer(bgmEmbeddedBuffer(), 'embedded'); } catch (e) { bgmLoading = false; } };
    if (location.protocol === 'file:') { useEmbedded(); return; }
    // Fetch first so swapping bgm/winners.mid changes the song; fall back to
    // the embedded copy on 404/network error or after 2.5s (slow network).
    let settled = false;
    const fallbackTimer = setTimeout(() => { if (!settled) { settled = true; useEmbedded(); } }, 2500);
    fetch('bgm/winners.mid?v=20261222c')
        .then(r => { if (!r.ok) throw new Error('bgm fetch ' + r.status); return r.arrayBuffer(); })
        .then(buf => { if (!settled) { settled = true; clearTimeout(fallbackTimer); useBuffer(buf, 'fetch'); } })
        .catch(() => { if (!settled) { settled = true; clearTimeout(fallbackTimer); useEmbedded(); } });
}

// ===== Pause =====
let isPaused = false;
let pauseStartedAt = 0;
let countdownEndsAt = 0;
function pauseGame() {
    if (isPaused || raceFinished) return;
    if (gameState !== 'racing' && gameState !== 'countdown') return;
    isPaused = true;
    pauseStartedAt = Date.now();
    if (gameState === 'countdown' && countdownInterval) {
        clearTimeout(countdownInterval); countdownInterval = null;
    }
    keys = {}; isDriftMode = false;
    boostInput.keyboard.clear(); boostInput.buttonTouches.clear(); boostInput.swipeTouches.clear();
    if (typeof syncBoostKey === 'function') syncBoostKey();
    const ov = document.getElementById('pauseOverlay');
    if (ov) ov.style.display = 'flex';
    if (audioCtx && audioCtx.state === 'running') audioCtx.suspend();
}
function resumeGame() {
    if (!isPaused) return;
    const dur = Date.now() - pauseStartedAt;
    // Shift wall-clock timestamps so lap/countdown clocks don't jump.
    if (raceStartTime) raceStartTime += dur;
    if (currentLapStartTime) currentLapStartTime += dur;
    if (countdownStartTime) countdownStartTime += dur;
    if (countdownEndsAt) countdownEndsAt += dur;
    isPaused = false;
    frameAccMs = 0; lastFrameTs = null;
    const ov = document.getElementById('pauseOverlay');
    if (ov) ov.style.display = 'none';
    if (gameState === 'countdown') {
        const remaining = Math.max(0, countdownEndsAt - Date.now());
        countdownInterval = setTimeout(() => {
            gameState = 'racing'; countdownInterval = null; sfx.go();
        }, remaining);
    }
    ensureAudio();
}
function restartRace() {
    isPaused = false;
    const ov = document.getElementById('pauseOverlay');
    if (ov) ov.style.display = 'none';
    const fs = document.getElementById('finishScreen');
    if (fs) fs.style.display = 'none';
    frameAccMs = 0; lastFrameTs = null;
    startRace();
}

let frameCount = 0;
let lastRankingUpdate = 0;
let lastRankingHtml = '';
let lastModeHudKey = '';
let lastRadioKey = '';
let lastBoostBarKey = '';
const PARTICLE_CAPS = { boost: 900, dust: 700, tireMarks: 500 };
function compactInPlace(arr, cap, updateFn) {
    // Drop oldest excess first, then compact without allocating a new array.
    if (arr.length > cap) arr.splice(0, arr.length - cap);
    let write = 0;
    for (let read = 0; read < arr.length; read++) {
        const item = arr[read];
        if (updateFn(item)) arr[write++] = item;
    }
    arr.length = write;
}
let wantsToPit = false;
let playerAutoDriving = false;
let playerPitWaypointIndex = 0;

const BASE_MAX_SPEED = 30;
const MAX_SPEED_BONUS = 4;

// 在檔案頂部，變數宣告區
let lastTapTime = { ArrowLeft: 0, ArrowRight: 0 };
let isDriftMode = false;

// Boost 輸入來源追蹤：鍵盤 Space/X、BOOST 按鈕、方向鍵 swipe up
// 三者 OR 合併，放開其中一個唔會清走另一個仍然撳住嘅來源。
const boostInput = {
    keyboard: new Set(),     // 'Space' / 'KeyX'
    buttonTouches: new Set(),// BOOST 按鈕嘅 touch identifier
    swipeTouches: new Set()  // 方向鍵 swipe up 鎖定嘅 touch（'ArrowLeft:id'）
};
function syncBoostKey() {
    keys['Space'] = boostInput.keyboard.size > 0
        || boostInput.buttonTouches.size > 0
        || boostInput.swipeTouches.size > 0;
}
const DOUBLE_TAP_DELAY = 350; // 稍微放寬判定時間，增加成功率

// Lifting Turn 狀態
let liftingTurnActive = false;
let liftingTurnTimer = 0;
let liftingTurnDirection = 0;   // -1 = 左轉, +1 = 右轉
let liftingTurnBaseSpeed = 0;   // 觸發當刻的基準速度
const LIFTING_TURN_DURATION = 0.85;
const LIFTING_TURN_SPEED_MULT = 1.02;
const LIFTING_TURN_MIN_SPEED_RATIO = 0.40; // 和上面保持一致

let mirageTurnMode = "mirage"; // "mirage" | "special"
let mirageTurnActive = false;
let mirageTurnTimer = 0;
let mirageBoostPower = 0;

const MIRAGE_TURN_DURATION = 1.5; // 持續約 0.5 秒
let mirageBurstDone = false;   // 是否已經做過「一次性爆衝」
let mirageBoostLock = 0;       // 防止立刻變回普通 Boost 的鎖（frame 計）
let mirageAfterimageAccum = 0;

let cometTurnActive = false;
let cometTurnTimer  = 0;
let cometTurnPower  = 0;
let cometTurnBurstDone = false;
const COMET_TURN_DURATION = 1.2;

let cometEvolutionActive = false;   // 大甩尾 Comet Evolution
let cometEvolutionTimer = 0;
const COMET_EVOLUTION_DURATION = 1.0;   // 甩尾火花持續時間 (秒)

let isBoosting = false;

let modeNotifyTimer = 0;

let modeNotifyText = "";

let liftingTurnBannerTimer = 0;           // 以 frame 計數
const LIFTING_TURN_BANNER_DURATION = 90;  // 大約 1.5 秒 (若 60fps)
let mirageTurnBannerTimer = 0;
const MIRAGE_TURN_BANNER_DURATION = 90;
let cometTurnBannerTimer = 0;
let cometEvoBannerTimer = 0;
const COMET_TURN_BANNER_DURATION = 90;
const COMET_EVO_BANNER_DURATION  = 90;

let boostMeter = 1.0;
const BOOST_DRAIN_RATE = 0.0015;
const BOOST_RECHARGE_RATE = 0.0015;
const BOOST_SPEED_MULTIPLIER = 1.4;
let boostCooldown = 0;

let tireHealth = [100, 100, 100, 100];
let inPit = false;
let pitTimer = 0;
const PIT_STOP_DURATION = 5.0;
const MUST_PIT_THRESHOLD = 70;
// --- AI Boost / Pit 策略調校常數（想改手感改呢度就得） ---
const AI_BOOST_START_DELAY = 480;        // 開賽後 8 秒先准 boost，起步唔亂放
const AI_BOOST_DECISION_TICK = 20;       // 每 20 frame 先判定一次（唔再每 frame 30%）
const AI_BOOST_MIN_STRAIGHT = 2400;      // 前方直路至少咁長（scaled units）先開 boost
const AI_BOOST_END_TURN_DIST = 650;     // 急彎距離近過呢個就收 boost
const AI_BOOST_SHARP_TURN = 0.45;        // waypoint 轉角大過呢個 rad 當急彎
const AI_BOOST_START_STEERING = 0.02;    // 直路判定：轉向細過呢個
const AI_BOOST_END_STEERING = 0.11;      // 轉向大過呢個即收 boost
const AI_BOOST_TAILGATE_GAP = 420;       // 前車近過呢個又冇超車位就唔開/收 boost
const AI_BOOST_MIN_TIRE_HEALTH = 72;     // 胎耗低過呢個唔 boost，留返入 pit
const AI_TIRE_WEAR_MULTIPLIER = 1.12;    // AI 胎耗倍率（玩家不受影響）
const AI_BOOST_TIRE_WEAR_MULTIPLIER = 1.25; // AI boost 緊額外胎耗
const AI_PIT_ENTRY_RADIUS = 380;         // 入 pit 判定半徑（unscaled units）
const AI_PIT_CRITICAL_HEALTH = 58;       // 低過呢個連最後一圈都入 pit
const PIT_LANE_SPEED_LIMIT = 20.0;
const PIT_PARKING_DIST_SCALED = 15;
const CRITICAL_HEALTH = 5;
const NORMAL_WEAR_RATE = 0.05;
const DRIFT_WEAR_MULTIPLIER = 1.0;
const PIT_ENTRY_WAYPOINT_INDEX = -2;
const PIT_STOP_WAYPOINT_INDEX = -1;

let sandPattern = null;

let lastPlayerMode = "";

const miniCanvas = document.getElementById('minimapCanvas');
const miniCtx = miniCanvas.getContext('2d');
const MW = miniCanvas.width, MH = miniCanvas.height;
let mapScale = 0.5;
let mapOffsetX = 0, mapOffsetY = 0;

let lastCountdownTime = 0;
let countdownInterval = null;
let countdownStartTime = 0;
let lastCountdownBeep = -1;

const tireMonitorCanvas = document.getElementById('tireMonitorCanvas');
const tireMonitorCtx = tireMonitorCanvas ? tireMonitorCanvas.getContext('2d') : null;

const DRIVER_DATA = {
    "Kazami":    { name: "H. KAZAMI",      img: "driver/Kazami.webp" },
    "Kaga":      { name: "BLEED KAGA",   img: "driver/Kaga.webp" },
    "Shinjo":    { name: "N. SHINJO",      img: "driver/Shinjo.webp" },
    "Randoll":   { name: "K. L. V. RANDOLL", img: "driver/Randoll.webp" },
    "Gudelhian": { name: "K. GUDELHIAN",   img: "driver/Gudelhian.webp" },
    "Heinel":    { name: "FRANZ HEINEL",   img: "driver/Heinel.webp" },
    "Henri":     { name: "HENRI CLAYTOR",  img: "driver/Henri.webp" },
    "Bootsvorz": { name: "E. BOOTSVORZ",   img: "driver/Bootsvorz.webp" },
    "Asuka":     { name: "ASUKA SUGO",     img: "driver/Asuka.webp" },
    "Shiba":     { name: "SEIICHIRO SHIBA",img: "driver/Shiba.webp" },
    "Phil":      { name: "PHIL FRITZ",     img: "driver/Phil.webp" },
    "Leon":      { name: "LEON EARNHARDT", img: "driver/Leon.webp" },
    "Osamu":     { name: "OSAMU SUGO",     img: "driver/Osamu.webp" },
    "Otomo":     { name: "JOJI OTOMO",     img: "driver/Otomo.webp" },
    "Lopes":     { name: "PITALHA LOPES",    img: "driver/Lopes.webp" },
    "Toma":      { name: "MIKAMI TOMA",    img: "driver/Toma.webp" },
    "Nagumo":    { name: "NAGUMO",         img: "driver/Nagumo.webp" },
    "Shoemach":  { name: "KNIGHT SHOEMACH",  img: "driver/Shoemach.webp" },
    "Sera":      { name: "SERA GYARAGA",   img: "driver/Sera.webp" },
    "Luisa":     { name: "M. A. LUSIA",    img: "driver/Luisa.webp" }
};

// Phase 2: driver portraits load on demand (spec panel / radio / bubble /
// race-start preload for the 11 entrants) instead of all 20 at page load.
const driverImgCache = {};
function getDriverImage(key) {
    if (!key || !DRIVER_DATA[key]) return null;
    if (!driverImgCache[key]) driverImgCache[key] = getCachedImage(DRIVER_DATA[key].img);
    return driverImgCache[key];
}

const COMM_QUOTES = {
    "boost": ["Raising boost pressure!", "Boost ON!", "Go!!", "Full Power!"],
    "overtake": ["I'm going through!", "Out of my way!", "See you in the next corner.", "I can see the opening!"],
    "pit": ["Entering pit lane.", "Strategy confirmed, pitting now.", "Tires are at their limit!"],
    "random": ["I won't lose!", "Focus...", "Push it to the limit!", "Cyber System stabilized."]
};

// 廣播系統狀態
let activeComm = {
    isActive: false,
    text: "",
    driverKey: "",
    timer: 0,
    cooldown: 0
};

function applyPlayScreenTuning() {
    const screenMode = localStorage.getItem('screenMode') || 'mobile';
    const isLandscape = window.matchMedia('(orientation: landscape)').matches;

    if (screenMode === 'mobile' && isLandscape) {
        // 手機橫向：拉遠鏡頭，縮細車
        CAMERA_ZOOM = 0.42;
        CARWIDTH = 85;
        CARHEIGHT = 105;
    } else if (screenMode === 'mobile') {
        // 手機直向
        CAMERA_ZOOM = 0.55;
        CARWIDTH = 110;
        CARHEIGHT = 138;
    } else {
        // WEB
        CAMERA_ZOOM = 0.6;
        CARWIDTH = 120;
        CARHEIGHT = 150;
    }
}

applyPlayScreenTuning();
window.addEventListener('resize', applyPlayScreenTuning);
window.addEventListener('orientationchange', applyPlayScreenTuning);

function requestComm(driverKey, type) {
    // 如果現在有人在說話，或者冷卻中，就不插嘴 (除非是重要訊息)
    if (activeComm.isActive || activeComm.cooldown > 0) return;

    const quotes = COMM_QUOTES[type] || COMM_QUOTES["random"];
    activeComm.text = quotes[Math.floor(Math.random() * quotes.length)];
    activeComm.driverKey = driverKey || "default";
    activeComm.isActive = true;
    sfx.radio();
    activeComm.timer = 150; // 顯示 2.5 秒
    activeComm.cooldown = 300; // 5 秒後才能有下一個人說話
}

function resizeCanvas() {
    // Cap DPR: a DPR-3 phone otherwise renders 9x the CSS pixels.
    // Mobile (coarse pointer / narrow) max 1.75, desktop max 2.
    const isMobileLike = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 768;
    const dpr = Math.min(window.devicePixelRatio || 1, isMobileLike ? 1.75 : 2);
    const cssW = window.innerWidth;
    const cssH = window.innerHeight;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
    }
    W = cssW;
    H = cssH;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const tireContainer = hudEls.tireMonitorContainer;
    if (tireMonitorCanvas && tireContainer) {
        const rect = tireContainer.getBoundingClientRect();
        const tw = Math.round(rect.width * dpr);
        const th = Math.round(rect.height * dpr);
        if (tw > 0 && th > 0 && (tireMonitorCanvas.width !== tw || tireMonitorCanvas.height !== th)) {
            tireMonitorCanvas.width = tw;
            tireMonitorCanvas.height = th;
        }
    }
}

window.addEventListener('resize', resizeCanvas);
window.addEventListener('orientationchange', resizeCanvas);
resizeCanvas();  // 一入頁就 fit browser

// 全域狀態
let aeroModeActive = false;
let circuitModeActive = false;
let currentMode = 'Circuit'; // 初始為 Circuit Mode

function getCarMaxSpeed(car)  {
  if (!car.spec) return BASE_MAX_SPEED;
  const minAccel = 4.5;
  const maxAccel = 5.3;
  const normalizedAccel = (car.spec.acceleration - minAccel) / (maxAccel - minAccel);
  const speedBonus = normalizedAccel * MAX_SPEED_BONUS;
  return BASE_MAX_SPEED + speedBonus;
}

// 2. Off-Track Detection Logic
function checkOffTrack(car) {
    const t = TRACKS[currentTrack];
    let minSquareDist = Infinity;
    let closestIndex = 0;

    for (let i = 0; i < t.waypoints.length; i++) {
        const p1 = t.waypoints[i];
        const p2 = t.waypoints[(i + 1) % t.waypoints.length];
        const d = distToSegment(car.x, car.y, p1.x * SCALE, p1.y * SCALE, p2.x * SCALE, p2.y * SCALE);
        if (d < minSquareDist) { minSquareDist = d; closestIndex = i; }
    }

    const dist = Math.sqrt(minSquareDist);
    const roadWidthThreshold = (95 * SCALE); 
    const resetThreshold = (250 * SCALE); 

    // --- 修正：將 factor 存入該 car 物件中，而不是全域變數 ---
    if (dist > resetThreshold) {
        if (!car.isResetting) {
            car.isResetting = true; 
            if (!car.isAI) resetPlayerToTrack(car, closestIndex);
            else resetCarToWaypoint(car, closestIndex);
            setTimeout(() => { car.isResetting = false; }, 2000);
        }
    } else if (dist > roadWidthThreshold) {
        car.offTrackFactor = 0.98; // 存入車輛物件
        
        const inPitArea = (car.isAI ? (car.pitCondition !== 'out') : playerAutoDriving);
        if (Math.abs(car.speed) > 2 && !inPitArea) {
            emitOffTrackDust(car); 
        }
    } else {
        car.offTrackFactor = 1.0;
    }

    // 為了相容原本的玩家邏輯，如果是玩家，也更新全域的 offTrackFactor
    if (!car.isAI) offTrackFactor = car.offTrackFactor;
}

/**
 * 將玩家重置回賽道
 */
function resetPlayerToTrack(car, wpIndex) {
    const t = TRACKS[currentTrack];
    const targetWp = t.waypoints[wpIndex];

    // 1. 觸發文字提示
    modeNotifyText = "OUT OF BOUNDS: RECOVERING...";
    modeNotifyTimer = 120; // 2秒後會自動消失
    
    // 2. 廣播對話
    requestComm(car.spec.driver || "default", "random");

    // 3. 瞬間移動回賽道中心
    car.x = targetWp.x * SCALE;
    car.y = targetWp.y * SCALE;
    car.forwardSpeed = 8; // 給予一點基本速度，避免原地卡死
    car.sideSpeed = 0;

    // 4. 修正車頭朝向 (指向下一個路點)
    const nextWp = t.waypoints[(wpIndex + 1) % t.waypoints.length];
    car.angle = Math.atan2(nextWp.y - targetWp.y, nextWp.x - targetWp.x);

    // 5. 視覺效果：讓車子閃爍
    car.isInvincible = 60; // 閃爍 1 秒

    // 瞬移後同步排名進度，唔好俾舊 segment 拖住
    resyncCarRaceProgress(car, wpIndex);
}

/**
 * 簡單重置 (適用於 AI)
 */
function resetCarToWaypoint(car, wpIndex) {
    const t = TRACKS[currentTrack];
    car.x = t.waypoints[wpIndex].x * SCALE;
    car.y = t.waypoints[wpIndex].y * SCALE;
    car.forwardSpeed = 10;
    car.sideSpeed = 0;
    resyncCarRaceProgress(car, wpIndex);
}

function distToSegment(px, py, x1, y1, x2, y2) {
    const l2 = Math.pow(x2 - x1, 2) + Math.pow(y2 - y1, 2);
    if (l2 === 0) return Math.pow(px - x1, 2) + Math.pow(py - y1, 2);
    let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
    t = Math.max(0, Math.min(1, t));
    return Math.pow(px - (x1 + t * (x2 - x1)), 2) + Math.pow(py - (y1 + t * (y2 - y1)), 2);
}

function emitOffTrackDust(car) {
    // 增加基礎數量
    const count = 6; 
    
    for (let i = 0; i < count; i++) { 
        dustParticles.push({
            // 讓沙塵產生的範圍大一點，更有「捲起」的感覺
            x: car.x + (Math.random() - 0.5) * 60,
            y: car.y + (Math.random() - 0.5) * 60,
            // 讓沙塵向後方噴射
            vx: -Math.cos(car.angle) * (1 + Math.random() * 2),
            vy: -Math.sin(car.angle) * (1 + Math.random() * 2),
            life: 45, // 增加存活時間
            maxLife: 45,
            // 修正：顏色調濃 (0.8)，並使用更明顯的黃褐色
            color: 'rgba(218, 165, 32, 0.8)' 
        });
    }
}

function emitCyberParticle(car, color) {
    boostParticles.push({
        x: car.x + (Math.random() - 0.5) * 40,
        y: car.y + (Math.random() - 0.5) * 40,
        vx: (Math.random() - 0.5) * 2,
        vy: (Math.random() - 0.5) * 2,
        life: 20,
        maxLife: 20,
        color: color,
        width: 2,
        length: 2,
        angle: Math.random() * Math.PI * 2
    });
}

function activateCyberSystem() {
    if (!player) return;
    const spec = player.spec;
    const carName = spec.image.toLowerCase();
    
    cyberSystemActive = !cyberSystemActive;

    // --- NEW: WAYPOINT SYNCHRONIZATION ---
    if (cyberSystemActive) {
        const wp = TRACKS[currentTrack].waypoints;
        let minDist = Infinity;
        let closestIdx = 0;

        // Scan all waypoints to find the one closest to our current location
        for (let i = 0; i < wp.length; i++) {
            const dx = wp[i].x * SCALE - player.x;
            const dy = wp[i].y * SCALE - player.y;
            const dist = Math.hypot(dx, dy);
            if (dist < minDist) {
                minDist = dist;
                closestIdx = i;
            }
        }
        // Target the NEXT waypoint after the closest one to ensure we move forward
        player.waypointIndex = (closestIdx + 1) % wp.length;
    }
    // -------------------------------------

    modeNotifyTimer = 180; 

    if (cyberSystemActive) {
        if (carName.includes("asurada")) modeNotifyText = "ASURADA: ALL SYSTEMS LINKED. I WILL ASSIST YOUR NAVIGATION.";
        else if (carName.includes("ogre")) modeNotifyText = "OGRE: ...LIMITER REMOVED. DON'T LET GO OF THE WHEEL.";
        else if (carName.includes("al-zard")) modeNotifyText = "AL-ZARD: AUTO-BIO LINK STABILIZED. CALCULATING OPTIMAL PATH.";
        else if (carName.includes("garland")) modeNotifyText = "GARLAND: DEFENSIVE PROGRAM ACTIVE. CHASSIS STABILIZED.";
        else modeNotifyText = "SYSTEM: CYBER LINK ESTABLISHED.";
    } else {
        modeNotifyText = "SYSTEM: DISCONNECTED. RETURNING TO MANUAL CONTROL.";
    }
}

function updateCyberSystemLogic() {
    if (!cyberSystemActive || !player) return;

    const carName = player.spec.image.toLowerCase();
    const wp = TRACKS[currentTrack].waypoints;
    if (!wp || !wp.length) return;

    // 1. Get current target based on synced index
    const baseTarget = wp[player.waypointIndex];
    const tx = baseTarget.x * SCALE;
    const ty = baseTarget.y * SCALE;
    const finalDX = tx - player.x;
    const finalDY = ty - player.y;

    // 2. Progression logic (So Al-Zard keeps moving through points)
    const distToWp = Math.hypot(finalDX, finalDY);
    if (distToWp < 600) { // 600 is a good "capture" distance
        player.waypointIndex = (player.waypointIndex + 1) % wp.length;
    }

    // 3. AL-ZARD (Auto Bio-Link)
    if (carName.includes("al-zard") || carName.includes("zard")) {
        const targetAngle = Math.atan2(finalDY, finalDX);
        const steeringAngle = Math.atan2(Math.sin(targetAngle - player.angle), Math.cos(targetAngle - player.angle)) * 0.38;

        player.angle += steeringAngle * 0.08; 

        const baseMaxS = 26.7;
        const targetSpeed = isBoosting ? (baseMaxS * 2.5) : (baseMaxS * 0.75);

        if (player.forwardSpeed < targetSpeed) {
            player.forwardSpeed += 0.25; 
        }

        if (Math.abs(steeringAngle) > 0.05 && !isBoosting) {
            player.forwardSpeed *= 0.985; 
        }

        if (Math.random() < 0.3) emitCyberParticle(player, '#ff0000');
    }

    // --- 3. ASURADA (Navigation Support - NOT Auto-Drive) ---
    else if (carName.includes("asurada")) {
        // Ported logic: Asurada helps you stay on track during drifts
        if (isDriftMode || Math.abs(player.sideSpeed) > 3) {
            // "Aero-Grip" momentum preservation
            player.forwardSpeed *= 1.012; 

            const targetAngle = Math.atan2(finalDY, finalDX);
            const diff = Math.atan2(Math.sin(targetAngle - player.angle), Math.cos(targetAngle - player.angle));
            // Very small authority so player stays in control
            player.angle += diff * 0.006; 
        }
        if (Math.random() < 0.2) emitCyberParticle(player, '#00ffff');
    }

    // --- 4. OGRE (Berserk Mode) ---
    else if (carName.includes("ogre")) {
        // High speed, low stability
        if (player.forwardSpeed > 5) player.forwardSpeed += 0.07;
        player.angle += (Math.random() - 0.5) * 0.03;
        if (Math.random() < 0.3) emitCyberParticle(player, '#ff00ff');
    }

    // --- 5. GARLAND (Stability) ---
    else if (carName.includes("garland")) {
        tireHealth = [100, 100, 100, 100];
        player.sideSpeed *= 0.85; 
        if (Math.random() < 0.2) emitCyberParticle(player, '#ffffff');
    }
}

// 4. Update the Draw Avatar function to be clickable
function drawSingleAIAvatar(ctx) {
    if (!currentAIAvatarImg || !currentAIAvatarImg.complete) return;

    const size = Math.min(W * 0.08, 140);
    const x = 4 * W / 100;
    const y = 9 * H / 100;

    ctx.save();
    
    // Add glowing background if Cyber System is active
    if (cyberSystemActive) {
        ctx.shadowBlur = 20;
        ctx.shadowColor = "#00ffff";
        ctx.strokeStyle = "#00ffff";
        ctx.lineWidth = 4;
        ctx.strokeRect(x - 5, y - 5, size + 10, size + 10);
    }

    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x - 10, y - 10, size + 20, size + 50);

    ctx.drawImage(currentAIAvatarImg, x, y, size, size);

    ctx.font = `bold ${Math.max(14, size * 0.25)}px Rajdhani`;
    ctx.fillStyle = cyberSystemActive ? '#00ffff' : '#888888';
    ctx.textAlign = 'center';
    ctx.fillText(currentAIName, x + size / 2, y + size + 28);
    
    // Status Text
    ctx.font = `bold 10px Rajdhani`;
    ctx.fillText(cyberSystemActive ? "SYSTEM ACTIVE" : "STANDBY", x + size / 2, y + size + 42);

    ctx.restore();
}

// Add event listener for AI Head Click
canvas.addEventListener('mousedown', (e) => {
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;
    
    // Check if clicked in AI Avatar area
    if (clickX > 20 && clickX < 140 && clickY > 80 && clickY < 200) {
        activateCyberSystem();
    }
});

function createSandPattern()  {

  const pCanvas = document.createElement('canvas');
  pCanvas.width = 64;
  pCanvas.height = 64;
  const pCtx = pCanvas.getContext('2d');
  pCtx.fillStyle = '#C2B280';
  pCtx.fillRect(0, 0, 64, 64);
  pCtx.fillStyle = '#B0A070';
  for(let i=0;
  i<40;
  i++)  {
    pCtx.fillRect(Math.random()*64, Math.random()*64, 2, 2);
  }

pCtx.fillStyle = '#D6C690';

for(let i=0;
	i<40;
	i++)  {
	  pCtx.fillRect(Math.random()*64, Math.random()*64, 2, 2);
	}

return ctx.createPattern(pCanvas, 'repeat');

}

function drawSandBackground(ctx)  {
  const patternSize = 100;
  ctx.save();
  ctx.fillStyle = '#C2B280';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(160, 140, 80, 0.3)';

  for (let i=0;
  i<W;
  i+=50)  {
    for (let j=0;
    j<H;
    j+=50)  {
      if ((i+j)%100 === 0) ctx.fillRect(i, j, 50, 50);
    }
}
ctx.restore();
}

let roadPathCache = { track: -1, path: null };
function getRoadPath() {
    if (roadPathCache.track !== currentTrack || !roadPathCache.path) {
        const wps = TRACKS[currentTrack].waypoints;
        const path = new Path2D();
        path.moveTo(wps[0].x * SCALE, wps[0].y * SCALE);
        for (let i = 1; i < wps.length; i++) path.lineTo(wps[i].x * SCALE, wps[i].y * SCALE);
        path.closePath();
        roadPathCache = { track: currentTrack, path };
    }
    return roadPathCache.path;
}
function drawCurrentTrackRoad(ctx, camX, camY) {
    const t = TRACKS[currentTrack];
    const wps = t.waypoints;
    if (!wps || !wps.length) return;
    const path = getRoadPath();

    ctx.save();
    // Clip all the very wide strokes to the visible world rect (+ margin for
    // the widest stroke) so the rasteriser only touches on-screen pixels.
    if (camX !== undefined && camY !== undefined) {
        const halfW = (W / 2) / CAMERA_ZOOM + 1000;
        const halfH = (H / 2) / CAMERA_ZOOM + 1000;
        ctx.beginPath();
        ctx.rect(camX - halfW, camY - halfH, halfW * 2, halfH * 2);
        ctx.clip();
    }
    ctx.lineJoin = "round";
    ctx.lineCap = "butt";

    ctx.lineWidth = 720;
    ctx.strokeStyle = '#000000';
    ctx.stroke(path);
    ctx.lineWidth = 700;
    ctx.strokeStyle = '#d32f2f';
    ctx.stroke(path);
    ctx.lineWidth = 700;
    ctx.strokeStyle = '#ffffff';
    ctx.setLineDash([50, 50]);
    ctx.lineDashOffset = -Date.now() / 20;
    ctx.stroke(path);
    ctx.setLineDash([]);
    ctx.lineWidth = 550;
    ctx.strokeStyle = '#555555';
    ctx.stroke(path);
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.setLineDash([80, 100]);
    ctx.stroke(path);
    ctx.setLineDash([]);

    // Soft outer shadow (kept, but now clipped to the viewport above).
    ctx.lineWidth = 350 * SCALE;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.05)';
    ctx.stroke(path);
    ctx.restore();
}

function drawCyberOverlay(ctx) {
    if (!cyberSystemActive || gameState !== 'racing') return;

    const carName = player.spec.image.toLowerCase();
    ctx.save();

    if (carName.includes("asurada")) {
        // ASURADA: Blue Digital Scanlines at edges
        ctx.strokeStyle = "rgba(0, 255, 255, 0.15)";
        ctx.lineWidth = 2;
        for (let i = 0; i < H; i += 10) {
            ctx.beginPath();
            ctx.moveTo(0, i); ctx.lineTo(W, i);
            ctx.stroke();
        }
    } else if (carName.includes("ogre")) {
        // OGRE: Purple "Glitch" / Vibration effect
        ctx.fillStyle = "rgba(255, 0, 255, 0.05)";
        ctx.fillRect(0, 0, W, H);
        // Slight random screen offset handled in loop camera if desired
    } else if (carName.includes("al-zard")) {
        // AL-ZARD: Red "Targeting" Vignette
        let grd = ctx.createRadialGradient(W/2, H/2, W/3, W/2, H/2, W);
        grd.addColorStop(0, "transparent");
        grd.addColorStop(1, "rgba(255, 0, 0, 0.2)");
        ctx.fillStyle = grd;
        ctx.fillRect(0, 0, W, H);
    }

    ctx.restore();
}

function drawAIMessageBox(ctx, msg, prefix, boosting) {
    ctx.save();
    const boxW = W * 0.6;
    const boxH = H * 0.08;
    const boxX = (W - boxW) / 2;
    const boxY = H * 0.08;

    ctx.fillStyle = "rgba(0, 15, 30, 0.85)";
    ctx.strokeStyle = boosting ? "#ff00ff" : "#00ffff";
    ctx.lineWidth = 2.5;

    ctx.beginPath();
    ctx.moveTo(boxX, boxY);
    ctx.lineTo(boxX + boxW - 40, boxY);
    ctx.lineTo(boxX + boxW, 40 + boxY);
    ctx.lineTo(boxX + boxW, boxH + boxY);
    ctx.lineTo(boxX + 40, boxH + boxY);
    ctx.lineTo(boxX, boxH - 40 + boxY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const titleFont = Math.max(14, H * 0.020);
    const msgFont   = Math.max(12, H * 0.018);
    const textY = boxY + boxH * 0.6;

    ctx.shadowBlur = 10;
    ctx.shadowColor = "#00ffff";
    ctx.textAlign = "left";
    ctx.font = `bold ${titleFont}px 'Rajdhani'`;
    ctx.fillStyle = "#fbff00";
    ctx.fillText(prefix, boxX + 36, textY);

    ctx.font = `${msgFont}px 'Rajdhani'`;
    ctx.fillStyle = "#ffffff";
    const prefixWidth = ctx.measureText(prefix).width;
    ctx.fillText(msg, boxX + 40 + prefixWidth, textY);
    ctx.restore();
}

function updateCarPhysics(car, acceleration, steering) {
  if (car.isAI) {
    car.forwardSpeed = (car.forwardSpeed || 0) + acceleration;
    car.forwardSpeed *= 0.995;
    car.sideSpeed = 0; car.driftAngle = 0;
    car.angle += steering * 0.1;
    car.speed = car.forwardSpeed;
  } else {
    // --- 玩家物理修正 ---
    const baseMaxS = 26.7;
    // Boost 時提高極速上限
    const maxS = isBoosting ? baseMaxS * 2.5 : baseMaxS;
    const sRatio = Math.min(1.0, (car.forwardSpeed || 0) / maxS);
    
    let processedAccel = 0;

    if (isBoosting) {
      // 【關鍵修正】Boost 模式：無視科學衰減，強制給予高爆發力
      // 即使在 MAX 邊緣，也要能繼續推上去
      processedAccel = 0.5 * (1.1 - sRatio); 
    } else if (keys['ArrowUp']) {
      // 正常加速：起步快，後段慢的衰減曲線
      let playerPowerCurve = Math.pow(1.0 - sRatio, 0.15);
      processedAccel = acceleration * 0.6 * playerPowerCurve;
      
      // 保底推力，確保能慢速磨上 baseMaxS
      if (sRatio < 0.98) processedAccel += 0.012;
    } else if (keys['ArrowDown']) {
      processedAccel = -0.8;
    }

    car.forwardSpeed = (car.forwardSpeed || 0) + processedAccel;

    // 引擎阻力：Boost 時阻力更小，讓它能突破極限
    const damping = isBoosting ? 0.996 : (keys['ArrowUp'] ? (0.993 + (sRatio * 0.002)) : 0.99);
    car.forwardSpeed *= damping;

    if (car.forwardSpeed < 0) car.forwardSpeed = 0;

    // 轉向與甩尾處理
    if (!isDriftMode) {
      const turnLoss = Math.abs(steering) * 0.1; 
      car.forwardSpeed *= (1.0 - turnLoss);
      car.sideSpeed = (car.sideSpeed || 0) * 0.8; 
      car.driftAngle = 0;
      car.angle += steering * 0.08;
      car.speed = car.forwardSpeed;
    } else {
      car.sideSpeed = (car.sideSpeed || 0) - (car.forwardSpeed * steering * 4.5);
      car.sideSpeed *= 0.94;
      car.forwardSpeed *= 0.985; 
      car.driftAngle = Math.atan2(car.sideSpeed, car.forwardSpeed);
      car.speed = Math.hypot(car.forwardSpeed, car.sideSpeed);
      car.angle += steering * 0.04;
    }

    car.maxSpeedLimit = maxS;
  }

  const actualAngle = car.angle + (car.driftAngle || 0);
  car.x += Math.cos(actualAngle) * car.speed * MOVE_SCALE;
  car.y += Math.sin(actualAngle) * car.speed * MOVE_SCALE;
}

function getCarTurnType(spec) {
  if (!spec) return "none";
  return spec.turn || "none";
}

function getTurnDisplayName(turnType) {
  switch (turnType) {
    case "lift":    return "Lifting Turn";
    case "mirage":  return "Mirage Turn";
    case 'comet':      return 'Comet Turn';
    case 'comet_evo':  return 'Comet Evolution';
    case "special": return "Special Turn";
    default:        return "None";
  }
}

function calcSpeedScore(spec) {
  // 用加速由 4.5–5.3 map 去 1–10 分
  const minAccel = 4.5;
  const maxAccel = 5.3;
  const a = Math.max(minAccel, Math.min(maxAccel, spec.acceleration || minAccel));
  const ratio = (a - minAccel) / (maxAccel - minAccel);
  return Math.max(1, Math.min(10, Math.round(ratio * 10)));
}

function calcControlScore(spec) {
  // handling 0.7–0.95 左右，直接 *10 變成 7–10 分
  const h = spec.handling || 0.7;
  return Math.max(1, Math.min(10, Math.round(h * 10)));
}

function isLiftingTurnCar() {
    const spec = CARSPECS[selectedCar];
    if (!spec || !spec.image) return false;
    const rawName = spec.image.split('/').pop().toLowerCase();
    return rawName.includes("n-asurada") || rawName.includes("vision-asurada");
}

function tryActivateLiftingTurn(player, steer, maxSpeedNow) {
  if (liftingTurnActive) return;
  if (!player) return;
  if (gameState !== 'racing') return;

  // 只支援 Asurada 系列
  const spec = CARSPECS[selectedCar];
  const rawName = spec && spec.image
    ? spec.image.split('/').pop().toLowerCase()
    : "";
  if (!rawName.includes("n-asurada") &&
      !rawName.includes("vision-asurada")) {
    return;
  }

  const speedNow = Math.abs(player.forwardSpeed || player.speed || 0);
  const needSpeed = maxSpeedNow * LIFTING_TURN_MIN_SPEED_RATIO;
  if (speedNow < needSpeed) return;

  const side = player.sideSpeed || 0;
  let dir;

  // 1) 以側滑方向決定彎向（正 = 左彎, 負 = 右彎）
  if (Math.abs(side) > 0.5) {
    dir = side > 0 ? -1 : 1;   // 左彎 -> dir=-1, 右彎 -> dir=1
  }
  // 2) 次選用即時 steering
  else if (Math.abs(steer) > 0.001) {
    dir = steer < 0 ? -1 : 1;
  }
  // 3) 再退一步用鍵盤
  else if (keys['ArrowLeft']) {
    dir = -1;
  } else if (keys['ArrowRight']) {
    dir = 1;
  } else {
    dir = 1;  // fallback
  }

  liftingTurnDirection = dir;
  liftingTurnActive = true;
  liftingTurnTimer = 0;
  liftingTurnBaseSpeed = speedNow;

  const outwardSign = (dir === 1 ? 1 : -1);
  const outwardKick = maxSpeedNow * 0.35;   // 可以之後再 tune
  player.sideSpeed += outwardSign * outwardKick;

  // ★ 觸發時開啟大字 Banner 計時
  liftingTurnBannerTimer = LIFTING_TURN_BANNER_DURATION;

}

function isMirageTurnCar() {
    const spec = CARSPECS[selectedCar];
    if (!spec || !spec.image) return false;
    const name = spec.image.split('/').pop().toLowerCase();
    // 視乎你 ogre 素材檔名，通常會包含 "ogre" 或 "an-21"
    return name.includes("ogre") || name.includes("an-21");
}

function tryActivateMirageTurn(player, maxSpeedNow, mode = "mirage") {
  const speed = Math.abs(player.forwardSpeed || player.speed || 0);
  const side  = Math.abs(player.sideSpeed || 0);
  const driftFactor = Math.min(1, side / (maxSpeedNow * 0.6));
  const speedFactor = Math.min(1, speed / maxSpeedNow);
  let power = 5.0 * (0.3 + 0.7 * driftFactor * speedFactor);
  if (mode === "special") power *= 0.6;

  mirageTurnMode   = mode;
  mirageBoostPower = power;
  mirageTurnActive = true;
  mirageTurnTimer  = 0;
  mirageBurstDone  = false;
  mirageBoostLock  = 60;
  if (mode === "mirage") {
    mirageTurnBannerTimer = MIRAGE_TURN_BANNER_DURATION;
  }
}

function tryActivateCometTurn(player, maxSpeedNow) {
    const speed = Math.abs(player.forwardSpeed || player.speed || 0);
    const side  = Math.abs(player.sideSpeed  || 0);

    const driftFactor = Math.min(1, side / (maxSpeedNow * 0.6));
    const speedFactor = Math.min(1, speed / maxSpeedNow);

    // 類 Mirage，但少少弱
    let power = 4.0 * (0.3 + 0.7 * driftFactor * speedFactor);

    cometTurnPower     = power;
    cometTurnActive    = true;
    cometTurnTimer     = 0;
    cometTurnBurstDone = false;
	cometTurnBannerTimer = COMET_TURN_BANNER_DURATION;

}

function tryActivateCometEvolution(player, steer, maxSpeedNow) {
    if (cometEvolutionActive) return;
    if (!player) return;
    if (gameState !== 'racing') return;

    const speedNow = Math.abs(player.forwardSpeed || player.speed || 0);
    const needSpeed = maxSpeedNow * LIFTING_TURN_MIN_SPEED_RATIO; // 同 lifting

    const side = player.sideSpeed || 0;

    // 判定左右（同 lifting）
    let dir;
    if (Math.abs(side) > 0.5) {
        dir = side > 0 ? -1 : 1;
    } else if (Math.abs(steer) > 0.001) {
        dir = steer < 0 ? -1 : 1;
    } else if (keys['ArrowLeft']) {
        dir = -1;
    } else if (keys['ArrowRight']) {
        dir = 1;
    } else {
        dir = 1;
    }

    cometEvolutionActive = true;
    cometEvolutionTimer  = 0;

    // 偏側甩出去＋保持速度
    const outwardSign = (dir === 1 ? 1 : -1);
    const outwardKick = maxSpeedNow * 0.35;
    player.sideSpeed  += outwardSign * outwardKick;
	cometEvoBannerTimer = COMET_EVO_BANNER_DURATION;

}

function drawDashboard(speed)  {
  const w = dashCanvas.width;
  const h = dashCanvas.height;
  const cx = w / 2;
  const cy = h - 20;
  const radius = 160;
  dashCtx.clearRect(0, 0, w, h);
  const startAngle = Math.PI;
  const endAngle = Math.PI * 2;
  const maxSpeed = 30;
  const speedPct = Math.min(Math.abs(speed), maxSpeed) / maxSpeed;
  const currentAngle = startAngle + (endAngle - startAngle) * speedPct;
  dashCtx.beginPath();
  dashCtx.arc(cx, cy, radius, startAngle, endAngle);
  dashCtx.lineWidth = 40;
  dashCtx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
  dashCtx.stroke();
  const grad = dashCtx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0.2, '#00ff00');
  grad.addColorStop(0.6, '#ffff00');
  grad.addColorStop(1.0, '#ff0000');
  dashCtx.beginPath();
  dashCtx.arc(cx, cy, radius, startAngle, endAngle);
  dashCtx.lineWidth = 20;
  dashCtx.lineCap = 'butt';
  dashCtx.strokeStyle = 'rgba(255,255,255,0.1)';
  dashCtx.stroke();
  dashCtx.beginPath();
  dashCtx.arc(cx, cy, radius, startAngle, currentAngle);
  dashCtx.lineWidth = 20;
  dashCtx.strokeStyle = grad;
  dashCtx.stroke();
  dashCtx.save();
  dashCtx.translate(cx, cy);
  dashCtx.rotate(currentAngle);
  dashCtx.beginPath();
  dashCtx.moveTo(0, 0);
  dashCtx.lineTo(radius + 10, 0);
  dashCtx.lineWidth = 4;
  dashCtx.strokeStyle = '#fff';
  dashCtx.shadowBlur = 10;
  dashCtx.shadowColor = '#fff';
  dashCtx.stroke();
  dashCtx.restore();
  dashCtx.font = 'italic bold 60px Orbitron';
  dashCtx.fillStyle = '#fff';
  dashCtx.textAlign = 'center';
  dashCtx.shadowBlur = 15;
  dashCtx.shadowColor = '#00ffff';
  const kmh = Math.round(Math.abs(speed) * 15);
  dashCtx.fillText(kmh, cx, cy - 50);
  dashCtx.font = '20px Rajdhani';
  dashCtx.fillStyle = '#aaa';
  dashCtx.shadowBlur = 0;
  dashCtx.fillText("KM/H", cx, cy - 25);
}

function drawStartLights(ctx, W, H, countdownStartTime)  {
  if (gameState !== 'countdown' || !countdownStartTime) return;
  const timeElapsed = (Date.now() - countdownStartTime);
  const lightNumber = Math.floor(timeElapsed / 1000);
  if (lightNumber >= 1 && lightNumber <= 5 && lightNumber !== lastCountdownBeep) {
      lastCountdownBeep = lightNumber;
      sfx.countBeep();
  }
  ctx.save();
  const lights = 5;
  const lightRadius = 30;
  const lightGap = 20;
  const totalWidth = lights * 2 * lightRadius + (lights - 1) * lightGap;
  let startX = (W / 2) - (totalWidth / 2) + lightRadius;
  let startY = 150;
  for (let i = 0;
  i < lights;
  i++)  {
    ctx.beginPath();
    const x = startX + i * (2 * lightRadius + lightGap);
    ctx.arc(x, startY, lightRadius, 0, Math.PI * 2);
    if (lightNumber > i && lightNumber <= lights)  {
      ctx.fillStyle = 'rgba(255, 0, 0, 1.0)';
      ctx.shadowBlur = 15;
      ctx.shadowColor = '#f00';
    }
  else  {
    ctx.fillStyle = 'rgba(30, 30, 30, 0.6)';
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
  }
ctx.fill();
}

if (lightNumber >= lights)  {
  ctx.font = 'bold 150px Rajdhani, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#0f0';
  ctx.shadowBlur = 20;
  ctx.shadowColor = '#0f0';
  ctx.fillText('GO!', W / 2, H / 2);
}
ctx.restore();
}

function updateAIAvatarByCarName(carName)  {
  if (!carName) return;
  const nameLower = carName.toLowerCase();
  for (const ai of AI_AVATAR_MAP)  {
    if (nameLower.includes(ai.key))  {
      if (currentAIAvatarPath !== ai.img)  {
        currentAIAvatarPath = ai.img;
        currentAIAvatarImg = getCachedImage(ai.img);
        currentAIName = ai.name;
      }
      return;
    }
  }
  currentAIName = "AI";
}

let minimapPathCache = { key: '', path: null };
function drawMinimap()  {
  miniCtx.clearRect(0, 0, MW, MH);
  const t = TRACKS[currentTrack];
  const cacheKey = currentTrack + '|' + mapScale + '|' + mapOffsetX + '|' + mapOffsetY;
  if (minimapPathCache.key !== cacheKey) {
    const wps = t.waypoints;
    const path = new Path2D();
    if (wps.length > 0) {
      path.moveTo(wps[0].x * SCALE * mapScale + mapOffsetX, wps[0].y * SCALE * mapScale + mapOffsetY);
      for (let i = 1; i < wps.length; i++) {
        path.lineTo(wps[i].x * SCALE * mapScale + mapOffsetX, wps[i].y * SCALE * mapScale + mapOffsetY);
      }
      path.closePath();
    }
    minimapPathCache = { key: cacheKey, path };
  }
  miniCtx.save();
  miniCtx.lineWidth = 4;
  miniCtx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  miniCtx.lineJoin = 'round';
  miniCtx.lineCap = 'round';
  miniCtx.stroke(minimapPathCache.path);
  miniCtx.restore();
  const pointSize = 5;
  for (let i = 0; i <= allCars.length; i++) {
    const car = i < allCars.length ? allCars[i] : player;
    if (!car) continue;
    const miniX = car.x * mapScale + mapOffsetX;
    const miniY = car.y * mapScale + mapOffsetY;
    miniCtx.fillStyle = (car === player) ? 'red' : 'yellow';
    miniCtx.beginPath();
    miniCtx.arc(miniX, miniY, pointSize, 0, Math.PI * 2);
    miniCtx.fill();
    if (car === player) {
      miniCtx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
      miniCtx.lineWidth = 1.5;
      miniCtx.stroke();
    }
  }
}

function checkCollisions(car1, car2)  {
    const level1 = isCarOnBridge(car1) ? 1 : 0;
    const level2 = isCarOnBridge(car2) ? 1 : 0;	
	// If they are on different levels, skip collision!
    if (level1 !== level2) return;
	const dx = car2.x - car1.x;
	const dy = car2.y - car1.y;
	const dist = Math.hypot(dx, dy);
	const minDist = (CARWIDTH + CARHEIGHT) / 3;
	
	if (dist < minDist)  {
		const push = (minDist - dist) * 0.4;
		const nx = dx / (dist || 1);
		const ny = dy / (dist || 1);
		car1.x -= nx * push;
		car1.y -= ny * push;
		car2.x += nx * push;
		car2.y += ny * push;
		car1.forwardSpeed *= 0.9;
		car2.forwardSpeed *= 0.9;
		emitCollisionSparks((car1.x + car2.x)/2, (car1.y + car2.y)/2);
		if (car1 === player || car2 === player) { sfx.collision(); vibratePulse(60); }
	}
}

function isCarOnBridge(car) {
    const t = TRACKS[currentTrack];
    if (!t.name.includes("Suzuka")) return false;
    // 第二次經過交叉點：WP 51 到 56
    return (car.waypointIndex >= 51 && car.waypointIndex <= 56);
}

function isCarInTunnel(car) {
    const t = TRACKS[currentTrack];
    if (!t.name.includes("Suzuka")) return false;
    
    // 橋的物理中心點
    const bridgeX = 2886 * SCALE; 
    const bridgeY = 4070 * SCALE;
    
    // 計算車子距離橋中心的直線距離
    const distToBridgeCenter = Math.hypot(car.x - bridgeX, car.y - bridgeY);
    
    // 只有在路段 32-36 之間（地底層），且物理距離中心小於 450 單位時才變暗
    // 450 這個數字你可以根據橋的寬度微調，數字愈小隧道愈短
    return (car.waypointIndex >= 32 && car.waypointIndex <= 36) && (distToBridgeCenter < 450);
}

function followWaypoints(car) {
  if (!car.isAI) return;
  if (car.waypointIndex == null) car.waypointIndex = 0;
  const wp = TRACKS[currentTrack].waypoints;
  if (!wp || !wp.length) return;

  // --- 1. 目標導航計算 ---
  const baseTarget = wp[car.waypointIndex];
  let tx = baseTarget.x * SCALE, ty = baseTarget.y * SCALE;
  const nextIndex = (car.waypointIndex + 1) % wp.length;
  const nx = wp[nextIndex].x * SCALE, ny = wp[nextIndex].y * SCALE;
  const segDX = nx - tx, segDY = ny - ty;
  const segLen = Math.hypot(segDX, segDY) || 1;
  const dirX = segDX / segLen, dirY = segDY / segLen;
  const nX = -dirY, nY = dirX;

  // --- 2. 強化防疊車與避讓 ---
  let sideRepulsion = 0;
  let frontCar = null;
  let minDist = Infinity;
  const candidates = [...allCars, player].filter(c => c !== car);
  
  candidates.forEach(other => {
    const dx = other.x - car.x, dy = other.y - car.y;
    const dist = Math.hypot(dx, dy);
    const relForward = dx * dirX + dy * dirY;
    const relLateral = dx * nX + dy * nY;

    if (relForward > 0 && relForward < 600 && Math.abs(relLateral) < 140) {
      if (dist < minDist) { minDist = dist; frontCar = other; }
    }
    // 側向強力相斥：解決疊車
    if (dist < 180) {
      const force = (1000 / (dist + 20)); // 增強排斥力
      sideRepulsion -= Math.sign(relLateral || (Math.random()-0.5)) * force;
    }
  });

  if (car.overtakeTimer > 0) car.overtakeTimer--;
  const inOvertake = car.overtakeTimer > 0 && car.overtakeSide !== 0;
  if (!inOvertake && frontCar && minDist < 400) {
    car.overtakeTimer = 100;
    car.overtakeSide = ((frontCar.x - car.x) * nX + (frontCar.y - car.y) * nY) > 0 ? -1 : 1;
  }

  let targetOffset = (car.laneOffset || 0) + sideRepulsion;
  if (inOvertake) targetOffset += car.overtakeSide * 500;
  targetOffset = Math.max(-1200, Math.min(1200, targetOffset));

  if (car.currentOffset == null) car.currentOffset = targetOffset;
  car.currentOffset += (targetOffset - car.currentOffset) * 0.15;

  const targetX = tx + nX * car.currentOffset, targetY = ty + nY * car.currentOffset;
  const finalDX = targetX - car.x, finalDY = targetY - car.y;
	if (Math.hypot(finalDX, finalDY) < 500) {
		const oldIndex = car.waypointIndex;
		const newIndex = (car.waypointIndex + 1) % wp.length;

		// AI 導航用（排名唔再用 waypoint index，見 updateCarRaceProgress）
		car.waypointIndex = newIndex;
  }

  // --- 3. 核心：極致科學加速模型 (起步猛、後段極慢) ---
  const targetAngle = Math.atan2(finalDY, finalDX);
  const steeringAngle = Math.atan2(Math.sin(targetAngle - car.angle), Math.cos(targetAngle - car.angle)) * 0.35;

  const speedFactor = car.speedFactor || 1.0;
  let maxSpeed = inOvertake ? (26.7 * speedFactor + 1.2) : (26.7 * speedFactor);
  
  // ★ 新增：AI Boost 時稍為提高最高速
  if (car.isBoosting) {
    maxSpeed *= 1.25;  // 例如 +25%，可以自己再 tune
  }
  
  car.maxSpeedLimit = maxSpeed;

  const currentSpeed = Math.abs(car.forwardSpeed || 0);
  const sRatio = Math.min(1.0, currentSpeed / maxSpeed);

  /**
   * 雙段式動力：
   * 1. 基礎倍率 baseAccel 設低 (0.4)，防止瞬間噴射。
   * 2. 使用反向 S 曲線：1.0 - Math.pow(sRatio, 0.4)。
   * 次方數越小（如 0.4），動力衰減就越早、越快發生。
   */
  const baseAccel = 0.29; 
  const powerCurve = Math.pow(1.0 - sRatio, 0.8); // 這會讓動力在 10km/h 後就開始大幅感應到阻力
  
  let acceleration = car.spec.acceleration * baseAccel * SPEED_UNIT_SCALE * powerCurve;

  // 彎道掉速補償
  if (Math.abs(steeringAngle) > 0.01) acceleration *= 0.25;
  if (currentSpeed >= maxSpeed) acceleration = 0;

  car.lastAISteering = steeringAngle;
  updateCarPhysics(car, acceleration, steeringAngle);

  // Aero 判定
  car.isAeroMode = (currentSpeed > maxSpeed * 0.9) && (Math.abs(steeringAngle) < 0.05);
  switchCarImage(car, false);
  if (car.isAeroMode) emitAeroAirflow(car);
}


// ============================================================
// AI Boost 時機 + Pit 策略
// ============================================================
function aiAvgTireHealth(car) {
  if (!car.tireHealth || !car.tireHealth.length) return 100;
  return car.tireHealth.reduce((a, b) => a + b, 0) / car.tireHealth.length;
}

function aiAngleDiff(a, b) {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

// 向前望：計去到下一個急彎之前有幾長直路（scaled units）
function aiLookahead(car) {
  const wp = TRACKS[currentTrack].waypoints;
  const n = wp.length;
  const idx = ((car.waypointIndex % n) + n) % n;
  let distToWaypoint = Math.hypot(wp[idx].x * SCALE - car.x, wp[idx].y * SCALE - car.y);
  let straightDist = distToWaypoint;
  let sharpDist = Infinity;
  for (let k = 0; k < 8; k++) {
    const a = wp[(idx + k) % n], b = wp[(idx + k + 1) % n], c = wp[(idx + k + 2) % n];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y) * SCALE;
    const turn = Math.abs(aiAngleDiff(Math.atan2(c.y - b.y, c.x - b.x), Math.atan2(b.y - a.y, b.x - a.x)));
    if (turn > AI_BOOST_SHARP_TURN) { sharpDist = straightDist + segLen; break; }
    straightDist += segLen;
    if (straightDist > 16000) break;
  }
  if (sharpDist === Infinity) sharpDist = straightDist;
  return { straightDist, sharpDist };
}

// 前車距離（沿車頭方向）同橫向偏移
function aiFrontGap(car) {
  const dirX = Math.cos(car.angle), dirY = Math.sin(car.angle);
  const nX = -dirY, nY = dirX;
  let gap = Infinity, lateral = 0;
  const candidates = player ? [...allCars, player] : allCars;
  candidates.forEach(other => {
    if (other === car || other.inPit || (other.pitCondition && other.pitCondition !== 'out')) return;
    const dx = other.x - car.x, dy = other.y - car.y;
    const relForward = dx * dirX + dy * dirY;
    const relLateral = dx * nX + dy * nY;
    if (relForward > 0 && relForward < gap && Math.abs(relLateral) < 260) {
      gap = relForward; lateral = relLateral;
    }
  });
  return { gap, lateral };
}

// 每架 AI 開賽時抽性格同 pit 策略，令全場唔會同一時間做同一件事
function initAIStrategy(car, gridIndex) {
  const spec = car.spec || {};
  car.aiBoostAggression = Math.max(0.05, Math.min(1,
    0.2 + ((spec.acceleration || 4.9) - 4.65) * 0.75 + ((spec.handling || 0.75) - 0.7) * 0.4 + Math.random() * 0.4));
  let targetLap = (gridIndex % 3 === 2) ? 3 : 2;      // 大部分第 2 圈、部分第 3 圈入 pit
  if (Math.random() < 0.25) targetLap = targetLap === 2 ? 3 : 2;
  car.aiPitTargetLap = targetLap;
  car.aiPitThreshold = targetLap === 2 ? 83 + Math.random() * 5 : 78 + Math.random() * 6;
  car.aiPitDelayFrames = Math.floor(Math.random() * 720); // latch 後隨機等 0-12 秒先入，唔好成班同一刻衝入 pit
  car.aiWantsToPit = false;
  car.aiPitStops = 0;
  car.lastPitLap = 0;
  car.lapsSincePit = 0;
  car._pitLapSeen = 0;
  car.aiRaceFrames = 0;
  car.aiBoostDecisionTick = gridIndex * 3;
  car.aiBoostCooldown = Math.floor(480 + Math.random() * 480);
}

function updateAIBoost(car) {
  car.aiRaceFrames = (car.aiRaceFrames || 0) + 1;
  if (car.aiBoostCooldown > 0) car.aiBoostCooldown--;

  const health = aiAvgTireHealth(car);
  const blocked = !car.spec || car.spec.hasBoost === false   // 冇 boost 設計嘅車唔准 boost
    || car.pitCondition !== 'out' || car.inPit
    || car.aiRaceFrames < AI_BOOST_START_DELAY
    || health < AI_BOOST_MIN_TIRE_HEALTH
    || (car.aiWantsToPit && health <= (car.aiPitThreshold || 82));

  if (car.isBoosting) {
    const look = aiLookahead(car);
    const front = aiFrontGap(car);
    const tailgating = front.gap < AI_BOOST_TAILGATE_GAP && Math.abs(front.lateral) < 90 && !(car.overtakeTimer > 0);
    const interrupted = blocked
      || Math.abs(car.lastAISteering || 0) > AI_BOOST_END_STEERING
      || (car.offTrackFactor != null && car.offTrackFactor < 1)
      || look.sharpDist < AI_BOOST_END_TURN_DIST
      || tailgating;
    car.aiBoostTimer--;
    if (interrupted || car.aiBoostTimer <= 0) {
      car.isBoosting = false;
      // 自然完結 cooldown 較長（9-18 秒跟性格），被迫收掣就短啲（5-9 秒）
      car.aiBoostCooldown = interrupted
        ? Math.floor((5 + Math.random() * 4) * 60)
        : Math.floor((18 - 9 * car.aiBoostAggression + Math.random() * 3) * 60);
    }
    return;
  }

  if (blocked || car.aiBoostCooldown > 0) return;
  car.aiBoostDecisionTick = (car.aiBoostDecisionTick || 0) + 1;
  if (car.aiBoostDecisionTick % AI_BOOST_DECISION_TICK !== 0) return;

  // 速度比例用 AI 自己巡航極速做基準（舊版用玩家向極速，慢車永遠去唔到門檻）
  const cruiseSpeed = 26.7 * (car.speedFactor || 1);
  const speedRatio = (car.forwardSpeed || 0) / cruiseSpeed;
  const steer = Math.abs(car.lastAISteering || 0);
  const look = aiLookahead(car);
  if (look.straightDist < AI_BOOST_MIN_STRAIGHT) return;   // 前面就嚟入彎，唔開

  const onStraight = steer < AI_BOOST_START_STEERING && speedRatio > 0.72;
  const cornerExit = steer >= AI_BOOST_START_STEERING && steer < 0.055
    && speedRatio > 0.58 && look.straightDist > AI_BOOST_MIN_STRAIGHT * 1.5;
  if (!onStraight && !cornerExit) return;

  const front = aiFrontGap(car);
  const overtaking = car.overtakeTimer > 0;
  if (front.gap < AI_BOOST_TAILGATE_GAP && Math.abs(front.lateral) < 100 && !overtaking) return; // 唔好 boost 撞前車尾

  let chance = 0.18 + 0.45 * car.aiBoostAggression;
  if (front.gap >= AI_BOOST_TAILGATE_GAP && front.gap < 1700) chance += 0.3;  // 追車/超車時機
  if (car.isDrafting) chance += 0.2;                                          // 食緊尾流就順勢開
  if (cornerExit) chance *= 0.8;
  if (Math.random() >= chance) return;

  // Boost 長度跟直路長度：2.5-6 秒，唔再固定 7 秒衝入彎
  const speedPerSec = Math.max(car.forwardSpeed || 0, 10) * MOVE_SCALE * 60;
  let durationSec = Math.max(2.5, Math.min(6, look.straightDist / speedPerSec * 0.85));
  if (overtaking || front.gap < 1700) durationSec = Math.max(durationSec, 3.5);
  car.isBoosting = true;
  car.aiBoostTimer = Math.round(durationSec * 60);
}

// Pit 策略判定 + 入口觸發（latch 住，唔會錯過入口要等下一圈先再諗）
function updateAIPitDecision(car, trackData) {
  if (car.pitCondition !== 'out' || car.inPit) return;
  const health = aiAvgTireHealth(car);
  const displayLap = (car.raceLap || 0) + 1;

  if (car._pitLapSeen !== (car.raceLap || 0)) {
    if (car._pitLapSeen != null) car.lapsSincePit = (car.lapsSincePit || 0) + 1;
    car._pitLapSeen = car.raceLap || 0;
  }

  if (!car.aiWantsToPit) {
    const finalLap = displayLap >= totalLaps;
    const critical = health <= AI_PIT_CRITICAL_HEALTH;
    const planned = displayLap >= (car.aiPitTargetLap || 3) && health <= (car.aiPitThreshold || 82) + 6;
    const worn = displayLap >= (car.aiPitTargetLap || 3) && health <= (car.aiPitThreshold || 82);
    const emergency = displayLap >= 2 && health <= MUST_PIT_THRESHOLD;
    if (critical || (!finalLap && (planned || worn || emergency))) {
      car.aiWantsToPit = true;
      car.aiPitReadyFrame = (car.aiRaceFrames || 0) + (car.aiPitDelayFrames || 0);
    }
  }

  if (car.aiWantsToPit && trackData.pitEntry && car.lastPitLap !== displayLap) {
    const dx = car.x / SCALE - trackData.pitEntry.x;
    const dy = car.y / SCALE - trackData.pitEntry.y;
    const distToEntry = Math.hypot(dx, dy);
    const someoneEntering = allCars.some(o => o !== car && o.pitCondition === 'entering');
    // 有車入緊 pit 就稍等，避免入口塞車；太近入口/胎危急就照入
    const delayDone = (car.aiRaceFrames || 0) >= (car.aiPitReadyFrame || 0) || health <= 65;
    if (delayDone && distToEntry < AI_PIT_ENTRY_RADIUS && !(someoneEntering && distToEntry > 240 && health > 65)) {
      car.pitCondition = 'entering';
      car.pitWaypointIndex = 0;
      car.isBoosting = false;
    }
  }
}

function loadTrack(i)  {
  currentTrack = i;
  // Cached: revisiting a track (championship loop / retry) does not refetch.
  trackImg = getCachedImage(TRACKS[i].bgImage);
  grandstandImg = getCachedImage('track/grandstand.webp');
  setText(hudEls.hud, `TRACK: ${TRACKS[i].name}`);
const t = TRACKS[i];
const waypointsX = t.waypoints.map(w => w.x);
const waypointsY = t.waypoints.map(w => w.y);
const minX = Math.min(...waypointsX) * SCALE;
const maxX = Math.max(...waypointsX) * SCALE;
const minY = Math.min(...waypointsY) * SCALE;
const maxY = Math.max(...waypointsY) * SCALE;
const trackWidth = maxX - minX;
const trackHeight = maxY - minY;

mapScale = Math.min(
(MW - 10) / trackWidth,
(MH - 10) / trackHeight
);
mapOffsetX = (MW / 2) - ((minX + maxX) / 2) * mapScale;
mapOffsetY = (MH / 2) - ((minY + maxY) / 2) * mapScale;
}

function openTrackSelect(m)  {
  mode = m;
  document.getElementById('mainMenu').classList.remove('active');
  document.getElementById('trackSelect').classList.add('active');
  const grid = document.getElementById('trackGrid');
  grid.innerHTML = '';
  TRACKS.forEach((t, i) =>  {
    const d = document.createElement('div');
    d.className = `track-card ${i === currentTrack ? 'selected' : ''}`;
    d.innerHTML = `<img src="${t.thumbImage || t.bgImage}" loading="lazy" decoding="async" alt=""><br>${t.name}`;
    d.onclick = () =>  {
      currentTrack = i;
      grid.querySelectorAll('.track-card').forEach(c => c.classList.remove('selected'));
      d.classList.add('selected');
      // Full-size track image loads on race confirm, not on selection.
    };
  grid.appendChild(d);
});
}

function toPrettyDriverName(key) {
  if (!key) return "-";
  // "kazami" -> "KAZAMI", "kaga" -> "KAGA"
  // 如果你之後想要 "Hayato Kazami" 呢啲，可以喺呢度改 mapping。
  return key.replace(/_/g, " ").toUpperCase();
}

function getTeamKeyFromImage(spec) {
  if (!spec || !spec.image) return null;
  const folder = spec.image.split("/")[0] || "";   // 例如 "1. SUGO"
  const clean  = folder.replace(/^\d+\.\s*/, "").trim(); // "SUGO"
  // 轉做 key：sugo / aoi / union_savior / stormzender / missing_link
  return clean.toLowerCase().replace(/\s+/g, "_");
}

function updateCarSpecPanel(spec) {
  const nameElem      = document.getElementById("specCarName");
  const speedBar      = document.getElementById("specSpeedBar");
  const speedText     = document.getElementById("specSpeedText");
  const controlBar    = document.getElementById("specControlBar");
  const controlText   = document.getElementById("specControlText");
  const aeroText      = document.getElementById("specAeroText");
  const turnText      = document.getElementById("specTurnText");

  const driverAvatar  = document.getElementById("specDriverAvatar");
  const driverNameEl  = document.getElementById("specDriverName");
  
  const teamBadge     = document.getElementById("specTeamBadge");
  const aeroBadge     = document.getElementById("specAeroBadge");
  const boostBadge    = document.getElementById("specBoostBadge");
  const turnBadge     = document.getElementById("specTurnBadge");
  
  const teamLogo = document.getElementById("specTeamLogo");
  const tipsEl = document.getElementById("specTurnTips");

  if (!spec || !nameElem) return;
  const turnType = getCarTurnType(spec);  // "lift" / "mirage" / "special" / "comet" / "none"

  // 車名
  const baseName = (spec.image || "")
    .split("/")
    .pop()
    .replace(".webp", "")
    .replace(/_/g, " ");
  nameElem.textContent = baseName;
  
  // ★ TEAM 名：由 folder 名拆
  let teamName = "-";
  if (spec.image) {
    const folder = spec.image.split("/")[0] || "";
    // e.g. "1. SUGO" -> 去數字同點
    teamName = folder.replace(/^\d+\.\s*/, "").trim(); 
  }  

  // Speed
  const speedScore = calcSpeedScore(spec);
  if (speedBar)  speedBar.style.width = (speedScore * 10) + "%";
  if (speedText) speedText.textContent = `${speedScore}/10`;

  // Control
  const controlScore = calcControlScore(spec);
  if (controlBar)  controlBar.style.width = (controlScore * 10) + "%";
  if (controlText) controlText.textContent = `${controlScore}/10`;

  // Aero
  if (aeroText) {
    aeroText.textContent = spec.hasAero ? "Yes" : "No";
  }

  // Turn
  if (turnText) {
    turnText.textContent = getTurnDisplayName(turnType);
  }

  // ----- Badges -----//
  if (teamBadge) {
    teamBadge.textContent = teamName || "-";
    teamBadge.className = "spec-badge team";  // 重設 class
  }

  if (aeroBadge) {
    aeroBadge.className = "spec-badge"; // reset base
    if (spec.hasAero) {
      aeroBadge.textContent = "AERO MACHINE";
      aeroBadge.classList.add("aero-on");
    } else {
      aeroBadge.textContent = "NON-AERO";
      aeroBadge.classList.add("aero-off");
    }
  }

  if (boostBadge) {
    boostBadge.className = "spec-badge"; // reset base
    if (spec.hasBoost) {
      boostBadge.textContent = "BOOST SYSTEM";
    } else {
      boostBadge.textContent = "NO AERO BOOST";
      boostBadge.classList.add("boost-off");
    }
  }

  if (turnBadge) {
    const turnName = getTurnDisplayName(turnType); // 全名 "Lifting Turn" 等

    turnBadge.className = "spec-badge"; // reset base
    turnBadge.textContent = turnName;

  if (turnType === "special" || turnType === "mirage" || turnType === "comet") {
    turnBadge.classList.add("turn-special");
    }
  }

  // ★ Driver：名 + 頭像
  const driverKey = spec.driver || null;
  if (driverNameEl) {
    driverNameEl.textContent = toPrettyDriverName(driverKey);
  }

  if (driverAvatar) {
    if (driverKey) {
      const url = `driver/${driverKey}.webp`;
      driverAvatar.src = url;

      // 可選：fallback，避免檔案 miss 時出現破圖 icon
      driverAvatar.onerror = () => {
        // 只 reset 一次，避免 onerror 迴圈
        if (!driverAvatar.dataset.fallback) {
          driverAvatar.dataset.fallback = "1";
          driverAvatar.src = "driver/default.webp"; // 你可以放一個通用 silhouette
        }
      };
    } else {
      driverAvatar.src = "driver/default.webp"; // 冇指定 driver 時用預設
    }
  }
  
  // ----- Team Logo (只顯示 1–5 隊) ----- //
  if (teamLogo) {
	if (spec.teamLogo) {
		teamLogo.style.display = "block";
		teamLogo.src = spec.teamLogo;
		teamLogo.onerror = () => {
		  teamLogo.style.display = "none";
		};
	} else {	  
    const teamKey = getTeamKeyFromImage(spec);  // sugo / aoi / union_savior / ...

    // 只對指定幾隊顯示 logo
    const supportedTeams = ["sugo", "aoi", "union_savior", "stormzender", "missing_link"];

    if (teamKey && supportedTeams.includes(teamKey)) {
      const logoPath = `team/${teamKey}.webp`;   // 你如用 .webp 就改做 .webp
      teamLogo.style.display = "block";
      teamLogo.src = logoPath;

    // 簡單 fallback：冇圖就隱藏
      teamLogo.onerror = () => {
        teamLogo.style.display = "none";
      };
    } else {
      teamLogo.style.display = "none";
      }
    }
  }

  // ----- Special Turn Tips ----- //
  if (tipsEl) {
    let tips = "";

    switch (turnType) {
      case "lift":
        tips = "If you want to use <b>Lifting Turn</b>, try high speed then hold <b>DRIFT(DOUBLE TAP ← →)</b> + <b>BOOST(KEY: X)</b> while turning.";
        break;
      case "mirage":
        tips = "For <b>Mirage Turn</b>, <b>DRIFT(DOUBLE TAP ← →)</b> at high speed and press <b>BOOST(KEY: X)</b> in the corner to burst out with afterimages.";
        break;
      case "special":
        tips = "This machine has a <b>Special Turn</b>. Combine <b>DRIFT(DOUBLE TAP ← →)</b> + <b>BOOST(KEY: X)</b> in mid‑corner to trigger it.";
        break;
      case "comet":
        tips = "To use <b>Comet Turn</b>, activate <b>BOOST(KEY: X)</b> while drifting through the corner.";
        break;
      case 'comet_evo':
        tips = 'To use <b>Comet Evolution</b>, drift hard through the corner and press <b>BOOST (KEY X)</b> to unleash a powerful sliding boost with sparks.';
        break;		
      default:
        tips = "";
    }

    if (tips) {
      tipsEl.innerHTML = `<span class="tips-title">TIPS:</span>${tips}`;
      tipsEl.style.display = "block";
    } else {
      tipsEl.style.display = "none";
    }
  }
}

function buildCarList()  {
  const container = document.getElementById('carList');
  container.innerHTML = '';

  const teams = {};

  CARSPECS.forEach((spec, index) =>  {
    const teamNameMatch = spec.image.match(/^([^/]+)\//);
    let teamName = teamNameMatch ? teamNameMatch[1] : 'ERROR_NO_FOLDER';

    teamName = teamName.replace(/[-_]/g, ' ');
    teamName = teamName.split(' ').map(word =>
      word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
    ).join(' ');

    if (!teams[teamName]) {
      teams[teamName] = [];
    }
    teams[teamName].push({ ...spec, index });
  });

  Object.keys(teams).sort().forEach(teamName =>  {
    if (teamName === 'Error No Folder') return;

    const carsInTeam = teams[teamName];

    const header = document.createElement('div');
    header.className = 'team-header';
    header.textContent = teamName + ' Team';
    container.appendChild(header);

    const ul = document.createElement('ul');
    ul.className = 'car-list-container';

    carsInTeam.forEach(car =>  {
      const li = document.createElement('li');
      li.className = `card ${car.index === selectedCar ? 'selected' : ''}`;
      li.setAttribute('data-index', car.index);

      const img = document.createElement('img');
      img.loading = 'lazy';
      img.decoding = 'async';
      img.src = car.image;
      img.alt = car.image;

      const baseName = car.image
        .split('/').pop()
        .replace('.webp', '')
        .replace(/_/g, ' ');

      const carName = document.createElement('p');
      carName.textContent = baseName;

      // ★ 用 class，唔再用 inline style
      carName.className = 'car-name';

      li.appendChild(img);
      li.appendChild(carName);

      li.onclick = () =>  {
        const selectedIndex = parseInt(li.getAttribute('data-index'), 10);
        selectedCar = selectedIndex;

        document.querySelectorAll('#carMenu .card').forEach(item => {
          item.classList.remove('selected');
        });
        li.classList.add('selected');
		
		const spec = CARSPECS[selectedCar];
		updateCarSpecPanel(spec);
      };

      ul.appendChild(li);
    });

    container.appendChild(ul);
  });

  if (typeof selectedCar === 'number' && CARSPECS[selectedCar]) {
    updateCarSpecPanel(CARSPECS[selectedCar]);
  }
}

function getNearestWaypointIndex(car) {
    const wps = TRACKS[currentTrack].waypoints;
    let nearestIndex = 0;
    let nearestDist = Infinity;

    for (let i = 0; i < wps.length; i++) {
        const dx = wps[i].x * SCALE - car.x;
        const dy = wps[i].y * SCALE - car.y;
        const d = Math.hypot(dx, dy);

        if (d < nearestDist) {
            nearestDist = d;
            nearestIndex = i;
        }
    }

    return nearestIndex;
}

function startRace()  {
  raceStartTime = Date.now();
  playerCarImg.onload = null;
  playerAutoDriving = false;
  cyberSystemActive = false;
  cyberSystemTimer = 0;
  wantsToPit = false;
  inPit = false;
  pitTimer = 0;
  tireHealth = [100, 100, 100, 100];
  keys = {};
  touch = {};  
  if (countdownInterval)  {
    clearInterval(countdownInterval);
    countdownInterval = null;
  }

allCars = [];
const t = TRACKS[currentTrack];
const GRID_SPACING = 200;
const ROW_SPACING = 120;
if (mode === 'championship'|| mode === 'single')  {

	lap = 0;
    currentLapStartTime = Date.now(); // 重置計時
    raceFinished = false;
  const a = CARSPECS.map((_, i) => i).filter(i => i !== selectedCar);
  const chosen = [];
  while (chosen.length < 10 && a.length > 0)  {
    chosen.push(a.splice(Math.floor(Math.random() * a.length), 1)[0]);
  }

chosen.forEach((idx, i) =>  {
  const img = getCachedImage(CARSPECS[idx].image);
  const p = t.gridPositions[i];
  allCars.push({
    isAI: true,
    x: (p.x * SCALE),
    y: (p.y * SCALE),
    angle: t.playerStart.angle,
    forwardSpeed: 0,
    sideSpeed: 0,
    speed: 0,
    spec: CARSPECS[idx],
    img: img,
    imageState: 'CIRCUIT',
    imagePath: CARSPECS[idx].image,

    // 導航用
    waypointIndex: 0,
    currentLap: 0,

    // 排名用，唔好同導航共用
    raceWaypointIndex: 0,
    raceLap: 0,
    gridOrder: i + 1,

	overtakeTimer: 0,
    overtakeSide: 0,
    laneOffset: (i % 2 === 0 ? -60 : 60),
    currentOffset: (i % 2 === 0 ? -60 : 60),
    speedFlameTimer: 0,
    speedFactor: 0.95 + Math.random() * 0.12,

    // 新增：AI Boost 狀態
    isBoosting: false,
    aiBoostTimer: 0,                 // 還有幾 frame 結束 boost
    aiBoostCooldown: Math.floor(60 + Math.random() * 240) // 開局先等一陣，唔會一開始就亂放
  });
  initAIStrategy(allCars[allCars.length - 1], i);
});

}

const playerGridPos = (t.gridPositions && t.gridPositions.length)
? t.gridPositions[t.gridPositions.length - 1]
: t.playerStart;
player = {
  x: playerGridPos.x * SCALE,
  y: playerGridPos.y * SCALE,
  angle: (t.playerStart && t.playerStart.angle != null) ? t.playerStart.angle : -Math.PI / 2,
  speed: 0,
  forwardSpeed: 0,
  sideSpeed: 0,
  driftAngle: 0,

  // 導航 / Cyber 用
  waypointIndex: 0,
  currentLap: 0,

  // 排名 / 完圈用
  raceWaypointIndex: 0,
  raceLap: 0,
  gridOrder: allCars.length + 1,

  lastCheckpoint: -1,
  spec: CARSPECS[selectedCar],
  img: playerCarImg,
  raceTime: 0,
  prevY: playerGridPos.y * SCALE
};

player.imageState = 'CIRCUIT';
player.imagePath = player.spec ? player.spec.image : '';
preloadCarImages(player);
allCars.forEach(preloadCarImages);
// Entrant driver portraits (radio / mini-bubble) ready before countdown ends.
getDriverImage(player.spec && player.spec.driver);
allCars.forEach(car => getDriverImage(car.spec && car.spec.driver));
lastRankingUpdate = 0; // force a fresh ranking on the first frame

const wps = TRACKS[currentTrack].waypoints;

// 起步點附近作為 ranking 起點
raceStartWaypointIndex = getNearestWaypointIndex(player);

// 導航 waypoint 可以保持 0，避免影響 AI / Cyber 原本路線
allCars.forEach(car => {
    const nearest = getNearestWaypointIndex(car);
    const next = (nearest + 1) % wps.length;

    car.currentLap = 0;
    car.raceLap = 0;

    // AI 導航同排名起點要同步
    car.waypointIndex = next;
    car.raceWaypointIndex = next;
});

const playerNearest = getNearestWaypointIndex(player);
const playerNext = (playerNearest + 1) % wps.length;

player.currentLap = 0;
player.raceLap = 0;

// 玩家手動控制唔需要用 waypointIndex 導航，但保持一致可避免其他系統讀錯
player.waypointIndex = playerNext;
player.raceWaypointIndex = playerNext;

// 排名進度：以起跑格實際位置初始化（前排只係領先幾十米，唔係近一圈）
allCars.forEach(initCarRaceProgress);
initCarRaceProgress(player);
lastRankingHtml = '';

gameState = 'countdown';
countdownStartTime = Date.now();
lap = 0;
totalLaps = 5;
raceFinished = false;
player.prevY = player.y;
if (!playerAutoDriving && !inPit) {
setText(hudEls.lapHud, `LAP 0/${totalLaps}`);
}
setText(hudEls.lapTimerDisplay, "00:00.00");
const countdownElement = document.getElementById('countdown');
if (countdownElement)  {
  countdownElement.style.display = 'none';
}
const COUNTDOWN_DURATION_MS = 6000;
if (countdownInterval) {
	clearTimeout(countdownInterval);
}

countdownEndsAt = Date.now() + COUNTDOWN_DURATION_MS;
lastCountdownBeep = -1;
countdownInterval = setTimeout(() =>  {
  gameState = 'racing';
  countdownInterval = null;
  sfx.go();
}
, COUNTDOWN_DURATION_MS);
frameAccMs = 0; lastFrameTs = null;
}

function logAICarSpecs() {
  console.group('AI Car Speed Specs');
  allCars.forEach((car, i) => {
    const spec = car.spec;
    console.log(`${i}: ${spec.image.split('/').pop()}`, {
      acceleration: spec.acceleration,
      maxSpeedBase: getCarMaxSpeed(car),
      speedFactor: car.speedFactor,
      laneOffset: car.laneOffset
    });
  });
  console.groupEnd();
}

function emitAeroAirflow(car) {
  if (!car.isAeroMode) return;  // 每個車獨立判斷
  
  const jets = [-1, 1];
  for (let j = 0; j < jets.length; j++) {
    const side = jets[j];
    const rearOffset = CARHEIGHT * 0.45;
    const sideOffset = side * (CARWIDTH * 0.3);
    
    const baseX = car.x + Math.cos(car.angle + Math.PI) * rearOffset +
                  Math.cos(car.angle + Math.PI / 2) * sideOffset;
    const baseY = car.y + Math.sin(car.angle + Math.PI) * rearOffset +
                  Math.sin(car.angle + Math.PI / 2) * sideOffset;

    const speed = 0.3 + Math.random() * 0.4;
    const dirAngle = car.angle + (Math.random() - 0.5) * 0.15;
    
    boostParticles.push({
      type: 'airflow',
      x: baseX, y: baseY,
      vx: Math.cos(dirAngle) * speed,
      vy: Math.sin(dirAngle) * speed,
      angle: dirAngle,
      length: 8 + Math.random() * 5,
      width: 1 + Math.random() * 0.5,
      life: 10 + Math.random() * 12,
      maxLife: 22,
      gravity: 0,
      color: 'rgba(180, 240, 255, 0.8)'
    });
  }
}

function getBaseCarImage(spec) {
    if (!spec || !spec.image) return null;
    return getCachedImage(spec.image);
}

// Kept for compatibility; now delegates to the state-based switcher, which
// is a no-op when a car's mode has not changed.
function updateCarImages() {
  if (player) switchCarImage(player, isBoosting);
  allCars.forEach(car => switchCarImage(car, !!car.isBoosting));
}

function emitMoveDustForCar(car) {
    const REAR_OFFSET = CARHEIGHT / 2;
    const rearX = car.x + Math.cos(car.angle + Math.PI) * REAR_OFFSET;
    const rearY = car.y + Math.sin(car.angle + Math.PI) * REAR_OFFSET;

    // 每一幀只噴 1-2 粒，避免粒子過多導致卡頓
    for (let i = 0; i < 1; i++) {
        dustParticles.push({
            x: rearX + (Math.random() - 0.5) * 18,
            y: rearY + (Math.random() - 0.5) * 18,
            // 灰塵向車後方飄散
            vx: -Math.cos(car.angle) * (0.4 + Math.random() * 0.6),
            vy: -Math.sin(car.angle) * (0.4 + Math.random() * 0.6),
            life: 20,
            maxLife: 20,
            // 使用淺灰色，模擬賽道微塵
            color: 'rgba(180, 180, 180, 0.3)'
        });
    }
}

function drawTrackFromWaypoints(ctx, track, scale = 1, offsetX = 0, offsetY = 0)  {
  const wps = track.waypoints;
  if (!wps || !wps.length) return;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(wps[0].x * scale + offsetX, wps[0].y * scale + offsetY);
  for (let i = 1;
  i < wps.length;
  i++)  {
    ctx.lineTo(wps[i].x * scale + offsetX, wps[i].y * scale + offsetY);
  }
ctx.lineTo(wps[0].x * scale + offsetX, wps[0].y * scale + offsetY);
const roadWidth = 250;
const edgeWidth = 10;
ctx.lineJoin = 'round';
ctx.lineCap = 'round';
ctx.strokeStyle = '#FFF';
ctx.lineWidth = roadWidth;
ctx.stroke();
ctx.strokeStyle = '#bbbbbb';
ctx.lineWidth = roadWidth - edgeWidth * 2;
ctx.stroke();
ctx.restore();
}

function drawStartGrid(ctx, track, scale)  {
  const grid = track.gridPositions;
  if (!grid || !grid.length) return;
  ctx.save();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 3;
  ctx.setLineDash([10, 5]);
  grid.forEach((pos, i) =>  {
    const x = (pos.x * scale);
    const y = (pos.y * scale);
    ctx.beginPath();
    ctx.moveTo(x - 50, y);
    ctx.lineTo(x + 50, y);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = '20px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(i + 1, x, y - 10);
  });
ctx.restore();
}

// 只檢查 _ABoost.webp（Aero Mode）
function getAeroImagePath(originalPath) {
  if (!originalPath || originalPath === 'null') return null;
  const path = originalPath.replace(/\.webp$/i, '') + '_ABoost.webp';
  const cached = imageCache.get(path);
  return (cached && cached.complete && cached.naturalWidth > 0) ? path : null;
}

// 只檢查 _Boost.webp（純 Boost）
function getBoostImagePath(originalPath) {
  if (!originalPath || originalPath === 'null') return null;
  const path = originalPath.replace(/\.webp$/i, '') + '_Boost.webp';
  const cached = imageCache.get(path);
  return (cached && cached.complete && cached.naturalWidth > 0) ? path : null;
}

// 3. Aero/Circuit Mode 判斷
// Mode 切換通知函數
function showModeChange(newMode) {
  if (currentMode !== newMode) {
    currentMode = newMode;
    modeNotifyText = `Mode change: ${newMode} Mode`;
    modeNotifyTimer = 120; // 顯示 2 秒 (120 幀)
  }
}

// 完善版 Aero/Circuit 判斷
// 移除全域 aeroModeActive，改用每個車的屬性
function updateAeroMode(car, isPlayer) {
    if (!car || !car.spec) return;
    if (car.spec.hasAero === false) {
        car.isAeroMode = false;
        if (isPlayer) currentMode = 'CIRCUIT';
        return;
    }

    const currentSpeed = car.forwardSpeed || 0;
    const maxS = car.maxSpeedLimit || 26.7;
    
    // 緩衝邏輯：進入 AERO 需要 90% 速度，離開只需 85%，防止抖動
    const enterThreshold = maxS * 0.90;
    const exitThreshold = maxS * 0.85;
    
    let isTurning = isPlayer ? (keys['ArrowLeft'] || keys['ArrowRight']) : (Math.abs(car.lastAISteering) > 0.15);

    const prevAero = car.isAeroMode;
    
    if (!prevAero) {
        // 嘗試進入 AERO
        car.isAeroMode = (currentSpeed > enterThreshold) && !isTurning && (!isPlayer || !isDriftMode);
    } else {
        // 嘗試維持 AERO (條件較寬鬆)
        car.isAeroMode = (currentSpeed > exitThreshold) && !isTurning && (!isPlayer || !isDriftMode);
    }

    if (isPlayer && car.isAeroMode !== prevAero) {
        currentMode = car.isAeroMode ? 'AERO' : 'CIRCUIT';
    }
}

// 4. 動態切換車輛圖片
function switchCarImage(car, isCurrentlyBoosting = false) {
    if (!car || !car.spec || !car.spec.image) return;

    const spec = car.spec;
    const isSpecialCar = spec.image.toUpperCase().includes("OGRE");

    let targetSuffix = ".webp";
    let currentModeName = "CIRCUIT";

    if (isCurrentlyBoosting && spec.hasBoost) {
        targetSuffix = (isSpecialCar || !spec.hasAero) ? "_Boost.webp" : "_ABoost.webp";
        currentModeName = "BOOST";
    }
    else if (car.isAeroMode && spec.hasAero) {
        targetSuffix = "_ABoost.webp";
        currentModeName = "AERO";
    }

    if (car === player) {
        if (gameState === 'racing' && lastPlayerMode !== "" && lastPlayerMode !== currentModeName) {
            if (player.speed > 10) {
                player.transformShake = 12;
            }
        }
        lastPlayerMode = currentModeName;
    }

    const targetSrc = carVariantPath(spec, targetSuffix);
    // State check first: this is the hot path (every car, every frame).
    if (car.imagePath === targetSrc && car.img) return;
    car.imageState = currentModeName;
    car.imagePath = targetSrc;
    car.img = getCachedImage(targetSrc);
}

function emitBoostForCar(car, isPlayer)  {
  if (isPlayer) {
    // Boost 時也用 switchCarImage 邏輯，保持一致
    switchCarImage(car, true);
  } 
  const jets = [-1, 1];
  for (let j = 0;
  j < jets.length;
  j++)  {
    const side = jets[j];
    const baseAngle = car.angle + Math.PI;
    const angle = baseAngle + (Math.random() - 0.5) * 0.18;
    const speed = 5.5 + Math.random() * 4.5;
    const life = 4 + Math.random() * 6;
    const backOffset = 58 + Math.random() * 10;
    const sideOffset = side * (CARWIDTH * 0.22);
    const length = 2 + Math.random() * 9;
    const width = 8 + Math.random() * 3;
    boostParticles.push( {
      type: 'flame',
      x: car.x - Math.cos(car.angle) * backOffset + Math.cos(car.angle + Math.PI / 2) * sideOffset,
      y: car.y - Math.sin(car.angle) * backOffset + Math.sin(car.angle + Math.PI / 2) * sideOffset,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      angle: baseAngle,
      length,
      width,
      life,
      maxLife: life,
      gravity: 0,
      color: 'rgba(0, 180, 255, 0.85)'
    });
}
}

function emitDustForCar(car, isPlayer, carMaxSpeed)  {
  const TIRE_MARK_THRESHOLD = 1.0;
  let DRIFT_SPEED_THRESHOLD;
  if (isPlayer)  {
    DRIFT_SPEED_THRESHOLD = carMaxSpeed * 0.6;
  }
else  {
  DRIFT_SPEED_THRESHOLD = carMaxSpeed * 0.4;
}
const isDrifting = car.speed > DRIFT_SPEED_THRESHOLD && Math.abs(car.sideSpeed) > TIRE_MARK_THRESHOLD;
if (!isDrifting) return;
const REAR_OFFSET = CARHEIGHT / 2;
const rearX = car.x + Math.cos(car.angle + Math.PI) * REAR_OFFSET;
const rearY = car.y + Math.sin(car.angle + Math.PI) * REAR_OFFSET;
const sideDirection = car.sideSpeed > 0 ? 1 : -1;
for (let i = 0;
i < 4;
i++)  {
  dustParticles.push( {
    x: rearX + (Math.random() - 0.5) * 20,
    y: rearY + (Math.random() - 0.5) * 20,
    vx: -Math.cos(car.angle) * 1 + Math.cos(car.angle + Math.PI / 2) * sideDirection * (1 + Math.random() * 2),
    vy: -Math.sin(car.angle) * 1 + Math.sin(car.angle + Math.PI / 2) * sideDirection * (1 + Math.random() * 2),
    life: 40, 
    maxLife: 60
  });
}
}

function emitMirageAfterimage(car) {
    const life = 28; // 比原本長少少
    const baseImg = getBaseCarImage(car.spec); // 用「原本」車圖

    boostParticles.push({
        type: 'mirage',
        x: car.x,
        y: car.y,
        // 注意：車實際畫圖時用 angle + Math.PI/2
        angle:  car.angle + Math.PI/2,
        length: CARHEIGHT * 1.8,
        width:  CARWIDTH  * 0.8,
        life: life,
        maxLife: life,
        vx: 0,
        vy: 0,
        gravity: 0,
        img: baseImg
    });
}

// 直線 Comet Turn
function emitCometSparksStraight(car) {
    const REAR_OFFSET = CARHEIGHT * 0.4;
    const baseX = car.x - Math.cos(car.angle) * REAR_OFFSET;
    const baseY = car.y - Math.sin(car.angle) * REAR_OFFSET;

    for (let i = 0; i < 6; i++) {
        const angle = car.angle + Math.PI + (Math.random() - 0.5) * 0.8;
        const speed = 6 + Math.random() * 4;

        boostParticles.push({
            type: 'spark',
            x: baseX,
            y: baseY,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            angle,
            length: 6 + Math.random() * 6,
            width: 2 + Math.random() * 1,
            life: 10 + Math.random() * 10,
            maxLife: 20,
            gravity: 0.2,
            color: 'rgba(255, 220, 120, 0.9)'
        });
    }
}

function emitCometSparksDrift(car) {
    const REAR_OFFSET = CARHEIGHT * 0.4;
    const sideSign = car.sideSpeed >= 0 ? 1 : -1;
    const sideOffset = sideSign * CARWIDTH * 0.4;

    const baseX = car.x - Math.cos(car.angle) * REAR_OFFSET
                    + Math.cos(car.angle + Math.PI / 2) * sideOffset;
    const baseY = car.y - Math.sin(car.angle) * REAR_OFFSET
                    + Math.sin(car.angle + Math.PI / 2) * sideOffset;

    for (let i = 0; i < 8; i++) {
        const angle = car.angle + Math.PI + (Math.random() - 0.5) * 1.0;
        const speed = 5 + Math.random() * 3;

        boostParticles.push({
            type: 'spark',
            x: baseX,
            y: baseY,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            angle,
            length: 5 + Math.random() * 5,
            width: 6,
            life: 12 + Math.random() * 8,
            maxLife: 22,
            gravity: 0.25,
            color: 'rgba(255, 200, 80, 0.95)'
        });
    }
}

// === Lifting Turn：車尾風效（代替沙塵）===
function emitLiftingTurnWind(car) {
    const REAR_OFFSET = CARHEIGHT * 0.5;
    const rearX = car.x + Math.cos(car.angle + Math.PI) * REAR_OFFSET;
    const rearY = car.y + Math.sin(car.angle + Math.PI) * REAR_OFFSET;

    const sideSign = (car.sideSpeed || 0) >= 0 ? 1 : -1;
    const baseAngle = car.angle + Math.PI + sideSign * 0.4;

    for (let i = 0; i < 6; i++) {
        const dirAngle = baseAngle + (Math.random() - 0.5) * 0.3;
        const speed = 3 + Math.random() * 2;
        const life = 14 + Math.random() * 8;

        boostParticles.push({
            type: 'wind',   // 當成另一種 line 粒子
            x: rearX + (Math.random() - 0.5) * 14,
            y: rearY + (Math.random() - 0.5) * 14,
            vx: Math.cos(dirAngle) * speed,
            vy: Math.sin(dirAngle) * speed,
            angle: dirAngle,
            length: 30 + Math.random() * 10,
            width: 6.2,
            life,
            maxLife: life,
            gravity: 0,
            color: 'rgba(210, 240, 255, 0.9)'   // 淺藍白「風」線
        });
    }
}

function updateTireWear(car, deltaTime)  {
  if (!car.tireHealth || car.inPit) return;
  const TIRE_MARK_THRESHOLD = 0.18;
  const MAX_SPEED = (car && typeof car.maxSpeedLimit === 'number') ? car.maxSpeedLimit : 26.0;
  const DRIFT_SPEED_THRESHOLD = MAX_SPEED * 0.18;
  const forwardSpeed = Math.abs(car.forwardSpeed || 0);
  const driftAngle = Math.abs(car.driftAngle || 0);
  const turnRate = car.lastTurnRate;
  const isDrifting = (forwardSpeed > DRIFT_SPEED_THRESHOLD) && 
  (Math.abs(turnRate) > 0.012 || Math.abs(car.sideSpeed) > TIRE_MARK_THRESHOLD || driftAngle > 0.12);
  let totalWear = NORMAL_WEAR_RATE * deltaTime;
  if (isDrifting)  {
    totalWear += NORMAL_WEAR_RATE * DRIFT_WEAR_MULTIPLIER * deltaTime;
  }
  // AI 策略胎耗：令 AI 喺 5 圈賽入面真係需要入 pit（玩家胎耗不變）
  if (car.isAI) {
    totalWear *= AI_TIRE_WEAR_MULTIPLIER;
    if (car.isBoosting) totalWear *= AI_BOOST_TIRE_WEAR_MULTIPLIER;
  }
for (let i = 0;
i < car.tireHealth.length;
i++)  {
  car.tireHealth[i] = Math.max(0, car.tireHealth[i] - totalWear);
}
}
 
function drawTireMonitor(car, ctx) {
    if (!ctx) return;

    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const dpr = window.devicePixelRatio || 1;

    if (!car.tireHealth) {
        car.tireHealth = [100, 100, 100, 100];
    }

    ctx.clearRect(0, 0, w, h);

    // Proportional dimensions
    const carBodyW = w * 0.4;
    const carBodyH = h * 0.7;
    const tireW = w * 0.15;
    const tireH = h * 0.22;

    // 1. Draw "Car Chassis" Placeholder
    ctx.fillStyle = '#444444';
    ctx.fillRect((w - carBodyW) / 2, h * 0.1, carBodyW, carBodyH);

    const health = car.tireHealth;
    const getColor = (h) => {
        if (h > 60) return '#00FF00';
        if (h > 30) return '#FFFF00';
        return '#FF0000';
    };

    // 2. Responsive Tire Positions
    // [FL, FR, RL, RR]
    const positions = [
        { x: w * 0.1, y: h * 0.12 }, // Front Left
        { x: w * 0.75, y: h * 0.12 }, // Front Right
        { x: w * 0.1, y: h * 0.58 }, // Rear Left
        { x: w * 0.75, y: h * 0.58 }  // Rear Right
    ];

    positions.forEach((pos, index) => {
        const tireHealthVal = health[index];
        
        // Draw Tire Background (Green/Yellow/Red)
        ctx.fillStyle = getColor(tireHealthVal);
        ctx.fillRect(pos.x, pos.y, tireW, tireH);

        // Draw Wear Overlay (Black bar growing from top)
        const wearHeight = tireH * (100 - tireHealthVal) / 100;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
        ctx.fillRect(pos.x, pos.y, tireW, wearHeight);

        // Tire Border
        ctx.strokeStyle = 'white';
        ctx.lineWidth = 1 * dpr;
        ctx.strokeRect(pos.x, pos.y, tireW, tireH);
    });

    // 3. Dynamic Text Size
    const avg = health.reduce((a, b) => a + b, 0) / 4;
    const fontSize = Math.max(10, Math.floor(h * 0.12));
    ctx.font = `bold ${fontSize}px Rajdhani, Arial`;
    ctx.fillStyle = getColor(avg);
    ctx.textAlign = 'center';
    ctx.fillText(`TIRE: ${Math.round(avg)}%`, w / 2, h * 0.95);
}

//在賽車旁邊畫一個小小的頭像氣泡
function drawCarMiniBubble(ctx, car) {
    if (!car.bubbleActive || car.bubbleActive <= 0) return;

    const driverKey = car.spec.driver || "default";
    const driver = DRIVER_DATA[driverKey] || DRIVER_DATA["default"];
    
    // 設定氣泡相對於車子的位置 (車子右上方)
    const bx = car.x + 60; 
    const by = car.y - 80;
    const radius = 35; // 頭像大小

    ctx.save();
    // 1. 畫氣泡的對話尖角
    ctx.beginPath();
    ctx.moveTo(bx - 10, by + radius - 5);
    ctx.lineTo(car.x + 20, car.y - 20); // 指向賽車
    ctx.lineTo(bx + 10, by + radius - 5);
    ctx.fillStyle = "#00ffff";
    ctx.fill();

    // 2. 畫圓形外框 (發光效果)
    ctx.beginPath();
    ctx.arc(bx, by, radius + 3, 0, Math.PI * 2);
    ctx.fillStyle = "#00ffff";
    ctx.shadowBlur = 10;
    ctx.shadowColor = "#00ffff";
    ctx.fill();

    // 3. 裁切圓形並放入頭像
    ctx.save();
    ctx.beginPath();
    ctx.arc(bx, by, radius, 0, Math.PI * 2);
    ctx.clip();
    
    const img = getDriverImage(driverKey);
    if (img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, bx - radius, by - radius, radius * 2, radius * 2);
    } else {
        ctx.fillStyle = "#222";
        ctx.fill();
    }
    ctx.restore();
    
    ctx.restore();
}

function emitCollisionSparks(x, y) {
    for (let i = 0; i < 12; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 2 + Math.random() * 5;
        boostParticles.push({
            type: 'spark',
            x: x,
            y: y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            angle: angle,
            length: 5 + Math.random() * 8,
            width: 2,
            life: 15 + Math.random() * 10,
            maxLife: 25,
            gravity: 0.2, // 火花會下墜
            color: '#fff' // 白色偏黃火花
        });
    }
}

function formatMsToTime(ms) {
    if (ms <= 0) return "00:00.00";
    let minutes = Math.floor(ms / 60000);
    let seconds = Math.floor((ms % 60000) / 1000);
    let centiseconds = Math.floor((ms % 1000) / 10);
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}.${centiseconds.toString().padStart(2, '0')}`;
}

// ===== 排名進度系統（弧長 / arc length）=====
// 舊算法用「第幾個 waypoint」計進度：每段路不論長短都當一樣咁多，
// 而且 AI / 玩家分別喺距離目標 500 / 1200 時就跳去下一段，進度會
// 一格格咁跳；起步時排喺玩家前面嘅車，prevIndex 啱啱喺起點 index
// 之前，會被當成行咗差唔多一圈；AI 圈數又同玩家差一圈。
// 新算法：預先計好賽道中心線每段嘅累積弧長，每架車將位置投影到
// 上一段附近嘅路段，得到連續嘅 s，再將每幀 s 嘅變化（unwrap 後）
// 累加做 totalProgress。排名、POS、Top 5、最終名次全部用呢個數。
const trackProgressCache = new Map();

function getTrackProgressData(trackIndex) {
    const idx = (trackIndex == null) ? currentTrack : trackIndex;
    if (trackProgressCache.has(idx)) return trackProgressCache.get(idx);
    const t = TRACKS[idx];
    const wps = t.waypoints;
    const n = wps.length;
    const pts = wps.map(w => ({ x: w.x * SCALE, y: w.y * SCALE }));
    const segLen = new Array(n);
    const cum = new Array(n); // cum[i] = 由 waypoint 0 沿線行到 waypoint i 嘅弧長
    let total = 0;
    for (let i = 0; i < n; i++) {
        const a = pts[i], b = pts[(i + 1) % n];
        cum[i] = total;
        segLen[i] = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        total += segLen[i];
    }
    const data = { pts, segLen, cum, total, n, startS: 0, startSeg: 0 };
    // 起點線喺中心線上嘅弧長位置（全域最近投影）
    if (t.start) {
        const proj = projectOntoTrack(data, t.start.x * SCALE, t.start.y * SCALE, null, 0);
        data.startS = proj.s;
        data.startSeg = proj.seg;
    }
    trackProgressCache.set(idx, data);
    return data;
}

// 將一點投影到中心線。centerSeg == null 時全域搜尋；否則只搜尋
// centerSeg 前後 windowRadius 段，避免賽道摺疊位（兩段路地理上好近、
// 但 index 差好遠）投影去錯嗰段。
function projectOntoTrack(data, px, py, centerSeg, windowRadius) {
    const n = data.n;
    let best = null;
    const consider = (i) => {
        const a = data.pts[i], b = data.pts[(i + 1) % n];
        const abx = b.x - a.x, aby = b.y - a.y;
        const lenSq = abx * abx + aby * aby || 1;
        let tt = ((px - a.x) * abx + (py - a.y) * aby) / lenSq;
        tt = Math.max(0, Math.min(1, tt));
        const qx = a.x + abx * tt, qy = a.y + aby * tt;
        const distSq = (px - qx) * (px - qx) + (py - qy) * (py - qy);
        if (!best || distSq < best.distSq) {
            best = { seg: i, s: data.cum[i] + tt * data.segLen[i], distSq, dist: Math.sqrt(distSq) };
        }
    };
    if (centerSeg == null) {
        for (let i = 0; i < n; i++) consider(i);
    } else {
        for (let off = -windowRadius; off <= windowRadius; off++) {
            consider(((centerSeg + off) % n + n) % n);
        }
    }
    return best;
}

function unwrapProgressDelta(delta, total) {
    return ((delta + total / 2) % total + total) % total - total / 2;
}

// 開賽初始化：totalProgress 以起點線為 0，起跑格喺線後面所以係負數，
// 前排車只係比後排領先實際格距，唔會多近一圈。
function initCarRaceProgress(car) {
    if (!car) return;
    const data = getTrackProgressData();
    const proj = projectOntoTrack(data, car.x, car.y, data.startSeg, 8);
    car._progSeg = proj.seg;
    car._progS = proj.s;
    car.totalProgress = unwrapProgressDelta(proj.s - data.startS, data.total);
    car._progInitial = car.totalProgress;
    car.currentLap = 0;
    car.raceLap = 0;
    car.raceWaypointIndex = (proj.seg + 1) % data.n;
}

// 瞬移 / 重置後同步：將 totalProgress 調去重置點喺「同一圈」嘅等值位置，
// 保留已完成圈數，唔會無故加減一圈。
function resyncCarRaceProgress(car, segHint) {
    if (!car) return;
    const data = getTrackProgressData();
    const proj = (segHint != null)
        ? { seg: ((segHint % data.n) + data.n) % data.n, s: data.cum[((segHint % data.n) + data.n) % data.n] }
        : projectOntoTrack(data, car.x, car.y, null, 0);
    const base = unwrapProgressDelta(proj.s - data.startS, data.total);
    if (car.totalProgress == null || car._progInitial == null) {
        car.totalProgress = base;
        car._progInitial = base;
    } else {
        const laps = Math.round((car.totalProgress - base) / data.total);
        car.totalProgress = base + laps * data.total;
    }
    car._progSeg = proj.seg;
    car._progS = proj.s;
    car.raceWaypointIndex = (proj.seg + 1) % data.n;
}

function updateCarRaceProgress(car) {
    if (!car) return;
    if (car.totalProgress == null || car._progSeg == null) {
        initCarRaceProgress(car);
        return;
    }
    const data = getTrackProgressData();
    let proj = projectOntoTrack(data, car.x, car.y, car._progSeg, 6);
    // 離中心線太遠（大捷徑 / 未經重置函數嘅瞬移）：全域搵返最近路段，
    // 但只喺明顯更近時先跳過去，避免摺疊位誤判。Pit lane 同主賽道
    // 平行相距約 400-800，喺呢個門檻之內，投影會沿主直路連續推進，
    // 入 pit 唔會無故跳前或跌後（近似：以主賽道弧長計 pit 進度）。
    if (proj.dist > 1200) {
        const global = projectOntoTrack(data, car.x, car.y, null, 0);
        if (global.dist < proj.dist * 0.5) {
            resyncCarRaceProgress(car, global.seg);
            proj = projectOntoTrack(data, car.x, car.y, car._progSeg, 2);
        }
    }
    const delta = unwrapProgressDelta(proj.s - car._progS, data.total);
    car.totalProgress += delta;
    car._progS = proj.s;
    car._progSeg = proj.seg;
    car.raceWaypointIndex = (proj.seg + 1) % data.n;
    // 已完成圈數：由起跑格位置行滿一圈先算一圈，玩家/AI 一致
    const rel = car.totalProgress - car._progInitial;
    const completed = rel <= 0 ? 0 : Math.floor(rel / data.total);
    car.currentLap = completed;
    car.raceLap = completed;
}

function updateAllRaceProgress() {
    allCars.forEach(updateCarRaceProgress);
    if (player) updateCarRaceProgress(player);
}

function getRaceProgress(car) {
    if (!car) return 0;
    if (car.totalProgress == null) initCarRaceProgress(car);
    // gridOrder 只作完全同位置時嘅 tie-breaker，唔影響實際差距
    return car.totalProgress - (car.gridOrder || 999) * 0.001;
}

function shortCarName(spec) {
    if (!spec || !spec.image) return '';
    return spec.image.split('/').pop().replace(/\.(webp|png)$/i, '').replace(/_/g, ' ');
}

// 統一排名計算法，確保 POS、Top 5 同最終名次一致
function calculateCurrentRankings() {
    const cars = player ? allCars.concat(player) : allCars.slice();
    const nameCounts = {};
    cars.forEach(car => {
        const driverKey = (car.spec && car.spec.driver) || "default";
        const name = (DRIVER_DATA[driverKey] && DRIVER_DATA[driverKey].name) || "RACER";
        nameCounts[name] = (nameCounts[name] || 0) + 1;
    });
    let rankings = cars.map(car => {
        const driverKey = (car.spec && car.spec.driver) || "default";
        let name = (DRIVER_DATA[driverKey] && DRIVER_DATA[driverKey].name) || "RACER";
        // 同一個車手揸幾架車時加車名區分，唔好成版都係同一個名
        if (nameCounts[name] > 1) {
            const carName = shortCarName(car.spec);
            if (carName) name += ` (${carName.length > 16 ? carName.slice(0, 16) : carName})`;
        }
        return {
            name,
            progress: getRaceProgress(car),
            isPlayer: car === player,
            car
        };
    });

    return rankings.sort((a, b) => b.progress - a.progress);
}

// 玩家圈數 / 圈速 / 完賽：用弧長進度判斷，唔再靠 waypoint 距離門檻
function handlePlayerLapProgress() {
    if (!player || player.totalProgress == null) return;
    const completed = player.raceLap || 0;
    if (completed > lap) {
        lap = completed;
        let finishedLapTime = Date.now() - currentLapStartTime;
        if (lap > 1) {
            if (!playerBestLap || finishedLapTime < playerBestLap) {
                playerBestLap = finishedLapTime;
                setText(hudEls.bestLapDisplay, formatMsToTime(playerBestLap));
                requestComm(player.spec.driver, "random");
            }
        }
        currentLapStartTime = Date.now();
        if (lap >= totalLaps) {
            finishRace();
        }
    }
}

// Debug / 測試用 hook（無害，只讀狀態 + 進度函數）
window.__CF_DEBUG__ = {
    getState: () => ({ gameState, mode, currentTrack, lap, totalLaps, player, allCars }),
    getInputState: () => ({
        keys: { ...keys },
        isDriftMode,
        lastTapTime: { ...lastTapTime },
        isBoosting,
        liftingTurnActive,
        mirageTurnActive,
        cometTurnActive,
        boostSources: {
            keyboard: [...boostInput.keyboard],
            button: [...boostInput.buttonTouches],
            swipe: [...boostInput.swipeTouches]
        }
    }),
    getRankings: () => calculateCurrentRankings().map(r => ({
        name: r.name, progress: r.progress, isPlayer: r.isPlayer,
        gridOrder: r.car.gridOrder, raceLap: r.car.raceLap
    })),
    getTrackProgressData,
    projectOntoTrack,
    unwrapProgressDelta,
    initCarRaceProgress,
    updateCarRaceProgress,
    updateAllRaceProgress,
    resyncCarRaceProgress,
    pointAtS: (s) => {
        const data = getTrackProgressData();
        const ss = ((s % data.total) + data.total) % data.total;
        let seg = data.n - 1;
        for (let i = 0; i < data.n; i++) {
            if (ss >= data.cum[i] && ss < data.cum[i] + data.segLen[i]) { seg = i; break; }
        }
        const a = data.pts[seg], b = data.pts[(seg + 1) % data.n];
        const tt = (ss - data.cum[seg]) / data.segLen[seg];
        return { x: a.x + (b.x - a.x) * tt, y: a.y + (b.y - a.y) * tt, seg };
    }
};

function updateRaceRanking(force = false) {
    const now = performance.now();
    if (!force && now - lastRankingUpdate < 125) return; // ~8Hz is plenty
    lastRankingUpdate = now;
    const rankings = calculateCurrentRankings();

    const playerRank = rankings.findIndex(r => r.isPlayer) + 1;
    setText(hudEls.posHud, `POS #${playerRank}/${allCars.length + 1}`);

    const listEl = hudEls.rankingList;
    if (listEl) {
        let html = "";
        for (let i = 0; i < 5; i++) {
            if (!rankings[i]) break;
            const r = rankings[i];
            const color = r.isPlayer ? "#00ffff" : "#ffffff";
            html += `<div style="color:${color}; font-weight:${r.isPlayer ? '700' : '400'};">#${i+1} ${r.name}</div>`;
        }
        if (html !== lastRankingHtml) {
            lastRankingHtml = html;
            listEl.innerHTML = html;
        }
    }
}

function finishRace() {
    if (raceFinished) return;

    raceFinished = true;
    gameState = 'finished';
    sfx.finish();
    updateEngineSound();

    const finalRankings = calculateCurrentRankings();
    const finalPlayerPos = finalRankings.findIndex(r => r.isPlayer) + 1;

    document.getElementById('finishScreen').style.display = 'flex';
    document.getElementById('finalPos').textContent = `FINAL POS #${finalPlayerPos}`;

    const menuBtn = document.getElementById('backToMenuBtn');

    if (mode === 'championship') {
        if (currentTrack < TRACKS.length - 1) {
            document.getElementById('finalPos').textContent = `FINISHED #${finalPlayerPos}! READY FOR NEXT TRACK?`;
            menuBtn.textContent = "NEXT RACE";
            menuBtn.onclick = () => {
                currentTrack++;
                loadTrack(currentTrack);
                document.getElementById('finishScreen').style.display = 'none';
                startRace();
            };
        } else {
            document.getElementById('finalPos').textContent = `SERIES COMPLETE! FINAL POS #${finalPlayerPos}`;
            menuBtn.textContent = "BACK TO MENU";
            menuBtn.onclick = () => location.reload();
        }
    } else if (mode === 'single') {
        document.getElementById('finalPos').textContent = `FINAL POS #${finalPlayerPos}`;
        menuBtn.textContent = "BACK TO MENU";
        menuBtn.onclick = () => location.reload();
    } else {
        document.getElementById('finalPos').textContent = `FREE RUN COMPLETE`;
        menuBtn.textContent = "BACK TO MENU";
        menuBtn.onclick = () => location.reload();
    }
}

function drawTrackBackground(camX, camY, trackData) {
    if (!trackImg || !trackImg.complete || !trackImg.naturalWidth) return;
    const worldW = trackData.originalWidth * SCALE;
    const worldH = trackData.originalHeight * SCALE;
    // Visible world rect: screen is W x H CSS px, centred on (camX,camY),
    // scaled by CAMERA_ZOOM. Add a small margin to avoid edge seams.
    const margin = 4 / CAMERA_ZOOM;
    const halfW = (W / 2) / CAMERA_ZOOM + margin;
    const halfH = (H / 2) / CAMERA_ZOOM + margin;
    const dx = Math.max(0, camX - halfW);
    const dy = Math.max(0, camY - halfH);
    const dx2 = Math.min(worldW, camX + halfW);
    const dy2 = Math.min(worldH, camY + halfH);
    if (dx2 <= dx || dy2 <= dy) return;
    const sx = dx / worldW * trackImg.naturalWidth;
    const sy = dy / worldH * trackImg.naturalHeight;
    const sw = (dx2 - dx) / worldW * trackImg.naturalWidth;
    const sh = (dy2 - dy) / worldH * trackImg.naturalHeight;
    ctx.drawImage(trackImg, sx, sy, sw, sh, dx, dy, dx2 - dx, dy2 - dy);
}

// ===== Fixed-timestep frame pacing (60/120/30Hz speed consistency) =====
// The whole update+render body below is one fixed 1/60s step, exactly as
// the original 60Hz game ran it. loop() accumulates real elapsed time and
// runs as many fixed steps as needed: 120Hz screens step every other rAF,
// 30Hz screens step twice per rAF. Physics/timers are unchanged.
const FIXED_STEP_MS = 1000 / 60;
let lastFrameTs = null;
let frameAccMs = 0;
const RENDER_METHODS = ['arc','beginPath','clearRect','clip','closePath','drawImage',
  'fill','fillRect','fillText','lineTo','moveTo','rect','restore','rotate','save',
  'scale','setLineDash','setTransform','stroke','strokeRect','strokeText','translate'];
function setRenderSuppressed(on) {
    // For catch-up steps (e.g. 2nd step on a 30Hz frame) skip canvas drawing;
    // only the final step of a rAF actually renders.
    [ctx, dashCtx].forEach(c => {
        RENDER_METHODS.forEach(m => {
            if (on) { if (!c['__orig_' + m]) c['__orig_' + m] = c[m]; c[m] = function () {}; }
            else if (c['__orig_' + m]) { c[m] = c['__orig_' + m]; delete c['__orig_' + m]; }
        });
        if (on) {
            c.__orig_measureText = c.measureText;
            c.measureText = function () { return { width: 0 }; };
            c.__orig_createRadialGradient = c.createRadialGradient;
            c.__orig_createLinearGradient = c.createLinearGradient;
            const stub = function () { return { addColorStop: function () {} }; };
            c.createRadialGradient = stub; c.createLinearGradient = stub;
        } else {
            if (c.__orig_measureText) { c.measureText = c.__orig_measureText; delete c.__orig_measureText; }
            if (c.__orig_createRadialGradient) { c.createRadialGradient = c.__orig_createRadialGradient; delete c.__orig_createRadialGradient; }
            if (c.__orig_createLinearGradient) { c.createLinearGradient = c.__orig_createLinearGradient; delete c.__orig_createLinearGradient; }
            // Property assignments during a suppressed step still take effect
            // (save/restore are no-ops), so reset leaked state — globalAlpha,
            // filter, shadow, dash — before the real render step. Without
            // this the whole frame renders translucent/tinted and flashes
            // green/blue whenever a frame needs catch-up steps (30Hz, or
            // dropped frames at 60Hz).
            c.globalAlpha = 1;
            c.globalCompositeOperation = 'source-over';
            c.filter = 'none';
            c.shadowBlur = 0;
            c.shadowColor = 'rgba(0, 0, 0, 0)';
            c.shadowOffsetX = 0;
            c.shadowOffsetY = 0;
            c.setLineDash([]);
            c.lineDashOffset = 0;
        }
    });
}
function loop(ts) {
    requestAnimationFrame(loop);
    if (lastFrameTs == null) { lastFrameTs = ts; return; }
    const elapsed = ts - lastFrameTs;
    lastFrameTs = ts;
    if (isPaused || raceFinished || (gameState !== 'racing' && gameState !== 'countdown')) {
        frameAccMs = 0;
        return;
    }
    // Cap accumulated time at 250ms (15 steps) so returning from a
    // background tab / long stall never causes a spiral of catch-up steps.
    frameAccMs += Math.min(Math.max(elapsed, 0), 250);
    let steps = Math.floor((frameAccMs + 0.001) / FIXED_STEP_MS);
    if (steps <= 0) return;
    if (steps > 15) steps = 15;
    frameAccMs -= steps * FIXED_STEP_MS;
    if (frameAccMs > FIXED_STEP_MS) frameAccMs = 0;
    for (let i = 0; i < steps; i++) {
        const isLast = i === steps - 1;
        if (!isLast) setRenderSuppressed(true);
        try { stepFrame(); } finally { if (!isLast) setRenderSuppressed(false); }
        if (raceFinished || isPaused) break;
    }
    updateEngineSound();
}

function stepFrame() {
    if (isPaused || raceFinished) return;

    // Defensive reset: never let alpha/filter/shadow state from a previous
    // (possibly render-suppressed) step tint the whole frame.
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;

    // 1. 基礎背景
    if (sandPattern) { ctx.fillStyle = sandPattern; ctx.fillRect(0, 0, W, H); } 
    else { ctx.fillStyle = '#C2B280'; ctx.fillRect(0, 0, W, H); }

    if (!player) { return; }
    frameCount++;

    const trackData = TRACKS[currentTrack];
    const deltaTime = 1/60;
	const canUpdateRace = gameState === 'racing' && !raceFinished;

    // === 2. 鏡頭位置計算 (賽前滑動) ===
    let camX = player.x, camY = player.y;
    if (gameState === 'countdown') {
        const elapsed = Date.now() - countdownStartTime;
        const progress = Math.min(1, elapsed / 6000);
        const startCamX = trackData.start.x * SCALE;
        const startCamY = trackData.start.y * SCALE - 1500;
        const ease = 1 - Math.pow(1 - progress, 3);
        camX = startCamX + (player.x - startCamX) * ease;
        camY = startCamY + (player.y - startCamY) * ease;
    }

    // ========================================================
    // === 3. 世界座標繪製開始 (相機內) ===
    // ========================================================
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(CAMERA_ZOOM, CAMERA_ZOOM);
    ctx.translate(-camX, -camY);

    // --- [第 1 層：地圖最底層] ---
    drawTrackBackground(camX, camY, trackData);
    drawCurrentTrackRoad(ctx, camX, camY);
    drawStartGrid(ctx, trackData, SCALE);

    // --- [第 2 層：維修區路面與車庫 (必須在賽車之前畫)] ---
    if (trackData.pitWaypoints && trackData.pitWaypoints.length > 1) {
		const PIT_WAYPOINTS_COUNT = trackData.pitWaypoints ? trackData.pitWaypoints.length : 0;
		const RENDER_PARKING_INDEX = PIT_WAYPOINTS_COUNT >= 3 ? PIT_WAYPOINTS_COUNT - 3 : -1;
        // 畫 Pit 路面
        ctx.beginPath();
        ctx.lineWidth = 40 * SCALE;
        ctx.strokeStyle = "#555555"; 
        ctx.lineJoin = "round";
        ctx.moveTo(trackData.pitWaypoints[0].x * SCALE, trackData.pitWaypoints[0].y * SCALE);
        for(let i=1; i<trackData.pitWaypoints.length; i++) {
            ctx.lineTo(trackData.pitWaypoints[i].x * SCALE, trackData.pitWaypoints[i].y * SCALE);
        }
        ctx.stroke();

        // 畫車庫與 Logo (中層繪製)
        if (RENDER_PARKING_INDEX >= 0) {
            const wp = trackData.pitWaypoints[RENDER_PARKING_INDEX];
            const bx = wp.x * SCALE, by = wp.y * SCALE;
            const boxW = CARWIDTH * 1.5, boxH = CARHEIGHT * 1.2, gap = boxH * 1.1;
            const playerTeam = player.spec.image.toUpperCase();
            let currentTeamKey = "OTHERS";
            if (playerTeam.includes("SUGO")) currentTeamKey = "SUGO";
            else if (playerTeam.includes("AOI")) currentTeamKey = "AOI";
            else if (playerTeam.includes("UNION")) currentTeamKey = "UNION";
            else if (playerTeam.includes("STORMZENDER")) currentTeamKey = "STORMZENDER";
            else if (playerTeam.includes("MISSING")) currentTeamKey = "MISSING";

            for (let i = 0; i < 6; i++) {
                const currentY = by + (i * gap);
                const currentX = bx + 150;
                ctx.fillStyle = (i === 0) ? "rgba(0, 255, 255, 0.1)" : "#222";
                ctx.fillRect(currentX, currentY - boxH/2, boxW, boxH);
                ctx.strokeStyle = (i === 0) ? "#00ffff" : "#555";
                ctx.lineWidth = 4;
                ctx.strokeRect(currentX, currentY - boxH/2, boxW, boxH);
                const logo = (i === 0) ? getTeamLogo(currentTeamKey) : null; 
                if (logo && logo.complete) ctx.drawImage(logo, currentX + (boxW/2 - 40), currentY - 40, 80, 80);
                ctx.fillStyle = (i === 0) ? "#00ffff" : "#aaa";
                ctx.font = "bold 20px Rajdhani";
                ctx.fillText(i === 0 ? "PIT BOX" : "TEAM " + i, currentX + 10, currentY - boxH/2 + 25);
            }
        }
    }

    // --- [第 3 層：裝飾與環境 (看台)] ---
    if (grandstandImg && grandstandImg.complete && grandstandImg.naturalWidth) {
        const startY = trackData.start.y * SCALE - 1000;
        const startX = trackData.start.x * SCALE - 700;
        for(let i = 0; i < 4; i++) ctx.drawImage(grandstandImg, startX, startY + (i * grandstandImg.height * 0.45));
    }

    // --- [第 4 層：地面粒子 (胎痕、沙塵)] ---
    compactInPlace(tireMarks, PARTICLE_CAPS.tireMarks, mark => { mark.life--; return mark.life > 0; });
    tireMarks.forEach(mark => {
        ctx.strokeStyle = `rgba(0, 0, 0, ${mark.life / 60 * 0.8})`;
        ctx.lineWidth = 10; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(mark.x1, mark.y1); ctx.lineTo(mark.x2, mark.y2); ctx.stroke();
    });

    compactInPlace(dustParticles, PARTICLE_CAPS.dust, p => { p.x += p.vx; p.y += p.vy; p.life--; return p.life > 0; });
    dustParticles.forEach(p => {
        const alpha = p.life / p.maxLife;
        ctx.fillStyle = p.color || `rgba(180, 180, 180, ${alpha * 0.6})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, alpha * 7.5, 0, Math.PI * 2); ctx.fill();
    });

    // --- [第 5 層：地面組賽車 (包含在隧道裡的車)] ---
    const allRacingUnits = [...allCars, player]; 
    const groundUnits = allRacingUnits.filter(u => !isCarOnBridge(u));
    const bridgeUnits = allRacingUnits.filter(u => isCarOnBridge(u));

    groundUnits.forEach(car => {
        ctx.save();
        let shakeX = 0, shakeY = 0;
        if (car === player && player.transformShake > 0) {
            shakeX = (Math.random() - 0.5) * 8; shakeY = (Math.random() - 0.5) * 8;
        }
        ctx.translate(car.x + shakeX, car.y + shakeY);
        ctx.rotate(car.angle + Math.PI / 2);
        
        if (car === player && player.isInvincible > 0) {
            if (Math.floor(Date.now() / 100) % 2 === 0) ctx.globalAlpha = 0.3;
        }

        if (isCarInTunnel(car)) {
            ctx.globalAlpha = 0.2; // 進入隧道變暗變透明
            ctx.filter = "brightness(5%)"; 
        }

        if (car.img && car.img.complete) ctx.drawImage(car.img, -CARWIDTH / 2, -CARHEIGHT / 2, CARWIDTH, CARHEIGHT);
        ctx.restore();
        drawCarMiniBubble(ctx, car); 
    });

    // --- [第 6 層：橋樑建築 (遮蓋隧道車)] ---
    if (trackData.name.includes("Suzuka")) {
        const centerX = 2886 * SCALE; 
        const centerY = 4070 * SCALE;
        const bridgeAngle = Math.atan2(3861 - 4151, 2704 - 2955); 
        const bW = 850, bH = 680;
        ctx.save();
        ctx.translate(centerX, centerY);
        ctx.rotate(bridgeAngle);
        ctx.shadowBlur = 30; ctx.shadowColor = "rgba(0,0,0,0.8)";
        ctx.shadowOffsetX = 15; ctx.shadowOffsetY = 15;
        ctx.fillStyle = "#2a2a2a";
        ctx.fillRect(-bW/2, -bH/2, bW, bH);
        ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
        ctx.fillStyle = "#444444";
        ctx.fillRect(-bW/2, -bH/2, bW, 25);
        ctx.fillRect(-bW/2, bH/2 - 25, bW, 25);
        ctx.restore();
    }

    // --- [第 7 層：橋上組賽車 (蓋在橋樑上方)] ---
    bridgeUnits.forEach(car => {
        ctx.save();
        ctx.translate(car.x, car.y);
        ctx.rotate(car.angle + Math.PI / 2);
        ctx.shadowBlur = 10; ctx.shadowColor = "rgba(0,0,0,0.6)";
        ctx.shadowOffsetX = 5; ctx.shadowOffsetY = 5;
        if (car.img && car.img.complete) ctx.drawImage(car.img, -CARWIDTH / 2, -CARHEIGHT / 2, CARWIDTH, CARHEIGHT);
        ctx.restore();
        drawCarMiniBubble(ctx, car);
    });

    // --- [第 8 層：特效 (Boost 火焰、Slipstream、掃描框)] ---
    // 更新 Boost 粒子 (放在最上層)
    compactInPlace(boostParticles, PARTICLE_CAPS.boost, p => { p.x += p.vx; p.y += p.vy; p.life--; return p.life > 0; });
    boostParticles.forEach(p => {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.angle);
        if (p.type === 'mirage') { ctx.globalAlpha = p.life / p.maxLife * 0.5; if (p.img) ctx.drawImage(p.img, -60, -75, 120, 150); }
        else { ctx.strokeStyle = p.color; ctx.lineWidth = p.width; ctx.globalAlpha = p.life / p.maxLife; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-p.length, 0); ctx.stroke(); }
        ctx.restore();
    });

    // Slipstream 特效與瞄準框
    if (player.isDrafting) {
        ctx.save();
        
        // 1. 畫出極淡的氣流線 (背景絲)
        ctx.strokeStyle = "rgba(0, 255, 255, 0.08)"; 
        ctx.lineWidth = 1;
        ctx.setLineDash([40, 40]);
        ctx.lineDashOffset = -Date.now() / 3; 
        const sideOffsets = [-45, -25, 25, 45];
        for (let offset of sideOffsets) {
            ctx.beginPath();
            const startX = player.x + Math.cos(player.angle + Math.PI/2) * offset;
            const startY = player.y + Math.sin(player.angle + Math.PI/2) * offset;
            ctx.moveTo(startX, startY);
            ctx.lineTo(startX + Math.cos(player.angle) * 350, startY + Math.sin(player.angle) * 350);
            ctx.stroke();
        }

        // 2. 找回科技感鎖定框 (Targeting Box)
        allCars.forEach(car => {
            const dx = car.x - player.x;
            const dy = car.y - player.y;
            const dist = Math.hypot(dx, dy);
            
            // 判定這架車是否為目前玩家正在補吸的對象
            if (dist < 1100 && dist > 100) {
                const angleToOther = Math.atan2(dy, dx);
                const angleDiff = Math.abs(Math.atan2(Math.sin(angleToOther - player.angle), Math.cos(angleToOther - player.angle)));
                
                if (angleDiff < 0.3) {
					
					    player.isDrafting = true;
						player.forwardSpeed += 0.08;
						
						// 如果進入補吸狀態，且氣泡沒在顯示，有機率彈出頭像
						if (!player.bubbleActive && Math.random() < 0.01) {
							player.bubbleActive = 90; // 彈出頭像 1.5 秒
						}
					
                    // --- 繪製瞄準框 ---
                    ctx.save();
                    ctx.setLineDash([]); // 鎖定框用實線
                    ctx.strokeStyle = "#00ffff";
                    ctx.lineWidth = 2;
                    ctx.translate(car.x, car.y);
                    
                    const s = 90; // 框的大小
                    const len = 20; // L 型的長度
                    
                    // 畫四個角落的科技感 L 型
                    for(let r = 0; r < 4; r++) {
                        ctx.beginPath();
                        ctx.moveTo(s/2 - len, s/2);
                        ctx.lineTo(s/2, s/2);
                        ctx.lineTo(s/2, s/2 - len);
                        ctx.stroke();
                        ctx.rotate(Math.PI / 2);
                    }
                    
                    // 顯示掃描文字
                    ctx.fillStyle = "#00ffff";
                    ctx.font = "bold 12px Rajdhani";
                    ctx.shadowBlur = 5;
                    ctx.shadowColor = "#00ffff";
                    ctx.fillText(`LOCK: ${Math.round(dist/10)}m`, s/2 + 10, -s/2);
                    
                    ctx.restore();
                }
            }
        });
		
		ctx.restore();}
	
	ctx.restore(); 
    // ========================================================
    // === 3. 世界座標繪製結束 (ctx.restore 完畢) ===
    // ========================================================

// --- 1. UI 顯示狀態全時監控 (放在 loop 裡面，ctx.restore() 之後) ---
// --- 找到 loop() 內處理 rightUI.style.display 的位置並替換 ---
const rightUI = hudEls.rightUI;
const mobileControls = hudEls.mobileControls;
const rankingHUD = hudEls.rankingHUD;
const lapTimerHUD = hudEls.lapTimerHUD;
const isTouchDevice = window.matchMedia("(pointer: coarse)").matches;
const quitBtn = hudEls.quitBtn;

// 只在「倒數中」或「比賽中」才准許顯示戰鬥 HUD
if (gameState === 'racing' || gameState === 'countdown') {
    setDisplay(rightUI, 'flex');
    setDisplay(rankingHUD, 'block');
    setDisplay(lapTimerHUD, 'block');
    if (isTouchDevice) setDisplay(mobileControls, 'flex');
    setDisplay(quitBtn, 'block');
    const pmb = document.getElementById('pauseMuteBar');
    if (pmb && pmb.style.display !== 'flex') pmb.style.display = 'flex';
} else {
    // 標題、選單、完賽畫面、選車畫面：通通隱藏
    setDisplay(rightUI, 'none');
    setDisplay(mobileControls, 'none');
    setDisplay(quitBtn, 'none');
    const pmb2 = document.getElementById('pauseMuteBar');
    if (pmb2 && pmb2.style.display !== 'none') pmb2.style.display = 'none';
    // 額外確保計時器重置
    if (gameState === 'menu' || gameState === 'title') {
        currentLapStartTime = 0;
        setText(hudEls.lapTimerDisplay, "00:00.00");
	}
  }


// 只有不在標題時才畫 AI 頭像和通訊框
if (gameState !== "title") {
    drawSingleAIAvatar(ctx);
    if (activeComm.isActive) {
        activeComm.timer--;
        if (activeComm.timer <= 0) activeComm.isActive = false;
    }
    if (activeComm.cooldown > 0) activeComm.cooldown--;
}
ctx.restore();
// === Camera transform 結束 ===
// --- Lifting Turn 中央大字 ---
  if (liftingTurnBannerTimer > 0) {
    liftingTurnBannerTimer--;

    const t = liftingTurnBannerTimer / LIFTING_TURN_BANNER_DURATION;
    const alpha = Math.min(1, t * 1.5);
    const text = "LIFTING TURN!";

    ctx.save();
    ctx.globalAlpha = alpha;

	const fontSize = Math.max(80, Math.min(W, H) * 0.15);  // ✅ 動態大小
	ctx.font = `bold ${fontSize}px Rajdhani, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.strokeText(text, W / 2, H / 2);

    ctx.fillStyle = 'rgba(0, 255, 255, 0.95)';
    ctx.fillText(text, W / 2, H / 2);

    ctx.restore();
  }

  // --- Mirage Turn 中央大字 ---
  else if (mirageTurnBannerTimer > 0) {
    mirageTurnBannerTimer--;

    const t = mirageTurnBannerTimer / MIRAGE_TURN_BANNER_DURATION;
    const alpha = Math.min(1, t * 1.5);
    const text = "MIRAGE TURN!!";

    ctx.save();
    ctx.globalAlpha = alpha;

	const fontSize = Math.max(80, Math.min(W, H) * 0.15);  // ✅ 動態大小
	ctx.font = `bold ${fontSize}px Rajdhani, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.strokeText(text, W / 2, H / 2);

    ctx.fillStyle = 'rgba(150, 120, 255, 0.98)';
    ctx.fillText(text, W / 2, H / 2);

    ctx.restore();
  }

  // --- Comet Turn 中央大字 ---
  else if (cometTurnBannerTimer > 0) {
    cometTurnBannerTimer--;

    const t = cometTurnBannerTimer / COMET_TURN_BANNER_DURATION;
    const alpha = Math.min(1, t * 1.5);
    const text = "COMET TURN!!";

    ctx.save();
    ctx.globalAlpha = alpha;

	const fontSize = Math.max(80, Math.min(W, H) * 0.15);  // ✅ 動態大小
	ctx.font = `bold ${fontSize}px Rajdhani, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(120, 0, 0, 0.9)';
    ctx.strokeText(text, W / 2, H / 2);

    ctx.fillStyle = 'rgba(255, 60, 60, 0.98)';
    ctx.fillText(text, W / 2, H / 2);

    ctx.restore();
  }

  // --- Comet Evo 中央大字 ---
  else if (cometEvoBannerTimer > 0) {
    cometEvoBannerTimer--;

    const t = cometEvoBannerTimer / COMET_EVO_BANNER_DURATION;
    const alpha = Math.min(1, t * 1.5);
    const text = "COMET EVOLUTION!!";

    ctx.save();
    ctx.globalAlpha = alpha;

	const fontSize = Math.max(80, Math.min(W, H) * 0.15);  // ✅ 動態大小
	ctx.font = `bold ${fontSize}px Rajdhani, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(text, W / 2, H / 2);

    ctx.fillStyle = 'rgba(255, 60, 60, 0.98)';
    ctx.fillText(text, W / 2, H / 2);

    ctx.restore();
  }

  // --- Boost 藍色光暈（螢幕層） ---
  if (isBoosting) {
    let grd = ctx.createRadialGradient(W/2, H/2, W/4, W/2, H/2, W/1.2);
    grd.addColorStop(0, 'transparent');
    grd.addColorStop(1, 'rgba(0, 255, 255, 0.15)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, W, H);
  }

if (gameState === 'racing' && !raceFinished)  {
  const FORWARD_DAMPING_AI = 0.988;
  const deltaTime = 1/60;
  const trackData = TRACKS[currentTrack];
  if (!trackData)  {
    return;
  }

const PIT_WAYPOINTS_COUNT = trackData.pitWaypoints ? trackData.pitWaypoints.length : 0;
const PIT_PARKING_INDEX = PIT_WAYPOINTS_COUNT > 2 ? PIT_WAYPOINTS_COUNT - 2 : -1;
const PIT_EXIT_INDEX = PIT_WAYPOINTS_COUNT > 0 ? PIT_WAYPOINTS_COUNT - 1 : -1;
const PIT_LANE_DIST_SCALED = 50 * SCALE;

allCars.forEach(car => {
  if (car.isPlayer) return;

  const prevAngle = car.angle;
  if (car.tireHealth == null) {
    car.tireHealth = [100, 100, 100, 100];
    car.inPit = false;
    car.pitTimer = 0;
    car.pitCondition = 'out';
    car.lapsSincePit = 0;
    car.pitWaypointIndex = 0;
  }

  updateTireWear(car, deltaTime);

  // --- [氣泡隨機倒數邏輯] ---
  if (!car.bubbleActive) car.bubbleActive = 0;
  if (!car.bubbleTimer) car.bubbleTimer = Math.random() * 500 + 200;

  if (car.bubbleActive > 0) {
      car.bubbleActive--; 
  } else {
      car.bubbleTimer--;
      if (car.bubbleTimer <= 0) {
          car.bubbleActive = 120; 
          car.bubbleTimer = Math.random() * 600 + 500;
      }
  }

  // --- [關鍵修改 1：AI 在 Pit Lane 內提速] ---
  if (car.inPit) {
      if (car.pitTimer < PIT_STOP_DURATION) {
          car.pitTimer += deltaTime;
          car.speed = car.forwardSpeed = car.sideSpeed = 0;
      } else {
          car.tireHealth = [100, 100, 100, 100];
          car.inPit = false;
          car.pitCondition = 'exiting';
          car.pitTimer = 0;
          car.pitWaypointIndex = PIT_PARKING_INDEX + 1;
          // Pit 策略重置：記低今次，安排下一次
          car.aiPitStops = (car.aiPitStops || 0) + 1;
          car.lastPitLap = (car.raceLap || 0) + 1;
          car.lapsSincePit = 0;
          car.aiWantsToPit = false;
          car.aiPitTargetLap = car.lastPitLap + 1; // 下一圈再入：5 圈賽做到兩停
          car.aiPitThreshold = 78 + Math.random() * 6;
          car.aiPitDelayFrames = Math.floor(Math.random() * 720);
      }
  } 
  else if (car.pitCondition === 'entering' || car.pitCondition === 'exiting') {
      const targetWaypoint = trackData.pitWaypoints[car.pitWaypointIndex];
      if (targetWaypoint) {
          const targetX = targetWaypoint.x * SCALE;
          const targetY = targetWaypoint.y * SCALE;
          const distToTarget = Math.hypot(targetX - car.x, targetY - car.y);
          const targetAngle = Math.atan2(targetY - car.y, targetX - car.x);

          let angleDiff = targetAngle - car.angle;
          angleDiff = Math.atan2(Math.sin(angleDiff), Math.cos(angleDiff));
          car.angle += angleDiff * 0.15; // 轉向稍微果斷一點

          // 讓 AI 在維修區加速，而不是慢慢滑
          let pitLimit = PIT_LANE_SPEED_LIMIT; // 跟玩家一樣的速限
          if (car.pitCondition === 'entering' && car.pitWaypointIndex === PIT_PARKING_INDEX) {
              pitLimit = 8.0; // 靠近停車位時才減速
          }

          if (car.forwardSpeed < pitLimit) car.forwardSpeed += 0.5; // 主動推力
          car.forwardSpeed = Math.min(car.forwardSpeed, pitLimit);
          
          car.sideSpeed = 0;
          car.x += Math.cos(car.angle) * car.forwardSpeed * MOVE_SCALE;
          car.y += Math.sin(car.angle) * car.forwardSpeed * MOVE_SCALE;
          car.speed = car.forwardSpeed;

          const arrivalDist = (car.pitWaypointIndex === PIT_PARKING_INDEX) ? 20 * SCALE : 60 * SCALE;
          if (distToTarget < arrivalDist) {
              if (car.pitCondition === 'entering' && car.pitWaypointIndex === PIT_PARKING_INDEX) {
                  car.pitCondition = 'pitting';
                  car.inPit = true;
              } else {
                  car.pitWaypointIndex++;
              }
          }
      } else {
          car.pitCondition = 'out';
          car.aiWantsToPit = false;
          car.forwardSpeed = 12.0; 
          car.pitWaypointIndex = 0;
      }
  }
  else {
    // --- [關鍵修改 2：加入 AI Slipstream 空氣補吸] ---
    car.isDrafting = false;
    const competitors = [...allCars, player];
    competitors.forEach(other => {
        if (other === car || other.inPit) return;
        const dx = other.x - car.x;
        const dy = other.y - car.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 900 && dist > 150) {
            const angleToOther = Math.atan2(dy, dx);
            const angleDiff = Math.abs(Math.atan2(Math.sin(angleToOther - car.angle), Math.cos(angleToOther - car.angle)));
            if (angleDiff < 0.25) {
                car.isDrafting = true;
                car.forwardSpeed += 0.08; // 獲得吸尾流推力
            }
        }
    });

    updateAIPitDecision(car, trackData);
    followWaypoints(car);
  }

  // --- [ 原本的阻尼與草地限制邏輯 ] ---
  car.forwardSpeed *= FORWARD_DAMPING_AI;

  const aiMaxS = getCarMaxSpeed(car);
  // 加入 Boost 提升上限判定
  const boostedLimit = car.isBoosting ? aiMaxS * 1.45 : aiMaxS;
  const currentLimit = (car.offTrackFactor < 1.0) ? aiMaxS * 0.7 : boostedLimit;

  if (car.forwardSpeed > currentLimit) {
      car.forwardSpeed *= 0.95; 
  }

  // --- [ 關鍵修改 3：AI Boost 時增加主動推力 ] ---
  if (car.isBoosting) {
      if (car.forwardSpeed < currentLimit) {
          car.forwardSpeed += 0.45; // 這行解決了 AI Boost 速度慢的問題
      }
  }

  car.speed = Math.hypot(car.forwardSpeed || 0, car.sideSpeed || 0);

  let turnRate = car.angle - prevAngle;
  turnRate = Math.atan2(Math.sin(turnRate), Math.cos(turnRate));
  car.lastTurnRate = turnRate;

  const TIRE_MARK_THRESHOLD = 0.18;
  const AI_MAX_SPEED = (car && typeof car.maxSpeedLimit === 'number') ? car.maxSpeedLimit : 26.0;
  const DRIFT_SPEED_THRESHOLD = AI_MAX_SPEED * 0.18;
  const aiForward = Math.abs(car.forwardSpeed || 0);
  const aiDriftAmt = Math.abs(car.driftAngle || 0);
  const isDrifting = (aiForward > DRIFT_SPEED_THRESHOLD) && (Math.abs(turnRate) > 0.012 || Math.abs(car.sideSpeed) > TIRE_MARK_THRESHOLD || aiDriftAmt > 0.12);

  const rearX = car.x + Math.cos(car.angle + Math.PI) * (CARHEIGHT / 2);
  const rearY = car.y + Math.sin(car.angle + Math.PI) * (CARHEIGHT / 2);
  const perpX = Math.cos(car.angle + Math.PI / 2);
  const perpY = Math.sin(car.angle + Math.PI / 2);
  const lateralOffset = CARWIDTH / 2 * 0.7;
  const currentX_L = rearX + perpX * lateralOffset;
  const currentY_L = rearY + perpY * lateralOffset;
  const currentX_R = rearX - perpX * lateralOffset;
  const currentY_R = rearY - perpY * lateralOffset;
  const lastX_L = car.lastTireMarkPosL ? car.lastTireMarkPosL.x : currentX_L;
  const lastY_L = car.lastTireMarkPosL ? car.lastTireMarkPosL.y : currentY_L;
  const lastX_R = car.lastTireMarkPosR ? car.lastTireMarkPosR.x : currentX_R;
  const lastY_R = car.lastTireMarkPosR ? car.lastTireMarkPosR.y : currentY_R;

  if (isDrifting)  {
    const TIRE_MARK_LIFE = 60;
    tireMarks.push({ x1: lastX_L, y1: lastY_L, x2: currentX_L, y2: currentY_L, life: TIRE_MARK_LIFE });
    tireMarks.push({ x1: lastX_R, y1: lastY_R, x2: currentX_R, y2: currentY_R, life: TIRE_MARK_LIFE });
    emitDustForCar(car, false, AI_MAX_SPEED);
  }

  car.lastTireMarkPosL = { x: currentX_L, y: currentY_L };
  car.lastTireMarkPosR = { x: currentX_R, y: currentY_R };

  // --- [ AI Boost 時機：直路/出彎/超車先開，入彎/貼前車/入 pit 即收 ] ---
  updateAIBoost(car);

  // --- [ 特效繪製 ] ---
  if (car.isBoosting) {
    if (Math.random() < 0.9) emitBoostForCar(car, false);
  } else {
    if (car.forwardSpeed / aiMaxS >= 0.18) emitAeroAirflow(car, false);
  }

  // 廣播系統觸發
  if (!activeComm.isActive && activeComm.cooldown <= 0) {
      const driverName = car.spec.driver || "default";
      if (car.isBoosting && Math.random() < 0.005) requestComm(driverName, "boost");
      else if (car.pitCondition === 'entering' && Math.random() < 0.05) requestComm(driverName, "pit");
  }
});

// ★★★ 新增：AI 互相碰撞檢查（放喺 allCars.forEach 之後） ★★★
for (let i = 0; i < allCars.length; i++) {
    for (let j = i + 1; j < allCars.length; j++) {
        checkCollisions(allCars[i], allCars[j]);
    }
}

const wantsForwardVfx = (keys.ArrowUp || touch.up);
const playerBoostingActive = isBoosting && wantsForwardVfx && boostMeter > 0 && boostCooldown <= 0;
const playerSteeringActive = (keys.ArrowLeft || touch.left || keys.ArrowRight || touch.right);

if (!playerBoostingActive && !playerSteeringActive && wantsForwardVfx)  {
  const playerMaxSpeed = getCarMaxSpeed(player);
  const speedFlameThreshold = playerMaxSpeed - 6.9;
  if (player.speed > speedFlameThreshold)  {
    const speedRatio = (player.speed - speedFlameThreshold) / 2;
    const flameIntensity = Math.min(1, Math.max(0, speedRatio));
    if (Math.random() < flameIntensity * 0.8)  {
      emitAeroAirflow(player, true);
    }   
}}}

compactInPlace(boostParticles, PARTICLE_CAPS.boost, p => {
  p.x += p.vx;
  p.y += p.vy;
  p.life--;
  p.vy += (p.gravity || 0.1);
  return p.life > 0;
});

compactInPlace(tireMarks, PARTICLE_CAPS.tireMarks, mark => {
  mark.life--;
  return mark.life > 0;
});

compactInPlace(dustParticles, PARTICLE_CAPS.dust, p => {
  p.x += p.vx;
  p.y += p.vy;
  p.life--;
  p.vx *= 0.9;
  p.vy *= 0.9;
  return p.life > 0;
});


ctx.save();
ctx.translate(W / 2, H / 2);
ctx.rotate(player.angle + Math.PI / 2);
ctx.restore();

if (gameState === 'countdown')  {
  drawStartLights(ctx, W, H, countdownStartTime);
  return;
}

if (gameState === 'racing' && !raceFinished)  {
  player.raceTime++;
  const deltaTime = 1/60;
  if (!trackData) return;
  player.tireHealth = tireHealth;
  updateTireWear(player, deltaTime);
  tireHealth = player.tireHealth;
  const playerAvgHealth = tireHealth.reduce((a, b) => a + b, 0) / 4;
  const PIT_LANE_DIST_SCALED = 50 * SCALE;
  const PIT_WAYPOINTS_COUNT = trackData.pitWaypoints ? trackData.pitWaypoints.length : 0;
  const PIT_PARKING_INDEX = PIT_WAYPOINTS_COUNT - 3;
  const PIT_EXIT_INDEX = PIT_WAYPOINTS_COUNT - 1;
  if (false && inPit)  {
    player.pitTimer = (player.pitTimer || 0) + deltaTime;
    playerAutoDriving = true;
    player.speed = 0;
    player.forwardSpeed = 0;
    player.sideSpeed = 0;
    setText(hudEls.lapHud, `PIT STOP: ${Math.ceil(PIT_STOP_DURATION - player.pitTimer)}s`);
    if (player.pitTimer >= PIT_STOP_DURATION)  {
      tireHealth = [100, 100, 100, 100];
      inPit = false;
      sfx.pit();
      player.pitTimer = 0;
      playerPitWaypointIndex = PIT_PARKING_INDEX + 1;
      setText(hudEls.lapHud, `PIT LANE - EXITING`);
    }
}
else if (false && playerAutoDriving && trackData.pitWaypoints && trackData.pitWaypoints.length >= 3)  {
  const targetWaypoint_unscaled = trackData.pitWaypoints[playerPitWaypointIndex];
  if (targetWaypoint_unscaled && playerPitWaypointIndex <= PIT_EXIT_INDEX)  {
    const targetX_scaled = targetWaypoint_unscaled.x * SCALE;
    const targetY_scaled = targetWaypoint_unscaled.y * SCALE;
    const targetAngle = Math.atan2(targetY_scaled - player.y, targetX_scaled - player.x);
    let angleDiff = targetAngle - player.angle;
    angleDiff = Math.atan2(Math.sin(angleDiff), Math.cos(angleDiff));
    player.angle += angleDiff * 0.1;
    player.forwardSpeed = Math.min(player.forwardSpeed + 0.5, PIT_LANE_SPEED_LIMIT);
    player.sideSpeed = 0;
    player.x += Math.cos(player.angle) * player.forwardSpeed * MOVE_SCALE;
    player.y += Math.sin(player.angle) * player.forwardSpeed * MOVE_SCALE;
    player.speed = player.forwardSpeed;
    const distToTarget_scaled = Math.hypot(targetX_scaled - player.x, targetY_scaled - player.y);
    if (playerPitWaypointIndex === PIT_PARKING_INDEX)  {
      if (distToTarget_scaled < PIT_PARKING_DIST_SCALED * SCALE)  {
        playerAutoDriving = false;
        inPit = true;
        player.pitTimer = 0;
      }
  }
else if (distToTarget_scaled < PIT_LANE_DIST_SCALED)  {
  playerPitWaypointIndex++;
}
}
else  {
  playerAutoDriving = false;
  inPit = false;
  player.forwardSpeed = Math.min(player.forwardSpeed || 0, 10.0);
  player.sideSpeed = 0;
  if (!playerAutoDriving && !inPit) {
	const displayLap = Math.min(lap + 1, totalLaps);
	setText(hudEls.lapHud, `LAP ${displayLap}/${totalLaps}`);
  }
  playerPitWaypointIndex = 0;
}
}
else if (trackData.pitEntry && !playerAutoDriving)  {
const playerX = player.x;
const playerY = player.y;
const entryX = trackData.pitEntry.x * SCALE; // Scale the entry point to match player.x
const entryY = trackData.pitEntry.y * SCALE;
const dx = playerX - entryX;
const dy = playerY - entryY;
const distToEntry = Math.hypot(dx, dy);
const PIT_ENTRY_TRIGGER_DIST = 150 * SCALE;
const pitHudPrompt = hudEls.pitHudPrompt;
const pitAllowed = gameState === 'racing' && (Date.now() - raceStartTime > 8000);

if (pitAllowed && distToEntry < PIT_ENTRY_TRIGGER_DIST && wantsToPit)  {
    playerAutoDriving = true;
    playerPitWaypointIndex = 0;
    inPit = false;
    keys =  { };
    touch =  { };
	wantsToPit = false;
	setDisplay(pitHudPrompt, 'none');
	setText(hudEls.lapHud, `PIT LANE - ENTERING`);
	}
if (wantsToPit)  {
  if (pitHudPrompt)  {
    setDisplay(pitHudPrompt, 'block');
    setText(pitHudPrompt, "PIT REQUESTED");
    pitHudPrompt.style.backgroundColor = "rgba(0, 120, 255, 0.8)";
    pitHudPrompt.style.borderColor = "#00ffff";
  }
}
else if (distToEntry < PIT_ENTRY_TRIGGER_DIST)  {
  if (pitHudPrompt)  {
    setDisplay(pitHudPrompt, 'block');
    setText(pitHudPrompt, "READY TO PIT (P)");
    pitHudPrompt.style.backgroundColor = "rgba(255, 165, 0, 0.8)";
    pitHudPrompt.style.borderColor = "#ffffff";
  }
}
else  {
  setDisplay(pitHudPrompt, 'none');
}
}

if (!playerAutoDriving)  {
  const FORWARD_DAMPING_PLAYER = 0.9965;
  const STEERING_RATE = 0.038 * player.spec.handling * 0.38;
  const ACCEL_RATE = player.spec.acceleration * 0.00975 * SPEED_UNIT_SCALE;
  const MAX_SPEED = 32;
  let acceleration = 0;
  let steering = 0;
  const wantsForward = (keys.ArrowUp || touch.up);
  if (wantsForward) acceleration = ACCEL_RATE;
  if (keys.ArrowDown || touch.down)  {
    if ((player.forwardSpeed || 0) > 0.2)  {
      player.forwardSpeed *= 0.92;
      acceleration = 0;
    }
  else  {
    acceleration = -0.18;
  }
}


if (keys.ArrowLeft || touch.left) steering = -STEERING_RATE;
if (keys.ArrowRight || touch.right) steering = STEERING_RATE;

const boostingActive = isBoosting && wantsForward && boostMeter > 0 && boostCooldown <= 0;
const maxSpeedNow = boostingActive ? (MAX_SPEED * BOOST_SPEED_MULTIPLIER) : MAX_SPEED;

if (boostingActive)  {
  acceleration *= 1.25;
  boostMeter = Math.max(0, boostMeter - BOOST_DRAIN_RATE);
  if (!activeComm.isActive && Math.random() < 0.01) requestComm(player.spec.driver, "boost");
  if (Math.random() < 0.7) emitBoostForCar(player, true);
  if (boostMeter <= 0) boostCooldown = 60;
}
else  {
  if (boostCooldown <= 0 && boostMeter < 1.0)  {
    boostMeter = Math.min(1.0, boostMeter + BOOST_RECHARGE_RATE);
  }
}

steering = Math.max(-0.4, Math.min(steering, 0.4));
player.forwardSpeed = (player.forwardSpeed || player.speed || 0) + acceleration;
const MAX_REVERSE_SPEED = 3.0;
player.forwardSpeed = Math.max(-MAX_REVERSE_SPEED, Math.min(player.forwardSpeed, maxSpeedNow));

// 一般轉向
const speedForSteer = Math.abs(player.forwardSpeed);
const steerDamp = 1 / (1 + speedForSteer * 0.06);

// 原本：player.angle += steering * steerDamp * player.forwardSpeed / 8;
// 改成：先做普通 steering，再疊加 Lifting Turn 額外旋轉
player.angle += steering * steerDamp * player.forwardSpeed / 8;

// --- Lifting Turn 額外效果 ---
if (liftingTurnActive) {
  liftingTurnTimer += deltaTime;
  const t = Math.min(1, liftingTurnTimer / LIFTING_TURN_DURATION);
  const ease = Math.sin(Math.PI * t);

  const speedNow = Math.abs(player.forwardSpeed || player.speed || 0);
  const maxSpeedNow = getCarMaxSpeed(player);
  const speedRatio = Math.min(1, speedNow / maxSpeedNow);

  const baseTurnRate = 1.4; // 高峰期大約每秒 80 度左右
  const extraTurn =
    liftingTurnDirection *
    baseTurnRate *
    ease *
    (0.7 + 0.3 * speedRatio) *
    deltaTime;   // ⚠️ 只乘一次 dt

  player.angle += extraTurn;

  // 原本 keepRatio / maxAllowSpeed 部分可以照跟用：
  const keepRatio = 0.97;
  const minKeepSpeed = liftingTurnBaseSpeed * keepRatio;
  const maxAllowSpeed = liftingTurnBaseSpeed * LIFTING_TURN_SPEED_MULT;
  const sign = Math.sign(player.forwardSpeed || 1);

  if (speedNow < minKeepSpeed) {
    const diff = minKeepSpeed - speedNow;
    player.forwardSpeed += sign * diff * 0.25;
  }
  if (Math.abs(player.forwardSpeed) > maxAllowSpeed) {
    player.forwardSpeed = sign * maxAllowSpeed;
  }

  if (liftingTurnTimer >= LIFTING_TURN_DURATION) {
    liftingTurnActive = false;
    liftingTurnTimer = 0;
    liftingTurnDirection = 0;
    liftingTurnBaseSpeed = 0;
  }
}

// 根據是否 Lifting Turn 決定摩擦
let sideFrictionFactor = liftingTurnActive ? 0.992 : 0.99;
// Lifting Turn 中反而加大側向速度生成
const sideSpeedGeneration = liftingTurnActive ? 2.0 : 1.2;

player.sideSpeed = player.sideSpeed || 0;
if (Math.abs(steering) > 0.01) {
    player.sideSpeed -= player.forwardSpeed * steering * sideSpeedGeneration;
}

// 允許更大 side slip，路線拋出多啲
const sideSlipRatio = liftingTurnActive ? 1.7 : 0.7;
const maxSideSlip = Math.abs(player.forwardSpeed) * sideSlipRatio;

player.sideSpeed = Math.max(-maxSideSlip, Math.min(player.sideSpeed, maxSideSlip));
player.sideSpeed *= sideFrictionFactor;
player.forwardSpeed *= FORWARD_DAMPING_PLAYER;

const totalSpeed = Math.hypot(player.forwardSpeed, player.sideSpeed);
const driftAngle = Math.atan2(player.sideSpeed, player.forwardSpeed);
const actualAngle = player.angle + driftAngle;

// 在玩家 update 之後（updateCarPhysics 之後）
if (mirageTurnActive && player) {
    mirageTurnTimer += deltaTime;
    const maxSpeedNow = getCarMaxSpeed(player);

    // 判定「仲喺 drift」：側滑大或者 driftMode 開住
    const stillDrifting =
        isDriftMode || Math.abs(player.sideSpeed || 0) > 3.0;

    // 1) 正在 drift 期間：慢慢收斂側滑，唔做大爆衝
    if (stillDrifting) {
        player.sideSpeed *= 0.90;   // 比平時收得快啲少少
    }

    // 2) 一旦由「drift 中」變成「唔 drift」而且未爆衝過 → one shot 向前 boost
    if (!stillDrifting && !mirageBurstDone) {
        const baseSpeed = Math.hypot(
            player.forwardSpeed || 0,
            player.sideSpeed   || 0
        );

        const sign = Math.sign(player.forwardSpeed || 1);

        // 根據之前算嘅 mirageBoostPower + 目前總速度打一個脈衝
        const burst = mirageBoostPower + baseSpeed * 0.6;

        player.sideSpeed = 0;                    // 重置橫向
        player.forwardSpeed += sign * burst;     // 一次過向前抽上去

        // 上限，防止變火箭
        const maxMirageSpeed = maxSpeedNow * 1.5;
        if (Math.abs(player.forwardSpeed) > maxMirageSpeed) {
            player.forwardSpeed = sign * maxMirageSpeed;
        }

        mirageBurstDone = true;
    }

    // 3) 殘影（只喺真正 Mirage 模式先畫）
    const SPAWN_INTERVAL = 0.05; // 約 0.05 秒一粒 ≈ 3 frame 一粒
    mirageAfterimageAccum += deltaTime;

    if (mirageTurnMode === "mirage") {
        if (mirageAfterimageAccum >= SPAWN_INTERVAL) {
            mirageAfterimageAccum -= SPAWN_INTERVAL;
            emitMirageAfterimage(player);
        }
    }

    // 4) 整個 Mirage / Special 時窗完結就收工
    if (mirageTurnTimer >= MIRAGE_TURN_DURATION) {
        mirageTurnActive      = false;
        mirageTurnTimer       = 0;
        mirageBoostPower      = 0;
        mirageBurstDone       = false;
        mirageAfterimageAccum = 0;
        mirageTurnMode        = "mirage"; // reset default
    }
}

// ---- Comet Turn：類 Mirage 出彎爆衝 ----
if (cometTurnActive) {
    cometTurnTimer += deltaTime;

    const maxSpeedNow = getCarMaxSpeed(player);
    const speedNow    = Math.hypot(player.forwardSpeed, player.sideSpeed);
    const sideAbs     = Math.abs(player.sideSpeed || 0);
    const stillDrift  = sideAbs > maxSpeedNow * 0.08; // 幾多算仲 drifting

    if (!stillDrift && !cometTurnBurstDone) {
        // === 出彎 burst ===
        const signF = Math.sign(player.forwardSpeed || player.speed || 1);

        // 拉直車身
        player.sideSpeed *= 2;

        // 用 cometTurnPower 做一次性 boost
        const extra = cometTurnPower * 5.5;   // 可調強度
        player.forwardSpeed = signF * (speedNow + extra);

        // 限上限（同 mirage 類似）
        const maxCometSpeed = maxSpeedNow * 3.5;
        if (Math.abs(player.forwardSpeed) > maxCometSpeed) {
            player.forwardSpeed = signF * maxCometSpeed;
        }

        // 只係 burst 嗰下噴多啲 sparks
        for (let i = 0; i < 3; i++) {
            emitCometSparksStraight(player);
        }

        cometTurnBurstDone = true;

    } else if (stillDrift && !cometTurnBurstDone) {
        // 仲 drifting 階段：少量 sparks 提示
        emitCometSparksStraight(player);
    }

    if (cometTurnTimer > COMET_TURN_DURATION || cometTurnBurstDone) {
        cometTurnActive = false;
        cometTurnTimer  = 0;
    }
}

// ---- Comet Evolution：類 Lifting 大甩 + 加速 ----
if (cometEvolutionActive) {
    cometEvolutionTimer += deltaTime;

    // 類 lifting：保持總速度，側向較多
    const maxSpeedNow = getCarMaxSpeed(player);
    const totalSpeed  = Math.hypot(player.forwardSpeed, player.sideSpeed) || 0.01;

    // 輕微補速，唔好輸畀普通 boost 太多
    const targetSpeed = Math.min(totalSpeed * 1.3, maxSpeedNow * 1.5);
    const nowSpeed    = Math.hypot(player.forwardSpeed, player.sideSpeed) || 0.01;
    const signF       = Math.sign(player.forwardSpeed || player.speed || 1);

    if (nowSpeed < targetSpeed) {
        const diff = targetSpeed - nowSpeed;
        player.forwardSpeed += diff * 0.7 * signF;
    }

    // 讓側滑維持：減少 forward damping，side 保留
    player.forwardSpeed *= 0.995;
    player.sideSpeed    *= 0.99;

    // 外側 sparks（你可以自已實作）
    emitCometSparksDrift(player);

    if (cometEvolutionTimer > COMET_EVOLUTION_DURATION) {
        cometEvolutionActive = false;
        cometEvolutionTimer  = 0;
    }
}

if (player && gameState === 'racing') {
	// --- 入油 / 煞車 ---
	let acc = 0;
	if (keys['ArrowUp'])   acc =  0.4;
	if (keys['ArrowDown']) acc = -0.1;

    // --- 轉向輸入 ---
	let steer = 0;
	if (keys['ArrowLeft'])  steer = -0.1;
	if (keys['ArrowRight']) steer =  0.1;

	// --- 基本狀態 ---
	const maxSpeedNow  = getCarMaxSpeed(player);
	const speed        = Math.abs(player.forwardSpeed || player.speed || 0);
	// 新 drift 判斷（專俾 Special 用）
	const sideAbs = Math.abs(player.sideSpeed || 0);
	const isDriftingNow = sideAbs > 2.0 && speed > maxSpeedNow * 0.2;
	  
	const turnType = getCarTurnType(player.spec);

	if (mirageBoostLock > 0) mirageBoostLock--;  // 每 frame 減一


	// ---- Special Turn Boost ----
	let nextIsBoosting = false;
	const spaceDown = !!keys.Space;

	if (spaceDown && !liftingTurnActive && !mirageTurnActive) {
		const turnType = getCarTurnType(player.spec);
		const speed = Math.abs(player.forwardSpeed || player.speed || 0);
		const isDriftingNow = Math.abs(player.sideSpeed || 0) > 2.0 && speed > maxSpeedNow * 0.2;

		let usedSpecial = false;

		// Lifting Turn
		if (turnType === 'lift' &&
			speed > maxSpeedNow * LIFTING_TURN_MIN_SPEED_RATIO &&
			isDriftingNow) {
			tryActivateLiftingTurn(player, steer, maxSpeedNow);
			usedSpecial = true;
		}
		// Mirage Turn
		else if (turnType === 'mirage' &&
				 speed > maxSpeedNow * 0.50 &&
				 isDriftingNow) {
			tryActivateMirageTurn(player, maxSpeedNow, "mirage");
			usedSpecial = true;
		}
		// Special (Mirage)
		else if (turnType === 'special' &&
				 speed > maxSpeedNow * 0.50 &&
				 isDriftingNow) {
			tryActivateMirageTurn(player, maxSpeedNow, "special");
			usedSpecial = true;
		}
		// Comet Turn
		else if (turnType === 'comet' &&
				 speed > maxSpeedNow * 0.45 &&
				 isDriftingNow) {
			tryActivateCometTurn(player, maxSpeedNow);
			usedSpecial = true;    // 你而家設定 Comet 都係「取代普通 boost」
		}
		// Comet Evolution
		else if (turnType === 'comet_evo' &&
				 speed > maxSpeedNow * LIFTING_TURN_MIN_SPEED_RATIO &&
				 isDriftingNow) {
			tryActivateCometEvolution(player, steer, maxSpeedNow);
			usedSpecial = true;
		}

		// 普通直線 boost，只喺冇用到任何 special turn 情況下生效
		const wantsForward = keys.ArrowUp || touch.up;
		const canBoostNow  = wantsForward && boostMeter > 0 && boostCooldown === 0;

		if (!usedSpecial && canBoostNow && !mirageTurnActive) {
			nextIsBoosting = true;
		}

		// Lifting / Mirage Active 期間一律關普通 boost
		if (liftingTurnActive || mirageTurnActive) {
			nextIsBoosting = false;
		}

		// 再將「不能物理上 boost」情況全部清掉
		if (!canBoostNow) {
			nextIsBoosting = false;
		}
	} else {
		// 冇撳住 X / Space 嘅 frame，直接唔 boost
		nextIsBoosting = false;
	}

	// ★ 用 nextIsBoosting 覆蓋，而唔係永遠黐住 true
	isBoosting = nextIsBoosting;

	// 之後先行物理
	updateCarPhysics(player, acc, steer, deltaTime);
}

player.speed = totalSpeed;
player.driftAngle = driftAngle;
const TIRE_MARK_THRESHOLD = 8.0;
const DRIFT_SPEED_THRESHOLD = MAX_SPEED * 0.55;
const isDrifting = player.speed > DRIFT_SPEED_THRESHOLD && Math.abs(player.sideSpeed) > TIRE_MARK_THRESHOLD;
const rearX = player.x + Math.cos(player.angle + Math.PI) * (CARHEIGHT / 2);
const rearY = player.y + Math.sin(player.angle + Math.PI) * (CARHEIGHT / 2);
const perpX = Math.cos(player.angle + Math.PI / 2);
const perpY = Math.sin(player.angle + Math.PI / 2);
const lateralOffset = CARWIDTH / 2 * 0.7;
const currentX_L = rearX + perpX * lateralOffset;
const currentY_L = rearY + perpY * lateralOffset;
const currentX_R = rearX - perpX * lateralOffset;
const currentY_R = rearY - perpY * lateralOffset;
const lastX_L = player.lastTireMarkPosL ? player.lastTireMarkPosL.x : currentX_L;
const lastY_L = player.lastTireMarkPosL ? player.lastTireMarkPosL.y : currentY_L;
const lastX_R = player.lastTireMarkPosR ? player.lastTireMarkPosR.x : currentX_R;
const lastY_R = player.lastTireMarkPosR ? player.lastTireMarkPosR.y : currentY_R;

if (isDrifting) {
    const TIREMARKLIFE = 60;
    // 胎印照畫（無論係普通甩尾定 Lifting Turn）
    tireMarks.push({
        x1: lastX_L, y1: lastY_L,
        x2: currentX_L, y2: currentY_L,
        life: TIREMARKLIFE
    });
    tireMarks.push({
        x1: lastX_R, y1: lastY_R,
        x2: currentX_R, y2: currentY_R,
        life: TIREMARKLIFE
    });

    if (!liftingTurnActive) {
        // 普通甩尾：用沙塵
        emitDustForCar(player, true, maxSpeedNow);
    } else {
        // Lifting Turn 期間：用風效代替
        emitLiftingTurnWind(player);
    }
}


player.lastTireMarkPosL =  {
  x: currentX_L, y: currentY_L 
};

player.lastTireMarkPosR =  {
  x: currentX_R, y: currentY_R 
};

if (player.speed > 0.6)  {

  emitMoveDustForCar(player);

}

// ★★★ 新增：player 與 AI 的碰撞檢查（放喺 player 位置更新後） ★★★
allCars.forEach(car => {
    checkCollisions(player, car);
});


if (!isBoosting)  {

}

const boostBar = hudEls.boostBar;
if (boostBar) {
  const boostKey = (isBoosting ? 'B' : 'N') + Math.round(boostMeter * 200);
  if (boostKey !== lastBoostBarKey) {
    lastBoostBarKey = boostKey;
    boostBar.style.transform = `scaleX(${boostMeter})`;
    boostBar.style.background = isBoosting ?
      'linear-gradient(90deg, #ff00ff, #ff88ff)' :
      'linear-gradient(90deg, #ff3333, #ff6666)';
  }
}

if (boostCooldown > 0) boostCooldown--;
drawDashboard(player.speed);
drawTireMonitor(player, tireMonitorCtx);


if (!playerAutoDriving && !inPit) {
    const displayLap = Math.min(lap + 1, totalLaps);
	setText(hudEls.lapHud, `LAP ${displayLap}/${totalLaps}`);
}

// 排名進度：所有車移動完先統一更新弧長進度，再計圈數同排名
updateAllRaceProgress();
handlePlayerLapProgress();
updateRaceRanking();
}
// ===== 世界層結束 =====

if (inPit)  {
  if (player.speed < 0.1)  {
    player.speed = 0;
    player.forwardSpeed = 0;
    player.sideSpeed = 0;
    setText(hudEls.lapHud, `PIT STOP: ${Math.ceil(PIT_STOP_DURATION - pitTimer)}s`);
    pitTimer += deltaTime;
    if (pitTimer >= PIT_STOP_DURATION)  {
      tireHealth = [100, 100, 100, 100];
      inPit = false;
      pitTimer = 0;
      playerAutoDriving = true;
      if (trackData.pitWaypoints && trackData.pitWaypoints.length >= 3)  {
        const PIT_PARKING_INDEX = trackData.pitWaypoints.length - 3;
        playerPitWaypointIndex = PIT_PARKING_INDEX + 1;
      }
    else  {
      playerAutoDriving = false;
	  if (!playerAutoDriving && !inPit) {
		const displayLap = Math.min(lap + 1, totalLaps);
		setText(hudEls.lapHud, `LAP ${displayLap}/${totalLaps}`);
	  }
    }
}}}

if (playerAvgHealth <= CRITICAL_HEALTH && gameState === 'racing')  {
  player.speed = 0;
  player.forwardSpeed = 0;
  player.sideSpeed = 0;
  if (!raceFinished)  {
    if (hudEls.gameOverText) setText(hudEls.gameOverText, '輪胎嚴重損壞！比賽中止。請下次及時進 Pit 站更換輪胎。');
    if (hudEls.gameOverScreen) setDisplay(hudEls.gameOverScreen, 'flex');
    else { modeNotifyText = 'TIRE FAILURE - RACE OVER'; modeNotifyTimer = 300; }
    gameState = 'finished';
  }
}

if (gameState !== "title")  {
  drawSingleAIAvatar(ctx);
 
  // 處理廣播冷卻計時 (貼在這裡)
  if (activeComm.isActive) {
      activeComm.timer--;
      if (activeComm.timer <= 0) activeComm.isActive = false;
  }
  if (activeComm.cooldown > 0) activeComm.cooldown--;  
}

if (gameState === 'racing') {
	const currentCarSpec = CARSPECS[selectedCar];
	const rawName = currentCarSpec.image.split('/').pop().replace('.webp', '').replace(/_/g, ' ');
	const carNameLower = rawName.toLowerCase();

	updateAIAvatarByCarName(carNameLower);
	if (player.transformShake > 0) player.transformShake--;

    // 1. Define the Prefix first so it is never "undefined"
    let aiPrefix = `▶ ${currentAIName || "SYSTEM"}: `; 
    let aiMsg = "";
		
    // --- 圈速計時邏輯 ---
    if (currentLapStartTime === 0) currentLapStartTime = Date.now();
    let currentElapsed = Date.now() - currentLapStartTime;
    setText(hudEls.lapTimerDisplay, formatMsToTime(currentElapsed));


// Mode HUD: only touch the DOM when the displayed mode actually changes.
    const modeHudKey = isBoosting ? 'BOOST' : (currentMode === 'AERO' ? 'AERO' : 'CIRCUIT');
    if (modeHudKey !== lastModeHudKey && hudEls.modeHUD && hudEls.modeText) {
        lastModeHudKey = modeHudKey;
        if (modeHudKey === 'BOOST') {
            setText(hudEls.modeText, "» BOOST ON «");
            hudEls.modeHUD.style.borderColor = "#ff00ff";
            hudEls.modeText.style.color = "#ff00ff";
            hudEls.modeHUD.classList.add('boosting-ui');
        } else if (modeHudKey === 'AERO') {
            setText(hudEls.modeText, "« AERO MODE »");
            hudEls.modeHUD.style.borderColor = "#00ffff";
            hudEls.modeText.style.color = "#00ffff";
            hudEls.modeHUD.classList.remove('boosting-ui');
        } else {
            setText(hudEls.modeText, "[ CIRCUIT ]");
            hudEls.modeHUD.style.borderColor = "#ffffff";
            hudEls.modeText.style.color = "#ffffff";
            hudEls.modeHUD.classList.remove('boosting-ui');
        }
    }

    // 2. 更新無線電 (Radio Comm)
    const radioEl = hudEls.radioHUD;
    if (radioEl) {
        const radioKey = activeComm.isActive
            ? activeComm.driverKey + '|' + activeComm.text + '|' + (isBoosting ? 'B' : 'N')
            : '';
        if (radioKey !== lastRadioKey) {
            lastRadioKey = radioKey;
            if (activeComm.isActive) {
                const driver = DRIVER_DATA[activeComm.driverKey] || { name: 'SYSTEM', img: '' };
                setDisplay(radioEl, 'flex');
                setText(hudEls.radioDriverName, driver.name);
                if (hudEls.radioDriverImg && driver.img &&
                    hudEls.radioDriverImg.dataset.path !== driver.img) {
                    hudEls.radioDriverImg.dataset.path = driver.img;
                    hudEls.radioDriverImg.src = driver.img;
                }
                setText(hudEls.radioText, `"${activeComm.text}"`);
                radioEl.classList.toggle('boosting-ui', !!isBoosting);
            } else {
                setDisplay(radioEl, 'none');
            }
        }
    }

// AI message + BOOST banner（會跟 W/H 縮放）
if (aiMsg !== "" || isBoosting) {
  ctx.save();

  const boxW = W * 0.6;             // 佔畫面闊度 60%
  const boxH = H * 0.08;            // 佔畫面高度 10%
  const boxX = (W - boxW) / 2;      // 水平置中
  const boxY = H * 0.08;            // 頂部 HUD 下少少

  ctx.fillStyle = "rgba(0, 15, 30, 0.85)";
  ctx.strokeStyle = isBoosting ? "#ff00ff" : "#00ffff";
  ctx.lineWidth = 2.5;

  ctx.beginPath();
  ctx.moveTo(boxX, boxY);
  ctx.lineTo(boxX + boxW - 40, boxY);
  ctx.lineTo(boxX + boxW,     boxY + 40);
  ctx.lineTo(boxX + boxW,     boxY + boxH);
  ctx.lineTo(boxX + 40,       boxY + boxH);
  ctx.lineTo(boxX,            boxY + boxH - 40);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 左側燈條
  ctx.fillStyle = (Date.now() % 500 < 250) ? "#00ffff" : "rgba(0, 255, 255, 0.5)";
  ctx.fillRect(boxX + 12, boxY + 12, 6, boxH - 24);

  // 右上亂碼 debug
  ctx.save();
  const debugFont = Math.max(10, H * 0.012);
  ctx.font = `bold ${debugFont}px monospace`;
  ctx.fillStyle = "rgba(0, 255, 255, 0.6)";
  ctx.textAlign = "right";
  for (let j = 0; j < 4; j++) {
    const hex = "0x" + Math.random().toString(16).toUpperCase().substring(2, 6);
    ctx.fillText(hex, boxX + boxW - 12, boxY + 20 + j * (debugFont + 2));
  }
  ctx.restore();
}
       // 2. Logic to determine what the AI says
        if (modeNotifyTimer > 0) {
            aiMsg = modeNotifyText;
            // The timer is handled at the end of the loop or here
            modeNotifyTimer--; 
			    // 增加一個保護：當計時器歸零，清空文字
			if (modeNotifyTimer <= 0) {
				modeNotifyText = "";
			}
        } 
        else if (cyberSystemActive) {
            // Context-sensitive chatter when System Link is ON
            if (Math.abs(player.sideSpeed) > 6) aiMsg = "COMPENSATING FOR DRIFT ANGLE...";
            else if (isBoosting) aiMsg = "ALL VENTS OPEN. MAXIMUM THRUST.";
            else if (offTrackFactor < 1.0) aiMsg = "WARNING. TRACTION LOSS DETECTED.";
            else aiMsg = "MONITORING CHASSIS STABILITY...";
        } 
        else if (inPit) {
            aiMsg = "SYSTEM CHECK... ALL UNITS GO.";
        } 
        else if (isBoosting) {
            aiMsg = "BOOST ON! PRESSURE CRITICAL!";
        } 
        else if (tireHealth.some(h => h < 30)) {
            aiMsg = "CAUTION: TIRE GRIP IS DIMINISHING.";
        }

        // 3. Draw the box ONLY if there is a message to show
        if (aiMsg !== "") {
            drawAIMessageBox(ctx, aiMsg, aiPrefix, isBoosting);
        }

    // 每一幀計算玩家當前圈速
    if (currentLapStartTime === 0) currentLapStartTime = Date.now();

    formattedCurrentTime = formatMsToTime(currentElapsed);
    setText(hudEls.lapTimerDisplay, formattedCurrentTime);
	

}
}

if (player.speed > 25 || isBoosting)  {
  ctx.save();
  ctx.strokeStyle = isBoosting ? 'rgba(0, 255, 255, 0.4)' : 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 1.5;
  const lineCount = isBoosting ? 25 : 15;
  for (let i = 0;
  i < lineCount;
  i++)  {
    let angle = Math.random() * Math.PI * 2;
    let dist = 300 + Math.random() * 200;
    let len = 100 + Math.random() * 200;
    ctx.beginPath();
    ctx.moveTo(W/2 + Math.cos(angle) * dist, H/2 + Math.sin(angle) * dist);
    ctx.lineTo(W/2 + Math.cos(angle) * (dist + len), H/2 + Math.sin(angle) * (dist + len));
    ctx.stroke();
  }
ctx.restore();
}

if (gameState !== 'title')  {

    // Apply Off-track check
    checkOffTrack(player);

    // 修正這裡：改用 player.offTrackFactor
    if (player.offTrackFactor < 1.0) {
        player.forwardSpeed *= player.offTrackFactor; 
        if (player.forwardSpeed > 15) player.forwardSpeed *= 0.95;
    }
	
	// --- [玩家氣泡邏輯] ---
	if (!player.bubbleActive) player.bubbleActive = 0;
	if (!player.bubbleTimer) player.bubbleTimer = Math.random() * 500 + 300;

	if (player.bubbleActive > 0) {
		  player.bubbleActive--;
	} else {
	  player.bubbleTimer--;
	  if (player.bubbleTimer <= 0) {
		  player.bubbleActive = 120;
		  player.bubbleTimer = Math.random() * 800 + 600;
	  }
	}
    
    // Apply Cyber System Logic
	if (gameState === 'racing' && cyberSystemActive) {
		updateCyberSystemLogic();
	}

		// 玩家圈數已改用弧長進度，見 handlePlayerLapProgress()

	
        // ====== [新增：空氣補吸 Slipstream 邏輯] ======
        player.isDrafting = false; // 每一幀重置狀態
        allCars.forEach(otherCar => {
            if (otherCar.inPit || otherCar.pitCondition !== 'out') return;

            const dx = otherCar.x - player.x;
            const dy = otherCar.y - player.y;
            const dist = Math.hypot(dx, dy);

            // 距離在 150 到 1000 單位之間 (SCALE 後約兩三個車位)
            if (dist < 1000 && dist > 150) {
                const angleToOther = Math.atan2(dy, dx);
                // 檢查玩家車頭是否正對著前車
                const angleDiff = Math.abs(Math.atan2(Math.sin(angleToOther - player.angle), Math.cos(angleToOther - player.angle)));
                
                if (angleDiff < 0.3) { // 角度在約 17 度內
                    player.isDrafting = true;
                    player.forwardSpeed += 0.08; // 給予持續的額外推力
                    
                    // 隨機讓 Asurada 提醒你
                    if (Math.random() < 0.005) {
                        requestComm("Kazami", "random"); // "Slipstream engaged!"
                    }
                }
            }
        });
        // =============================================	

    // Modify player speed based on off-track factor
    player.forwardSpeed *= offTrackFactor; 

    // Minimap at ~20Hz (every 3rd frame at 60fps) is plenty for dots.
    if (frameCount % 3 === 0) {
        drawMinimap();
    }

 // Aero 系統更新
  if (player) {
    updateAeroMode(player, true);
    if (isBoosting) {
      switchCarImage(player, true);
      emitBoostForCar(player, true);
    } else {
      switchCarImage(player, false);
      if (player.isAeroMode) emitAeroAirflow(player);
    }
  }
  
// --- AI 視覺與圖像更新 ---
  allCars.forEach(car => {
	  
	// 1. 確保 AI 行駛時也會產生微量灰色灰塵 (原本只有玩家有)
	if (Math.abs(car.speed) > 0.6 && car.pitCondition === 'out') {
		emitMoveDustForCar(car);
	}  
    // 1. 更新 AI 的 AERO 狀態 (內部已包含 hasAero 檢查)
    updateAeroMode(car, false); 
    
    // 2. 根據 Boost 狀態切換圖片
    // 就算沒有 AERO 的車，開 Boost 時也會嘗試換成 _Boost.webp
    switchCarImage(car, car.isBoosting); 
    // 視覺特效：AERO、BOOST 或正在 Slipstream 都要噴氣流
    if (car.isAeroMode || car.isBoosting || car.isDrafting) {
        // 如果是 Slipstream，氣流線顏色再淺一點
        const airflowColor = car.isDrafting ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 255, 255, 0.15)";
        // 你可以微調 emitAeroAirflow 傳入顏色，或維持現狀
        emitAeroAirflow(car); 
    }    
	
    // 4. 畫駕駛員小頭像
    drawCarMiniBubble(ctx, car); 
  });

}
}

window.addEventListener('load', () =>  {
  sandPattern = createSandPattern();
  const checkered = document.getElementById('checkered');
  for (let i = 0;
  i < 60;
  i++)  {
    const div = document.createElement('div');
    checkered.appendChild(div);
  }

// 在檔案末尾的 load listener 裡面
const qBtn = document.getElementById('quitBtn');
if (qBtn) {
    qBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (confirm("QUIT RACE?")) {
            location.reload(); // 最簡單徹底的回主選單方法
        }
    };
}


document.getElementById('startTitleBtn').onclick = () =>  {
  document.getElementById('titleScreen').style.display = 'none';
  document.getElementById('mainMenu').classList.add('active');
  gameState = 'menu'; 
};

document.getElementById('champBtn').onclick = () => {
    mode = 'championship';
    currentTrack = 0; // 強制從第一關開始
    
    // 跳過 trackSelect，直接去 carMenu
    document.getElementById('mainMenu').classList.remove('active');
    document.getElementById('carMenu').classList.add('active');
    buildCarList();
};

document.getElementById('singleBtn').onclick = () => {
    mode = 'single';
    openTrackSelect('single'); // 去選賽道
};

document.getElementById('timeBtn').onclick = () => openTrackSelect('timeattack');
document.getElementById('confirmTrackBtn').onclick = () =>  {
  document.getElementById('trackSelect').classList.remove('active');
  document.getElementById('carMenu').classList.add('active');
  buildCarList();
};

document.getElementById('confirmBtn').onclick = () =>  {
  document.getElementById('carMenu').classList.remove('active');
  loadTrack(currentTrack);
  playerCarImg = getCachedImage(CARSPECS[selectedCar].image);
  if (playerCarImg.complete && playerCarImg.naturalWidth) startRace();
  else playerCarImg.onload = startRace;
};

document.getElementById('backToMenuBtn').onclick = () =>  {
  document.getElementById('finishScreen').style.display = 'none';
  document.getElementById('mainMenu').classList.add('active');
  raceFinished = false;
};

const pitBtn = document.getElementById('pitBtn');

if (pitBtn)  {
  const handlePitPress = (e) =>  {
    e.preventDefault();
    if (gameState === 'racing' && !playerAutoDriving)  {
      wantsToPit = true;
    }
};
pitBtn.addEventListener('touchstart', handlePitPress,  {
  passive: false 
});
pitBtn.addEventListener('touchcancel', (e) => { e.preventDefault(); }, { passive: false });
pitBtn.addEventListener('mousedown', handlePitPress);
}

window.addEventListener('keydown', e => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        // 鍵盤甩尾判定
        if (!keys[e.key] && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            const now = Date.now();
            if (now - lastTapTime[e.key] < 300 && now - lastTapTime[e.key] > 30) {
                isDriftMode = true;
            }
            lastTapTime[e.key] = now;
        }
        keys[e.key] = true;
    }
    if (e.code === 'Space' || e.code === 'KeyX') {
        e.preventDefault();
        boostInput.keyboard.add(e.code);
        syncBoostKey();
    }
	
    if (e.key === 'Escape') {
        if (isPaused) resumeGame(); else pauseGame();
    }
    if (e.key.toLowerCase() === 'p') {
        if (gameState === 'racing' && !playerAutoDriving) {
            wantsToPit = true;
        }
    }
});

window.addEventListener('keyup', e => {
    if (e.code === 'Space' || e.code === 'KeyX') {
        boostInput.keyboard.delete(e.code);
        syncBoostKey();
    }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        keys[e.key] = false;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') isDriftMode = false;
    }
});

const upBtn = document.getElementById('btnUp');
const downBtn = document.getElementById('btnDown');
const leftBtn = document.getElementById('btnLeft');
const rightBtn = document.getElementById('btnRight');
const boostBtn = document.getElementById('boostBtn');

// ============================================================
// Mobile controls（多點觸控安全）
// - 每隻手指用 touch identifier 追蹤，掣要等最後一隻手指放開先解除
// - 左右方向鍵：連按兩下 + 按住 = drift；按住期間手指向上 swipe
//   超過門檻即鎖定 BOOST（等同按住 BOOST 掣），放手先解除。
//   咁 drift 嗰隻拇指唔使離開方向鍵，都出到 special turn。
// - touchcancel 同 touchend 一樣清理，唔會黐鍵。
// ============================================================
const SWIPE_BOOST_THRESHOLD_PX = 36; // 向上 swipe 幾多 px 先觸發，避免手指微震誤觸
const steerTouchMaps = { ArrowLeft: new Map(), ArrowRight: new Map() };

function refreshSteerButtonVisual(btn, keyName) {
    const latched = [...steerTouchMaps[keyName].values()].some(t => t.swipeBoost);
    btn.classList.toggle('swipe-boost-active', latched);
}

function bindSteerButton(btn, keyName) {
    if (!btn) return;
    const touches = steerTouchMaps[keyName];

    btn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        const now = Date.now();
        // 連按方向出 drift（只喺新一按、之前冇手指撳住呢個掣時判定）
        if (touches.size === 0 && now - lastTapTime[keyName] < 300) isDriftMode = true;
        lastTapTime[keyName] = now;
        for (const t of e.changedTouches) {
            touches.set(t.identifier, { startX: t.clientX, startY: t.clientY, swipeBoost: false });
        }
        keys[keyName] = true;
    }, { passive: false });

    btn.addEventListener('touchmove', (e) => {
        e.preventDefault();
        for (const t of e.changedTouches) {
            const rec = touches.get(t.identifier);
            if (!rec || rec.swipeBoost) continue;
            const dx = t.clientX - rec.startX;
            const dy = t.clientY - rec.startY;
            // 向上 swipe 夠距離 + 垂直主導，先鎖定 boost；轉向同 drift 保持不變
            if (dy <= -SWIPE_BOOST_THRESHOLD_PX && Math.abs(dy) > Math.abs(dx) * 1.2) {
                rec.swipeBoost = true;
                boostInput.swipeTouches.add(keyName + ':' + t.identifier);
                syncBoostKey();
                refreshSteerButtonVisual(btn, keyName);
            }
        }
    }, { passive: false });

    const endTouch = (e) => {
        e.preventDefault();
        if (e.type === 'touchcancel') {
            // 系統中斷觸控：清晒呢個掣嘅手指，避免黐鍵
            for (const id of touches.keys()) boostInput.swipeTouches.delete(keyName + ':' + id);
            touches.clear();
        } else {
            for (const t of e.changedTouches) {
                touches.delete(t.identifier);
                boostInput.swipeTouches.delete(keyName + ':' + t.identifier);
            }
        }
        syncBoostKey();
        refreshSteerButtonVisual(btn, keyName);
        if (touches.size === 0) {
            keys[keyName] = false;
            // 左右都冇手指撳住，先解除 drift
            if (steerTouchMaps.ArrowLeft.size === 0 && steerTouchMaps.ArrowRight.size === 0) {
                isDriftMode = false;
            }
        }
    };
    btn.addEventListener('touchend', endTouch, { passive: false });
    btn.addEventListener('touchcancel', endTouch, { passive: false });
}

// 上 / 下：追蹤手指數量，最後一隻放開先解除
function bindHoldButton(btn, keyName) {
    if (!btn) return;
    const touches = new Set();
    btn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        for (const t of e.changedTouches) touches.add(t.identifier);
        keys[keyName] = true;
    }, { passive: false });
    const endTouch = (e) => {
        e.preventDefault();
        if (e.type === 'touchcancel') touches.clear();
        else for (const t of e.changedTouches) touches.delete(t.identifier);
        if (touches.size === 0) keys[keyName] = false;
    };
    btn.addEventListener('touchend', endTouch, { passive: false });
    btn.addEventListener('touchcancel', endTouch, { passive: false });
}

bindHoldButton(upBtn, 'ArrowUp');
bindHoldButton(downBtn, 'ArrowDown');
bindSteerButton(leftBtn, 'ArrowLeft');
bindSteerButton(rightBtn, 'ArrowRight');

if (boostBtn) {
    boostBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        for (const t of e.changedTouches) boostInput.buttonTouches.add(t.identifier);
        syncBoostKey();   // 當作按下 Space
    }, { passive: false });

    const endBoostTouch = (e) => {
        e.preventDefault();
        if (e.type === 'touchcancel') boostInput.buttonTouches.clear();
        else for (const t of e.changedTouches) boostInput.buttonTouches.delete(t.identifier);
        syncBoostKey();   // 只解除 BOOST 掣呢個來源，swipe / 鍵盤仍然有效
    };
    boostBtn.addEventListener('touchend', endBoostTouch, { passive: false });
    boostBtn.addEventListener('touchcancel', endBoostTouch, { passive: false });
}

// 視窗失去焦點時清晒輸入，避免黐鍵
window.addEventListener('blur', () => {
    boostInput.keyboard.clear();
    boostInput.buttonTouches.clear();
    boostInput.swipeTouches.clear();
    syncBoostKey();
    steerTouchMaps.ArrowLeft.clear();
    steerTouchMaps.ArrowRight.clear();
    if (leftBtn) refreshSteerButtonVisual(leftBtn, 'ArrowLeft');
    if (rightBtn) refreshSteerButtonVisual(rightBtn, 'ArrowRight');
    keys['ArrowUp'] = keys['ArrowDown'] = keys['ArrowLeft'] = keys['ArrowRight'] = false;
    isDriftMode = false;
});

// Phase 2: do not load a full-size track image at page load; the selected
// track loads when the player confirms their car (see confirmBtn).
// ===== Pause / mute / audio-unlock wiring =====
const pauseBtnEl = document.getElementById('pauseBtn');
if (pauseBtnEl) pauseBtnEl.onclick = (e) => { e.preventDefault(); ensureAudio(); if (isPaused) resumeGame(); else pauseGame(); };
const muteBtnEl = document.getElementById('muteBtn');
if (muteBtnEl) {
    muteBtnEl.textContent = soundMuted ? '🔇' : '🔊';
    muteBtnEl.onclick = (e) => { e.preventDefault(); ensureAudio(); setMuted(!soundMuted); if (!soundMuted) sfx.click(); };
}
const resumeBtnEl = document.getElementById('resumeBtn');
if (resumeBtnEl) resumeBtnEl.onclick = () => { ensureAudio(); sfx.click(); resumeGame(); };
const restartBtnEl = document.getElementById('restartBtn');
if (restartBtnEl) restartBtnEl.onclick = () => { ensureAudio(); sfx.click(); restartRace(); };
const pauseQuitBtnEl = document.getElementById('pauseQuitBtn');
if (pauseQuitBtnEl) pauseQuitBtnEl.onclick = () => location.reload();
document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseGame();
    else if (!isPaused) ensureAudio(); // iOS may leave ctx 'interrupted' after backgrounding
});
// AudioContext must start from a user gesture (autoplay policy).
['pointerdown', 'touchstart', 'keydown'].forEach(ev =>
    window.addEventListener(ev, () => ensureAudio(), { passive: true }));

requestAnimationFrame(loop);
});
});
