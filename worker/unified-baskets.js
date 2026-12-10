const baskets = ["A", "B", "C", "D"];
const emptyState = () => ({
  members: [],
  history: { A: [], B: [], C: [], D: [] },
});
const json = (data, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "no-store" },
});

const withoutDirectory = ({memberDirectory,...state}) => state;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const account = env.CLUB_ACCOUNT;
    if (path === "/baskets" && request.method === "GET") {
      return new Response(page(false, true), {headers:{"Content-Type":"text/html;charset=utf-8","Cache-Control":"no-store"}});
    }
    if (path !== "/baskets/data" || !["GET","POST"].includes(request.method)) return json({error:"ページが見つかりません。"},404);
    if (request.method === "POST" && (request.headers.get("Origin") !== url.origin ||
        !request.headers.get("Content-Type")?.startsWith("application/json"))) return json({error:"ページを開き直してください。"},403);
    try {
      const key = "unified/baskets.json";
      const object = await env.BUCKET.get(key);
      const state = object ? await object.json() : emptyState();
      const legacy = new Map((state.memberDirectory || state.members).map(member=>[member.name,member.id]));
      state.memberDirectory ??= state.members;
      state.members = account.members.map(member=>({id:legacy.get(member.legacy)||member.id,name:member.name,icon:member.icon}));
      const viewer = legacy.get(account.members.find(member=>member.id===account.id)?.legacy)||account.id;
      const response = () => json({...withoutDirectory(state),viewer,isAdmin:account.isAdmin});
      if (request.method === "GET") return response();

      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") return json({error: "入力内容を確認してください。"}, 400);

      if (body.action === "undo-receive") {
        if (!baskets.includes(body.basket)) return json({error: "カゴを確認してください。"}, 400);
        const history = state.history[body.basket];
        const receipt = history[0];
        if (!receipt?.received || receipt.id !== body.expected) {
          return json({error: "カゴの持ち主が更新されたため、取り消しできませんでした。"}, 409);
        }
        if (!account.isAdmin && receipt.to.id !== viewer) return json({error:"自分の受け取りだけを取り消せます。"},403);
        history.shift();
      } else if (body.action === "transfer" || body.action === "receive") {
        if (body.action === "transfer" && !account.isAdmin) return json({error:"持ち主の変更は幹部用です。"},403);
        const member = state.members.find(item => item.id === (body.action === "receive" ? viewer : body.memberId));
        if (!baskets.includes(body.basket) || !member) return json({error: "カゴと持ち主を選んでください。"}, 400);
        const history = state.history[body.basket];
        const current = history[0];
        if ((current?.id ?? null) !== body.expected) {
          return json({error: "持ち主が更新されました。最新の表示を確認してください。"}, 409);
        }
        if (current?.to.id === member.id) return json({error: "別の部員を選んでください。"}, 400);
        history.unshift({
          id: crypto.randomUUID(),
          from: current?.to ?? null,
          to: member,
          timestamp: new Date().toISOString(),
          ...(body.action === "receive" ? {received: true} : {}),
        });
      } else {
        return json({error: "操作を確認してください。"}, 400);
      }

      const onlyIf = object ? {etagMatches: object.etag} : {etagDoesNotMatch: "*"};
      const written = await env.BUCKET.put(key, JSON.stringify(state), {onlyIf});
      if (!written) return json({error: "同時に更新がありました。最新の表示を確認して、もう一度お試しください。"}, 409);
      return response();
    } catch (error) {
      console.error("Basket storage request failed", error);
      return json({error: "共有データに接続できませんでした。もう一度お試しください。"}, 503);
    }
  },
};

const page = (embedded, rosterUrl) => `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>テニス部のボールカゴ</title>
<style>
:root {
  font-family: system-ui, sans-serif;
  color: #152b22;
  background: #eef3ef;
  color-scheme: light;
}
* { box-sizing: border-box; }
body { margin: 0; }
button, input, select { font: inherit; }
h1, h2, h3 { margin: 0; line-height: 1.25; }
h1 { font-size: clamp(1.55rem, 5vw, 2.25rem); }
h2 { font-size: 1.25rem; }
header { background: #143c2a; color: #fff; padding: 24px 18px; }
.header-inner, main { max-width: 880px; margin-inline: auto; }
.header-inner { padding-inline: 2px; }
main { padding: 24px 16px 40px; }
.bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
#status { min-height: 1.5em; margin: 6px 0 14px; color: #455c50; font-size: .9rem; }
.grid { display: grid; gap: 14px; align-items: start; }
article {
  min-width: 0;
  padding: clamp(16px, 4vw, 22px);
  border: 1px solid #cddbd1;
  border-radius: 16px;
  background: #fff;
}
article h3 { display: flex; align-items: center; gap: 10px; font-size: 1.2rem; }
.badge {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background: #dcef9f;
  color: #1e382a;
  font-size: 1.05rem;
  font-weight: 800;
}
.ownership {
  margin-top: 14px;
  padding: 12px 14px;
  border-radius: 10px;
  background: #f2f6f3;
}
.ownership-label { margin: 0; color: #455c50; font-size: .875rem; }
.keeper { margin: 3px 0; font-size: 1.45rem; line-height: 1.25; font-weight: 800; overflow-wrap: anywhere; }
.keeper.unassigned { color: #455c50; font-size: 1.15rem; }
time, .muted { font-size: .875rem; color: #455c50; }
.actions, .member-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.actions { margin-top: 12px; }
.card-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.card-actions .received { grid-column: 1 / -1; min-height: 48px; }
button {
  min-height: 44px;
  border: 1px solid #adc5b6;
  border-radius: 9px;
  padding: 8px 12px;
  color: #163d2b;
  background: #fff;
  font-weight: 650;
  cursor: pointer;
}
.primary { background: #1d593d; color: #fff; border-color: #1d593d; }
.register { background: #e6efdc; border-color: #b9cda9; }
.danger { background: #9e201a; color: #fff; border-color: #9e201a; }
button:disabled { opacity: .55; cursor: default; }
:focus-visible { outline: 3px solid #673b9b; outline-offset: 3px; }
.receipt-notice { margin-top: 12px; padding: 10px; border: 2px solid #7ea991; border-radius: 10px; background: #eaf6ee; }
.receipt-notice p { margin: 0 0 6px; font-weight: 700; color: #143c2a; }
.receipt-notice button { width: 100%; background: #143c2a; color: #fff; border-color: #143c2a; }
.member-settings { margin-top: 26px; padding-top: 18px; border-top: 1px solid #c6d7cc; }
.member-settings h2 { margin-bottom: 10px; }
dialog {
  width: min(440px, calc(100% - 24px));
  max-height: 85vh;
  border: 0;
  border-radius: 16px;
  padding: 20px;
  color: #152b22;
  box-shadow: 0 12px 55px #102c2244;
}
dialog::backdrop { background: #102c2277; }
form { margin-top: 14px; }
label { display: grid; gap: 6px; font-weight: 600; }
input, select { width: 100%; min-height: 44px; border: 1px solid #9db5a7; border-radius: 8px; padding: 8px; background: #fff; color: inherit; }
select { appearance: none; background-image: linear-gradient(45deg, transparent 50%, #455c50 50%), linear-gradient(135deg, #455c50 50%, transparent 50%); background-position: calc(100% - 17px) center, calc(100% - 11px) center; background-size: 6px 6px; background-repeat: no-repeat; padding-right: 30px; }
ol { padding: 0; list-style: none; }
li { border-bottom: 1px solid #d1e0d4; padding: 9px 0; overflow-wrap: anywhere; }
#form-error { color: #9e201a; margin: 8px 0; }
#form-error:empty, [hidden] { display: none !important; }
@media (min-width: 560px) {
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  main { padding-inline: 20px; }
}

@media (max-width: 559px) {
  header { padding: 9px 12px; }
  h1 { font-size: 1.125rem; }
  h2 { font-size: 1rem; }
  main { padding: 6px 8px 8px; }
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
  #status { min-height: 0; margin: 0 0 4px; font-size: .75rem; }
  article { padding: 4px 6px; border-radius: 10px; }
  article h3 { gap: 5px; font-size: .9375rem; }
  .badge { width: 24px; height: 24px; border-radius: 6px; font-size: .875rem; }
  .ownership { margin-top: 4px; padding: 4px 5px; }
  .ownership .muted, .ownership time { font-size: .75rem; line-height: 1.2; }
  .ownership-label, .handoff-label, .member-settings h2 { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .keeper, .keeper.unassigned { margin: 0; font-size: .9375rem; line-height: 1.2; }
  .keeper { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-actions { margin-top: 4px; gap: 3px; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); }
  .card-actions .received { min-height: 44px; }
  .card-actions button, .member-actions button { padding: 3px; font-size: .75rem; line-height: 1.2; }
  .receipt-notice { margin-top: 4px; padding: 2px; }
  .receipt-notice p { font-size: .75rem; margin-bottom: 2px; }
  .receipt-notice button { padding: 3px; font-size: .75rem; }
  .member-settings { margin-top: 6px; padding-top: 4px; }
  .member-settings h2 { margin-bottom: 3px; }
  .member-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)) minmax(0, 1.35fr); gap: 4px; }
  .member-actions.linked { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
  .embedded header { display: none; }
}
${clubBottomStyle}
</style>
</head>
<body${embedded ? ' class="embedded"' : ""}>
<header><div class="header-inner"><h1>テニス部のボールカゴ</h1></div></header>
<main>
<div class="bar"><h2>カゴ一覧</h2><button id="refresh">再読み込み</button></div>
<p id="status" role="status">読み込み中…</p>
<div class="grid" id="baskets"></div>
</main>
<dialog id="dialog" aria-labelledby="dialog-title">
<h2 id="dialog-title"></h2>
<p id="detail" class="muted"></p>
<form id="form">
<label id="name-label">部員名<input name="memberName" maxlength="30" placeholder="例：田中" autocomplete="off"></label>
<label id="select-label"><span id="select-caption">次の持ち主</span><select name="memberId"></select></label>
<p id="form-error" role="alert"></p>
<div class="actions"><button type="submit" class="primary" id="save">保存</button><button type="button" id="cancel">閉じる</button></div>
</form>
<ol id="history"></ol>
</dialog>
<script>
const get = id => document.getElementById(id);
const dialog = get("dialog");
const form = get("form");
const nameInput = form.elements.memberName;
const select = form.elements.memberId;
const api = location.pathname + "/data";
const memberLabel = member => [member.icon, member.name].filter(Boolean).join(" ");
const basketNames = {A: "新球", B: "準新球", C: "ボロ球", D: "ボロ球"};
let state, mode, basket, expected, busy = false, loading = false;
const myMemberKey = "tennis-member:" + location.pathname;
let myMemberId;
let lastReceipt;
try { myMemberId = localStorage.getItem(myMemberKey); } catch {}

function rememberMember(id) {
  myMemberId = id;
  try { localStorage.setItem(myMemberKey, id); } catch {}
}
function receive(id) {
  if (busy) return;
  const member = state.members.find(item => item.id === state.viewer);
  if (member && state.history[id][0]?.to.id === member.id) {
    get("status").textContent = "このカゴはすでに自分が持っています。";
    return;
  }
  open("receive", id);
  if (member) {
    select.value = member.id;
    form.requestSubmit();
  }
}
const date = new Intl.DateTimeFormat("ja-JP", {timeZone:"Asia/Tokyo",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const historyDate = new Intl.DateTimeFormat("ja-JP", {timeZone:"Asia/Tokyo",year:"numeric",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});

function node(tag, value, className) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = value;
  if (className) element.className = className;
  return element;
}
function button(label, action, className) {
  const element = node("button", label, className);
  element.type = "button";
  element.addEventListener("click", action);
  return element;
}
function stamp(entry, formatter) {
  const element = node("time", formatter.format(new Date(entry.timestamp)));
  element.dateTime = entry.timestamp;
  return element;
}
function render() {
  if (lastReceipt && state.history[lastReceipt.basket][0]?.id !== lastReceipt.expected) {
    lastReceipt = undefined;
    get("status").textContent = "最新の情報を表示しています。";
  }
  get("baskets").replaceChildren(...Object.entries(state.history).map(([id, entries]) => {
    const article = node("article");
    const title = node("h3");
    title.append(node("span", id, "badge"), basketNames[id]);
    const current = entries[0];
    const keeper = current && state.members.find(member=>member.id===current.to.id);
    const actions = node("div", undefined, "actions card-actions");
    actions.append(button("自分が受け取った", () => receive(id), "received primary"), button("持ち主を変更", () => open("transfer", id), "transfer"), button("履歴", () => open("history", id)));
    actions.querySelector(".transfer").hidden = !state.isAdmin;
    const ownership = node("div", undefined, "ownership");
    ownership.append(
      node("p", "今の持ち主", "ownership-label"),
      node("p", keeper ? memberLabel(keeper) : current?.to.name ?? "未記録", current ? "keeper" : "keeper unassigned"),
    );
    if (current) {
      ownership.querySelector(".keeper").title = current.to.name;
      const updated = node("div", undefined, "muted");
      updated.append(node("span", "最終受け渡し ", "handoff-label"), stamp(current, date));
      ownership.append(updated);
    }
    article.append(title, ownership, actions);
    if (lastReceipt?.basket === id) {
      const notice = node("div", undefined, "receipt-notice");
      const undoButton = button("受け取りを取り消す", undoReceive);
      undoButton.id = "undo-receive";
      undoButton.setAttribute("aria-label", id + " " + basketNames[id] + "の受け取りを取り消す");
      notice.append(node("p", "受け取りを記録しました"), undoButton);
      article.append(notice);
    }
    return article;
  }));
}
function open(action, id) {
  mode = action;
  basket = id;
  const entries = state.history[id] ?? [];
  expected = entries[0]?.id ?? null;
  form.reset();
  get("form-error").textContent = "";
  const deleting = action === "delete-member";
  const receiving = action === "receive";
  const choosingMe = action === "choose-me";
  const pickingSelf = receiving || choosingMe;
  get("dialog-title").textContent = deleting ? "名前を削除" : action === "register" ? "名前を登録" : choosingMe ? "自分の名前を設定" : basketNames[id] + "（" + id + "）の" + (action === "history" ? "履歴" : receiving ? "受け取り" : "持ち主を変更");
  const available = state.members.filter(member => pickingSelf || member.id !== entries[0]?.to.id);
  const needsName = (action === "transfer" || receiving) && state.members.length === 0;
  get("detail").textContent = deleting ? "選んだ名前を部員一覧から削除します。カゴを持っている部員は、持ち主を変更してから削除できます。過去の受け渡し履歴には名前が残ります。"
    : pickingSelf ? (needsName ? "先に名前を登録してください。" : "自分の名前を選んでください。この端末に保存されます。")
    : action === "history" ? (entries.length ? "" : "受け渡し履歴はまだありません。")
    : action === "transfer" ? (needsName ? "先に名前を登録してください。" : "現在：" + (entries[0]?.to.name ?? "確認中"))
    : "受け渡し先の一覧に表示する名前を入力してください。";
  get("name-label").style.display = action === "register" ? "" : "none";
  get("select-label").style.display = deleting || ((action === "transfer" || pickingSelf) && !needsName) ? "" : "none";
  get("select-caption").textContent = deleting ? "削除する部員" : pickingSelf ? "自分の名前" : "次の持ち主";
  nameInput.required = action === "register";
  select.required = deleting || ((action === "transfer" || pickingSelf) && !needsName);
  select.replaceChildren(new Option(available.length ? "部員を選択" : "選べる部員がいません", ""), ...available.map(member => new Option(memberLabel(member), member.id)));
  if (choosingMe && available.some(member => member.id === myMemberId)) select.value = myMemberId;
  get("save").textContent = deleting ? "削除する" : receiving ? "受け取りを記録" : "保存";
  get("save").classList.toggle("danger", deleting);
  get("save").hidden = action === "history" || ((action === "transfer" || pickingSelf) && !available.length);
  get("history").replaceChildren(...(action === "history" ? entries.map(entry => {
    const row = node("li");
    row.append(node("div", entry.from ? entry.from.name + " → " + entry.to.name : "初回登録 → " + entry.to.name), stamp(entry, historyDate));
    return row;
  }) : []));
  dialog.showModal();
}
async function load(announce = false) {
  if (loading || busy || dialog.open) return;
  loading = true;
  try {
    const response = await fetch(api, {cache:"no-store"});
    let data = await response.json();
    if (!response.ok) throw Error(data.error);
    if (!dialog.open && !busy) {
      if (JSON.stringify(data) !== JSON.stringify(state)) {
        state = data;
        render();
      }
      if (announce || !["保存しました。", "名前を削除しました。", "受け取りを記録しました。", "自分の名前を設定しました。", "このカゴはすでに自分が持っています。", "受け取りを取り消しました。"].includes(get("status").textContent)) get("status").textContent = "最新の情報を表示しています。";
    }
  } catch {
    get("status").textContent = "読み込めませんでした。「再読み込み」をお試しください。";
  } finally {
    loading = false;
  }
}
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (busy || get("save").hidden) return;
  const memberId = select.value;
  if (mode === "choose-me" || (mode === "receive" && state.history[basket][0]?.to.id === memberId)) {
    rememberMember(memberId);
    dialog.close();
    get("status").textContent = mode === "choose-me" ? "自分の名前を設定しました。" : "このカゴはすでに自分が持っています。";
    (mode === "choose-me" ? get("choose-me") : get("baskets").querySelectorAll(".received")["ABCD".indexOf(basket)]).focus();
    return;
  }
  busy = true;
  get("save").disabled = true;
  get("cancel").disabled = true;
  get("form-error").textContent = "";
  try {
    const input = mode === "register" ? {action: mode, name: nameInput.value}
      : mode === "delete-member" ? {action: mode, memberId: select.value}
      : {action: mode, basket, memberId, expected};
    const response = await fetch(api, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(input)});
    const data = await response.json();
    if (!response.ok) {
      get("form-error").textContent = data.error;
      if (response.status === 409 && (mode === "transfer" || mode === "receive")) get("save").hidden = true;
      return;
    }
    if (mode === "receive") {
      rememberMember(memberId);
      lastReceipt = {basket, expected: data.history[basket][0].id};
    }
    state = data;
    render();
    dialog.close();
    get("status").textContent = mode === "delete-member" ? "名前を削除しました。" : mode === "receive" ? "受け取りを記録しました。" : "保存しました。";
    if (mode === "delete-member") {
      (get("delete-member").disabled ? get("register") : get("delete-member")).focus();
    } else {
      (mode === "register" ? get("register") : mode === "receive" ? get("undo-receive") : get("baskets").querySelectorAll(".transfer")["ABCD".indexOf(basket)]).focus();
    }
  } catch {
    get("form-error").textContent = "保存結果を確認できませんでした。閉じて最新の表示を確認してください。";
  } finally {
    busy = false;
    get("save").disabled = false;
    get("cancel").disabled = false;
  }
});
async function undoReceive(event) {
  if (busy || !lastReceipt) return;
  const undoButton = event.currentTarget;
  busy = true;
  undoButton.disabled = true;
  const receipt = lastReceipt;
  let message;
  let refresh = false;
  try {
    const response = await fetch(api, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({action: "undo-receive", ...receipt}),
    });
    const data = await response.json();
    if (response.ok) {
      lastReceipt = undefined;
      state = data;
      render();
      get("baskets").querySelectorAll(".received")["ABCD".indexOf(receipt.basket)].focus();
      message = "受け取りを取り消しました。";
    } else {
      message = data.error;
      refresh = response.status === 409;
    }
  } catch {
    message = "取り消し結果を確認できませんでした。";
    refresh = true;
  } finally {
    busy = false;
    undoButton.disabled = false;
  }
  if (refresh) await load();
  get("status").textContent = message;
}



get("refresh").onclick = () => load(true);
get("cancel").onclick = () => dialog.close();
dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
dialog.addEventListener("close", () => load());
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
setInterval(() => { if (!document.hidden) load(); }, 10000);
load();
</script>
${clubBottomNav("baskets")}
</body>
</html>`;
