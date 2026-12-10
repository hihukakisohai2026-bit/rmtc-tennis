const statuses = ["参加", "遅刻", "欠席"];
const lateMinutes = [5,10,15,20,25,30];
const headers = {"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
const json = (data, status = 200) => Response.json(data, {status, headers});
const error = (message, status) => json({error:message}, status);
const stateKey = "unified/attendance.json";
const clean = (value, max) => typeof value === "string" ? value.trim().slice(0,max) : "";
const deadline = start => Date.parse(start.slice(0,10) + "T00:00:00+09:00") - 86400000;
const answerKey = name => "name:" + name;
const answerFor = (practice,id,legacy) =>
  practice.answers[answerKey(id)] ?? (legacy && practice.answers[answerKey(legacy)]);

async function read(bucket, account) {
  const stored = await bucket.get(stateKey);
  const data = stored ? await stored.json() : {practices:[]};
  data.legacyNames ??= data.names || [];
  for (const practice of data.practices) {
    for (const [index,name] of data.legacyNames.entries()) {
      if (practice.answers[index]) practice.answers[answerKey(name)] ??= practice.answers[index];
    }
  }
  data.names = account.members.map(member=>member.id);
  return {stored,data};
}

function visibleState(data, account) {
  const practices = data.practices.map(practice => {
    const answers = {};
    for (const [index,name] of data.names.entries()) {
      const key = answerKey(name);
      const legacy = account.members[index].legacy;
      const answer = answerFor(practice,name,legacy);
      if (statuses.includes(answer?.status)) answers[key] = answer;
    }
    const linked = new Set(account.members.map(member=>member.legacy).filter(Boolean));
    const previousAnswers = Object.entries(practice.answers)
      .filter(([key,answer])=>key.startsWith("name:") && !key.startsWith("name:account:") && !linked.has(key.slice(5)) && statuses.includes(answer?.status))
      .map(([key,answer])=>({name:key.slice(5),status:answer.status,delay:answer.delay}));
    return {...practice,answers,previousAnswers};
  });
  return json({names:data.names,practices,icons:Object.fromEntries(account.members.map(member=>[answerKey(member.id),member.icon])),
    labels:Object.fromEntries(account.members.map(member=>[member.id,member.name])),
    viewer:account.id,isAdmin:account.isAdmin,now:Date.now()});
}

function update(data, action, input, admin, now) {
  if (action === "delete-practice") {
    const index = data.practices.findIndex(item => item.id === input.id);
    if (index < 0) return error("練習が見つかりません。",404);
    data.practices.splice(index,1);
    return;
  }
  if (action === "practice") {
    const start = clean(input.start,16);
    const place = clean(input.place,100);
    const date = new Date(start + ":00Z");
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(start) || !Number.isFinite(+date) ||
        date.toISOString().slice(0,16) !== start || !place) {
      return error("練習日時と場所を入力してください。",400);
    }
    const previous = data.practices.find(item => item.id === input.id);
    if (input.id && !previous) return error("練習が見つかりません。",404);
    const end = clean(input.end,5);
    const legacyWithoutEnd = previous && !previous.end && !end;
    const validEnd = (end === previous?.end || /^([01]\d|2[0-3]):00$/.test(end)) && end > start.slice(11);
    if ((!legacyWithoutEnd && !validEnd) ||
        (!start.endsWith(":00") && previous?.start !== start)) {
      return error("開始・終了時刻を選んでください。終了は開始より後の時刻にしてください。",400);
    }
    const title = input.title === undefined ? previous?.title ?? "" : clean(input.title,60);
    if (previous) Object.assign(previous,{title,start,end,place});
    else data.practices.push({id:crypto.randomUUID(),title,start,end,place,answers:{}});
    return;
  }
  if (action !== "answer") return error("操作が見つかりません。",404);
  const practice = data.practices.find(item => item.id === input.id);
  if (!practice) return error("練習が見つかりません。",404);
  if (!admin && now >= deadline(practice.start)) return error("回答期限を過ぎています。当日の連絡はLINEでお願いします。",409);
  if (!data.names.includes(input.member) || !statuses.includes(input.status)) {
    return error("名前と出欠を選び直してください。",400);
  }
  if (input.status === "遅刻" && !lateMinutes.includes(input.delay)) {
    return error("遅れる時間を5〜30分の中から選んでください。",400);
  }
  practice.answers[answerKey(input.member)] = {
    status:input.status,
    ...(input.status === "遅刻" ? {delay:input.delay} : {})
  };
}

export default {
  async overview(bucket,id,legacy,now=Date.now()) {
    const {data} = await read(bucket,{members:[]});
    const ordered = [...data.practices].sort((a,b)=>a.start.localeCompare(b.start));
    const upcoming = ordered.find(practice=>Date.parse(practice.start+":00+09:00")>=now);
    const items = ordered
      .filter(practice=>!statuses.includes(answerFor(practice,id,legacy)?.status))
      .map(({id,title,start,end,place})=>{
        const cutoff = deadline(start);
        return {id,title,start,end,place,cutoff,closed:now>=cutoff};
      });
    if (!upcoming || items.some(item=>item.id===upcoming.id)) return {items,next:null};
    const {id:practiceId,title,start,end,place} = upcoming;
    return {items,next:{id:practiceId,title,start,end,place}};
  },
  async fetch(request, env) {
    const account = env.CLUB_ACCOUNT;
    const url = new URL(request.url);
    const invite = "/attendance";
    const base = invite && (url.pathname === invite || url.pathname.startsWith(invite + "/")) ? invite : "";
    if (!base && !env.LOCAL_PREVIEW) return error("LINEで共有された部員用リンクを開いてください。",404);
    const path = url.pathname.slice(base.length) || "/";
    if (request.method === "GET") {
      if (path === "/") return new Response(page(base + "/"), {headers:{...headers,"Content-Type":"text/html;charset=utf-8"}});
      if (path === "/icon.svg") return new Response(icon,{headers:{"Content-Type":"image/svg+xml"}});
      if (Object.hasOwn(iconPng,path)) {
        return new Response(Uint8Array.from(atob(iconPng[path]), character => character.charCodeAt(0)),
          {headers:{"Content-Type":"image/png"}});
      }
      if (path === "/app.webmanifest") return new Response(JSON.stringify({
        name:"テニス部 出欠",short_name:"テニス部",start_url:base + "/",scope:base + "/",display:"standalone",
        theme_color:"#133e32",background_color:"#f4f7f3",icons:[192,512].map(size=>({src:base+"/icon-"+size+".png",sizes:size+"x"+size,type:"image/png",purpose:"any maskable"}))
      }),{headers:{...headers,"Content-Type":"application/manifest+json"}});
    }
    if (!env.BUCKET) return error("データ保存先に接続できません。",503);
    if (path === "/api/state" && request.method === "GET") {
      return visibleState((await read(env.BUCKET,account)).data,account);
    }
    if (request.method !== "POST" || !path.startsWith("/api/")) return error("ページが見つかりません。",404);
    if (request.headers.get("Origin") !== url.origin || !request.headers.get("Content-Type")?.startsWith("application/json")) {
      return error("アプリを開き直してください。",403);
    }
    const input = await request.json().catch(() => null);
    if (!input || typeof input !== "object") return error("入力内容を確認してください。",400);
    const admin = account.isAdmin;
    const action = path.slice(5);
    if (action === "roster" || action === "merge-roster" || action === "unlock") return error("部員名簿は上達ノートで管理します。",403);
    if (action === "answer") input.member = account.id;
    if (action !== "answer" && !admin) return error("幹部権限が必要です。",403);
    for (let attempt = 0; attempt < 5; attempt++) {
      const {stored,data} = await read(env.BUCKET,account);
      const problem = update(data,action,input,admin,Date.now());
      if (problem) return problem;
      const onlyIf = stored ? {etagMatches:stored.etag} : {etagDoesNotMatch:"*"};
      if (await env.BUCKET.put(stateKey,JSON.stringify(data),{onlyIf})) return visibleState(data,account);
    }
    return error("更新が重なりました。もう一度保存してください。",409);
  }
};

const icon = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 192 192\" role=\"img\" aria-label=\"RMTC テニス部\">\n  <rect width=\"192\" height=\"192\" fill=\"#102D23\"/>\n  <g transform=\"translate(15 -2) scale(.84)\">\n    <path d=\"M52 66h88v60H52zM52 96h88M72 66v60m48-60v60\" fill=\"none\" stroke=\"#497966\" stroke-width=\"3\" stroke-linejoin=\"round\"/>\n    <circle cx=\"96\" cy=\"96\" r=\"38\" fill=\"#DDF478\"/>\n    <path d=\"M77 66q26 30 0 60m38-60q-26 30 0 60\" fill=\"none\" stroke=\"#31583D\" stroke-width=\"5\" stroke-linecap=\"round\"/>\n  </g>\n  <path d=\"M52 143v-21h9a5.5 5.5 0 0 1 0 11h-9m8 0 7 10m9 0v-21l9 11 9-11v21m8-21h16m-8 0v21m31-18a9 9 0 0 0-7-3c-6 0-9 4-9 10.5s3 10.5 9 10.5a9 9 0 0 0 7-3\" fill=\"none\" stroke=\"#F5FBE7\" stroke-width=\"4.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>\n</svg>";
const iconPng = {
  "/icon-192.png": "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",
  "/icon-512.png": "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"
};

const page = home => `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#133e32"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="robots" content="noindex,nofollow">
<title>テニス部 | 出欠</title>
<link rel="manifest" href="${home}app.webmanifest"><link rel="icon" type="image/svg+xml" href="${home}icon.svg"><link rel="apple-touch-icon" href="${home}icon-192.png">
<script>const base=location.pathname.replace(/\\/$/,"")</script>
<style>
:root {
  color-scheme: light;
  --ink:#172e26;
  --muted:#4c6258;
  --green:#184a38;
  --line:#d6e2da;
  --page:#eef3ef;
  --wash:#f3f7f4;
  --accent:#dcf28a;
}
* {box-sizing:border-box}
body {margin:0;background:var(--page);color:var(--ink);font:1rem/1.55 system-ui,sans-serif}
header {background:#102d23;color:#fff}
header div,main {max-width:1100px;margin:auto;padding-inline:clamp(16px,4vw,32px)}
header div {display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:68px}
.brand {display:flex;align-items:center;gap:10px;font-size:1.125rem;font-weight:800}
.brand i {width:17px;height:17px;border:2px solid var(--accent);border-radius:50%;box-shadow:inset 0 0 0 3px #102d23;background:var(--accent)}
h1,h2,p {margin:0;overflow-wrap:anywhere}
h1 {font-size:clamp(1.75rem,4vw,2.65rem);line-height:1.22;letter-spacing:-.035em}
h2 {font-size:1.185rem;line-height:1.35;margin-bottom:12px}
main {display:grid;gap:16px;padding-block:22px 48px}
.hero {background:#184a38;color:#fff;border-radius:20px;padding:clamp(19px,4vw,32px);display:grid;gap:14px}
.practice-main {display:flex;align-items:end;justify-content:space-between;gap:14px;flex-wrap:wrap}
.practice-label {font-weight:700;color:#dcf28a;margin-bottom:5px}
#place {color:#edf5ee;margin-top:6px;font-size:1.05rem}
#place:empty,.message:empty,#answerHint:empty {display:none}
.hero select {max-width:34rem}
.deadline {background:var(--accent);color:#243615;padding:6px 11px;border-radius:8px;font-size:.9rem;font-weight:750}
.deadline.closed {background:#e5eee7;color:#304b3d}
.panel {min-width:0;background:white;border:1px solid var(--line);border-radius:16px;padding:clamp(15px,3vw,22px)}
.dashboard {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.07fr);grid-template-areas:"answer calendar" "pending calendar";grid-template-rows:auto 1fr;align-items:start;gap:16px}
.answer-panel {grid-area:answer}
.calendar-panel {grid-area:calendar}
.pending-panel {grid-area:pending}
.grid,.admin-forms {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;align-items:start}
.admin-forms {gap:22px}
.admin-forms form+form {border-left:1px solid var(--line);padding-left:22px}
.admin-forms p {margin-bottom:10px}
#unlock {max-width:25rem}
.muted {color:var(--muted)}
button,input,textarea,select {font:inherit}
button {cursor:pointer;border:1px solid #adc2b5;border-radius:9px;background:white;color:var(--ink);padding:8px 12px;font-weight:700;min-height:44px}
button:not(:disabled):hover {background:#edf4ef}
button:disabled {opacity:.5;cursor:default}
button.primary {background:var(--green);color:white;border-color:var(--green)}
button.primary:not(:disabled):hover {background:#102d23}
.practice-actions {display:flex;gap:8px;flex-wrap:wrap}
#deletePractice:not([hidden]) {color:#8a251c;border-color:#d3aba5}
#deletePractice:not(:disabled):hover {background:#f9ebe8}
#adminToggle {background:#24483c;color:#fff;border-color:#698377}
#adminToggle:hover,#adminToggle[aria-expanded=true] {background:#3f6053}
:focus-visible {outline:3px solid #686000;outline-offset:3px}
header :focus-visible,.hero :focus-visible {outline-color:var(--accent)}
input,select,textarea {display:block;width:100%;min-width:0;border:1px solid #adc2b5;border-radius:8px;background:white;color:var(--ink);padding:9px 11px;min-height:46px}
select {appearance:none;padding-right:32px;background-image:linear-gradient(45deg,transparent 50%,#36594a 50%),linear-gradient(135deg,#36594a 50%,transparent 50%);background-position:calc(100% - 16px) 50%,calc(100% - 11px) 50%;background-size:5px 5px;background-repeat:no-repeat}
label {display:block;font-weight:700;margin-bottom:12px}
label input,label select,label textarea {margin-top:5px}
#answerHint {margin-bottom:12px}
.choices {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin:0 0 14px}
.choices button {padding-inline:2px}
.choices button[aria-pressed=true] {background:#e5f1d7;border:2px solid #426e35;color:#213c1b}
#submitAnswer {width:100%}
#previousArrival {margin-bottom:12px}
.counts {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.counts.empty {display:block;color:var(--muted)}
.badge {display:grid;gap:2px;align-content:center;min-width:0;background:var(--wash);border-radius:10px;padding:8px 3px;text-align:center;color:#365445;font-size:.875rem}
.badge strong {color:inherit;font-size:clamp(1rem,4vw,1.35rem);font-variant-numeric:tabular-nums}
.badge.late {background:#fff2d5;color:#755014}
.badge.yes {background:#e3f1e7;color:#1d5033}
.badge.pending {background:#eaf0f7;color:#304d6a}
ul {list-style:none;padding:0;margin:0}
li {border-top:1px solid var(--line);padding:9px 0}
.message {background:#fdf6dc;border:1px solid #e5d4a3;border-radius:9px;padding:10px 14px;font-weight:700;color:#684a17}
.calendar-top {display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px}
.calendar-top h2 {margin:0;font-variant-numeric:tabular-nums}
.calendar-controls {display:flex;gap:5px}
.calendar-controls button {padding-inline:8px;font-size:.875rem}
.calendar-grid {display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;text-align:center}
.weekday {font-size:.875rem;font-weight:700;color:var(--muted);padding-bottom:4px}
.calendar-day {display:grid;place-items:center;align-content:center;gap:3px;min-height:46px;padding:2px;border:1px solid transparent;border-radius:8px;font-weight:650;font-variant-numeric:tabular-nums}
.calendar-day:not(button) {color:#587064;background:#f6f8f6}
.calendar-day.event {background:#e3f1e7;border-color:#9dbca8;color:#1c4c32}
.calendar-day.event[aria-pressed=true] {background:var(--green);border-color:var(--green);color:white}
.calendar-day[aria-current=date] {box-shadow:inset 0 0 0 1px #587b63}
.event-mark {font-size:.75rem;line-height:1}
.calendar-legend {margin-top:10px;font-size:.875rem}
[hidden] {display:none!important}
@media(max-width:680px) {
  header div {min-height:58px}
  main {gap:12px;padding-block:14px 32px}
  .dashboard,.admin-forms {grid-template-columns:1fr;gap:12px}
  .dashboard {grid-template-areas:"answer" "calendar" "pending";grid-template-rows:auto}
  .admin-forms form+form {border-left:0;border-top:1px solid var(--line);padding:16px 0 0}
  .counts {gap:4px}
  .calendar-day {min-height:44px}
}
${clubBottomStyle}
</style></head><body>
<header><div><span class="brand"><i></i>テニス部</span><button id="adminToggle" type="button" hidden aria-controls="admin" aria-expanded="false">幹部用</button></div></header>
<main>
<section class="hero"><div class="practice-main"><div><p class="practice-label">練習予定</p><h1 id="practiceTitle">読み込み中</h1><p id="practiceTime" hidden></p><p id="place"></p></div><span class="deadline" id="deadline" hidden></span></div><select id="practicePicker" aria-label="表示する練習" hidden></select></section>
<section class="panel" id="admin" hidden><h2>幹部メニュー</h2>
<div class="admin-forms" id="tools"><form id="practice"><label>新規登録・登録済みの予定<select name="target"></select></label><label>練習名（任意）<input name="title" maxlength="60"></label><label>練習日（日本時間）<input name="date" type="date" required></label><div class="grid"><label>開始時刻<select name="start" required></select></label><label>終了時刻<select name="end" required></select></label></div><label>場所<input name="place" maxlength="100" required></label><div class="practice-actions"><button class="primary" id="savePractice">練習を登録</button><button type="button" id="deletePractice" hidden>予定を削除</button></div></form>
</div></section>
<p class="message" id="message" role="status"></p>
<section class="panel" aria-labelledby="summaryTitle"><h2 id="summaryTitle">出欠の集計</h2><div class="counts" id="counts"></div></section>
<details class="panel" id="previousResponses" hidden><summary>統合前の出欠回答</summary><ul id="previousResponseList"></ul></details>
<div class="dashboard">
<section class="panel answer-panel"><h2>出欠を回答</h2><p id="answerHint" class="muted"></p>
<form id="answer" hidden>
<div class="choices" aria-label="出欠"></div>
<div id="delayField" hidden><label>遅れる時間（練習開始から）<select name="delay" disabled><option value="">選択してください</option>${lateMinutes.map(minutes=>'<option value="'+minutes+'">'+minutes+'分</option>').join("")}</select></label><p class="muted" id="previousArrival" hidden></p></div>
<button id="submitAnswer" class="primary">回答を保存</button>
</form></section>
<section class="panel calendar-panel" aria-label="練習カレンダー">
<div class="calendar-top"><h2 id="monthTitle" aria-live="polite">カレンダー</h2><div class="calendar-controls"><button id="prevMonth" type="button">前月</button><button id="thisMonth" type="button">今月</button><button id="nextMonth" type="button">翌月</button></div></div>
<div id="calendarDays" class="calendar-grid"></div><p class="muted calendar-legend">● 練習あり。日付を押すと出欠を表示します。</p>
</section>
<section class="panel pending-panel"><h2>未回答の部員</h2><ul id="people"></ul><p class="muted" id="everyoneAnswered" hidden>全員が回答済みです。</p></section>
</div>
</main>
<script>
const $=id=>document.getElementById(id);
const statuses=${JSON.stringify(statuses)};
const answer=$("answer"), practice=$("practice");
const delay=answer.elements.delay;
let data={names:[],practices:[]}, selected=new URLSearchParams(location.search).get("practice")||"", status="", pin="", calendarMonth="";
let clockOffset=0;
const localDate=new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",month:"numeric",day:"numeric",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const format=value=>localDate.format(new Date(value));
const schedule=item=>format(item.start+":00+09:00")+(item.end?" 〜 "+item.end:"");
const practiceLabel=item=>[item.title,schedule(item),item.place].filter(Boolean).join(" · ");
const cutoff=item=>Date.parse(item.start.slice(0,10)+"T00:00:00+09:00")-86400000;
const current=()=>data.practices.find(item=>item.id===selected);
const memberAnswer=(item,name)=>item?.answers["name:"+name];
const iconFor=name=>data.icons?.["name:"+name]||"";
const memberLabel=name=>[iconFor(name),data.labels?.[name]||name].filter(Boolean).join(" ");
const now=()=>Date.now()+clockOffset;
const japanDay=()=>new Date(now()+9*3600000).toISOString().slice(0,10);
const message=text=>{$("message").textContent=text};
async function api(action,body){
  const response=await fetch(base+"/api/"+action,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||"通信に失敗しました。");
  return result;
}
function useData(result){data=result;pin=result.isAdmin; $("adminToggle").hidden=!pin; clockOffset=result.now-Date.now();render()}
function moveMonth(offset){
  const date=new Date((calendarMonth||japanDay().slice(0,7))+"-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth()+offset);
  calendarMonth=date.toISOString().slice(0,7);
  renderCalendar();
}
function renderCalendar(){
  const today=japanDay();
  const chosenDay=current()?.start.slice(0,10);
  const [year,month]=calendarMonth.split("-").map(Number);
  $("monthTitle").textContent=year+"年"+month+"月";
  const cells=["月","火","水","木","金","土","日"].map(label=>{
    const cell=document.createElement("span");cell.className="weekday";cell.textContent=label;return cell;
  });
  const leading=(new Date(Date.UTC(year,month-1,1)).getUTCDay()+6)%7;
  for(let i=0;i<leading;i++)cells.push(document.createElement("span"));
  const days=new Date(Date.UTC(year,month,0)).getUTCDate();
  for(let day=1;day<=days;day++){
    const key=calendarMonth+"-"+String(day).padStart(2,"0");
    const sessions=data.practices.filter(item=>item.start.startsWith(key+"T"));
    const cell=document.createElement(sessions.length?"button":"span");
    cell.className="calendar-day";
    cell.textContent=day;
    if(key===today)cell.setAttribute("aria-current","date");
    if(sessions.length){
      cell.type="button";
      cell.classList.add("event");
      cell.dataset.day=key;
      cell.setAttribute("aria-label",month+"月"+day+"日、練習"+sessions.length+"件");
      cell.setAttribute("aria-pressed",String(key===chosenDay));
      const mark=document.createElement("span");
      mark.className="event-mark";mark.setAttribute("aria-hidden","true");
      mark.textContent=sessions.length===1?"●":sessions.length+"件";
      cell.append(mark);
      cell.onclick=event=>{
        if(key!==chosenDay)selected=[...sessions].sort((a,b)=>a.start.localeCompare(b.start))[0].id;
        message("");render();
        if(event.detail&&matchMedia("(max-width:680px)").matches){
          $("practiceTitle").scrollIntoView({block:"start"});
        }else $("calendarDays").querySelector('[data-day="'+key+'"]')?.focus();
      };
    }
    cells.push(cell);
  }
  $("calendarDays").replaceChildren(...cells);
}
function drawAnswer(){
  const entry=memberAnswer(current(),data.viewer);
  status=entry?.status||"";
  delay.value=entry?.delay??"";
  const previousArrival=$("previousArrival");
  previousArrival.textContent=entry?.arrival?"保存済みの到着予定 "+entry.arrival:"";
  previousArrival.hidden=!entry?.arrival;
  updateButtons();
}
function updateButtons(){
  for(const button of answer.querySelectorAll("[data-status]"))button.setAttribute("aria-pressed",String(button.dataset.status===status));
  const late=status==="遅刻";
  $("delayField").hidden=!late;
  delay.disabled=!late;
  delay.required=late;
  $("submitAnswer").disabled=!status||!data.viewer;
  $("submitAnswer").textContent=data.viewer?memberLabel(data.viewer)+" の回答を保存":"回答を保存";
}
function render(){
  const ordered=[...data.practices].sort((a,b)=>a.start.localeCompare(b.start));
  if(!current())selected=(ordered.find(item=>Date.parse(item.start+":00+09:00")>=now())||ordered.at(-1))?.id||"";
  const item=current();
  if(!calendarMonth)calendarMonth=(item?.start||japanDay()).slice(0,7);
  renderCalendar();
  $("practicePicker").replaceChildren(...ordered.map(row=>new Option(practiceLabel(row),row.id)));
  $("practicePicker").value=selected;
  $("practicePicker").hidden=ordered.length<2;
  $("practiceTitle").textContent=item?(item.title||schedule(item)):"まだ登録されていません";
  $("practiceTime").hidden=!item?.title;
  $("practiceTime").textContent=item?.title?schedule(item):"";
  $("place").textContent=item?.place||"";
  $("deadline").hidden=!item;
  const closed=item&&now()>=cutoff(item);
  $("deadline").classList.toggle("closed",Boolean(closed));
  if(item)$("deadline").textContent=(closed?"締切済み · ":"回答締切 · ")+format(cutoff(item)-60000);
  $("answerHint").textContent=!item?"幹部が練習を登録すると回答できます。":!data.names.length?"部員名の登録をお待ちください。":closed&&!pin?"回答は締め切りました。当日の遅刻はLINEで連絡してください。":"";
  answer.hidden=!item||!data.names.length||(closed&&!pin);
  drawAnswer();
  const previous = item?.previousAnswers || [];
  $("previousResponses").hidden = previous.length === 0;
  $("previousResponseList").replaceChildren(...previous.map(entry=>{
    const row=document.createElement("li");
    row.textContent=entry.name+" · "+entry.status+(entry.delay?" "+entry.delay+"分":"");
    return row;
  }));
  const totals=Object.fromEntries([...statuses,"未回答"].map(value=>[value,0]));
  $("people").replaceChildren();
  if(item) for(const name of data.names){
    const entry=memberAnswer(item,name);
    const state=entry?.status||"未回答";
    totals[state]++;
    if(!entry){
      const li=document.createElement("li");
      li.textContent=memberLabel(name);
      $("people").append(li);
    }
  }
  $("everyoneAnswered").hidden=!item||!data.names.length||totals["未回答"]>0;
  $("counts").replaceChildren();
  $("counts").classList.toggle("empty",!item||!data.names.length);
  if(item&&data.names.length){
    for(const key of [...statuses,"未回答"]){
      const badge=document.createElement("span");
      badge.className="badge"+(key==="参加"?" yes":key==="遅刻"?" late":key==="未回答"?" pending":"");
      const count=document.createElement("strong");
      count.textContent=totals[key]+"人";
      badge.append(key==="参加"?"開始時":key,count);
      $("counts").append(badge);
    }
  }else $("counts").textContent="練習と部員名の登録後に表示します。";
  if(pin){
    const target=practice.elements.target.value;
    practice.elements.target.replaceChildren(new Option("新しい練習",""),...ordered.map(row=>new Option(practiceLabel(row),row.id)));
    practice.elements.target.value=ordered.some(row=>row.id===target)?target:"";
  }
}
for(const value of statuses){
  const button=document.createElement("button");button.type="button";button.dataset.status=value;button.textContent=value;
  button.onclick=()=>{status=value;updateButtons()};answer.querySelector(".choices").append(button);
}
$("practicePicker").onchange=event=>{selected=event.target.value;calendarMonth=current().start.slice(0,7);message("");render()};
$("prevMonth").onclick=()=>moveMonth(-1);
$("nextMonth").onclick=()=>moveMonth(1);
$("thisMonth").onclick=()=>{calendarMonth=japanDay().slice(0,7);renderCalendar()};
$("adminToggle").onclick=()=>{
  const admin=$("admin");
  admin.hidden=!admin.hidden;
  $("adminToggle").setAttribute("aria-expanded",String(!admin.hidden));
  if(!admin.hidden)practice.elements.target.focus();
};
function hourOptions(select, value=""){
  const options=Array.from({length:24},(_,hour)=>new Option(hour+"時",String(hour).padStart(2,"0")+":00"));
  if(value&&!value.endsWith(":00"))options.push(new Option(value+"（登録済み）",value));
  select.replaceChildren(new Option("時刻を選択",""),...options);
  select.value=value;
}
function practiceFields(){
  const item=data.practices.find(row=>row.id===practice.elements.target.value);
  practice.elements.title.value=item?.title||"";
  practice.elements.date.value=item?.start.slice(0,10)||"";
  hourOptions(practice.elements.start,item?.start.slice(11));
  hourOptions(practice.elements.end,item?.end);
  practice.elements.end.required=!item||Boolean(item.end);
  practice.elements.place.value=item?.place||"";
  $("savePractice").textContent=item?"変更を保存":"練習を登録";
  $("deletePractice").hidden=!item;
}
practice.elements.target.onchange=practiceFields;
practiceFields();
function submit(form,handler){
  form.onsubmit=async event=>{
    event.preventDefault();
    const button=form.querySelector("button:not([type=button])");
    if(button.disabled)return;
    button.disabled=true; message("");
    try{await handler()}catch(error){message(error.message)}finally{button.disabled=false;if(form===answer)updateButtons()}
  };
}
submit(practice,async()=>{
  const fields=practice.elements;
  const result=await api("practice",{pin,id:fields.target.value,title:fields.title.value,start:fields.date.value+"T"+fields.start.value,end:fields.end.value,place:fields.place.value});
  selected=fields.target.value||result.practices.at(-1).id;
  calendarMonth=fields.date.value.slice(0,7);
  useData(result);fields.target.value=selected;practiceFields();message("練習予定を保存しました。");
});
$("deletePractice").onclick=async()=>{
  const fields=practice.elements;
  const item=data.practices.find(row=>row.id===fields.target.value);
  const remove=$("deletePractice"), save=$("savePractice");
  if(!item||save.disabled||!confirm(practiceLabel(item)+" の予定を削除しますか？ この予定の出欠回答も削除されます。"))return;
  remove.disabled=save.disabled=fields.target.disabled=true;
  message("");
  try{
    const result=await api("delete-practice",{pin,id:item.id});
    fields.target.value="";
    useData(result);practiceFields();message("練習予定を削除しました。");
    fields.target.focus();
  }catch(error){message(error.message)}
  finally{remove.disabled=save.disabled=fields.target.disabled=false}
};
submit(answer,async()=>{
  const result=await api("answer",{id:selected,status,delay:Number(delay.value)});
  useData(result);message("回答を保存しました。");
});
api("state").then(result=>{
  useData(result);
  if(location.hash==="#answer"&&!answer.hidden)answer.scrollIntoView({block:"center"});
}).catch(error=>{
  $("practiceTitle").textContent="練習予定を読み込めませんでした";
  calendarMonth=japanDay().slice(0,7);renderCalendar();message(error.message);
});
</script>${clubBottomNav("attendance")}
</body></html>`;
