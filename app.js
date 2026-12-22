// DJ AMUTHAN - local browser audio engine
const $ = (id) => document.getElementById(id);
const audio = $("audio");
const audioFile = $("audioFile");
const stemGrid = $("stemGrid");
const separationButtons = [...document.querySelectorAll(".separate-btn")];
const eqIds = ["eq60", "eq250", "eq1k", "eq4k", "eq12k"];
const stemPlayers = [];
let ctx, source, analyser, bass, punch, bassLevelFilter, rumbleFilter, midFilter, trebleFilter, compressor, limiter, safetyGuard, master, dryGain;
let delay, delayFeedback, delayWet, slapDelay, slapFeedback, slapWet, convolver, reverbWet, surroundPanner, surroundWet, normalizerGain;
let widthSplitter, widthMerger, widthGains, compDry, compWet, eqNodes = [];
let distortion, flangerDelay, flangerWet, chorusDelay, chorusWet, phaserChain = [], gateGain, gateAnalyser;
let flangerLfo, chorusLfo, phaserLfo, phaserWet;
let audioReady = false, currentFile = null, decodedTrack = null, fileUrl = null;
let trackPeakDb = 0, processing = false;
let recordDestination = null, recorder = null, recordingChunks = [], processedDownloadUrl = null;
let musicLibrary = [], currentTrackId = null, queueIds = [], currentQueueIndex = -1;
let shuffleEnabled = false, repeatMode = 0, currentPlaylist = "All Tracks", currentFolder = "All Folders";
let libraryDb = null, selectedEqBandCount = 10, effectNodes = {};
let onlineMode = false, speechRecognition = null;
const eqBandFrequencies = [60, 125, 250, 400, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000, 6000, 8000, 10000, 12000, 14000, 16000, 18000, 20000];
const eqBandValues = Array(20).fill(0);

function makeImpulse(context, seconds = 2.2, decay = 2.5) {
  const length = Math.floor(context.sampleRate * seconds);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
  }
  return buffer;
}

function initAudio() {
  if (audioReady) return;
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) throw new Error("Web Audio API is not supported by this browser.");
  if (!ctx) ctx = new AudioContext();
  source = ctx.createMediaElementSource(audio);

  rumbleFilter = ctx.createBiquadFilter();
  rumbleFilter.type = "highpass";
  rumbleFilter.frequency.value = 5;
  rumbleFilter.Q.value = 0.707;
  bass = ctx.createBiquadFilter();
  bass.type = "lowshelf";
  bass.frequency.value = Number($("lowFreq").value);
  bass.gain.value = 4;
  punch = ctx.createBiquadFilter();
  punch.type = "peaking";
  punch.frequency.value = 115;
  punch.Q.value = 1;
  punch.gain.value = 2;
  bassLevelFilter = ctx.createBiquadFilter();
  bassLevelFilter.type = "lowshelf";
  bassLevelFilter.frequency.value = 95;
  midFilter = ctx.createBiquadFilter();
  midFilter.type = "peaking";
  midFilter.frequency.value = 1000;
  midFilter.Q.value = 1;
  trebleFilter = ctx.createBiquadFilter();
  trebleFilter.type = "highshelf";
  trebleFilter.frequency.value = 6500;

  eqBandValues[0] = Number($("eq60").value);
  eqBandValues[2] = Number($("eq250").value);
  eqBandValues[6] = Number($("eq1k").value);
  eqBandValues[10] = Number($("eq4k").value);
  eqBandValues[15] = Number($("eq12k").value);
  eqNodes = eqBandFrequencies.map((frequency, index) => {
    const filter = ctx.createBiquadFilter();
    filter.type = index === 19 ? "highshelf" : "peaking";
    filter.frequency.value = Math.min(frequency, ctx.sampleRate * 0.47);
    filter.Q.value = 1;
    filter.gain.value = eqBandValues[index];
    return filter;
  });
  phaserLfo = ctx.createOscillator();
  phaserLfo.frequency.value = 0.35;
  const phaserDepth = ctx.createGain();
  phaserDepth.gain.value = 0;
  effectNodes.phaserDepth = phaserDepth;
  phaserLfo.connect(phaserDepth);
  phaserChain.forEach((filter) => phaserDepth.connect(filter.detune));

  widthSplitter = ctx.createChannelSplitter(2);
  widthMerger = ctx.createChannelMerger(2);
  widthGains = [0, 0, 0, 0].map(() => ctx.createGain());
  widthSplitter.connect(widthGains[0], 0);
  widthSplitter.connect(widthGains[1], 0);
  widthSplitter.connect(widthGains[2], 1);
  widthSplitter.connect(widthGains[3], 1);
  widthGains[0].connect(widthMerger, 0, 0);
  widthGains[1].connect(widthMerger, 0, 1);
  widthGains[2].connect(widthMerger, 0, 0);
  widthGains[3].connect(widthMerger, 0, 1);
  updateStereoWidth();

  compressor = ctx.createDynamicsCompressor();
  compressor.knee.value = 18;
  compressor.attack.value = 0.006;
  compressor.release.value = 0.18;
  compDry = ctx.createGain();
  compWet = ctx.createGain();
  compDry.gain.value = 0;
  compWet.gain.value = 1;
  limiter = ctx.createDynamicsCompressor();
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.12;
  safetyGuard = ctx.createWaveShaper();
  const ceiling = 10 ** (-1 / 20);
  safetyGuard.curve = Float32Array.from({ length: 4096 }, (_, index) => {
    const sample = index * 2 / 4095 - 1;
    return Math.max(-ceiling, Math.min(ceiling, sample));
  });
  safetyGuard.oversample = "4x";
  normalizerGain = ctx.createGain();
  distortion = ctx.createWaveShaper();
  distortion.curve = makeDistortionCurve(0);
  distortion.oversample = "4x";

  delay = ctx.createDelay(1);
  delay.delayTime.value = 0.28;
  delayFeedback = ctx.createGain();
  delayFeedback.gain.value = 0.2;
  delayWet = ctx.createGain();
  delayWet.gain.value = 0;
  slapDelay = ctx.createDelay(1);
  slapDelay.delayTime.value = 0.42;
  slapFeedback = ctx.createGain();
  slapFeedback.gain.value = 0.16;
  slapWet = ctx.createGain();
  slapWet.gain.value = 0;
  convolver = ctx.createConvolver();
  convolver.buffer = makeImpulse(ctx);
  reverbWet = ctx.createGain();
  reverbWet.gain.value = 0;
  surroundPanner = ctx.createPanner();
  surroundPanner.panningModel = "HRTF";
  surroundPanner.distanceModel = "inverse";
  surroundPanner.positionX.value = 0;
  surroundPanner.positionY.value = 0;
  surroundPanner.positionZ.value = -1;
  surroundWet = ctx.createGain();
  surroundWet.gain.value = 0;
  flangerDelay = ctx.createDelay(0.05);
  flangerDelay.delayTime.value = 0.004;
  flangerWet = ctx.createGain();
  flangerWet.gain.value = 0;
  flangerLfo = ctx.createOscillator();
  flangerLfo.frequency.value = 0.2;
  const flangerDepth = ctx.createGain();
  flangerDepth.gain.value = 0;
  effectNodes.flangerDepth = flangerDepth;
  flangerLfo.connect(flangerDepth);
  flangerDepth.connect(flangerDelay.delayTime);
  chorusDelay = ctx.createDelay(0.08);
  chorusDelay.delayTime.value = 0.025;
  chorusWet = ctx.createGain();
  chorusWet.gain.value = 0;
  chorusLfo = ctx.createOscillator();
  chorusLfo.frequency.value = 0.7;
  const chorusDepth = ctx.createGain();
  chorusDepth.gain.value = 0;
  effectNodes.chorusDepth = chorusDepth;
  chorusLfo.connect(chorusDepth);
  chorusDepth.connect(chorusDelay.delayTime);
  phaserChain = Array.from({ length: 4 }, (_, index) => {
    const filter = ctx.createBiquadFilter();
    filter.type = "allpass";
    filter.frequency.value = 400 + index * 900;
    filter.Q.value = 0.7;
    return filter;
  });
  gateGain = ctx.createGain();
  gateGain.gain.value = 1;
  gateAnalyser = ctx.createAnalyser();
  gateAnalyser.fftSize = 512;

  dryGain = ctx.createGain();
  dryGain.gain.value = 0;
  master = ctx.createGain();
  master.gain.value = Number($("volume").value);
  analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.82;

  source.connect(dryGain);
  dryGain.connect(master);
  source.connect(rumbleFilter);
  rumbleFilter.connect(bass);
  let node = bass;
  [punch, bassLevelFilter, ...eqNodes, midFilter, trebleFilter].forEach((next) => {
    node.connect(next);
    node = next;
  });
  node.connect(distortion);
  distortion.connect(widthSplitter);
  widthMerger.connect(normalizerGain);
  normalizerGain.connect(compressor);
  normalizerGain.connect(compDry);
  compressor.connect(compWet);
  const effectBus = ctx.createGain();
  compDry.connect(effectBus);
  compWet.connect(effectBus);

  compressor.connect(delay);
  delay.connect(delayFeedback);
  delayFeedback.connect(delay);
  delay.connect(delayWet);
  delayWet.connect(effectBus);
  compressor.connect(slapDelay);
  slapDelay.connect(slapFeedback);
  slapFeedback.connect(slapDelay);
  slapDelay.connect(slapWet);
  slapWet.connect(effectBus);
  compressor.connect(convolver);
  convolver.connect(reverbWet);
  reverbWet.connect(effectBus);
  compressor.connect(surroundPanner);
  surroundPanner.connect(surroundWet);
  surroundWet.connect(effectBus);
  compressor.connect(flangerDelay);
  flangerDelay.connect(flangerWet);
  flangerWet.connect(effectBus);
  compressor.connect(chorusDelay);
  chorusDelay.connect(chorusWet);
  chorusWet.connect(effectBus);
  let phaserInput = compressor;
  phaserChain.forEach((filter) => {
    phaserInput.connect(filter);
    phaserInput = filter;
  });
  phaserWet = ctx.createGain();
  phaserWet.gain.value = 0;
  phaserInput.connect(phaserWet);
  phaserWet.connect(effectBus);
  effectBus.connect(gateGain);
  effectBus.connect(gateAnalyser);
  gateGain.connect(master);
  flangerLfo.start();
  chorusLfo.start();
  phaserLfo.start();
  master.connect(limiter);
  limiter.connect(safetyGuard);
  safetyGuard.connect(analyser);
  recordDestination = ctx.createMediaStreamDestination();
  safetyGuard.connect(recordDestination);
  analyser.connect(ctx.destination);
  audioReady = true;
  $("engineStatus").textContent = "AUDIO ENGINE READY";
  drawVisualizer();
  applyAllControls();
  startOutputMeter();
}

function setParam(node, key, value, time = 0.03) {
  if (node && ctx) node[key].setTargetAtTime(value, ctx.currentTime, time);
}

function makeDistortionCurve(amount) {
  const curve = new Float32Array(2048);
  const drive = 1 + Math.max(0, Math.min(1, amount)) * 18;
  for (let i = 0; i < curve.length; i++) {
    const x = i * 2 / (curve.length - 1) - 1;
    curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
  }
  return curve;
}

function startNoiseGateMeter() {
  const samples = new Uint8Array(gateAnalyser.fftSize);
  const update = () => {
    if (!gateAnalyser || !gateGain) return;
    gateAnalyser.getByteTimeDomainData(samples);
    let squares = 0;
    for (let i = 0; i < samples.length; i++) {
      const sample = (samples[i] - 128) / 128;
      squares += sample * sample;
    }
    const rms = Math.sqrt(squares / samples.length);
    const threshold = Math.pow(10, Number($("noiseGate").value) / 20);
    setParam(gateGain, "gain", $("noiseGateToggle").checked && rms < threshold ? 0.03 : 1, 0.04);
    requestAnimationFrame(update);
  };
  requestAnimationFrame(update);
}

function startOutputMeter() {
  const samples = new Uint8Array(analyser.fftSize);
  const update = () => {
    if (!analyser) return;
    analyser.getByteTimeDomainData(samples);
    let squares = 0;
    for (let i = 0; i < samples.length; i++) {
      const sample = (samples[i] - 128) / 128;
      squares += sample * sample;
    }
    const rms = Math.sqrt(squares / samples.length);
    $("outputMeter").value = Math.min(1, rms);
    $("outputMeterText").textContent = rms > 0.00001 ? `${(20 * Math.log10(rms)).toFixed(1)} dBFS` : "-∞ dBFS";
    requestAnimationFrame(update);
  };
  requestAnimationFrame(update);
}

function applyMasterGain() {
  const slider = $("volume");
  const highVolume = $("highVolumeToggle").checked ? 1.5 : 1;
  const loudnessDb = $("loudnessToggle").checked ? Number($("loudnessAmount").value) : 0;
  const requested = Number(slider.value) * highVolume * Math.pow(10, loudnessDb / 20);
  const safeGain = Math.min(3, requested);
  if (master) setParam(master, "gain", safeGain);
  $("masterVolume").value = slider.value;
  $("masterVolumeOut").textContent = `${Math.round(Number(slider.value) * 100)}%`;
  $("volumeWarning").textContent = requested > 2
    ? "High gain requested. The output limiter will work harder and dynamics may be reduced; reduce level if the sound gets harsh."
    : requested > 1.25
      ? "Limiter active. Very high output may sound compressed; speaker/headphone loudness can still be unsafe."
      : "Limiter active. Very high output may sound compressed; speaker/headphone loudness can still be unsafe.";
  $("volumeWarning").classList.toggle("warning-high", requested > 2);
}

function applyAllControls() {
  if (!audioReady) return;
  $("volume").dispatchEvent(new Event("input"));
  $("lowFreq").dispatchEvent(new Event("input"));
  $("treble").dispatchEvent(new Event("input"));
  $("mid").dispatchEvent(new Event("input"));
  eqIds.forEach((id) => $(id).dispatchEvent(new Event("input")));
  $("echo").dispatchEvent(new Event("input"));
  $("delayLevel").dispatchEvent(new Event("input"));
  $("reverb").dispatchEvent(new Event("input"));
  $("surround").dispatchEvent(new Event("input"));
  $("stereo").dispatchEvent(new Event("input"));
  $("compressor").dispatchEvent(new Event("input"));
  $("limiter").dispatchEvent(new Event("input"));
  $("normalizer").dispatchEvent(new Event("input"));
  $("bassIntensity").dispatchEvent(new Event("input"));
  $("masterVolume").dispatchEvent(new Event("input"));
  $("dynamicRange").dispatchEvent(new Event("input"));
  $("bassVolume").dispatchEvent(new Event("input"));
  $("trebleVolume").dispatchEvent(new Event("input"));
  $("vocalVolume").dispatchEvent(new Event("input"));
}

function setRange(id, callback) {
  $(id).addEventListener("input", (event) => callback(Number(event.target.value)));
}

function fmt(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}
function isOriginalPreview() {
  return $("compareBtn").getAttribute("aria-pressed") === "true";
}

function showPlayerError(message) {
  const error = $("playerError");
  error.textContent = message;
  error.hidden = false;
}

function clearPlayerError() {
  $("playerError").hidden = true;
  $("playerError").textContent = "";
}

function revokeStemUrls() {
  stemPlayers.forEach((stem) => {
    stem.audio.pause();
    if (stem.url && stem.owned) URL.revokeObjectURL(stem.url);
  });
  stemPlayers.length = 0;
}

function updatePlayButton() {
  $("playBtn").textContent = audio.paused ? "▶ PLAY" : "Ⅱ PAUSE";
}

audioFile.addEventListener("change", (event) => {
  addLibraryFiles(Array.from(event.target.files || []));
  event.target.value = "";
});

audio.addEventListener("loadedmetadata", () => {
  $("duration").textContent = fmt(audio.duration);
  $("trackStatus").textContent = "Ready to play · audio stays on this device";
});
audio.addEventListener("error", () => {
  if (currentFile) {
    $("trackStatus").textContent = "Could not read this audio file";
    showPlayerError("This browser could not decode the selected audio. Try another supported file or browser.");
  }
});
audio.addEventListener("timeupdate", () => {
  if (!audio.duration) return;
  $("seek").value = audio.currentTime / audio.duration * 1000;
  $("currentTime").textContent = fmt(audio.currentTime);
});
audio.addEventListener("play", updatePlayButton);
audio.addEventListener("pause", updatePlayButton);
audio.addEventListener("play", () => {
  const cleanedAudio = $("cleanedAudio");
  if (!cleanedAudio.paused) cleanedAudio.pause();
  $("cleanCompareBtn").setAttribute("aria-pressed", "false");
  $("cleanCompareBtn").textContent = "BEFORE / AFTER PREVIEW";
});
$("cleanedAudio").addEventListener("play", () => {
  audio.pause();
  $("cleanCompareBtn").setAttribute("aria-pressed", "true");
  $("cleanCompareBtn").textContent = "PLAY ORIGINAL TRACK";
});
$("cleanedAudio").addEventListener("pause", () => {
  if ($("cleanCompareBtn").getAttribute("aria-pressed") === "true") {
    $("cleanCompareBtn").textContent = "PLAY CLEANED TRACK";
  }
});
audio.addEventListener("ended", () => {
  updatePlayButton();
  $("trackStatus").textContent = audio.loop ? "Looping track" : "Playback finished";
});

$("playBtn").addEventListener("click", async () => {
  clearPlayerError();
  if (!currentFile) {
    audioFile.click();
    return;
  }
  try {
    initAudio();
    if (ctx.state === "suspended") await ctx.resume();
    if (audio.paused) {
      await audio.play();
      $("trackStatus").textContent = "Now playing";
    } else {
      audio.pause();
      $("trackStatus").textContent = "Paused";
    }
  } catch (error) {
    showPlayerError(`Playback could not start: ${error.message}`);
    $("trackStatus").textContent = "Playback error";
  }
});
$("stopBtn").addEventListener("click", () => {
  audio.pause();
  if (audio.src) audio.currentTime = 0;
  $("trackStatus").textContent = currentFile ? "Stopped" : "Select a track to begin";
});
$("seek").addEventListener("input", (event) => {
  if (audio.duration) audio.currentTime = Number(event.target.value) / 1000 * audio.duration;
});
$("volume").addEventListener("input", (event) => {
  $("masterVolume").value = event.target.value;
  applyMasterGain();
});
$("masterVolume").addEventListener("input", (event) => {
  $("volume").value = event.target.value;
  applyMasterGain();
});
setRange("loudnessAmount", (value) => {
  $("loudnessAmountOut").textContent = `${value} dB`;
  applyMasterGain();
});
["highVolumeToggle", "loudnessToggle"].forEach((id) => $(id).addEventListener("change", applyMasterGain));
setRange("dynamicRange", (value) => {
  $("dynamicRangeOut").textContent = `${Math.round(value)}%`;
  $("compressor").value = value / 100;
  $("compressor").dispatchEvent(new Event("input"));
});
setRange("bassVolume", (value) => {
  $("bassVolumeOut").textContent = `${value > 0 ? "+" : ""}${value} dB`;
  if (bassLevelFilter) setParam(bassLevelFilter, "gain", value);
});
setRange("trebleVolume", (value) => {
  $("trebleVolumeOut").textContent = `${value > 0 ? "+" : ""}${value} dB`;
  if (trebleFilter) setParam(trebleFilter, "gain", Number($("treble").value) + value);
});
setRange("vocalVolume", (value) => {
  $("vocalVolumeOut").textContent = `${value > 0 ? "+" : ""}${value} dB`;
  if (midFilter) setParam(midFilter, "gain", Number($("mid").value) + Number($("vocalClarity").value) + value);
});
$("agcToggle").addEventListener("change", () => {
  if ($("agcToggle").checked) {
    $("compressorToggle").checked = true;
    $("compressorToggle").dispatchEvent(new Event("change"));
    $("dynamicRange").value = Math.max(55, Number($("dynamicRange").value));
    $("dynamicRange").dispatchEvent(new Event("input"));
  }
});

const soundPresets = {
  balanced: { bass: 2, punch: 1, frequency: 90, treble: 0, mid: 0, vocal: 0, volume: 0.8, high: false, loudness: false, loudnessDb: 0, dynamic: 45, agc: false },
  studio: { bass: 1, punch: 0.5, frequency: 90, treble: 0, mid: 0, vocal: 0, volume: 0.8, high: false, loudness: false, loudnessDb: 0, dynamic: 35, agc: false },
  crystal: { bass: 1.5, punch: 0.5, frequency: 95, treble: 2, mid: 0.5, vocal: 0, volume: 0.8, high: false, loudness: false, loudnessDb: 0, dynamic: 40, agc: false },
  deep: { bass: 6, punch: 3, frequency: 70, treble: 0, mid: -1, vocal: 0, volume: 0.85, high: false, loudness: false, loudnessDb: 0, dynamic: 50, agc: false },
  smooth: { bass: 4, punch: 1.3, frequency: 85, treble: 0.5, mid: 0, vocal: 0, volume: 0.85, high: false, loudness: false, loudnessDb: 0, dynamic: 50, agc: false },
  high: { bass: 3, punch: 2, frequency: 85, treble: 0.5, mid: 0, vocal: 0, volume: 1.15, high: true, loudness: true, loudnessDb: 3, dynamic: 70, agc: true },
  vocal: { bass: 1, punch: 0.5, frequency: 95, treble: 0.5, mid: 1.5, vocal: 2, volume: 0.8, high: false, loudness: false, loudnessDb: 0, dynamic: 45, agc: false },
  old: { bass: 1.5, punch: 0.5, frequency: 90, treble: 0.5, mid: 1, vocal: 1, volume: 0.8, high: false, loudness: false, loudnessDb: 0, dynamic: 55, agc: true },
  headphones: { bass: 2, punch: 0.5, frequency: 90, treble: 1, mid: 0, vocal: 0, volume: 0.75, high: false, loudness: false, loudnessDb: 0, dynamic: 35, agc: false },
  speaker: { bass: 3, punch: 2, frequency: 85, treble: 0.5, mid: 0, vocal: 0, volume: 0.85, high: false, loudness: false, loudnessDb: 0, dynamic: 55, agc: false }
};

function setControlValue(id, value, eventName = "input") {
  const control = $(id);
  control.value = String(value);
  control.dispatchEvent(new Event(eventName));
}

function applySoundPreset(id, custom = null) {
  const preset = custom || soundPresets[id];
  if (!preset) return;
  if (rumbleFilter) setParam(rumbleFilter, "frequency", id === "smooth" ? Math.min(30, ctx.sampleRate * 0.01) : 5);
  selectedBass = Number(preset.bass);
  selectedPunch = Number(preset.punch);
  setControlValue("lowFreq", preset.frequency);
  setControlValue("bassIntensity", 45);
  setControlValue("treble", preset.treble);
  setControlValue("mid", preset.mid);
  setControlValue("vocalVolume", preset.vocal);
  setControlValue("masterVolume", preset.volume);
  setControlValue("loudnessAmount", preset.loudnessDb);
  setControlValue("dynamicRange", preset.dynamic);
  $("highVolumeToggle").checked = Boolean(preset.high);
  $("loudnessToggle").checked = Boolean(preset.loudness);
  $("agcToggle").checked = Boolean(preset.agc);
  $("highVolumeToggle").dispatchEvent(new Event("change"));
  $("loudnessToggle").dispatchEvent(new Event("change"));
  $("agcToggle").dispatchEvent(new Event("change"));
  applyMasterGain();
  if (id === "old") {
    $("restoreDenoise").checked = true;
    $("restoreClicks").checked = true;
    $("restoreVoice").checked = true;
    $("restoreNormalize").checked = true;
  }
}

function readCustomSoundPreset() {
  try {
    const stored = JSON.parse(localStorage.getItem("amuthan-sound-preset-v1") || "null");
    if (!stored || typeof stored !== "object") return null;
    const fields = ["bass", "punch", "frequency", "treble", "mid", "vocal", "volume", "loudnessDb", "dynamic"];
    if (fields.some((key) => !Number.isFinite(Number(stored[key])))) return null;
    return {
      bass: Math.max(0, Math.min(8, Number(stored.bass))),
      punch: Math.max(0, Math.min(4, Number(stored.punch))),
      frequency: Math.max(45, Math.min(150, Number(stored.frequency))),
      treble: Math.max(-12, Math.min(12, Number(stored.treble))),
      mid: Math.max(-12, Math.min(12, Number(stored.mid))),
      vocal: Math.max(-6, Math.min(6, Number(stored.vocal))),
      volume: Math.max(0, Math.min(2, Number(stored.volume))),
      high: Boolean(stored.high),
      loudness: Boolean(stored.loudness),
      loudnessDb: Math.max(0, Math.min(9, Number(stored.loudnessDb))),
      dynamic: Math.max(0, Math.min(100, Number(stored.dynamic))),
      agc: Boolean(stored.agc)
    };
  } catch (_error) {
    return null;
  }
}

let customSoundPreset = readCustomSoundPreset();
if (customSoundPreset) {
  const option = document.createElement("option");
  option.value = "custom";
  option.textContent = "My Custom Preset";
  $("soundPreset").append(option);
}
$("soundPreset").addEventListener("change", () => {
  if ($("soundPreset").value === "custom") applySoundPreset("custom", customSoundPreset);
  else applySoundPreset($("soundPreset").value);
});
$("saveSoundPreset").addEventListener("click", () => {
  customSoundPreset = {
    bass: selectedBass, punch: selectedPunch, frequency: Number($("lowFreq").value),
    treble: Number($("treble").value), mid: Number($("mid").value), vocal: Number($("vocalVolume").value),
    volume: Number($("volume").value), high: $("highVolumeToggle").checked,
    loudness: $("loudnessToggle").checked, loudnessDb: Number($("loudnessAmount").value),
    dynamic: Number($("dynamicRange").value), agc: $("agcToggle").checked
  };
  try {
    localStorage.setItem("amuthan-sound-preset-v1", JSON.stringify(customSoundPreset));
    if (!$('soundPreset').querySelector('option[value="custom"]')) {
      const option = document.createElement("option");
      option.value = "custom";
      option.textContent = "My Custom Preset";
      $("soundPreset").append(option);
    }
    $("soundPreset").value = "custom";
    $("volumeWarning").textContent = "Custom sound preset saved in this browser.";
  } catch (error) {
    $("volumeWarning").textContent = `Could not save this preset: ${error.message}`;
  }
});
$("resetAudioBtn").addEventListener("click", () => {
  if (rumbleFilter) setParam(rumbleFilter, "frequency", 5);
  document.querySelectorAll(".deck-grid input[type=range], .high-volume-panel input[type=range]").forEach((input) => {
    input.value = input.defaultValue;
    input.dispatchEvent(new Event("input"));
  });
  document.querySelectorAll(".deck-grid input[type=checkbox], .high-volume-panel input[type=checkbox]").forEach((input) => {
    input.checked = input.defaultChecked;
    input.dispatchEvent(new Event("change"));
  });
  document.querySelectorAll(".preset").forEach((button) => button.classList.remove("active"));
  applySoundPreset("balanced");
  $("soundPreset").value = "balanced";
});
$("loopBtn").addEventListener("click", () => {
  audio.loop = !audio.loop;
  $("loopBtn").textContent = audio.loop ? "↻ LOOP ON" : "↻ LOOP OFF";
  $("loopBtn").classList.toggle("on", audio.loop);
  $("loopBtn").setAttribute("aria-pressed", String(audio.loop));
});
$("exportBtn").addEventListener("click", async () => {
  clearPlayerError();
  if (!currentFile) {
    showPlayerError("Choose an audio file before recording an export.");
    return;
  }
  if (recorder && recorder.state === "recording") {
    recorder.stop();
    $("exportBtn").disabled = true;
    $("exportBtn").textContent = "FINALIZING EXPORT…";
    return;
  }
  if (!window.MediaRecorder) {
    showPlayerError("Processed audio recording is not supported by this browser.");
    return;
  }
  try {
    initAudio();
    if (ctx.state === "suspended") await ctx.resume();
    if (processedDownloadUrl) URL.revokeObjectURL(processedDownloadUrl);
    $("processedDownload").hidden = true;
    recordingChunks = [];
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
    recorder = new MediaRecorder(recordDestination.stream, mimeType ? { mimeType } : undefined);
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) recordingChunks.push(event.data);
    });
    recorder.addEventListener("stop", () => {
      $("exportBtn").disabled = false;
      $("exportBtn").textContent = "● RECORD EXPORT";
      if (!recordingChunks.length) {
        showPlayerError("No processed audio was captured. Start playback and record again.");
        return;
      }
      const type = recorder.mimeType || "audio/webm";
      const blob = new Blob(recordingChunks, { type });
      processedDownloadUrl = URL.createObjectURL(blob);
      const extension = type.includes("ogg") ? "ogg" : "webm";
      const baseName = currentFile.name.replace(/\.[^.]+$/, "");
      const link = $("processedDownload");
      link.href = processedDownloadUrl;
      link.download = `${baseName}-processed.${extension}`;
      link.hidden = false;
      $("trackStatus").textContent = "Processed recording ready to download";
    });
    recorder.start(250);
    $("exportBtn").textContent = "■ FINISH EXPORT";
    if (audio.paused) {
      if (Number.isFinite(audio.duration) && audio.currentTime >= audio.duration) audio.currentTime = 0;
      await audio.play();
    }
    $("trackStatus").textContent = "Recording processed output…";
  } catch (error) {
    if (recorder && recorder.state === "recording") recorder.stop();
    $("exportBtn").textContent = "● RECORD EXPORT";
    showPlayerError(`Processed export could not start: ${error.message}`);
  }
});
setRange("lowFreq", (value) => {
  if (bass) setParam(bass, "frequency", value);
  $("lowFreqOut").textContent = `${value} Hz`;
});
setRange("treble", (value) => {
  if (trebleFilter) setParam(trebleFilter, "gain", value + Number($("trebleVolume").value));
  $("trebleOut").textContent = `${value} dB`;
});
setRange("mid", (value) => {
  if (midFilter) setParam(midFilter, "gain", value + Number($("vocalClarity").value) + Number($("vocalVolume").value));
  $("midOut").textContent = `${value} dB`;
});
const visibleEqIndexes = [0, 2, 6, 10, 15];
eqIds.forEach((id, index) => setRange(id, (value) => {
  const bandIndex = visibleEqIndexes[index];
  eqBandValues[bandIndex] = value;
  if (eqNodes[bandIndex]) setParam(eqNodes[bandIndex], "gain", $("eqToggle").getAttribute("aria-pressed") === "true" ? value : 0);
}));
$("eqToggle").addEventListener("click", () => {
  const enabled = $("eqToggle").getAttribute("aria-pressed") !== "true";
  $("eqToggle").setAttribute("aria-pressed", String(enabled));
  $("eqToggle").textContent = enabled ? "EQUALIZER ON" : "EQUALIZER OFF";
  $("eqToggle").classList.toggle("on", enabled);
  eqNodes.forEach((filter, index) => setParam(filter, "gain", enabled ? eqBandValues[index] : 0));
});
$("eqReset").addEventListener("click", () => {
  eqBandValues.fill(0);
  eqIds.forEach((id) => { $(id).value = 0; });
  document.querySelectorAll("[data-eq-index]").forEach((input) => { input.value = 0; });
  eqNodes.forEach((filter) => setParam(filter, "gain", 0));
  localStorage.removeItem("amuthan-eq-custom");
});

function bindToggleRange(toggleId, rangeId, outputId, apply, format = (v) => `${Math.round(v * 100)}%`) {
  const toggle = $(toggleId);
  const range = $(rangeId);
  const update = () => {
    const value = Number(range.value);
    $(outputId).textContent = format(value);
    apply(toggle.checked ? value : 0);
  };
  range.addEventListener("input", update);
  toggle.addEventListener("change", update);
}
bindToggleRange("echoToggle", "echo", "echoOut", (value) => {
  if (!delayWet) return;
  setParam(delayWet, "gain", isOriginalPreview() ? 0 : value * 0.65);
  setParam(delayFeedback, "gain", Math.min(0.52, value * 0.72));
});
bindToggleRange("delayToggle", "delayLevel", "delayOut", (value) => {
  if (!slapWet) return;
  setParam(slapWet, "gain", isOriginalPreview() ? 0 : value * 0.5);
  setParam(slapFeedback, "gain", Math.min(0.4, value * 0.55));
});
bindToggleRange("reverbToggle", "reverb", "reverbOut", (value) => {
  if (reverbWet) setParam(reverbWet, "gain", isOriginalPreview() ? 0 : value * 0.55);
});
bindToggleRange("surroundToggle", "surround", "surroundOut", (value) => {
  if (surroundWet) setParam(surroundWet, "gain", isOriginalPreview() ? 0 : value * 0.45);
  if (surroundPanner) {
    const x = value * 1.5;
    setParam(surroundPanner, "positionX", x);
  }
});
function updateStereoWidth() {
  if (!widthGains) return;
  const width = $("stereoToggle").checked ? Number($("stereo").value) * 2 : 1;
  const direct = (1 + width) / 2;
  const cross = (1 - width) / 2;
  setParam(widthGains[0], "gain", direct);
  setParam(widthGains[1], "gain", cross);
  setParam(widthGains[2], "gain", cross);
  setParam(widthGains[3], "gain", direct);
}
bindToggleRange("stereoToggle", "stereo", "stereoOut", (value) => {
  updateStereoWidth();
  $("stereoOut").textContent = `${Math.round(value * 100)}%`;
});

function applyBass(baseBass, basePunch) {
  const intensity = Number($("bassIntensity").value) / 45;
  const bassAmount = Math.min(8, baseBass * intensity);
  const punchAmount = Math.min(4, basePunch * intensity);
  if (bass) setParam(bass, "gain", bassAmount);
  if (punch) setParam(punch, "gain", punchAmount);
  $("bassValue").textContent = `+${bassAmount.toFixed(1).replace(/\.0$/, "")}`;
  $("punchValue").textContent = `+${punchAmount.toFixed(1).replace(/\.0$/, "")}`;
}
let selectedBass = 4, selectedPunch = 2;
setRange("bassIntensity", (value) => {
  $("bassIntensityOut").textContent = `${value}%`;
  applyBass(selectedBass, selectedPunch);
});
document.querySelectorAll(".preset").forEach((button) => button.addEventListener("click", () => {
  document.querySelectorAll(".preset").forEach((item) => item.classList.remove("active"));
  button.classList.add("active");
  const presets = {
    normal: [2, 1, 90], deep: [6, 3, 75], ultra: [8, 3.5, 65],
    boost: [5.5, 2, 95], super: [7, 3, 80], soft: [1, 0.5, 100],
    clean: [2.4, 0.8, 90], dj: [5, 2.5, 85]
  };
  if (!presets[button.dataset.preset]) return;
  [selectedBass, selectedPunch] = presets[button.dataset.preset];
  $("lowFreq").value = presets[button.dataset.preset][2];
  $("lowFreq").dispatchEvent(new Event("input"));
  applyBass(selectedBass, selectedPunch);
}));
function analyzeBassRatio(buffer) {
  const sampleRate = buffer.sampleRate;
  const stride = Math.max(1, Math.floor(sampleRate / 8000));
  const effectiveRate = sampleRate / stride;
  const alphaLow = 1 - Math.exp(-2 * Math.PI * 150 / effectiveRate);
  const alphaRumble = 1 - Math.exp(-2 * Math.PI * 30 / effectiveRate);
  let bassEnergy = 0, totalEnergy = 0, count = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    let low = 0, rumble = 0;
    for (let i = 0; i < samples.length; i += stride) {
      const sample = samples[i];
      low += alphaLow * (sample - low);
      rumble += alphaRumble * (sample - rumble);
      const band = low - rumble;
      bassEnergy += band * band;
      totalEnergy += sample * sample;
      count++;
    }
  }
  return Math.sqrt(bassEnergy / Math.max(1, count)) / Math.max(1e-6, Math.sqrt(totalEnergy / Math.max(1, count)));
}
$("smoothBassBtn").addEventListener("click", async () => {
  if (!currentFile) {
    $("smoothBassStatus").textContent = "Load a track before applying the analyzed bass boost.";
    return;
  }
  const button = $("smoothBassBtn");
  button.disabled = true;
  $("smoothBassStatus").textContent = "Analyzing low-frequency energy locally…";
  try {
    const buffer = await ensureDecodedTrack();
    const ratio = analyzeBassRatio(buffer);
    selectedBass = Math.max(2, Math.min(6, 6 - ratio * 10));
    selectedPunch = Math.max(0.7, Math.min(2, selectedBass * 0.3));
    $("bassIntensity").value = "45";
    $("bassIntensity").dispatchEvent(new Event("input"));
    $("lowFreq").value = "85";
    $("lowFreq").dispatchEvent(new Event("input"));
    if (rumbleFilter) setParam(rumbleFilter, "frequency", Math.min(30, buffer.sampleRate * 0.01));
    $("smoothBassStatus").textContent = `Measured low-band ratio ${(ratio * 100).toFixed(1)}%; applied a capped ${selectedBass.toFixed(1)} dB bass shelf and ${Math.min(30, buffer.sampleRate * 0.01).toFixed(0)} Hz rumble cut. The final limiter remains active.`;
  } catch (error) {
    $("smoothBassStatus").textContent = `Bass analysis failed: ${error.message}`;
  } finally {
    button.disabled = false;
  }
});

setRange("compressor", (value) => {
  $("compressorOut").textContent = `${Math.round(value * 100)}%`;
  if (!compressor) return;
  compressor.threshold.value = -6 - value * 24;
  compressor.ratio.value = 1 + value * 11;
});
$("compressorToggle").addEventListener("change", () => {
  if (compDry && compWet) {
    setParam(compDry, "gain", isOriginalPreview() ? 0 : ($("compressorToggle").checked ? 0 : 1));
    setParam(compWet, "gain", isOriginalPreview() ? 0 : ($("compressorToggle").checked ? 1 : 0));
  }
});
setRange("limiter", (value) => {
  $("limiterOut").textContent = `${value} dB`;
  if (limiter) {
    limiter.threshold.value = $("limiterToggle").checked ? value : 0;
    limiter.ratio.value = $("limiterToggle").checked ? 20 : 1;
  }
});
$("limiterToggle").addEventListener("change", () => {
  if (limiter) {
    limiter.threshold.value = $("limiterToggle").checked ? Number($("limiter").value) : 0;
    limiter.ratio.value = $("limiterToggle").checked ? 20 : 1;
  }
});
setRange("normalizer", (value) => {
  $("normalizerOut").textContent = `${value > 0 ? "+" : ""}${value} dB`;
  if (normalizerGain) applyNormalization(value);
});
$("normalizerToggle").addEventListener("change", async () => {
  if (!$("normalizerToggle").checked) {
    if (normalizerGain) setParam(normalizerGain, "gain", 1);
    return;
  }
  try {
    await ensureDecodedTrack();
    if (normalizerGain) applyNormalization(Number($("normalizer").value));
  } catch (error) {
    $("normalizerToggle").checked = false;
    showPlayerError(`Normalizer could not analyze this track: ${error.message}`);
  }
});
function applyNormalization(trimDb) {
  const autoDb = $("normalizerToggle").checked ? Math.min(6, Math.max(-12, -1 - trackPeakDb)) : 0;
  setParam(normalizerGain, "gain", Math.pow(10, (autoDb + trimDb) / 20));
}
setRange("pitch", (value) => {
  $("pitchOut").textContent = `${value > 0 ? "+" : ""}${value} st`;
  audio.playbackRate = Math.pow(2, value / 12);
});
$("compareBtn").addEventListener("click", () => {
  if (!audioReady) {
    showPlayerError("Start playback once to initialize the audio engine before comparing.");
    return;
  }
  const showOriginal = $("compareBtn").getAttribute("aria-pressed") === "true";
  const compressorEnabled = $("compressorToggle").checked;
  if (showOriginal) {
    setParam(dryGain, "gain", 0, 0.02);
    setParam(compDry, "gain", compressorEnabled ? 0 : 1, 0.02);
    setParam(compWet, "gain", compressorEnabled ? 1 : 0, 0.02);
    setParam(delayWet, "gain", $("echoToggle").checked ? Number($("echo").value) * 0.65 : 0, 0.02);
    setParam(slapWet, "gain", $("delayToggle").checked ? Number($("delayLevel").value) * 0.5 : 0, 0.02);
    setParam(reverbWet, "gain", $("reverbToggle").checked ? Number($("reverb").value) * 0.55 : 0, 0.02);
    setParam(surroundWet, "gain", $("surroundToggle").checked ? Number($("surround").value) * 0.45 : 0, 0.02);
    setParam(flangerWet, "gain", $("flangerToggle").checked ? Number($("flanger").value) * 0.5 : 0, 0.02);
    setParam(chorusWet, "gain", $("chorusToggle").checked ? Number($("chorus").value) * 0.45 : 0, 0.02);
    setParam(phaserWet, "gain", $("phaserToggle").checked ? Number($("phaser").value) * 0.55 : 0, 0.02);
  } else {
    setParam(dryGain, "gain", 1, 0.02);
    setParam(compDry, "gain", 0, 0.02);
    setParam(compWet, "gain", 0, 0.02);
    setParam(delayWet, "gain", 0, 0.02);
    setParam(slapWet, "gain", 0, 0.02);
    setParam(reverbWet, "gain", 0, 0.02);
    setParam(surroundWet, "gain", 0, 0.02);
    setParam(flangerWet, "gain", 0, 0.02);
    setParam(chorusWet, "gain", 0, 0.02);
    setParam(phaserWet, "gain", 0, 0.02);
  }
  $("compareBtn").setAttribute("aria-pressed", String(!showOriginal));
  $("compareBtn").textContent = showOriginal ? "BEFORE / AFTER: AFTER" : "BEFORE / AFTER: BEFORE";
});

function drawWaveform(buffer) {
  const canvas = $("waveform");
  const context = canvas.getContext("2d");
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, height);
  context.strokeStyle = "#00eaff";
  context.shadowColor = "#8d4dff";
  context.shadowBlur = 7;
  context.lineWidth = 1.5;
  context.beginPath();
  const samples = buffer ? buffer.getChannelData(0) : null;
  const step = samples ? Math.max(1, Math.floor(samples.length / width)) : 1;
  for (let x = 0; x < width; x++) {
    let amplitude = 0;
    if (samples) {
      const start = x * step;
      for (let j = start; j < Math.min(start + step, samples.length); j++) amplitude = Math.max(amplitude, Math.abs(samples[j]));
    }
    const peak = samples ? amplitude * height * 0.44 : (Math.sin(x * 0.16) * 0.08 + 0.12) * height;
    context.moveTo(x, height / 2 - peak);
    context.lineTo(x, height / 2 + peak);
  }
  context.stroke();
}

async function ensureDecodedTrack() {
  if (decodedTrack) return decodedTrack;
  if (!currentFile) throw new Error("Choose an audio file first.");
  const file = currentFile;
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) throw new Error("Web Audio API is not supported by this browser.");
  if (!ctx) ctx = new AudioContext();
  const bytes = await file.arrayBuffer();
  const buffer = await ctx.decodeAudioData(bytes.slice(0));
  let peak = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  }
  if (currentFile === file) {
    decodedTrack = buffer;
    trackPeakDb = peak > 0 ? 20 * Math.log10(peak) : 0;
    drawWaveform(buffer);
  }
  return buffer;
}

function yieldToBrowser() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function makeOutputBuffer(input, channelCount = input.numberOfChannels) {
  return new AudioBuffer({
    length: input.length,
    numberOfChannels: channelCount,
    sampleRate: input.sampleRate
  });
}

async function createCenterVocalStems(input) {
  const vocals = makeOutputBuffer(input, 2);
  const instrumental = makeOutputBuffer(input, 2);
  const left = input.getChannelData(0);
  const right = input.numberOfChannels > 1 ? input.getChannelData(1) : left;
  const vocalL = vocals.getChannelData(0), vocalR = vocals.getChannelData(1);
  const musicL = instrumental.getChannelData(0), musicR = instrumental.getChannelData(1);
  const chunkSize = 262144;
  const highPassAlpha = (1 / (2 * Math.PI * 250)) / ((1 / (2 * Math.PI * 250)) + 1 / input.sampleRate);
  const lowPassAlpha = (1 / input.sampleRate) / ((1 / (2 * Math.PI * 4200)) + 1 / input.sampleRate);
  let previousInput = 0, previousHigh = 0, lowPassState = 0;
  for (let start = 0; start < input.length; start += chunkSize) {
    const end = Math.min(start + chunkSize, input.length);
    for (let i = start; i < end; i++) {
      if (input.numberOfChannels > 1) {
        const center = (left[i] + right[i]) * 0.5;
        const side = (left[i] - right[i]) * 0.5;
        vocalL[i] = center;
        vocalR[i] = center;
        musicL[i] = side;
        musicR[i] = -side;
      } else {
        const inputSample = left[i];
        const high = highPassAlpha * (previousHigh + inputSample - previousInput);
        lowPassState += lowPassAlpha * (high - lowPassState);
        previousInput = inputSample;
        previousHigh = high;
        vocalL[i] = lowPassState * 0.7;
        vocalR[i] = lowPassState * 0.7;
        musicL[i] = inputSample - vocalL[i];
        musicR[i] = musicL[i];
      }
    }
    updateProgress(Math.round(end / input.length * 90), "Estimating center-panned vocals and side content…");
    await yieldToBrowser();
  }
  return { vocals, instrumental };
}

async function createTransientStems(input) {
  const drums = makeOutputBuffer(input);
  const music = makeOutputBuffer(input);
  const windowSize = 512;
  let totalRms = 0, windows = 0;
  const channels = Array.from({ length: input.numberOfChannels }, (_, i) => input.getChannelData(i));
  const rmsByWindow = new Float32Array(Math.ceil(input.length / windowSize));
  for (let w = 0; w < rmsByWindow.length; w++) {
    const start = w * windowSize;
    const end = Math.min(start + windowSize, input.length);
    let sum = 0, count = 0;
    for (const channel of channels) {
      for (let i = start; i < end; i++) {
        const sample = channel[i];
        sum += sample * sample;
        count++;
      }
    }
    const rms = Math.sqrt(sum / Math.max(1, count));
    rmsByWindow[w] = rms;
    totalRms += rms;
    windows++;
    if (w % 512 === 0) {
      updateProgress(5 + Math.round((w + 1) / rmsByWindow.length * 10), "Measuring local audio dynamics…");
      await yieldToBrowser();
    }
  }
  const average = totalRms / Math.max(1, windows);
  const outputsDrum = Array.from({ length: input.numberOfChannels }, (_, i) => drums.getChannelData(i));
  const outputsMusic = Array.from({ length: input.numberOfChannels }, (_, i) => music.getChannelData(i));
  for (let w = 0; w < rmsByWindow.length; w++) {
    const previous = rmsByWindow[Math.max(0, w - 1)];
    const current = rmsByWindow[w];
    const next = rmsByWindow[Math.min(rmsByWindow.length - 1, w + 1)];
    const rise = Math.max(0, current - previous);
    const transient = Math.max(0, current - average * 0.72);
    const strength = Math.min(0.82, Math.max(0, (rise * 2.2 + transient * 0.55) / Math.max(average, 0.00001)));
    const mask = Math.min(1, strength * 0.82 + (next > current * 1.5 ? 0.12 : 0));
    const start = w * windowSize;
    const end = Math.min(start + windowSize, input.length);
    for (let channel = 0; channel < channels.length; channel++) {
      for (let i = start; i < end; i++) {
        const estimate = channels[channel][i] * mask;
        outputsDrum[channel][i] = estimate;
        outputsMusic[channel][i] = channels[channel][i] - estimate;
      }
    }
    if (w % 256 === 0) {
      updateProgress(10 + Math.round((w + 1) / rmsByWindow.length * 80), "Detecting transient and rhythmic energy…");
      await yieldToBrowser();
    }
  }
  return { drums, music };
}

function updateProgress(value, message) {
  $("processingProgress").value = value;
  $("processingMessage").textContent = message;
}

function encodeWav(buffer) {
  const channels = buffer.numberOfChannels;
  const samples = buffer.length;
  const bytesPerSample = 2;
  const dataLength = samples * channels * bytesPerSample;
  const arrayBuffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(arrayBuffer);
  const writeString = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, dataLength, true);
  let offset = 44;
  const channelData = Array.from({ length: channels }, (_, i) => buffer.getChannelData(i));
  for (let i = 0; i < samples; i++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = Math.max(-1, Math.min(1, channelData[channel][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += bytesPerSample;
    }
  }
  return new Blob([arrayBuffer], { type: "audio/wav" });
}

function createStemCard(name, description, buffer) {
  const url = URL.createObjectURL(encodeWav(buffer));
  createStemCardFromUrl(name, description, url, `${(currentFile ? currentFile.name.replace(/\.[^.]+$/, "") : "track")}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.wav`, true);
}

function createStemCardFromUrl(name, description, url, downloadFilename, owned = false) {
  const card = document.createElement("article");
  card.className = "stem";
  const title = document.createElement("b");
  title.textContent = name;
  const detail = document.createElement("small");
  detail.textContent = description;
  const player = document.createElement("audio");
  player.preload = "none";
  player.src = url;
  const controls = document.createElement("div");
  controls.className = "stem-controls";
  const play = document.createElement("button");
  play.type = "button";
  play.textContent = "▶ PREVIEW";
  play.addEventListener("click", async () => {
    try {
      if (player.paused) {
        stemPlayers.forEach((stem) => { if (stem.audio !== player) stem.audio.pause(); });
        await player.play();
        play.textContent = "Ⅱ PAUSE";
      } else {
        player.pause();
        play.textContent = "▶ PREVIEW";
      }
    } catch (error) {
      showPlayerError(`Stem preview failed: ${error.message}`);
    }
  });
  player.addEventListener("ended", () => { play.textContent = "▶ PREVIEW"; });
  player.addEventListener("pause", () => { play.textContent = "▶ PREVIEW"; });
  const muteLabel = document.createElement("label");
  muteLabel.className = "stem-check";
  const mute = document.createElement("input");
  mute.type = "checkbox";
  muteLabel.append(mute, document.createTextNode(" MUTE"));
  mute.addEventListener("change", () => {
    player.muted = mute.checked;
    updateSoloState();
  });
  const soloLabel = document.createElement("label");
  soloLabel.className = "stem-check";
  const solo = document.createElement("input");
  solo.type = "checkbox";
  soloLabel.append(solo, document.createTextNode(" SOLO"));
  solo.addEventListener("change", updateSoloState);
  const volume = document.createElement("input");
  volume.type = "range";
  volume.min = "0";
  volume.max = "1";
  volume.step = ".01";
  volume.value = "1";
  volume.setAttribute("aria-label", `${name} volume`);
  volume.addEventListener("input", () => { player.volume = Number(volume.value); });
  const download = document.createElement("a");
  download.className = "stem-download";
  download.href = url;
  download.download = downloadFilename;
  download.textContent = "⬇ DOWNLOAD WAV";
  controls.append(play, muteLabel, soloLabel);
  card.append(title, detail, controls, volume, download);
  stemGrid.append(card);
  stemPlayers.push({ audio: player, mute, solo, url, owned });
}

function updateSoloState() {
  const soloed = stemPlayers.filter((stem) => stem.solo.checked);
  stemPlayers.forEach((stem) => {
    stem.audio.muted = stem.mute.checked || (soloed.length > 0 && !stem.solo.checked);
  });
}

separationButtons.forEach((button) => button.addEventListener("click", async () => {
  if (!currentFile || processing) {
    if (!currentFile) showPlayerError("Choose an audio file before separating stems.");
    return;
  }
  processing = true;
  separationButtons.forEach((item) => { item.disabled = true; });
  $("processingStatus").hidden = false;
  $("processingProgress").value = 0;
  clearPlayerError();
  try {
    const input = await ensureDecodedTrack();
    updateProgress(5, "Preparing local audio buffers…");
    let stems;
    if (button.dataset.separation === "demucs") {
      if (location.protocol === "file:") {
        throw new Error("Run start.bat and open the studio at http://127.0.0.1:8765 to use local AI separation.");
      }
      $("processingProgress").value = 0;
      $("processingMessage").textContent = "Local Demucs is separating stems. Duration depends on track length and CPU; the optional model may need a first-run download.";
      const response = await fetch(apiUrl("/api/separate"), {
        method: "POST",
        body: formAudio(encodeWav(input), currentFile.name)
      });
      if (!response.ok) throw new Error(await responseError(response));
      const result = await response.json();
      const stemNames = ["vocals", "drums", "bass", "other", "instrumental"];
      revokeStemUrls();
      stemGrid.replaceChildren();
      stemNames.forEach((name) => {
        const url = apiUrl(`/api/stems/${encodeURIComponent(result.job_id)}/${name}`);
        const title = name === "other" ? "OTHER INSTRUMENTS" : name.toUpperCase();
        createStemCardFromUrl(title, "Demucs AI stem · locally processed WAV", url, `${currentFile.name.replace(/\.[^.]+$/, "")}-${name}.wav`);
      });
      updateProgress(100, "Demucs AI stems are ready for individual preview, mute, solo, volume and download.");
      return;
    } else if (button.dataset.separation === "drum") {
      stems = await createTransientStems(input);
      updateProgress(96, "Building downloadable WAV stems…");
      revokeStemUrls();
      stemGrid.replaceChildren();
      createStemCard("DRUMS / RHYTHM", "Transient-focused estimate", stems.drums);
      createStemCard("MUSIC (DRUMS REDUCED)", "Residual after estimated transients", stems.music);
    } else {
      stems = await createCenterVocalStems(input);
      updateProgress(96, "Building downloadable WAV stems…");
      revokeStemUrls();
      stemGrid.replaceChildren();
      if (button.dataset.separation === "music") {
        createStemCard("INSTRUMENTAL", "Side-channel instrumental estimate", stems.instrumental);
        createStemCard("CENTER RESIDUAL", "Center-panned vocal estimate", stems.vocals);
      } else {
        createStemCard("VOCALS", "Center-panned vocal estimate", stems.vocals);
        createStemCard("INSTRUMENTAL", "Side-channel instrumental estimate", stems.instrumental);
      }
    }
    updateProgress(100, "Done — preview, mute, solo, adjust volume or download each WAV stem.");
  } catch (error) {
    showPlayerError(`Stem processing failed: ${error.message}`);
    $("processingMessage").textContent = "Processing failed. Try a shorter or different audio file.";
  } finally {
    processing = false;
    separationButtons.forEach((item) => { item.disabled = false; });
  }
}));

function drawVisualizer() {
  const canvas = $("visualizer");
  const context = canvas.getContext("2d");
  const data = new Uint8Array(analyser.frequencyBinCount);
  function frame() {
    requestAnimationFrame(frame);
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    analyser.getByteFrequencyData(data);
    const bars = 72, gap = 3, step = Math.max(1, Math.floor(data.length / bars));
    const barWidth = (width - (bars - 1) * gap) / bars;
    for (let i = 0; i < bars; i++) {
      const value = data[i * step] / 255;
      const barHeight = Math.max(3, value * height * 0.82);
      const x = i * (barWidth + gap), y = (height - barHeight) / 2;
      const gradient = context.createLinearGradient(0, y, 0, y + barHeight);
      gradient.addColorStop(0, "#00eaff");
      gradient.addColorStop(0.5, "#a34dff");
      gradient.addColorStop(1, "#ff2bd6");
      context.fillStyle = gradient;
      context.shadowBlur = 10;
      context.shadowColor = "#8d4dff";
      context.fillRect(x, y, barWidth, barHeight);
    }
    let low = 0;
    for (let i = 0; i < 10; i++) low += data[i];
    low /= 10;
    const cone = document.querySelector(".cone");
    if (cone) cone.style.transform = `scale(${1 + low / 255 * 0.2})`;
  }
  frame();
}

function drawIdleVisualizer() {
  const canvas = $("visualizer");
  const context = canvas.getContext("2d");
  function frame(time) {
    if (!audioReady) {
      requestAnimationFrame(frame);
      const width = canvas.clientWidth, height = canvas.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      if (!width || !height) return;
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);
      const bars = 64, gap = 3, barWidth = (width - (bars - 1) * gap) / bars;
      for (let i = 0; i < bars; i++) {
        const heightValue = 4 + (Math.sin(time / 500 + i * 0.31) + 1) * 7;
        const gradient = context.createLinearGradient(0, height / 2 - heightValue, 0, height / 2 + heightValue);
        gradient.addColorStop(0, "#00eaff");
        gradient.addColorStop(1, "#ff2bd6");
        context.fillStyle = gradient;
        context.fillRect(i * (barWidth + gap), height / 2 - heightValue, barWidth, heightValue * 2);
      }
    }
  }
  requestAnimationFrame(frame);
}
drawIdleVisualizer();

const heroEq = $("heroEq");
for (let i = 0; i < 42; i++) {
  const bar = document.createElement("i");
  bar.style.height = `${10 + Math.random() * 70}%`;
  heroEq.append(bar);
}
setInterval(() => {
  const bars = [...heroEq.children];
  if (audioReady && !audio.paused) {
    const spectrum = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(spectrum);
    bars.forEach((bar, index) => {
      const bin = Math.min(spectrum.length - 1, Math.floor(index / bars.length * 180));
      bar.style.height = `${Math.max(5, spectrum[bin] / 255 * 100)}%`;
    });
  } else {
    bars.forEach((bar, index) => {
      bar.style.height = `${8 + (Math.sin(Date.now() / 360 + index * 0.62) + 1) * 9}%`;
    });
  }
}, 100);
window.addEventListener("resize", () => drawWaveform(decodedTrack));

function openLibraryDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("This browser does not support local music storage."));
      return;
    }
    const request = indexedDB.open("dj-amuthan-studio", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("tracks")) {
        request.result.createObjectStore("tracks", { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open local music library."));
  });
}

function libraryTransaction(mode, action) {
  return new Promise((resolve, reject) => {
    const tx = libraryDb.transaction("tracks", mode);
    const request = action(tx.objectStore("tracks"));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Local library storage failed."));
  });
}

function supportedAudioFile(file) {
  return file && (file.type.startsWith("audio/") || /\.(mp3|wav|flac|ogg|m4a|aac)$/i.test(file.name));
}
function readStoredPlaylists() {
  try {
    const stored = JSON.parse(localStorage.getItem("amuthan-playlists-v1") || "{}");
    return stored && typeof stored === "object" ? stored : {};
  } catch (_error) {
    return {};
  }
}

async function addLibraryFiles(files) {
  const valid = files.filter(supportedAudioFile);
  if (!valid.length) {
    $("libraryMessage").textContent = "Choose MP3, WAV, FLAC, OGG, M4A or AAC audio files.";
    return;
  }
  try {
    for (const file of valid) {
      const id = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const relativePath = file.webkitRelativePath || "";
      const pathFolder = relativePath.includes("/") ? relativePath.split("/").slice(0, -1).join("/") : "";
      const entry = { id, name: file.name, file, relativePath, folder: currentFolder !== "All Folders" ? currentFolder : (pathFolder || "Unsorted"), playlist: currentPlaylist === "All Tracks" ? "All Tracks" : currentPlaylist };
      musicLibrary.push(entry);
      if (libraryDb) await libraryTransaction("readwrite", (store) => store.put({ id, name: file.name, file, relativePath: entry.relativePath, folder: entry.folder, playlist: entry.playlist }));
    }
    $("libraryMessage").textContent = `Added ${valid.length} track${valid.length === 1 ? "" : "s"} to your local library.`;
    refreshQueue();
    renderLibrary();
  } catch (error) {
    $("libraryMessage").textContent = `Library storage error: ${error.message}`;
  }
}

async function initializeLibrary() {
  try {
    libraryDb = await openLibraryDb();
    const stored = await libraryTransaction("readonly", (store) => store.getAll());
    musicLibrary = stored.map((item) => ({ ...item, file: item.file }));
    renderPlaylistOptions();
    renderFolderOptions();
    refreshQueue();
    renderLibrary();
  } catch (error) {
    $("libraryMessage").textContent = `Local library unavailable: ${error.message} You can still load and play individual tracks.`;
  }
}

function getVisibleEntries() {
  const query = $("librarySearch").value.trim().toLowerCase();
  const entries = musicLibrary.filter((entry) => {
    const matchesPlaylist = currentPlaylist === "All Tracks" || entry.playlist === currentPlaylist;
    const matchesFolder = currentFolder === "All Folders" || entry.folder === currentFolder;
    return matchesPlaylist && matchesFolder && (!query || `${entry.name} ${entry.relativePath || ""}`.toLowerCase().includes(query));
  });
  const order = readStoredPlaylists()[currentPlaylist];
  if (!Array.isArray(order) || !order.length) return entries;
  const rank = new Map(order.map((id, index) => [id, index]));
  return entries.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
}

function refreshQueue() {
  queueIds = getVisibleEntries().map((entry) => entry.id);
  currentQueueIndex = queueIds.indexOf(currentTrackId);
  renderLibrary();
}

function renderPlaylistOptions() {
  const select = $("playlistSelect");
  const playlists = new Set(["All Tracks", ...musicLibrary.map((entry) => entry.playlist).filter(Boolean)]);
  const stored = readStoredPlaylists();
  Object.keys(stored).forEach((name) => playlists.add(name));
  select.replaceChildren(...[...playlists].map((name) => {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    return option;
  }));
  select.value = currentPlaylist;
}

function renderFolderOptions() {
  const select = $("folderSelect");
  const folders = new Set(["All Folders", ...musicLibrary.map((entry) => entry.folder).filter(Boolean)]);
  select.replaceChildren(...[...folders].map((name) => {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    return option;
  }));
  select.value = currentFolder;
}

function renderLibrary() {
  if (!$("libraryList")) return;
  const list = $("libraryList");
  list.replaceChildren();
  const entries = getVisibleEntries();
  entries.forEach((entry) => {
    const row = document.createElement("div");
    row.className = `library-row${entry.id === currentTrackId ? " selected" : ""}`;
    row.setAttribute("role", "listitem");
    const title = document.createElement("button");
    title.type = "button";
    title.className = "library-track";
    title.textContent = entry.name;
    title.title = entry.relativePath || entry.name;
    title.addEventListener("click", () => playLibraryTrack(entry.id));
    const folder = document.createElement("small");
    folder.textContent = [entry.folder, entry.relativePath].filter(Boolean).join(" · ") || entry.playlist || "Local file";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-track";
    remove.textContent = "REMOVE";
    remove.addEventListener("click", async () => {
      musicLibrary = musicLibrary.filter((item) => item.id !== entry.id);
      if (libraryDb) await libraryTransaction("readwrite", (store) => store.delete(entry.id));
      refreshQueue();
    });
    row.append(title, folder, remove);
    list.append(row);
  });
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "library-empty";
    empty.textContent = "No matching tracks yet.";
    list.append(empty);
  }
}

function loadTrackFile(file, trackId = null, autoplay = false) {
  if (!supportedAudioFile(file)) {
    showPlayerError("Choose a supported audio file (MP3, WAV, FLAC, OGG, M4A or AAC).");
    return;
  }
  clearPlayerError();
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  if (recorder && recorder.state === "recording") recorder.stop();
  revokeStemUrls();
  fileUrl = URL.createObjectURL(file);
  currentFile = file;
  currentTrackId = trackId;
  decodedTrack = null;
  audio.pause();
  audio.src = fileUrl;
  audio.load();
  $("fileName").textContent = file.name;
  $("trackTitle").textContent = file.name.toUpperCase();
  $("trackStatus").textContent = "Loading audio metadata…";
  $("seek").value = 0;
  $("currentTime").textContent = "0:00";
  $("duration").textContent = "0:00";
  $("stemGrid").innerHTML = '<div class="stem-placeholder">Track ready. Choose a separation operation to create local DSP estimates.</div>';
  $("restoredAudio").hidden = true;
  $("restoredDownload").hidden = true;
  const cleanedAudio = $("cleanedAudio");
  cleanedAudio.pause();
  if (cleanedAudio.dataset.url) URL.revokeObjectURL(cleanedAudio.dataset.url);
  cleanedAudio.removeAttribute("src");
  cleanedAudio.dataset.url = "";
  cleanedAudio.load();
  cleanedAudio.hidden = true;
  $("cleanedDownload").hidden = true;
  $("cleanedDownload").textContent = "DOWNLOAD CLEANED WAV";
  $("cleanCompareBtn").setAttribute("aria-pressed", "false");
  $("cleanCompareBtn").textContent = "BEFORE / AFTER PREVIEW";
  $("cleanerReport").hidden = true;
  $("cleanerStatus").textContent = "New track loaded. Run Sound Cleaner or Auto Audio Repair to create a matching preview.";
  $("masteredAudio").hidden = true;
  $("masteredDownload").hidden = true;
  $("processedDownload").hidden = true;
  $("recreatedAudio").hidden = true;
  $("recreatedDownload").hidden = true;
  $("compareBtn").setAttribute("aria-pressed", "false");
  $("compareBtn").textContent = "BEFORE / AFTER: AFTER";
  drawWaveform(null);
  renderLibrary();
  if (autoplay) {
    audio.addEventListener("canplay", async function playWhenReady() {
      audio.removeEventListener("canplay", playWhenReady);
      try {
        initAudio();
        if (ctx.state === "suspended") await ctx.resume();
        await audio.play();
      } catch (error) {
        showPlayerError(`Playback could not start: ${error.message}`);
      }
    });
  }
}

async function playLibraryTrack(id, autoplay = true) {
  const entry = musicLibrary.find((item) => item.id === id);
  if (!entry || !entry.file) {
    $("libraryMessage").textContent = "This saved playlist entry has no local file. Add the song again to restore it.";
    return;
  }
  refreshQueue();
  currentQueueIndex = queueIds.indexOf(id);
  loadTrackFile(entry.file, entry.id, autoplay);
}

async function moveQueue(direction) {
  if (!queueIds.length) {
    showPlayerError("Add tracks to your library before using next/previous.");
    return;
  }
  let nextIndex;
  if (shuffleEnabled && queueIds.length > 1) {
    const choices = queueIds.map((_, index) => index).filter((index) => index !== currentQueueIndex);
    nextIndex = choices[Math.floor(Math.random() * choices.length)];
  } else {
    nextIndex = currentQueueIndex < 0 ? (direction > 0 ? 0 : queueIds.length - 1) : currentQueueIndex + direction;
  }
  if (nextIndex < 0 || nextIndex >= queueIds.length) {
    if (repeatMode === 2) nextIndex = (nextIndex + queueIds.length) % queueIds.length;
    else {
      audio.pause();
      return;
    }
  }
  await playLibraryTrack(queueIds[nextIndex], true);
}

$("libraryFiles").addEventListener("change", (event) => addLibraryFiles(Array.from(event.target.files || [])));
$("folderFiles").addEventListener("change", (event) => addLibraryFiles(Array.from(event.target.files || [])));
$("librarySearch").addEventListener("input", refreshQueue);
$("playlistSelect").addEventListener("change", (event) => {
  currentPlaylist = event.target.value;
  refreshQueue();
});
$("folderSelect").addEventListener("change", (event) => {
  currentFolder = event.target.value;
  refreshQueue();
});
$("newPlaylistBtn").addEventListener("click", () => {
  const name = window.prompt("Playlist name / பட்டியல் பெயர்:");
  if (!name || !name.trim()) return;
  currentPlaylist = name.trim().slice(0, 60);
  const playlists = readStoredPlaylists();
  playlists[currentPlaylist] = playlists[currentPlaylist] || [];
  localStorage.setItem("amuthan-playlists-v1", JSON.stringify(playlists));
  renderPlaylistOptions();
  $("playlistSelect").value = currentPlaylist;
  refreshQueue();
});
$("newFolderBtn").addEventListener("click", () => {
  const name = window.prompt("Library folder name / கோப்புறை பெயர்:");
  if (!name || !name.trim()) return;
  currentFolder = name.trim().slice(0, 60);
  renderFolderOptions();
  $("folderSelect").value = currentFolder;
  refreshQueue();
  $("libraryMessage").textContent = `New local folder "${currentFolder}" selected. Add tracks to place them here.`;
});
$("savePlaylistBtn").addEventListener("click", () => {
  if (currentPlaylist === "All Tracks") {
    $("libraryMessage").textContent = "Choose or create a playlist before saving its track order.";
    return;
  }
  const playlists = readStoredPlaylists();
  playlists[currentPlaylist] = getVisibleEntries().map((entry) => entry.id);
  localStorage.setItem("amuthan-playlists-v1", JSON.stringify(playlists));
  $("libraryMessage").textContent = `Saved "${currentPlaylist}" locally. Audio files remain in this browser's library.`;
});
$("shuffleBtn").addEventListener("click", () => {
  shuffleEnabled = !shuffleEnabled;
  $("shuffleBtn").setAttribute("aria-pressed", String(shuffleEnabled));
  $("shuffleBtn").textContent = shuffleEnabled ? "⤨ SHUFFLE ON" : "⤨ SHUFFLE OFF";
});
$("repeatBtn").addEventListener("click", () => {
  repeatMode = (repeatMode + 1) % 3;
  $("repeatBtn").setAttribute("aria-pressed", String(repeatMode > 0));
  $("repeatBtn").textContent = ["↻ REPEAT OFF", "↻ REPEAT ONE", "↻ REPEAT LIST"][repeatMode];
});
$("previousBtn").addEventListener("click", () => moveQueue(-1));
$("nextBtn").addEventListener("click", () => moveQueue(1));
const dropZone = $("dropZone");
["dragenter", "dragover"].forEach((eventName) => dropZone.addEventListener(eventName, (event) => {
  event.preventDefault();
  dropZone.classList.add("drag-over");
}));
["dragleave", "drop"].forEach((eventName) => dropZone.addEventListener(eventName, (event) => {
  event.preventDefault();
  dropZone.classList.remove("drag-over");
}));
dropZone.addEventListener("drop", (event) => addLibraryFiles(Array.from(event.dataTransfer.files || [])));
audio.addEventListener("ended", () => {
  if (repeatMode === 1 && currentFile) {
    audio.currentTime = 0;
    audio.play().catch((error) => showPlayerError(`Playback could not restart: ${error.message}`));
  } else if (repeatMode === 2 || currentQueueIndex + 1 < queueIds.length) {
    moveQueue(1);
  }
});
initializeLibrary();

function apiUrl(path) {
  const base = location.protocol === "file:" ? "http://127.0.0.1:8765" : "";
  return `${base}${path}`;
}

function formAudio(blob, filename) {
  const form = new FormData();
  form.append("file", blob, filename.replace(/\.[^.]+$/, "") + ".wav");
  return form;
}

async function responseError(response) {
  try {
    const data = await response.json();
    return data.detail || `Local service returned ${response.status}.`;
  } catch (_error) {
    return `Local service returned ${response.status}.`;
  }
}

let localChatAvailable = false, onlineChatAvailable = false;
async function checkLocalBackend() {
  try {
    const response = await fetch(apiUrl("/api/status"), { signal: AbortSignal.timeout(2500) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const status = await response.json();
    const notes = [];
    notes.push(status.restoration ? "RESTORE READY" : "RESTORE OFF");
    notes.push(status.demucs_installed ? "DEMUCS READY" : "DEMUCS OPTIONAL");
    localChatAvailable = Boolean(status.local_chat && status.local_chat.available);
    onlineChatAvailable = Boolean(status.online_ai && status.online_ai.configured);
    $("backendStatus").textContent = `LOCAL SERVICE · CLEANER READY · ${notes.join(" · ")}`;
    $("restoreStatus").textContent = "Local CPU restoration filters are ready. They reduce noise and clicks; this is DSP, not a trained restoration model.";
    $("recreateStatus").textContent = "Procedural synth engine ready. Generates an original beat and bassline; no external model or uploaded music is used.";
    if (status.demucs_installed) {
      document.querySelector('[data-separation="demucs"] small').textContent = "Demucs installed · local CPU model";
    }
    if (localChatAvailable) $("assistantModeLabel").textContent = `Offline Ollama model ready · ${status.local_chat.model}`;
    if (status.local_chat && status.local_chat.message) $("onlineNotice").textContent = `${status.local_chat.message} ${status.online_ai ? status.online_ai.message : "Online AI is not configured."}`;
  } catch (_error) {
    $("backendStatus").textContent = "BROWSER-ONLY · START LOCAL SERVICE FOR CLEAN / RESTORE / GENERATE / DEMUCS";
    $("restoreStatus").textContent = "Run start.bat for local rendered restoration. Browser playback and live audio effects work without Python.";
    $("recreateStatus").textContent = "Run start.bat to enable the procedural synth backing generator.";
    $("cleanerStatus").textContent = "Start the optional local Python service for rendered cleaning and repair. Browser playback and live controls remain available offline.";
  }
}

async function renderAudioDownload(response, audioElement, linkElement, baseName) {
  if (!response.ok) throw new Error(await responseError(response));
  const blob = await response.blob();
  if (!blob.size) throw new Error("The audio service returned an empty file.");
  const url = URL.createObjectURL(blob);
  if (audioElement.dataset.url) URL.revokeObjectURL(audioElement.dataset.url);
  audioElement.dataset.url = url;
  audioElement.src = url;
  audioElement.hidden = false;
  linkElement.href = url;
  linkElement.download = baseName;
  linkElement.hidden = false;
}

function formatSoundReport(encodedReport) {
  if (!encodedReport) return "Audio render completed. The local service did not return a processing report.";
  try {
    const report = JSON.parse(decodeURIComponent(encodedReport));
    const corrections = Array.isArray(report.corrections) ? report.corrections.join(" ") : "No report details.";
    return `${report.mode === "repair" ? "Auto Repair" : "Sound Cleaner"}: input peak ${report.input_peak_dbfs} dBFS, output peak ${report.output_peak_dbfs} dBFS, gain ${report.gain_db} dB. ${corrections}`;
  } catch (error) {
    throw new Error(`The local service returned an invalid processing report: ${error.message}`);
  }
}

async function runSoundProcessing(mode) {
  if (!currentFile) {
    $("cleanerStatus").textContent = "Load a song before running sound cleanup or repair.";
    return;
  }
  const sourceFile = currentFile;
  const button = mode === "repair" ? $("repairBtn") : $("soundCleanBtn");
  button.disabled = true;
  $("cleanerReport").hidden = true;
  $("cleanerStatus").textContent = mode === "repair"
    ? "Analyzing the local track and applying measured corrections…"
    : "Analyzing the local track and running conservative cleanup filters…";
  try {
    const input = await ensureDecodedTrack();
    if (currentFile !== sourceFile) return;
    const form = formAudio(encodeWav(input), sourceFile.name);
    form.append("mode", mode);
    const response = await fetch(apiUrl("/api/sound-clean"), { method: "POST", body: form });
    if (currentFile !== sourceFile) {
      if (response.body) await response.body.cancel();
      return;
    }
    const reportText = formatSoundReport(response.headers.get("X-Amuthan-Report"));
    await renderAudioDownload(
      response,
      $("cleanedAudio"),
      $("cleanedDownload"),
      `${sourceFile.name.replace(/\.[^.]+$/, "")}-${mode === "repair" ? "repaired" : "cleaned"}.wav`
    );
    $("cleanedDownload").textContent = mode === "repair" ? "DOWNLOAD REPAIRED WAV" : "DOWNLOAD CLEANED WAV";
    $("cleanCompareBtn").disabled = false;
    $("cleanCompareBtn").setAttribute("aria-pressed", "false");
    $("cleanCompareBtn").textContent = "BEFORE / AFTER PREVIEW";
    $("cleanerReport").textContent = reportText;
    $("cleanerReport").hidden = false;
    $("cleanerStatus").textContent = "Local DSP processing finished. Preview the separate WAV; the original track was not modified.";
  } catch (error) {
    if (currentFile === sourceFile) $("cleanerStatus").textContent = `Audio processing failed: ${error.message}`;
  } finally {
    button.disabled = false;
  }
}

$("soundCleanBtn").addEventListener("click", () => runSoundProcessing("clean"));
$("repairBtn").addEventListener("click", () => runSoundProcessing("repair"));
$("cleanCompareBtn").addEventListener("click", async () => {
  const cleanedAudio = $("cleanedAudio");
  if (!cleanedAudio.src) {
    $("cleanerStatus").textContent = "Create a cleaned or repaired render before comparing.";
    return;
  }
  try {
    if ($("cleanCompareBtn").getAttribute("aria-pressed") === "true") {
      cleanedAudio.pause();
      if (audio.src) {
        audio.currentTime = Math.min(cleanedAudio.currentTime, audio.duration || cleanedAudio.currentTime);
        await audio.play();
      }
    } else {
      audio.pause();
      if (Number.isFinite(audio.duration)) cleanedAudio.currentTime = Math.min(audio.currentTime, cleanedAudio.duration || audio.currentTime);
      await cleanedAudio.play();
    }
  } catch (error) {
    $("cleanerStatus").textContent = `Comparison playback could not start: ${error.message}`;
  }
});

$("restoreBtn").addEventListener("click", async () => {
  if (!currentFile) {
    showPlayerError("Load a song before requesting restoration.");
    return;
  }
  const button = $("restoreBtn");
  button.disabled = true;
  $("restoreStatus").textContent = "Decoding locally, then applying configured restoration filters…";
  try {
    const input = await ensureDecodedTrack();
    const form = formAudio(encodeWav(input), currentFile.name);
    form.append("denoise", String($("restoreDenoise").checked));
    form.append("reduce_clicks", String($("restoreClicks").checked));
    form.append("voice_clarity", String($("restoreVoice").checked));
    form.append("normalize", String($("restoreNormalize").checked));
    const response = await fetch(apiUrl("/api/restore"), { method: "POST", body: form });
    await renderAudioDownload(response, $("restoredAudio"), $("restoredDownload"), `${currentFile.name.replace(/\.[^.]+$/, "")}-restored.wav`);
    $("restoreStatus").textContent = "Restoration finished. Preview the WAV below; original track is unchanged.";
  } catch (error) {
    $("restoreStatus").textContent = `Restoration unavailable: ${error.message}`;
  } finally {
    button.disabled = false;
  }
});

$("recreateBpm").addEventListener("input", (event) => {
  $("recreateBpmOut").textContent = `${event.target.value} BPM`;
});
$("analyzeTrackBtn").addEventListener("click", async () => {
  if (!currentFile) {
    $("analysisStatus").textContent = "Load a track before analyzing it.";
    return;
  }
  const button = $("analyzeTrackBtn");
  button.disabled = true;
  $("analysisStatus").textContent = "Analyzing local track levels and beat timing…";
  try {
    const input = await ensureDecodedTrack();
    const response = await fetch(apiUrl("/api/analyze"), {
      method: "POST",
      body: formAudio(encodeWav(input), currentFile.name)
    });
    if (!response.ok) throw new Error(await responseError(response));
    const result = await response.json();
    const tempoText = result.estimated_bpm ? ` · rough tempo ${result.estimated_bpm} BPM` : "";
    $("analysisStatus").textContent = `${result.duration_seconds}s · ${result.sample_rate} Hz · ${result.channels} channel(s) · peak ${result.peak_dbfs} dBFS${tempoText}. ${result.note}`;
    if (result.estimated_bpm) {
      const bpm = Math.max(70, Math.min(160, Math.round(result.estimated_bpm)));
      $("recreateBpm").value = bpm;
      $("recreateBpmOut").textContent = `${bpm} BPM`;
    }
  } catch (error) {
    $("analysisStatus").textContent = `Analysis unavailable: ${error.message}`;
  } finally {
    button.disabled = false;
  }
});
$("recreateBtn").addEventListener("click", async () => {
  const button = $("recreateBtn");
  button.disabled = true;
  $("recreateStatus").textContent = "Generating original procedural rhythm and bassline locally…";
  try {
    const form = new FormData();
    form.append("bpm", $("recreateBpm").value);
    form.append("style", $("recreateStyle").value);
    const response = await fetch(apiUrl("/api/recreate"), { method: "POST", body: form });
    await renderAudioDownload(response, $("recreatedAudio"), $("recreatedDownload"), `amuthan-original-${$("recreateBpm").value}bpm.wav`);
    $("recreateStatus").textContent = "New original backing track generated; it does not imitate a singer or reuse the selected song.";
  } catch (error) {
    $("recreateStatus").textContent = `Backing generator unavailable: ${error.message}`;
  } finally {
    button.disabled = false;
  }
});
$("masterBtn").addEventListener("click", async () => {
  if (!currentFile) {
    showPlayerError("Load a song before mastering.");
    return;
  }
  const button = $("masterBtn");
  button.disabled = true;
  button.textContent = "MASTERING LOCALLY…";
  try {
    const input = await ensureDecodedTrack();
    const response = await fetch(apiUrl("/api/master"), {
      method: "POST",
      body: formAudio(encodeWav(input), currentFile.name)
    });
    await renderAudioDownload(response, $("masteredAudio"), $("masteredDownload"), `${currentFile.name.replace(/\.[^.]+$/, "")}-mastered.wav`);
    $("trackStatus").textContent = "Mastered WAV ready · source unchanged";
  } catch (error) {
    showPlayerError(`Mastering unavailable: ${error.message}`);
  } finally {
    button.disabled = false;
    button.textContent = "AUTO MASTER · EXPORT WAV";
  }
});

function renderExtraEqBands() {
  const container = $("extraEqBars");
  container.replaceChildren();
  const visible = selectedEqBandCount === 10 ? [1, 4, 8, 12, 17] : eqBandFrequencies.map((_, index) => index).filter((index) => !visibleEqIndexes.includes(index));
  visible.forEach((index) => {
    const item = document.createElement("div");
    item.className = "extra-eq-band";
    const range = document.createElement("input");
    range.type = "range";
    range.min = "-12";
    range.max = "12";
    range.value = String(eqBandValues[index]);
    range.setAttribute("data-eq-index", String(index));
    range.setAttribute("aria-label", `${eqBandFrequencies[index]} hertz equalizer`);
    const caption = document.createElement("label");
    caption.textContent = eqBandFrequencies[index] >= 1000 ? `${eqBandFrequencies[index] / 1000}K` : String(eqBandFrequencies[index]);
    range.addEventListener("input", () => {
      eqBandValues[index] = Number(range.value);
      if (eqNodes[index]) setParam(eqNodes[index], "gain", $("eqToggle").getAttribute("aria-pressed") === "true" ? eqBandValues[index] : 0);
    });
    item.append(range, caption);
    container.append(item);
  });
  container.hidden = false;
}

$("eqBandMode").addEventListener("change", (event) => {
  selectedEqBandCount = Number(event.target.value);
  renderExtraEqBands();
});
$("eqPreset").addEventListener("change", (event) => {
  const preset = event.target.value;
  const values = Array(20).fill(0);
  const patterns = {
    flat: [],
    vocal: [[0, -2], [1, -1], [6, 2], [10, 2.5], [12, 1.5], [15, 1]],
    bass: [[0, 4], [1, 3], [2, 2], [6, -1], [10, -1]],
    bright: [[0, -1], [2, -1], [10, 1.5], [12, 2], [15, 3], [17, 2]]
  };
  (patterns[preset] || []).forEach(([index, value]) => { values[index] = value; });
  eqBandValues.splice(0, eqBandValues.length, ...values);
  eqNodes.forEach((filter, index) => setParam(filter, "gain", $("eqToggle").getAttribute("aria-pressed") === "true" ? values[index] : 0));
  eqIds.forEach((id, index) => { $(id).value = String(values[visibleEqIndexes[index]]); });
  renderExtraEqBands();
});
$("saveEqPreset").addEventListener("click", () => {
  eqIds.forEach((id, index) => { eqBandValues[visibleEqIndexes[index]] = Number($(id).value); });
  document.querySelectorAll("[data-eq-index]").forEach((input) => { eqBandValues[Number(input.dataset.eqIndex)] = Number(input.value); });
  localStorage.setItem("amuthan-eq-custom", JSON.stringify(eqBandValues));
  $("eqPreset").value = "flat";
  $("libraryMessage").textContent = "Custom EQ curve saved in this browser.";
});
const savedEq = JSON.parse(localStorage.getItem("amuthan-eq-custom") || "null");
if (Array.isArray(savedEq) && savedEq.length === 20) {
  eqBandValues.splice(0, eqBandValues.length, ...savedEq.map((value) => Math.max(-12, Math.min(12, Number(value) || 0))));
  eqIds.forEach((id, index) => { $(id).value = String(eqBandValues[visibleEqIndexes[index]]); });
}
renderExtraEqBands();
setRange("vocalClarity", (value) => {
  $("vocalClarityOut").textContent = `${value} dB`;
  if (midFilter) setParam(midFilter, "gain", Number($("mid").value) + value + Number($("vocalVolume").value), 0.04);
});
setRange("mid", (value) => {
  if (midFilter) setParam(midFilter, "gain", value + Number($("vocalClarity").value) + Number($("vocalVolume").value), 0.04);
  $("midOut").textContent = `${value} dB`;
});

document.querySelectorAll(".preset").forEach((button) => button.addEventListener("click", () => {
  const presets = {
    normal: [2, 1, 90], deep: [6, 3, 75], ultra: [8, 3.5, 65], boost: [5.5, 2, 95],
    super: [7, 3, 80], soft: [1, 0.5, 100]
  };
  if (!presets[button.dataset.preset]) return;
  [selectedBass, selectedPunch] = presets[button.dataset.preset];
}));

function bindAdvancedEffect(toggleId, rangeId, outputId, apply, format) {
  const toggle = $(toggleId), range = $(rangeId);
  const update = () => {
    const value = Number(range.value);
    $(outputId).textContent = format(value);
    apply(toggle.checked ? value : 0);
  };
  range.addEventListener("input", update);
  toggle.addEventListener("change", update);
}
bindAdvancedEffect("flangerToggle", "flanger", "flangerOut", (value) => {
  if (flangerWet) setParam(flangerWet, "gain", isOriginalPreview() ? 0 : value * 0.5);
  if (effectNodes.flangerDepth) setParam(effectNodes.flangerDepth, "gain", value * 0.003);
}, (value) => `${Math.round(value * 100)}%`);
bindAdvancedEffect("chorusToggle", "chorus", "chorusOut", (value) => {
  if (chorusWet) setParam(chorusWet, "gain", isOriginalPreview() ? 0 : value * 0.45);
  if (effectNodes.chorusDepth) setParam(effectNodes.chorusDepth, "gain", value * 0.01);
}, (value) => `${Math.round(value * 100)}%`);
bindAdvancedEffect("phaserToggle", "phaser", "phaserOut", (value) => {
  if (phaserWet) setParam(phaserWet, "gain", isOriginalPreview() ? 0 : value * 0.55);
  if (effectNodes.phaserDepth) setParam(effectNodes.phaserDepth, "gain", value * 700);
}, (value) => `${Math.round(value * 100)}%`);
bindAdvancedEffect("distortionToggle", "distortion", "distortionOut", (value) => {
  if (distortion) distortion.curve = makeDistortionCurve(value);
}, (value) => `${Math.round(value * 100)}%`);
$("noiseGate").addEventListener("input", (event) => { $("noiseGateOut").textContent = `${event.target.value} dB`; });

function addAssistantMessage(text, role) {
  const item = document.createElement("div");
  item.className = `assistant-message ${role}`;
  item.textContent = text;
  $("assistantMessages").append(item);
  $("assistantMessages").scrollTop = $("assistantMessages").scrollHeight;
}

async function analyzeCurrentTrack() {
  const input = await ensureDecodedTrack();
  let squareSum = 0, peak = 0;
  const samples = input.getChannelData(0);
  for (let i = 0; i < samples.length; i++) {
    squareSum += samples[i] * samples[i];
    peak = Math.max(peak, Math.abs(samples[i]));
  }
  const rmsDb = 20 * Math.log10(Math.max(1e-8, Math.sqrt(squareSum / samples.length)));
  const peakDb = 20 * Math.log10(Math.max(1e-8, peak));
  return `Local check: ${input.duration.toFixed(1)} seconds, ${input.sampleRate} Hz, peak ${peakDb.toFixed(1)} dBFS, RMS ${rmsDb.toFixed(1)} dBFS. This is a signal-level check, not an AI quality score.`;
}

async function handleAssistantCommand(message) {
  const text = message.toLowerCase();
  const tamil = /[\u0B80-\u0BFF]/.test(message);
  const reply = (en, ta) => tamil ? ta : en;
  if (/increase.*bass|deep bass|bass.*increase|பாஸ்|பேஸ்|குறைந்த அதிர்வெண்/.test(text)) {
    document.querySelector('[data-preset="deep"]').click();
    $("bassIntensity").value = "55";
    $("bassIntensity").dispatchEvent(new Event("input"));
    return reply("Deep Bass applied: +6 dB preset with the intensity capped. Listen at a safe level.", "Deep Bass தேர்வு செய்யப்பட்டது; distortion குறைய intensity பாதுகாப்பாக வரம்பிடப்பட்டுள்ளது.");
  }
  if (/remove.*vocal|vocal.*remove|vocals|குரலை நீக்கு|குரல் நீக்கு/.test(text)) {
    document.querySelector('[data-separation="vocal"]').click();
    return reply("Started a local center/side vocal estimate. This is DSP, not AI; use Local AI Stems only after installing Demucs for model-based separation.", "Local center/side vocal estimate தொடங்கியது. இது DSP estimate; AI separation-க்கு Demucs-ஐ நிறுவி Local AI Stems பயன்படுத்தவும்.");
  }
  if (/old song|restor|noise reduc|hiss|restore|பழைய பாடல்|சத்தம் குறை|சீரமை/.test(text)) {
    $("restoreBtn").click();
    return reply("Started the local restoration filters. Review the rendered preview; they reduce noise and clicks but cannot recreate information missing from the source.", "உள்ளூர் restoration filters தொடங்கின. Noise/clicks குறையலாம்; original recording-ல் இல்லாத detail-ஐ மீண்டும் உருவாக்க முடியாது.");
  }
  if (/smoother|smooth|மென்மையாக்கு|மென்மையாக/.test(text)) {
    document.querySelector('[data-preset="soft"]').click();
    $("reverbToggle").checked = true;
    $("reverb").value = "0.18";
    $("reverb").dispatchEvent(new Event("input"));
    $("treble").value = "-2";
    $("treble").dispatchEvent(new Event("input"));
    return reply("Soft Bass, subtle reverb and a small treble cut are applied. Adjust them to taste.", "Soft Bass, சிறிய reverb மற்றும் treble cut பயன்படுத்தப்பட்டது; விருப்பப்படி மாற்றலாம்.");
  }
  if (/voice|vocal clarity|enhance.*vocal|குரல்.*தெளி/.test(text)) {
    $("restoreVoice").checked = true;
    $("restoreDenoise").checked = true;
    $("restoreBtn").click();
    return reply("Voice clarity and noise reduction are enabled for a restored preview. This is local DSP enhancement, not voice cloning or AI voice reconstruction.", "Voice clarity மற்றும் noise reduction இயக்கப்பட்டது. இது local DSP; voice cloning அல்லது AI voice reconstruction அல்ல.");
  }
  if (/auto master|master this|mastering|loudness/.test(text)) {
    if (!currentFile) return reply("Load a song first, then I can master a new WAV copy.", "முதலில் பாடலைத் தேர்வு செய்யுங்கள்; அதன் பிறகு புதிய mastered WAV உருவாக்கலாம்.");
    $("masterBtn").click();
    return reply("Started the safe local master render. It creates a new WAV and leaves the source track unchanged.", "பாதுகாப்பான local master render தொடங்கியது. புதிய WAV உருவாகும்; அசல் பாடல் மாற்றப்படாது.");
  }
  if (/modern.*effect|dj effect|add.*effect|remix|நவீன.*effect|நவீன dj/.test(text)) {
    $("echoToggle").checked = true;
    $("echo").value = "0.16";
    $("echo").dispatchEvent(new Event("input"));
    $("chorusToggle").checked = true;
    $("chorus").dispatchEvent(new Event("input"));
    $("bassIntensity").value = "40";
    $("bassIntensity").dispatchEvent(new Event("input"));
    return reply("Echo, Chorus and controlled bass are enabled. These are live effects on the current playback chain.", "Echo, Chorus மற்றும் கட்டுப்படுத்தப்பட்ட bass இயக்கப்பட்டன. இவை தற்போதைய playback-ல் உண்மையான live effects.");
  }
  if (/analy[sz]|quality|song.*check|தரம்.*சோதி|பாடல்.*பார்/.test(text)) {
    if (!currentFile) return reply("Load a song first, then ask me to analyze it.", "முதலில் பாடலைத் தேர்வு செய்து மீண்டும் analysis கேளுங்கள்.");
    return await analyzeCurrentTrack();
  }
  if (/prepare.*remix|ready.*remix|remix.*தயார்/.test(text)) {
    document.querySelector('[data-preset="deep"]').click();
    $("compressorToggle").checked = true;
    $("echoToggle").checked = false;
    $("eqPreset").value = "vocal";
    $("eqPreset").dispatchEvent(new Event("change"));
    if (currentFile) document.querySelector('[data-separation="vocal"]').click();
    return reply("Remix prep applied: bass preset and vocal-clarity EQ set. A local vocal estimate was started; install Demucs for AI stems.", "Remix அமைப்பு செய்தது: bass preset மற்றும் vocal clarity EQ. Local vocal estimate தொடங்கியது; AI stems-க்கு Demucs தேவை.");
  }
  if (/generate|create.*backing|backing.*track|புதிய இசை|இசை உருவாக்கு/.test(text)) {
    $("recreateBtn").click();
    return reply("Started the procedural synth generator. It creates a new original beat, not an AI composition or a copy of the loaded song.", "Procedural synth தொடங்கியது. புதிய beat உருவாக்கும்; இது AI composition அல்ல, தேர்ந்த பாடலின் copy-யும் அல்ல.");
  }
  if (onlineMode) {
    if (!onlineChatAvailable) return "Online AI is not configured. Set an HTTPS OpenAI-compatible provider, model and AMUTHAN_AI_API_KEY environment variable; local audio controls continue to work offline.";
    const response = await fetch(apiUrl("/api/online-chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message })
    });
    if (!response.ok) throw new Error(await responseError(response));
    return (await response.json()).reply;
  }
  if (localChatAvailable) {
    const response = await fetch(apiUrl("/api/chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message })
    });
    if (!response.ok) throw new Error(await responseError(response));
    return (await response.json()).reply;
  }
  return reply(
    "I can change the bass preset, start DSP vocal estimation, restore a loaded song, apply smoother or DJ effects, analyze levels, and generate an original backing. Add an Ollama model in ai_config.json for local free-form chat.",
    "Bass preset மாற்ற, DSP vocal estimate, பாடல் restore, smoother/DJ effects, audio level analysis மற்றும் original backing உருவாக்க உதவுவேன். Free-form offline chat-க்கு ai_config.json-ல் Ollama model அமைக்கவும்."
  );
}

$("assistantForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("assistantInput");
  const message = input.value.trim();
  if (!message) return;
  addAssistantMessage(message, "user");
  input.value = "";
  try {
    const response = await handleAssistantCommand(message);
    addAssistantMessage(response, "assistant");
  } catch (error) {
    addAssistantMessage(`Could not complete that action: ${error.message}`, "assistant");
  }
});
$("offlineMode").addEventListener("click", () => {
  onlineMode = false;
  $("offlineMode").classList.add("active");
  $("onlineMode").classList.remove("active");
  $("offlineMode").setAttribute("aria-pressed", "true");
  $("onlineMode").setAttribute("aria-pressed", "false");
  $("engineStatus").textContent = "OFFLINE STUDIO";
  $("assistantModeLabel").textContent = localChatAvailable ? "Offline Ollama model ready · local commands enabled" : "Offline command assistant · Tamil / English";
});
$("onlineMode").addEventListener("click", () => {
  onlineMode = true;
  $("onlineMode").classList.add("active");
  $("offlineMode").classList.remove("active");
  $("onlineMode").setAttribute("aria-pressed", "true");
  $("offlineMode").setAttribute("aria-pressed", "false");
  $("engineStatus").textContent = "ONLINE AI NOT CONFIGURED";
  $("assistantModeLabel").textContent = onlineChatAvailable ? "Configured online assistant · sent prompts go to your selected provider" : "Online provider not configured · offline controls remain available";
  $("onlineNotice").textContent = onlineChatAvailable
    ? "Online chat is configured. Only messages you send are transmitted; audio files are never uploaded by the assistant."
    : "No cloud provider or credentials are configured. This app will not send your audio or prompt to a cloud service.";
});
$("voiceInputBtn").addEventListener("click", () => {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    addAssistantMessage("Voice input is not supported in this browser. Type your request instead.", "assistant");
    return;
  }
  if (!speechRecognition) {
    speechRecognition = new SpeechRecognition();
    speechRecognition.continuous = false;
    speechRecognition.interimResults = false;
    speechRecognition.lang = $("voiceLanguage").value;
    speechRecognition.addEventListener("result", (event) => {
      $("assistantInput").value = event.results[0][0].transcript;
      $("assistantForm").requestSubmit();
    });
    speechRecognition.addEventListener("error", (event) => addAssistantMessage(`Voice input error: ${event.error}. Type a command if microphone permission is unavailable.`, "assistant"));
  }
  try {
    speechRecognition.lang = $("voiceLanguage").value;
    speechRecognition.start();
    addAssistantMessage("Listening… Speak a short Tamil or English audio command.", "assistant");
  } catch (error) {
    addAssistantMessage(`Could not start voice input: ${error.message}`, "assistant");
  }
});
checkLocalBackend();
