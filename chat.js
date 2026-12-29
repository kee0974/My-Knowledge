/* まいにちノート：ボイスチャット（自分用）
   ─────────────────────────────────────────
   ・自分あてに文字と声のメッセージを送り、チャットのように並べて残す
   ・文字は state.chat に、声は IndexedDB（'chat-' + id）に保存。どこにも送信しない
   index.html と voice.js の関数を使います。 */

const CHAT_MAX_SECS = 300;
let chatDraft = '';
let chatRec = null;          // { stream, recorder, started, timer, send }
let chatStarting = false;
let chatUrls = {};           // message id -> object URL, only while the screen is open
let chatOpenMenu = null;     // message whose 保存/削除 buttons are showing
let chatPlayingId = null;
const chatAudio = new Audio();

function chatMessages(){ if(!Array.isArray(state.chat)) state.chat = []; return state.chat; }

function closeChat(){
  if(chatRec) finishChatRec(false);
  chatAudio.pause(); chatPlayingId = null; chatOpenMenu = null;
  Object.values(chatUrls).forEach(u=>URL.revokeObjectURL(u));
  chatUrls = {};
}

/* ---- list ---- */
function chatDayLabel(k){
  if(k === todayKey()) return '今日';
  const [y,m,d] = k.split('-').map(Number);
  return `${m}月${d}日（${'日月火水木金土'[new Date(y,m-1,d).getDay()]}）`;
}
function renderChatList(toBottom){
  const el = document.getElementById('chatList'); if(!el) return;
  const list = chatMessages();
  if(!list.length){
    el.innerHTML = `<div class="empty-state">まだメッセージがありません。<br>今日の練習のことや気持ちを、文字か声で残してみましょう。<br>自分だけのチャットです。だれにも送られません。</div>`;
    return;
  }
  let lastDay = '';
  el.innerHTML = list.map(m=>{
    const d = new Date(m.at), k = dayKey(d);
    const sep = k !== lastDay ? `<div class="chat-day"><span>${chatDayLabel(k)}</span></div>` : '';
    lastDay = k;
    const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2,'0')}`;
    const body = m.type === 'voice'
      ? `<button class="chat-play" data-cplay="${esc(m.id)}" aria-label="再生">${ICON.play}</button><span class="chat-bar"><i></i></span><span class="chat-secs">${fmtSecs(m.secs||0)}</span>`
      : esc(m.text);
    const menu = chatOpenMenu === m.id ? `<div class="chat-menu">
        ${m.type === 'voice' ? `<button data-csave="${esc(m.id)}">ダウンロード</button>` : ''}
        <button class="del" data-cdel="${esc(m.id)}">削除</button></div>` : '';
    return `${sep}<div class="chat-row"><span class="chat-time">${time}</span><div class="chat-bubble ${m.type==='voice'?'voice':''}" data-cmsg="${esc(m.id)}">${body}</div></div>${menu}`;
  }).join('');

  el.querySelectorAll('[data-cmsg]').forEach(b=> b.onclick = ()=>{
    chatOpenMenu = chatOpenMenu === b.dataset.cmsg ? null : b.dataset.cmsg; renderChatList(false);
  });
  el.querySelectorAll('[data-cplay]').forEach(b=> b.onclick = (e)=>{ e.stopPropagation(); toggleChatPlay(b.dataset.cplay); });
  el.querySelectorAll('[data-csave]').forEach(b=> b.onclick = ()=> downloadChatVoice(b.dataset.csave));
  el.querySelectorAll('[data-cdel]').forEach(b=> b.onclick = ()=> deleteChatMessage(b.dataset.cdel));
  updateChatPlayUI();
  if(toBottom) window.scrollTo(0, document.documentElement.scrollHeight);
}
function deleteChatMessage(id){
  const m = chatMessages().find(x=>x.id===id); if(!m) return;
  if(!confirm('このメッセージを削除しますか？元に戻せません。')) return;
  if(chatPlayingId === id){ chatAudio.pause(); chatPlayingId = null; }
  state.chat = chatMessages().filter(x=>x.id!==id);
  if(m.type === 'voice'){
    deleteVideoFile('chat-' + id);
    if(chatUrls[id]){ URL.revokeObjectURL(chatUrls[id]); delete chatUrls[id]; }
  }
  chatOpenMenu = null;
  saveData(); renderChatList(false);
}

/* ---- playback (URLs are prepared up front so play() runs directly in the tap) ---- */
async function loadChatUrls(){
  for(const m of chatMessages().filter(m=>m.type==='voice')){
    if(chatUrls[m.id]) continue;
    const rec = await getVideoFile('chat-' + m.id).catch(()=>null);
    if(view.screen !== 'chat') return;
    if(rec && !chatUrls[m.id]) chatUrls[m.id] = URL.createObjectURL(rec.blob);
  }
}
function toggleChatPlay(id){
  if(chatRec) return; // don't play into the recording
  if(chatPlayingId === id && !chatAudio.paused){ chatAudio.pause(); return; }
  if(!chatUrls[id]){ showToast('この声はこの端末に見つかりません'); return; }
  if(chatPlayingId !== id){ chatPlayingId = id; chatAudio.src = chatUrls[id]; }
  chatAudio.play().catch(()=> showToast('再生できませんでした'));
}
function updateChatPlayUI(){
  document.querySelectorAll('[data-cplay]').forEach(b=>{
    const on = b.dataset.cplay === chatPlayingId;
    const m = chatMessages().find(x=>x.id===b.dataset.cplay);
    b.innerHTML = on && !chatAudio.paused ? ICON.pause : ICON.play;
    const total = (m && m.secs) || 1; // recorded length: webm files report no duration
    b.parentNode.querySelector('i').style.width = on ? Math.min(100, chatAudio.currentTime / total * 100) + '%' : '0%';
  });
}
['play','pause','timeupdate'].forEach(ev=> chatAudio.addEventListener(ev, updateChatPlayUI));
chatAudio.addEventListener('ended', ()=>{ chatPlayingId = null; updateChatPlayUI(); });
async function downloadChatVoice(id){
  const m = chatMessages().find(x=>x.id===id);
  if(!m || !chatUrls[id]){ showToast('この声はこの端末に見つかりません'); return; }
  const d = new Date(m.at), p = n => String(n).padStart(2,'0');
  const a = document.createElement('a');
  a.href = chatUrls[id];
  a.download = `ボイスメッセージ_${dayKey(d).replace(/-/g,'')}_${p(d.getHours())}${p(d.getMinutes())}.${m.ext || 'm4a'}`;
  document.body.appendChild(a); a.click(); a.remove();
}

/* ---- sending ---- */
function sendChatText(){
  const text = chatDraft.trim(); if(!text) return;
  chatMessages().push({ id: uid(), type:'text', text, at: new Date().toISOString() });
  chatDraft = ''; saveData();
  const input = document.getElementById('chatInput');
  if(input){ input.value = ''; sizeChatInput(); input.focus(); }
  renderChatList(true); renderChatButtons();
}
async function startChatRec(){
  if(chatRec || chatStarting) return;
  const mime = pickRecMime();
  if(mime === null || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){ showToast('この端末では録音が使えません'); return; }
  chatStarting = true;
  chatAudio.pause();
  let stream = null;
  try{
    stream = await navigator.mediaDevices.getUserMedia({ audio:true });
    if(view.screen !== 'chat'){ stream.getTracks().forEach(t=>t.stop()); return; } // left while the permission prompt was open
    const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    const chunks = [];
    const r = { stream, recorder, started: Date.now(), send:false };
    recorder.ondataavailable = e => { if(e.data && e.data.size) chunks.push(e.data); };
    recorder.onstop = ()=>{
      const secs = Math.max(1, Math.round(((r.ended || Date.now()) - r.started) / 1000));
      clearInterval(r.timer);
      stream.getTracks().forEach(t=>t.stop());
      if(chatRec === r) chatRec = null;
      renderChatButtons();
      const type = recorder.mimeType || mime || 'audio/webm';
      const blob = new Blob(chunks, { type });
      if(r.send && blob.size) saveChatVoice(blob, type, secs);
    };
    recorder.start(250);
    r.timer = setInterval(()=>{
      if(Date.now() - r.started >= CHAT_MAX_SECS * 1000){ showToast('5分になったので送信しました'); finishChatRec(true); return; }
      const t = document.getElementById('chatRecTime'); if(t) t.textContent = fmtSecs(Math.floor((Date.now() - r.started) / 1000));
    }, 250);
    chatRec = r;
    renderChatButtons();
  }catch(e){
    if(stream) stream.getTracks().forEach(t=>t.stop());
    showToast('マイクを使えませんでした。ブラウザの設定でマイクを「許可」にしてください');
  }finally{ chatStarting = false; }
}
function finishChatRec(send){
  const r = chatRec; if(!r || r.recorder.state === 'inactive') return;
  r.send = send; r.ended = Date.now();
  r.recorder.stop();
}
async function saveChatVoice(blob, type, secs){
  const id = uid();
  const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
  // store the sound first, so a message never appears without its audio
  try{ await saveVideoFile('chat-' + id, new File([blob], `voice.${ext}`, { type })); }
  catch(e){ showToast('声を保存できませんでした（容量が足りない可能性があります）'); return; }
  chatMessages().push({ id, type:'voice', secs, ext, at: new Date().toISOString() });
  if(state.chatLastDone !== todayKey()){ state.chatLastDone = todayKey(); recordActivity('train', 1); } // also saves
  else saveData();
  if(view.screen === 'chat'){ chatUrls[id] = URL.createObjectURL(blob); renderChatList(true); }
}

/* ---- screen ---- */
function sizeChatInput(){
  const i = document.getElementById('chatInput'); if(!i) return;
  i.style.height = 'auto'; i.style.height = Math.min(i.scrollHeight + 2, 120) + 'px';
}
function renderChatButtons(){
  const bar = document.getElementById('chatRecBar'); if(!bar) return;
  const rec = !!chatRec, hasText = !!chatDraft.trim();
  bar.style.display = rec ? 'flex' : 'none';
  document.getElementById('chatTextBar').style.display = rec ? 'none' : 'flex';
  document.getElementById('chatSendBtn').style.display = hasText ? '' : 'none';
  document.getElementById('chatMicBtn').style.display = hasText ? 'none' : '';
  if(rec) document.getElementById('chatRecTime').textContent = fmtSecs(Math.floor((Date.now() - chatRec.started) / 1000));
}
function renderChat(){
  app.innerHTML = `
    <div class="pagehead">
      <button class="headback" id="backBtn" aria-label="戻る">${ICON.back}</button>
      <h1>ボイスチャット</h1>
    </div>
    <div class="chat-list" id="chatList"></div>
    <div class="chat-composer">
      <div class="chat-bar-row" id="chatTextBar">
        <textarea id="chatInput" rows="1" placeholder="メッセージを入力" aria-label="メッセージ">${esc(chatDraft)}</textarea>
        <button class="chat-round" id="chatMicBtn" aria-label="声を録音する">${ICON.mic}</button>
        <button class="chat-round" id="chatSendBtn" aria-label="送信">${ICON.up}</button>
      </div>
      <div class="chat-bar-row" id="chatRecBar">
        <button class="chat-cancel" id="chatCancelBtn">キャンセル</button>
        <span class="chat-recording">● 録音中 <b id="chatRecTime">0:00</b></span>
        <button class="chat-round" id="chatRecSendBtn" aria-label="声を送信">${ICON.up}</button>
      </div>
    </div>`;
  document.getElementById('backBtn').onclick = ()=>{ view = {screen:'trainings'}; render(); };
  const input = document.getElementById('chatInput');
  input.oninput = ()=>{ chatDraft = input.value; sizeChatInput(); renderChatButtons(); };
  document.getElementById('chatSendBtn').onclick = sendChatText;
  document.getElementById('chatMicBtn').onclick = startChatRec;
  document.getElementById('chatCancelBtn').onclick = ()=> finishChatRec(false);
  document.getElementById('chatRecSendBtn').onclick = ()=> finishChatRec(true);
  renderChatButtons(); sizeChatInput(); renderChatList(true); loadChatUrls();
}
