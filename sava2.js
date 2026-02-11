const firebaseConfig = {
  apiKey: "AIzaSyDwi4ZzXvcGA181UtXG1Zpk31Wio01qfww",
  authDomain: "whisper-mind-8a91c.firebaseapp.com",
  databaseURL: "https://whisper-mind-8a91c-default-rtdb.firebaseio.com",
  projectId: "whisper-mind-8a91c",
  storageBucket: "whisper-mind-8a91c.appspot.com",
  messagingSenderId: "54161986069",
  appId: "1:541619786069:web:46f41b4c3b040f1ef99fdc",
};

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.1/firebase-app.js";
import {
  getDatabase,
  ref,
  push,
  onChildAdded,
  query,
  orderByChild,
  get,
  set,
  update,
  remove,
  onValue,
  onDisconnect
} from "https://www.gstatic.com/firebasejs/10.12.1/firebase-database.js";

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

/* ====== NG WORD ====== */
const BAD_WORDS = [
  "死ね","死ぬ","死んで","死んだ","死んだほうがいい","死にたい","消えたい","殺す","消えろ","バカ","きもい","生きてる意味ない",
  "fuck","shit","die","dead","kill","suicide","loser","i want to die","you should die","i can't live","bitch","I want to kill"
];
function buildBadwordRegex(words){
  const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const specials=["死(?:ね|ぬ|んで)"];
  const alt=specials.concat(words.map(esc));
  return new RegExp(`(?:${alt.join("|")})`,"i");
}
const BAD_RE=buildBadwordRegex(BAD_WORDS);
function hasBad(text){
  if(!text) return false;
  const norm=String(text).normalize("NFKC");
  return BAD_RE.test(norm);
}

/* ====== DOM ====== */
const meInp=document.getElementById('me');
const roomInp=document.getElementById('room');
const joinBtn=document.getElementById('join');
const friendBtn=document.getElementById('friend');
const endBtn=document.getElementById('end');
const logEl=document.getElementById('log');
const form=document.getElementById('composer');
const msgInp=document.getElementById('msg');
const sendBtn=document.getElementById('send');
const quizBtn=document.getElementById('quizStart');
const compatBtn=document.getElementById('compatButton');

let joined=false;
let myName="";
let roomId="";
let partner=null;
let unsubscribers=[];
let currentQuiz=null;
let currentCompat=null;

const COMP_QUESTIONS = [
  { id: "morning-night", q: "朝型？夜型？", qShort: "朝型？夜型？", aLabel: "朝型", bLabel: "夜型" },
  { id: "dog-cat", q: "犬派？猫派？", qShort: "犬派？猫派？", aLabel: "犬派", bLabel: "猫派" },
  { id: "ramen-sushi", q: "ラーメンと寿司なら？", qShort: "ラーメンと寿司なら？", aLabel: "ラーメン", bLabel: "寿司" },
  { id: "travel", q: "旅行に行くなら？", qShort: "旅行に行くなら？", aLabel: "海", bLabel: "山" },
  { id: "holiday", q: "休日は？", qShort: "休日は？", aLabel: "お家でゆっくり", bLabel: "外に出かける" },
];

/* messageKey -> { reactionDisplay } */
const msgEls=new Map();
/* cache reactions: msgKey -> { user: emoji } */
const reactionsCache=new Map();




/* ====== UI ====== */
toggleComposer(false);
function toggleComposer(enable){
  msgInp.disabled=!enable;
  sendBtn.disabled=!enable;
  friendBtn.disabled=!enable;
  endBtn.disabled=!enable;
  if(quizBtn) quizBtn.disabled=!enable;
  if(compatBtn) compatBtn.disabled=!enable;
}

/* ====== Theme ====== */
const THEMES=['theme-default','theme-blue','theme-green','theme-lavender','theme-dark'];
document.body.classList.add('theme-default');
const themeSelect=document.getElementById('themeSelect');
if(themeSelect){
  themeSelect.addEventListener('change',()=>{
    const val=themeSelect.value;
    document.body.classList.remove(...THEMES);
    switch(val){
      case 'blue':document.body.classList.add('theme-blue');break;
      case 'green':document.body.classList.add('theme-green');break;
      case 'lavender':document.body.classList.add('theme-lavender');break;
      case 'dark':document.body.classList.add('theme-dark');break;
      default:document.body.classList.add('theme-default');
    }
  });
}

/* ====== Events ====== */
joinBtn.addEventListener('click',join);
roomInp.addEventListener('keydown',(e)=>{ if(e.key==='Enter') join(); });
if(quizBtn) quizBtn.addEventListener('click',onQuizButton);
if(compatBtn) compatBtn.addEventListener('click',onCompatButton);

/* ====== Join ====== */
async function join(){
  const name=meInp.value.trim();
  const room=roomInp.value.trim();
  if(!name||!room){ alert('名前と部屋IDを入れてください'); return; }
  myName=name; roomId=room;

  const membersRef=ref(db,`rooms/${roomId}/members`);
  const snap=await get(membersRef);
  const members=snap.exists()?Object.keys(snap.val()):[];
  if(members.length>=2 && !members.includes(myName)){
    alert('この部屋はすでに2人入っています。別の部屋IDを使ってください。');
    return;
  }

  await set(ref(db,`rooms/${roomId}/members/${myName}`),true);
  onDisconnect(ref(db,`rooms/${roomId}/members/${myName}`)).remove();
  partner=(members.find(m=>m!==myName))||null;

  const unsubMembers=onValue(membersRef,(s)=>{
    const m=s.exists()?Object.keys(s.val()):[];
    partner=m.find(x=>x!==myName)||null;
  });
  unsubscribers.push(unsubMembers);

  const messagesRef=ref(db,`rooms/${roomId}/messages`);
  const q=query(messagesRef,orderByChild('ts'));
  const unsubMsgs=onChildAdded(q,(snap)=>{
    const m=snap.val();
    if(!m||hasBad(m.text)) return;
    handleIncomingMessage(snap.key,m);
  });
  unsubscribers.push(unsubMsgs);

  /* ===== reactions listener ===== */
  const reactionsRef=ref(db,`rooms/${roomId}/reactions`);
  const unsubReacts=onValue(reactionsRef,(s)=>{
    const all=s.val()||{};
    for(const [msgKey,users] of Object.entries(all)){
      reactionsCache.set(msgKey,users||{});
      renderReactions(msgKey);
    }
    for(const msgKey of msgEls.keys()){
      if(!all[msgKey]){
        reactionsCache.delete(msgKey);
        renderReactions(msgKey);
      }
    }
  });
  unsubscribers.push(unsubReacts);

  joined=true;
  meInp.disabled=true;
  roomInp.disabled=true;
  joinBtn.disabled=true;
  toggleComposer(true);
  systemNote(`入室しました: ${roomId}`);
  msgInp.focus();
}

/* ====== Send ====== */
form.addEventListener('submit',async(e)=>{
  e.preventDefault();
  if(!joined) return;
  const text=msgInp.value.trim();
  if(!text) return;
  if(hasBad(text)){
    alert('不適切な言葉が含まれているため送信できません。');
    msgInp.value=""; msgInp.focus(); return;
  }
  const messagesRef=ref(db,`rooms/${roomId}/messages`);
  await push(messagesRef,{ name:myName, text, ts:Date.now(), kind:"chat" });
  msgInp.value=""; msgInp.focus();
});

async function onQuizButton() {
  if (!joined) {
    alert("まず入室してください");
    return;
  }

  if (!currentQuiz || !currentQuiz.key) {
    // クイズを出題（まだクイズがないとき）
    const question = prompt("クイズの質問を入力してね（例：私の好きな季節は？）");
    if (!question) return;
    const answer = prompt("このクイズの正解を入力してね（例：春）");
    if (!answer) return;

    const messagesRef = ref(db, `rooms/${roomId}/messages`);
    await push(messagesRef, {
      name: myName,
      text: question,
      ts: Date.now(),
      kind: "quiz-question",
      answer: answer
    });
  } else {
    
    const guess = prompt(`「${currentQuiz.question}」の答えを入力してね`);
    if (!guess) return;

    const messagesRef = ref(db, `rooms/${roomId}/messages`);
    await push(messagesRef, {
      name: myName,
      text: guess,
      ts: Date.now(),
      kind: "quiz-answer",
      quizKey: currentQuiz.key
    });
  }
}


async function onCompatButton() {
  if (!joined) {
    alert("まず入室してください");
    return;
  }

  if (!currentCompat || !currentCompat.key) {
    const q = COMP_QUESTIONS[Math.floor(Math.random() * COMP_QUESTIONS.length)];
    const messagesRef = ref(db, `rooms/${roomId}/messages`);
    await push(messagesRef, {
      name: myName,
      text: "",
      ts: Date.now(),
      kind: "compat-start",
      qid: q.id
    });
  } else {
    const qa = currentCompat.q;
    const input = prompt(
      `相性テストに答えてね\n「${qa.q}」\nA: ${qa.aLabel}\nB: ${qa.bLabel}\n\nA または B を入力：`
    );
    if (!input) return;
    const c = String(input).trim().toUpperCase().startsWith("B") ? "B" : "A";

    const messagesRef = ref(db, `rooms/${roomId}/messages`);
    await push(messagesRef, {
      name: myName,
      text: "",
      ts: Date.now(),
      kind: "compat-answer",
      compatKey: currentCompat.key,
      choice: c
    });
  }
}




/* ====== Incoming ====== */
function handleIncomingMessage(key,m){
  const kind = m.kind || "chat";

  if (kind === "quiz-question") {
    currentQuiz = {
      key,
      from: m.name,
      question: m.text,
      answer: m.answer
    };
    systemNote(
      `🎯 クイッククイズスタート！\n出題者: ${m.name}\n「${m.text}」\n` +
      `ボタン『クイッククイズ』から答えを送ってね。`
    );
    appendMessage(key, m.name, `📝 クイズ: ${m.text}`, m.ts);

  } else if (kind === "quiz-answer") {
    appendMessage(key, m.name, m.text, m.ts);
    if (currentQuiz && m.quizKey === currentQuiz.key) {
      const isCorrect = normalizeText(m.text) === normalizeText(currentQuiz.answer);
      systemNote(
        `🎯 クイズの答え by ${m.name}「${m.text}」 → ` +
        (isCorrect ? "✨正解！" : "❌残念…ちょっと違うかも")
      );
    }

  } else if (kind === "compat-start") {
    const q = COMP_QUESTIONS.find(x => x.id === m.qid);
    if (!q) return;
    currentCompat = {
      key,
      q,
      answers: {}
    };
    systemNote(
      `💘 相性テスト開始！\n「${q.q}」\nA: ${q.aLabel}\nB: ${q.bLabel}\n\n` +
      `2人とも『相性テスト』ボタンを押して A/B を選んでね。`
    );

  } else if (kind === "compat-answer") {
    if (!currentCompat || m.compatKey !== currentCompat.key || !currentCompat.q) return;

    const choice = m.choice === "B" ? "B" : "A";
    currentCompat.answers[m.name] = choice;
    const label = choice === "A" ? currentCompat.q.aLabel : currentCompat.q.bLabel;
    systemNote(`💬 ${m.name} の答え: ${choice} (${label})`);

    if (partner && currentCompat.answers[myName] && currentCompat.answers[partner]) {
      const c1 = currentCompat.answers[myName];
      const c2 = currentCompat.answers[partner];

      if (c1 === c2) {
        const labelSame = c1 === "A" ? currentCompat.q.aLabel : currentCompat.q.bLabel;
        systemNote(`❤️ 2人とも「${labelSame}」を選びました！相性バッチリかも！？`);
      } else {
        systemNote("💙 答えはバラバラだけど、その違いもいいバランスかもね。");
      }

      currentCompat = null;
    }

  } else {
    appendMessage(key, m.name, m.text, m.ts);
  }
}

/* ====== Message + Reaction ====== */
function appendMessage(messageKey,name,text,ts){
  const item=document.createElement('div');
  const isMe=name===myName;
  item.className='msg '+(isMe?'me':'you');
  item.dataset.key=messageKey;

  const bubble=document.createElement('div');
  bubble.className='bubble';
  bubble.textContent=text;

  const meta=document.createElement('div');
  meta.classList.add("meta");
  meta.textContent=` ${name}  ${formatTime(ts)}`;

  const reactionDisplay=document.createElement('div');
  reactionDisplay.classList.add('reaction-display');

  msgEls.set(messageKey,{reactionDisplay});

  const baseReactions=['😊','😂','😮','❤️','😢','👍'];
  const extraReactions=['😍','🤔','😆','😭','😡','🙌','🤩','😎','🤯','😴','💖','🔥','🌈','💯','✨'];

  const reactionMenu=document.createElement('div');
  reactionMenu.classList.add('reaction-menu');
  const extraMenu=document.createElement('div');
  extraMenu.classList.add('extra-reaction-menu');

  async function setReaction(emoji) {
  if (!joined) return;
  try {
    await set(ref(db, `rooms/${roomId}/reactions/${messageKey}/${myName}`), emoji);
    console.log("reaction saved:", emoji);
  } catch (err) {
    console.error("reaction save error:", err);
    alert("保存エラー: " + err.message);
  }
}


  baseReactions.forEach(r=>{
    const btn=document.createElement('button');
    btn.type='button'; btn.textContent=r;
    btn.onclick=()=>setReaction(r);
    reactionMenu.appendChild(btn);
  });

  const moreBtn=document.createElement('button');
  moreBtn.type='button'; moreBtn.textContent='＋';
  moreBtn.classList.add('more-btn');
  reactionMenu.appendChild(moreBtn);

  extraReactions.forEach(r=>{
    const btn=document.createElement('button');
    btn.type='button'; btn.textContent=r;
    btn.onclick=()=>setReaction(r);
    extraMenu.appendChild(btn);
  });

  moreBtn.onclick=(e)=>{ e.stopPropagation(); extraMenu.classList.toggle('show'); };

  bubble.addEventListener('click',(e)=>{
    e.stopPropagation();
    const willShow=!reactionMenu.classList.contains('show');
    document.querySelectorAll('.reaction-menu.show').forEach(el=>el.classList.remove('show'));
    document.querySelectorAll('.extra-reaction-menu.show').forEach(el=>el.classList.remove('show'));
    if(willShow) reactionMenu.classList.add('show');
  });

  document.addEventListener('click',()=>{
    reactionMenu.classList.remove('show');
    extraMenu.classList.remove('show');
  });

  item.appendChild(reactionMenu);
  item.appendChild(extraMenu);
  item.appendChild(bubble);
  item.appendChild(reactionDisplay);
  item.appendChild(meta);
  logEl.appendChild(item);
  logEl.scrollTop=logEl.scrollHeight;

  renderReactions(messageKey);
}

function renderReactions(messageKey){
  const rec=msgEls.get(messageKey);
  if(!rec) return;
  const users=reactionsCache.get(messageKey)||{};
  const emojis=Object.values(users||{});
  rec.reactionDisplay.textContent=emojis.join(" ");
}

/* ====== Utils ====== */
function systemNote(text){
  const note=document.createElement('div');
  note.className='msg you';
  note.style.opacity=.7;
  note.innerHTML=`<div class="bubble">${text.replace(/\n/g,"<br>")}</div>`;
  logEl.appendChild(note);
  logEl.scrollTop=logEl.scrollHeight;
}
function formatTime(ts){
  const d=new Date(ts||Date.now());
  const pad=n=>String(n).padStart(2,'0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function normalizeText(s) {
  return String(s || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

window.addEventListener("beforeunload",async()=>{
  try{
    if(roomId&&myName){
      await remove(ref(db,`rooms/${roomId}/members/${myName}`));
    }
  }catch(_){}
});
