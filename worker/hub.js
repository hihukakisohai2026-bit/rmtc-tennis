const clubTabs = [
  ["home","/","🏠","トップ"],
  ["attendance","/attendance/","📅","出欠"],
  ["baskets","/baskets","🎾","ボールカゴ"],
  ["note","/note","📓","上達ノート"],
  ["matches","/matches","🏆","試合結果"],
  ["team","/team","👥","チーム"]
];

const clubBottomStyle = `
body { padding-bottom:calc(86px + env(safe-area-inset-bottom)); }
  .club-app-bar { position:fixed; z-index:1; inset:auto 0 0; background:#102d23; border-top:1px solid #477361; padding:5px max(4px,env(safe-area-inset-right)) calc(5px + env(safe-area-inset-bottom)) max(4px,env(safe-area-inset-left)); }
  .club-tabs { display:grid; grid-template-columns:repeat(${clubTabs.length},minmax(0,1fr)); max-width:640px; margin:auto; }
  .club-tab { display:grid; place-content:center; justify-items:center; gap:3px; min-height:56px; padding:4px 0; color:#edf7ed; text-decoration:none; text-align:center; border-radius:10px; }
  .club-tab:hover,.club-tab:active { background:#244d3b; }
  .club-tab:focus-visible { outline-color:#ddf478; outline-offset:-2px; }
  .club-tab-label { font-size:.75rem; font-weight:700; line-height:1.25; }
  .club-tab-icon { font-size:1.5rem; line-height:1.1; }
  .club-tab[aria-current="page"] { background:#2b5945; color:#f1f9d9; }
  @media (max-width:360px) {
    .club-tab-label { font-size:.6875rem; }
  }
`;

function clubBottomNav(current) {
  const links = clubTabs.map(([id,path,icon,label])=>
    '<a class="club-tab" href="'+path+'"'+(id===current ? ' aria-current="page"' : '')+
    '><span class="club-tab-icon" aria-hidden="true">'+icon+'</span><span class="club-tab-label">'+label+'</span></a>'
  );
  return '<footer class="club-app-bar"><nav class="club-tabs" aria-label="部活アプリ">'+links.join("")+'</nav></footer>';
}

function clubHub(signedIn) {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#102d23">
<meta name="robots" content="noindex,nofollow">
<title>RMTC | テニス部</title>
<style>
  * { box-sizing:border-box; }
  :root { color-scheme:light; font-family:system-ui,sans-serif; background:#eef3ef; color:#163429; }
  body { margin:0; }
  main { width:min(100% - 32px, 960px); margin:clamp(16px,5vw,56px) auto 0; }
  .hero { background:#102d23; color:white; padding:clamp(24px,5vw,56px); border-radius:24px; display:flex; align-items:center; justify-content:space-between; gap:20px; overflow:hidden; }
  .hero h1 { font-size:clamp(2.85rem,9vw,5.75rem); letter-spacing:-.055em; margin:0; line-height:.95; }
  .hero p { margin:14px 0 0; color:#def294; font-weight:700; }
  .court { width:clamp(80px,24vw,240px); flex:none; aspect-ratio:1.8; position:relative; border:2px solid #6c9e87; background:linear-gradient(90deg,transparent calc(50% - 1px),#6c9e87 calc(50% - 1px),#6c9e87 calc(50% + 1px),transparent calc(50% + 1px)); border-radius:4px; transform:rotate(-12deg); }
  .court::before { content:""; position:absolute; inset:17% 0; border-block:2px solid #6c9e87; }
  .court::after { content:""; position:absolute; width:24%; aspect-ratio:1; border-radius:50%; background:#ddf478; right:15%; top:16%; box-shadow:inset -4px -4px 0 #c0db55; }
  ${clubBottomStyle}
  .sign-in { display:inline-flex; align-items:center; min-height:44px; padding:4px 0; margin-top:10px; color:#19523b; font-weight:700; text-underline-offset:4px; }
  .next-practice { margin-top:14px; }
  .next-practice a { display:block; padding:12px 16px; border:1px solid #cddbd1; border-radius:14px; background:#fff; color:#163429; text-decoration:none; }
  .next-practice a:hover { border-color:#54856d; }
  .next-practice h2 { margin:0 0 4px; font-size:1rem; }
  .next-practice p { margin:0; color:#496156; overflow-wrap:anywhere; }
  .reminder { margin-top:14px; padding:16px; border:1px solid #afc8b8; border-radius:16px; background:#f8fff2; }
  .reminder h2 { margin:0 0 5px; font-size:1.15rem; }
  .reminder p { margin:4px 0; color:#496156; }
  .reminder ul { margin:0; padding:0; list-style:none; }
  .reminder li { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:4px 14px; padding:8px 0; }
  .reminder li+li { border-top:1px solid #d2e3d6; }
  .reminder li p:first-child { color:#163429; font-weight:700; }
  .reminder a { display:inline-flex; align-items:center; min-height:44px; padding:6px 12px; border-radius:9px; background:#184a38; color:white; text-decoration:none; font-weight:750; }
  .reminder a.closed { background:#e1ebe4; color:#184a38; }
  a:focus-visible { outline:3px solid #315f49; outline-offset:4px; }
</style>
</head>
<body>
<main>
  <header class="hero"><div><h1>RMTC</h1><p>テニス部</p></div><div class="court" aria-hidden="true"></div></header>
  ${signedIn ? '<section class="next-practice" id="next-practice" hidden><a id="next-practice-link" href="/attendance/"><h2>次の練習</h2><p id="next-practice-summary"></p></a></section><section class="reminder" id="attendance-reminder" aria-labelledby="reminder-title" hidden><h2 id="reminder-title">未回答</h2><ul id="reminder-list"></ul></section>' : ""}
  ${signedIn ? "" : '<a class="sign-in" href="/signin-with-chatgpt?return_to=%2F">ChatGPTでログイン</a>'}
</main>
${clubBottomNav("home")}
${signedIn ? `<script>
const reminder = document.getElementById("attendance-reminder");
const nextPractice = document.getElementById("next-practice");
const dateTime = new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",month:"numeric",day:"numeric",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function practiceSummary(item) {
  const time = dateTime.format(new Date(item.start+":00+09:00"))+(item.end ? "〜"+item.end : "");
  return [item.title,time,item.place].filter(Boolean).join(" · ");
}
async function showAttendanceOverview() {
  reminder.hidden = true;
  nextPractice.hidden = true;
  try {
    const response = await fetch("/api/attendance-overview",{cache:"no-store"});
    if (!response.ok) return;
    const {items,next} = await response.json();
    if (next) {
      document.getElementById("next-practice-summary").textContent = practiceSummary(next);
      document.getElementById("next-practice-link").href = "/attendance/?practice="+encodeURIComponent(next.id);
      nextPractice.hidden = false;
    }
    if (!items.length) return;
    document.getElementById("reminder-list").replaceChildren(...items.map(item=>{
      const row = document.createElement("li");
      const info = document.createElement("div");
      const practice = document.createElement("p");
      const cutoff = document.createElement("p");
      const link = document.createElement("a");
      practice.textContent = practiceSummary(item);
      cutoff.textContent = (item.closed ? "締切済み · " : "回答締切 ")+dateTime.format(new Date(item.cutoff-60000));
      link.href = "/attendance/?practice="+encodeURIComponent(item.id)+(item.closed ? "" : "#answer");
      link.textContent = item.closed ? "予定を見る" : "出欠を回答";
      link.classList.toggle("closed",item.closed);
      link.setAttribute("aria-label",practice.textContent+"の"+link.textContent);
      info.append(practice,cutoff);
      row.append(info,link);
      return row;
    }));
    reminder.hidden = false;
  } catch {
    // The main links stay available if the reminder cannot load.
  }
}
addEventListener("pageshow",showAttendanceOverview);
</script>` : ""}
</body>
</html>`;
}
