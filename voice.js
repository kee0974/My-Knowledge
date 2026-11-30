/* まいにちノート：ボイトレ練習
   ─────────────────────────────────────────
   ・マイクの声の高さをリアルタイムで表示（音程チェック）
   ・お手本の音を鳴らして、同じ高さで歌えたか判定（お手本練習）
   ・スマホの曲を流しながら、自分の声の高さを見る（曲に合わせる）
   ・録音 → その場で再生・ダウンロード（録音はアプリを閉じると消える）
   音声はすべてこの端末の中だけで処理され、どこにも送られません。
   index.html の中の関数（render, view, state, ICON, esc, showToast,
   recordActivity, todayKey, saveData, saveVideoFile, getVideoFile, deleteVideoFile）を使います。 */

const NOTE_NAMES = ['ド','ド#','レ','レ#','ミ','ファ','ファ#','ソ','ソ#','ラ','ラ#','シ'];
const NOTE_EN = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
// every range starts on ド so the pattern names (ドレミ / ドミソ) match what is shown
const VOICE_RANGES = {
  low:  { label:'低め（ド3から・男性に多い）', base:48 }, // C3
  high: { label:'高め（ド4から・女性に多い）', base:60 }, // C4
};
const VOICE_PATTERNS = {
  scale: { label:'音階（ドレミファソラシド）', steps:[0,2,4,5,7,9,11,12,11,9,7,5,4,2,0], sing:2.0 },
  triad: { label:'ドミソ',                     steps:[0,4,7,12,7,4,0],                    sing:2.0 },
  long:  { label:'ロングトーン（ドレミファソを長くのばす）', steps:[0,2,4,5,7],           sing:5.0 },
};

let voice = null;            // live mic session (only while the ボイトレ screen is open)
let voiceRecordings = [];    // kept until the app is closed
let voiceSongUrl = null;
const voicePrefs = { mode:'check', pattern:'scale', range:'high' };

const midiToFreq = m => 440 * Math.pow(2, (m - 69) / 12);
const freqToMidi = f => 69 + 12 * Math.log2(f / 440);
function noteLabel(m){ const r = Math.round(m); const i = ((r % 12) + 12) % 12; return { jp: NOTE_NAMES[i], en: NOTE_EN[i] + (Math.floor(r / 12) - 1) }; }

/* Autocorrelation pitch detection, limited to the singing range (~70–1100 Hz). */
function detectPitch(buf, sr){
  const n = buf.length;
  let rms = 0; for(let i=0;i<n;i++) rms += buf[i]*buf[i];
  rms = Math.sqrt(rms / n);
  if(rms < 0.012) return -1; // too quiet
  const minLag = Math.floor(sr / 1100), maxLag = Math.min(Math.floor(sr / 70), n - 1);
  const c = new Float32Array(maxLag + 2);
  for(let lag = 0; lag <= maxLag + 1; lag++){
    let sum = 0; for(let i = 0; i < n - lag; i++) sum += buf[i] * buf[i + lag];
    c[lag] = sum;
  }
  let d = minLag; while(d < maxLag && c[d] > c[d+1]) d++;   // skip the first falling slope
  let best = -1, pos = -1;
  for(let lag = d; lag <= maxLag; lag++){ if(c[lag] > best){ best = c[lag]; pos = lag; } }
  if(pos <= 0 || best < c[0] * 0.3) return -1;               // weak periodicity = noise
  const x1 = c[pos-1], x2 = c[pos], x3 = c[pos+1];
  const a = (x1 + x3 - 2*x2) / 2, b = (x3 - x1) / 2;
  const t0 = a ? pos - b / (2*a) : pos;
  return sr / t0;
}

async function startMic(){
  if(voice && voice.stream) return true;
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){ showToast('この端末・ブラウザではマイクが使えません'); return false; }
  try{
    const stream = await navigator.mediaDevices.getUserMedia({ audio:{ echoCancellation:false, noiseSuppression:false, autoGainControl:false } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    if(ctx.state === 'suspended') await ctx.resume();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
    src.connect(analyser);
    voice = Object.assign(voice || {}, { stream, ctx, analyser, buf: new Float32Array(analyser.fftSize), history: [], recent: [], center: 57, frame: 0 });
    voiceLoop();
    return true;
  }catch(e){
    showToast('マイクを使えませんでした。ブラウザの設定でマイクを「許可」にしてください');
    return false;
  }
}
function stopVoice(){
  if(!voice) return;
  if(voice.guide) voice.guide.running = false;
  cancelAnimationFrame(voice.raf);
  if(voice.recorder && voice.recorder.state !== 'inactive') voice.recorder.stop();
  if(voice.recTimer) clearInterval(voice.recTimer);
  if(voice.stream) voice.stream.getTracks().forEach(t=>t.stop());
  if(voice.ctx) voice.ctx.close().catch(()=>{});
  const song = document.getElementById('vSong'); if(song) song.pause();
  voice = null;
}

function voiceLoop(){
  if(!voice || !voice.analyser) return;
  voice.raf = requestAnimationFrame(voiceLoop);
  voice.frame++;
  if(voice.frame % 2) return; // ~30 times a second is plenty
  voice.analyser.getFloatTimeDomainData(voice.buf);
  const f = detectPitch(voice.buf, voice.ctx.sampleRate);
  let midi = f > 0 ? freqToMidi(f) : null;
  // median of the last 3 readings removes single-frame jumps
  voice.recent.push(midi); if(voice.recent.length > 3) voice.recent.shift();
  const vals = voice.recent.filter(v=>v!==null).sort((a,b)=>a-b);
  midi = midi === null || vals.length < 2 ? (vals.length >= 2 ? vals[1] : midi) : vals[Math.floor(vals.length/2)];
  if(f <= 0) midi = null;
  const now = performance.now();
  voice.history.push({ t: now, m: midi });
  while(voice.history.length && now - voice.history[0].t > 6000) voice.history.shift();

  // guide scoring: same note in any octave counts (low voices often sing an octave down)
  const g = voice.guide;
  if(g && g.running && g.phase === 'sing'){
    g.frames++;
    if(midi !== null){
      g.voiced++;
      const diff = ((midi - g.target) % 12 + 18) % 12 - 6;
      if(Math.abs(diff) <= 0.5) g.hits++;
    }
  }
  updateVoiceReadout(midi);
  drawVoiceGraph();
}

function updateVoiceReadout(midi){
  const noteEl = document.getElementById('vNote'); if(!noteEl) return;
  const subEl = document.getElementById('vSub'), needle = document.getElementById('vNeedle'), msg = document.getElementById('vMsg');
  const g = voice && voice.guide && voice.guide.running ? voice.guide : null;
  if(midi === null){
    noteEl.textContent = '—';
    subEl.textContent = g && g.phase === 'sing' ? `目標：${noteLabel(g.target).jp}（${noteLabel(g.target).en}）` : '声を出してみてください';
    needle.style.left = '50%'; needle.style.opacity = 0.25;
    if(!g || g.phase !== 'listen'){ msg.textContent = g && g.phase === 'sing' ? '♪ 歌って！' : ''; msg.className = 'v-msg'; }
    return;
  }
  const lab = noteLabel(midi);
  noteEl.textContent = lab.jp;
  let cents;
  if(g && g.phase === 'sing'){
    cents = (((midi - g.target) % 12 + 18) % 12 - 6) * 100;
    subEl.textContent = `目標：${noteLabel(g.target).jp}（${noteLabel(g.target).en}） ・ いま：${lab.en}`;
  } else {
    cents = (midi - Math.round(midi)) * 100;
    subEl.textContent = `${lab.en} ・ ${Math.round(midiToFreq(midi))} Hz`;
  }
  if(g && g.phase === 'listen') return;
  const clamped = Math.max(-100, Math.min(100, cents));
  needle.style.left = (50 + clamped / 2) + '%'; needle.style.opacity = 1;
  const tol = g ? 50 : 15;
  if(Math.abs(cents) <= tol){ msg.textContent = g ? '⭕ いい感じ！' : 'ぴったり！'; msg.className = 'v-msg ok'; }
  else if(cents > 0){ msg.textContent = g ? '高すぎ ↓ 少し下げて' : '少し高い ↓'; msg.className = 'v-msg hi'; }
  else { msg.textContent = g ? '低すぎ ↑ 少し上げて' : '少し低い ↑'; msg.className = 'v-msg lo'; }
}

function drawVoiceGraph(){
  const cv = document.getElementById('vGraph'); if(!cv || !voice) return;
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth, h = cv.clientHeight;
  if(cv.width !== Math.round(w*dpr)){ cv.width = Math.round(w*dpr); cv.height = Math.round(h*dpr); }
  const x = cv.getContext('2d'); x.setTransform(dpr,0,0,dpr,0,0); x.clearRect(0,0,w,h);

  const g = voice.guide && voice.guide.running ? voice.guide : null;
  let lo, hi;
  if(g){ lo = g.base - 3; hi = g.base + g.span + 3; }
  else {
    const ms = voice.history.filter(p=>p.m!==null).map(p=>p.m).sort((a,b)=>a-b);
    if(ms.length > 5) voice.center += (ms[Math.floor(ms.length/2)] - voice.center) * 0.05;
    lo = Math.round(voice.center) - 8; hi = Math.round(voice.center) + 8;
  }
  const y = m => h - 8 - (m - lo) / (hi - lo) * (h - 16);
  x.font = '10px sans-serif'; x.textBaseline = 'middle';
  for(let m = Math.ceil(lo); m <= hi; m++){
    const natural = [0,2,4,5,7,9,11].includes(((m%12)+12)%12);
    x.strokeStyle = natural ? 'rgba(58,53,44,0.10)' : 'rgba(58,53,44,0.04)';
    x.beginPath(); x.moveTo(30, y(m)); x.lineTo(w, y(m)); x.stroke();
    if(natural){ x.fillStyle = '#B5AE9A'; x.fillText(NOTE_NAMES[((m%12)+12)%12], 4, y(m)); }
  }
  if(g && g.phase === 'sing'){
    // draw the target in the octave nearest the voice so octave-down singers see it too
    x.fillStyle = 'rgba(42,167,154,0.18)';
    x.fillRect(30, y(g.target + 0.5), w - 30, y(g.target - 0.5) - y(g.target + 0.5));
    x.strokeStyle = '#2AA79A'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(30, y(g.target)); x.lineTo(w, y(g.target)); x.stroke(); x.lineWidth = 1;
  }
  const now = performance.now();
  x.strokeStyle = '#E0715F'; x.lineWidth = 3; x.lineJoin = 'round'; x.lineCap = 'round';
  x.beginPath(); let drawing = false;
  voice.history.forEach(p=>{
    if(p.m === null){ drawing = false; return; }
    let m = p.m;
    if(g){ while(m < lo - 1) m += 12; while(m > hi + 1) m -= 12; } // fold octaves into view
    const px = 30 + (w - 30) * (1 - (now - p.t) / 6000);
    if(!drawing){ x.moveTo(px, y(m)); drawing = true; } else x.lineTo(px, y(m));
  });
  x.stroke(); x.lineWidth = 1;
}

/* ---- guide tones ---- */
function playTone(midi, seconds){
  if(!voice || !voice.ctx) return;
  const ctx = voice.ctx, t = ctx.currentTime;
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = 'triangle'; osc.frequency.value = midiToFreq(midi);
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(0.35, t + 0.03);
  gain.gain.setValueAtTime(0.35, t + seconds - 0.12);
  gain.gain.linearRampToValueAtTime(0, t + seconds);
  osc.connect(gain); gain.connect(ctx.destination);
  osc.start(t); osc.stop(t + seconds + 0.05);
}
const vsleep = ms => new Promise(r => setTimeout(r, ms));

async function runGuide(){
  if(!(await startMic())) return;
  const pat = VOICE_PATTERNS[voicePrefs.pattern], base = VOICE_RANGES[voicePrefs.range].base;
  const g = voice.guide = { running:true, phase:'listen', base, span: Math.max(...pat.steps), target: base, results: [], index: 0, frames:0, voiced:0, hits:0 };
  renderGuideNotes(); updateGuideButton();
  for(let i = 0; i < pat.steps.length; i++){
    if(!voice || voice.guide !== g || !g.running) return;
    g.index = i; g.target = base + pat.steps[i];
    g.phase = 'listen'; renderGuideNotes();
    setVoiceMsg(`🔊 お手本を聞いて…（${noteLabel(g.target).jp}）`, 'v-msg');
    playTone(g.target, 1.0);
    await vsleep(1150);
    if(!voice || !g.running) return;
    g.frames = 0; g.voiced = 0; g.hits = 0; g.phase = 'sing';
    await vsleep(pat.sing * 1000);
    if(!voice || !g.running) return;
    const voicedRate = g.frames ? g.voiced / g.frames : 0;
    const hitRate = g.voiced ? g.hits / g.voiced : 0;
    g.results[i] = voicedRate < 0.15 ? 'none' : hitRate >= 0.6 ? 'good' : hitRate >= 0.3 ? 'ok' : 'miss';
    g.phase = 'listen'; renderGuideNotes();
    await vsleep(250);
  }
  if(!voice || !g.running) return;
  g.running = false;
  const pts = { good:1, ok:0.5, miss:0, none:0 };
  const score = Math.round(g.results.reduce((s,r)=>s+pts[r],0) / g.results.length * 100);
  const sc = document.getElementById('vGuideScore');
  if(sc) sc.innerHTML = `<b>${score}点</b> ${score>=80?'すばらしい！':score>=50?'いい調子！':'くり返すと上手になります'}`;
  setVoiceMsg('おつかれさま！', 'v-msg ok');
  markVoiceDone(true);
  updateGuideButton();
}
function stopGuide(){ if(voice && voice.guide){ voice.guide.running = false; } updateGuideButton(); setVoiceMsg('', 'v-msg'); }
function setVoiceMsg(t, cls){ const m = document.getElementById('vMsg'); if(m){ m.textContent = t; m.className = cls; } }
function updateGuideButton(){
  const b = document.getElementById('vGuideBtn'); if(!b) return;
  const on = voice && voice.guide && voice.guide.running;
  b.textContent = on ? '■ ストップ' : '▶ スタート';
  b.className = on ? 'btn-danger' : 'btn-primary';
}
function renderGuideNotes(){
  const el = document.getElementById('vGuideNotes'); if(!el) return;
  const pat = VOICE_PATTERNS[voicePrefs.pattern], base = VOICE_RANGES[voicePrefs.range].base;
  const g = voice && voice.guide;
  const mark = { good:'⭕', ok:'△', miss:'❌', none:'…' };
  el.innerHTML = pat.steps.map((s, i)=>{
    const r = g && g.results[i];
    const now = g && g.running && g.index === i;
    return `<div class="gnote ${now?'now':''} ${r||''}"><span class="mk">${r ? mark[r] : now ? (g.phase==='sing'?'🎤':'🔊') : '・'}</span>${noteLabel(base + s).jp}</div>`;
  }).join('');
}

/* ---- recording ---- */
function pickRecMime(){
  if(!window.MediaRecorder) return null;
  const opts = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  return opts.find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
}
async function toggleRecording(){
  if(voice && voice.recorder && voice.recorder.state === 'recording'){ voice.recorder.stop(); return; }
  const mime = pickRecMime();
  if(mime === null){ showToast('この端末では録音が使えません'); return; }
  if(!(await startMic())) return;
  const rec = mime ? new MediaRecorder(voice.stream, { mimeType: mime }) : new MediaRecorder(voice.stream);
  const chunks = []; const started = Date.now();
  rec.ondataavailable = e => { if(e.data && e.data.size) chunks.push(e.data); };
  rec.onstop = ()=>{
    if(voice && voice.recTimer){ clearInterval(voice.recTimer); voice.recTimer = null; }
    const type = rec.mimeType || mime || 'audio/webm';
    const blob = new Blob(chunks, { type });
    if(blob.size){
      const d = new Date(); const p = n => String(n).padStart(2,'0');
      voiceRecordings.unshift({ id: Date.now().toString(36), url: URL.createObjectURL(blob), blob,
        ext: type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm',
        label: `${p(d.getHours())}:${p(d.getMinutes())}`, stamp: `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`,
        secs: Math.round((Date.now() - started) / 1000) });
      if(voiceRecordings[0].secs >= 10) markVoiceDone(false);
    }
    renderRecList(); updateRecButton();
  };
  rec.start(250);
  rec._t0 = started;
  voice.recorder = rec;
  voice.recTimer = setInterval(updateRecButton, 500);
  updateRecButton();
}
function fmtSecs(s){ return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`; }
function updateRecButton(){
  const b = document.getElementById('vRecBtn'); if(!b) return;
  const on = voice && voice.recorder && voice.recorder.state === 'recording';
  b.classList.toggle('on', !!on);
  b.innerHTML = on ? `■ 停止 <span class="rec-time">${fmtSecs(Math.round((Date.now() - voice.recorder._t0) / 1000))}</span>` : '● 録音する';
}
function renderRecList(){
  const el = document.getElementById('vRecList'); if(!el) return;
  if(!voiceRecordings.length){ el.innerHTML = `<div class="hint" style="margin:8px 0 0;">まだ録音はありません。</div>`; return; }
  el.innerHTML = voiceRecordings.map((r, i)=>`
    <div class="rec-item">
      <div class="rec-title">録音 ${voiceRecordings.length - i} ・ ${r.label} ・ ${fmtSecs(r.secs)}</div>
      <audio controls preload="metadata" src="${r.url}"></audio>
      <div class="rec-actions">
        <a class="btn-secondary" href="${r.url}" download="ボイトレ録音_${r.stamp}.${r.ext}">${ICON.down} ダウンロード</a>
        <button class="btn-danger" data-delrec="${r.id}">削除</button>
      </div>
    </div>`).join('');
  el.querySelectorAll('[data-delrec]').forEach(b=>{
    b.onclick = ()=>{
      const r = voiceRecordings.find(x=>x.id===b.dataset.delrec);
      if(r) URL.revokeObjectURL(r.url);
      voiceRecordings = voiceRecordings.filter(x=>x.id!==b.dataset.delrec);
      renderRecList();
    };
  });
}

function markVoiceDone(fromGuide){
  if(state.voiceLastDone === todayKey()) return;
  state.voiceLastDone = todayKey();
  recordActivity('train', 1); // also saves and shows the streak toast
  const b = document.getElementById('vDoneBtn'); if(b){ b.classList.add('did'); b.innerHTML = `${ICON.checkBold} 今日のボイトレ完了！`; }
}

/* ---- screen ---- */
function renderVoice(){
  const done = state.voiceLastDone === todayKey();
  app.innerHTML = `
    <div class="pagehead">
      <button class="headback" id="backBtn">${ICON.back}</button>
      <h1>ボイトレ練習</h1>
    </div>

    <div class="voice-card">
      <div id="vMicOff" style="${voice && voice.stream ? 'display:none' : ''}">
        <button class="btn-primary" id="vMicBtn" style="width:100%; padding:14px; display:flex; align-items:center; justify-content:center; gap:8px;">${ICON.mic} マイクをオンにする</button>
        <p class="hint" style="margin:10px 0 0;">「マイクの使用を許可しますか？」と出たら「許可」を押してください。声はこのスマホの中だけで処理され、どこにも送られません。</p>
      </div>
      <div class="v-note" id="vNote">—</div>
      <div class="v-sub" id="vSub">${voice && voice.stream ? '声を出してみてください' : 'マイクがオフです'}</div>
      <div class="v-meter"><span class="v-scale l">低い</span><span class="v-scale r">高い</span><div class="center"></div><div class="v-needle" id="vNeedle"></div></div>
      <div class="v-msg" id="vMsg"></div>
      <canvas id="vGraph"></canvas>
    </div>

    <div class="src-tabs">
      <button type="button" data-vmode="check">音程チェック</button>
      <button type="button" data-vmode="guide">お手本練習</button>
      <button type="button" data-vmode="song">曲に合わせる</button>
    </div>

    <div class="voice-card" data-vpanel="check">
      <p class="v-explain">好きな高さで「あー」と声を出すと、いちばん近い音（ドレミ）と、ずれ（高い・低い）が出ます。針が真ん中に来ればぴったりです。</p>
    </div>

    <div class="voice-card" data-vpanel="guide">
      <label class="field-label">練習パターン</label>
      <select class="select-field" id="vPattern">${Object.entries(VOICE_PATTERNS).map(([k,p])=>`<option value="${k}" ${k===voicePrefs.pattern?'selected':''}>${p.label}</option>`).join('')}</select>
      <label class="field-label">声の高さ</label>
      <select class="select-field" id="vRange">${Object.entries(VOICE_RANGES).map(([k,r])=>`<option value="${k}" ${k===voicePrefs.range?'selected':''}>${r.label}</option>`).join('')}</select>
      <p class="v-explain">🔊 お手本の音が鳴る → 🎤 同じ高さで歌う、をくり返します。1オクターブ上や下で歌っても、同じ音ならOKです。</p>
      <div class="guide-notes" id="vGuideNotes"></div>
      <div class="v-score" id="vGuideScore"></div>
      <button class="btn-primary" id="vGuideBtn" style="width:100%; padding:14px;">▶ スタート</button>
    </div>

    <div class="voice-card" data-vpanel="song">
      <p class="v-explain">スマホに入っている曲（カラオケ音源など）を選んで流しながら歌うと、上のグラフに自分の声の高さが出ます。<b>イヤホンを使ってください</b>（スピーカーだと曲の音までマイクが拾ってしまいます）。</p>
      <div class="file-pick" id="vSongPick">${ICON.music} <span id="vSongName"><b>タップして曲を選ぶ</b></span></div>
      <input type="file" id="vSongInput" accept="audio/*,video/*" style="display:none;">
      <audio id="vSong" controls style="width:100%; display:none;"></audio>
      <button class="icon-upload-txt remove" id="vSongRemove" style="display:none; background:none; border:none; padding:6px 0 0; margin:0;">この曲をはずす</button>
    </div>

    <div class="voice-card">
      <div class="v-rec-head"><span class="tab-label teal" style="transform:none;">録音</span></div>
      <p class="v-explain">録った声は、アプリを閉じると消えます。残したいものは「ダウンロード」してください。</p>
      <button class="rec-btn" id="vRecBtn">● 録音する</button>
      <div id="vRecList"></div>
    </div>

    <button class="donebtn ${done?'did':''}" id="vDoneBtn" style="margin-bottom:24px;">${ICON.checkBold} ${done ? '今日のボイトレ完了！' : '今日のボイトレを記録する'}</button>
  `;

  const showMode = (m)=>{
    voicePrefs.mode = m;
    document.querySelectorAll('[data-vmode]').forEach(b=>b.classList.toggle('on', b.dataset.vmode===m));
    document.querySelectorAll('[data-vpanel]').forEach(p=>p.style.display = p.dataset.vpanel===m ? '' : 'none');
    if(m !== 'guide') stopGuide();
  };
  showMode(voicePrefs.mode);
  document.querySelectorAll('[data-vmode]').forEach(b=> b.onclick = ()=> showMode(b.dataset.vmode));

  document.getElementById('backBtn').onclick = ()=>{ view = {screen:'trainings'}; render(); };
  document.getElementById('vMicBtn').onclick = async ()=>{
    if(await startMic()){ document.getElementById('vMicOff').style.display = 'none'; document.getElementById('vSub').textContent = '声を出してみてください'; }
  };
  document.getElementById('vPattern').onchange = (e)=>{ voicePrefs.pattern = e.target.value; stopGuide(); if(voice) voice.guide = null; renderGuideNotes(); document.getElementById('vGuideScore').innerHTML = ''; };
  document.getElementById('vRange').onchange = (e)=>{ voicePrefs.range = e.target.value; stopGuide(); if(voice) voice.guide = null; renderGuideNotes(); document.getElementById('vGuideScore').innerHTML = ''; };
  document.getElementById('vGuideBtn').onclick = async ()=>{
    if(voice && voice.guide && voice.guide.running){ stopGuide(); return; }
    document.getElementById('vGuideScore').innerHTML = '';
    document.getElementById('vMicOff').style.display = 'none';
    await runGuide();
  };
  renderGuideNotes();

  // song: remembered on this device between visits
  const songEl = document.getElementById('vSong'), songName = document.getElementById('vSongName'), songRemove = document.getElementById('vSongRemove');
  const showSong = (name, url)=>{
    songEl.src = url; songEl.style.display = ''; songName.textContent = name; songRemove.style.display = '';
  };
  getVideoFile('voice-song').then(rec=>{
    if(!rec || !document.getElementById('vSong')) return;
    if(voiceSongUrl) URL.revokeObjectURL(voiceSongUrl);
    voiceSongUrl = URL.createObjectURL(rec.blob);
    showSong(rec.name, voiceSongUrl);
  }).catch(()=>{});
  const songInput = document.getElementById('vSongInput');
  document.getElementById('vSongPick').onclick = ()=> songInput.click();
  songInput.onchange = async ()=>{
    const f = songInput.files[0]; if(!f) return;
    if(voiceSongUrl) URL.revokeObjectURL(voiceSongUrl);
    voiceSongUrl = URL.createObjectURL(f);
    showSong(f.name, voiceSongUrl);
    try{ await saveVideoFile('voice-song', f); }catch(e){ showToast('曲を保存できませんでした（今回だけ使えます）'); }
  };
  songEl.onplay = async ()=>{ if(await startMic()) document.getElementById('vMicOff').style.display = 'none'; };
  songRemove.onclick = ()=>{
    songEl.pause(); songEl.removeAttribute('src'); songEl.style.display = 'none'; songRemove.style.display = 'none';
    songName.innerHTML = '<b>タップして曲を選ぶ</b>';
    deleteVideoFile('voice-song');
  };

  document.getElementById('vRecBtn').onclick = toggleRecording;
  renderRecList(); updateRecButton();
  document.getElementById('vDoneBtn').onclick = ()=>{ if(state.voiceLastDone === todayKey()) return; markVoiceDone(false); };
  drawVoiceGraph();
}
