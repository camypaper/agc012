// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// The sound of the game while 長押しで聞く is held (livetab.js): never suddenly loud, and never louder than it comes. What is measured for the meter is the sound
// as it comes, and the track that goes into the videos is not touched.
//
//   listen(ctx, from)    -> { measure(), press(), release(), level(), forget() }
//   measure()            every 0.1 s: the highest sample just now (0 to 1), for the meter. It also sets how much is taken off
//   level()              how far it is up just now: 0 to 1, the full one
// from -> level -> compressor -> ceiling -> fade -> out
export const LISTEN = {
  aim: -26,                                // dB (RMS): the loudest 0.1 s of the last few are brought down to this
  over: 6,                                 // dB over that: from there on what comes suddenly is pressed down (the compressor)
  ceiling: 12,                             // dB over that: no sample is higher, whatever comes
  faint: -20,                              // dB: where it begins when the button is pressed, under what it rises to
  first: .1, rise: 3, fall: .06,           // s: up to the faint one, from there to the full one (so many dB a second), and to nothing
};
const LAST = 50, ENOUGH = 5, NOTHING = -60;      // measurings that are looked at; so few say nothing yet; dB: that is no sound to go by
const times = dB => 10 ** (dB / 20);

export function listen(ctx, from) {
  const { aim, over, ceiling, faint, first, rise, fall } = LISTEN, unknown = times(aim), top = times(aim + ceiling);      // unknown: as if it came as loud as can be
  const look = ctx.createAnalyser(), level = ctx.createGain(), press = ctx.createDynamicsCompressor(), back = ctx.createGain(), clip = ctx.createWaveShaper(), fade = ctx.createGain();
  look.fftSize = 4096; const data = new Float32Array(look.fftSize);
  const from_dB = aim + over, ratio = 20;
  press.threshold.value = from_dB; press.ratio.value = ratio; press.knee.value = 0; press.attack.value = .002; press.release.value = .2;
  // The compressor makes all louder by a fixed amount (Web Audio: the full range gain ** -0.6). It is taken back, so that what is under the threshold stays as it is.
  // The shaper holds what is over 1 at its ends
  back.gain.value = times(from_dB * (1 - 1 / ratio) * .6) / top; clip.curve = new Float32Array([-top, 0, top]);
  level.gain.value = unknown; fade.gain.value = 0;
  from.connect(look); from.connect(level).connect(press).connect(back).connect(clip).connect(fade).connect(ctx.destination);
  let last = [], to = unknown;
  const now = () => { const t = ctx.currentTime, { gain } = fade, at = gain.value; gain.cancelScheduledValues(t); gain.setValueAtTime(at, t); return t; };
  return {
    measure() {
      look.getFloatTimeDomainData(data);
      let high = 0, sum = 0; for (const x of data) { high = Math.max(high, Math.abs(x)); sum += x * x; }
      last.push(Math.sqrt(sum / data.length)); if (last.length > LAST) last.shift();
      const loud = Math.max(...last), next = last.length < ENOUGH || loud < times(NOTHING) ? unknown : Math.min(1, unknown / loud);
      if (next !== to) { level.gain.setTargetAtTime(next, ctx.currentTime, next < to ? .03 : .5); to = next; }
      return high;
    },
    press() { const t = now(); fade.gain.linearRampToValueAtTime(times(faint), t + first); fade.gain.exponentialRampToValueAtTime(1, t + first + rise); },
    release() { fade.gain.linearRampToValueAtTime(0, now() + fall); },
    level: () => fade.gain.value,
    forget() { last = []; },               // nobody measured for a while
  };
}
