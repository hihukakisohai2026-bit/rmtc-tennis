const groups = {
  "共通基礎": [
    ["serve","セカンドサーブを安定させる","左右に10球ずつ打ち、入った本数を数える。","30–40から始め、ダブルフォルトを記録する。"],
    ["return","リターンを返す","コンパクトに振り、コート中央へ10本返す。","相手のファーストサーブを深く返した回数を数える。"],
    ["rally","ラリーを立て直す","走らされた球を高く深く返す練習をする。","守勢からラリーに戻れた回数を振り返る。"]
  ],
  "シングルス": [
    ["cross","深いクロスで相手を動かす","サービスラインより深くクロスに10球打つ。","クロスで相手を外に動かし、空いたコースを狙う。"],
    ["short","短い球を攻める","球出しの短い球に前へ入り、空いたコースへ打つ。","ポイント中の短い球で攻めに転じた回数を記録する。"],
    ["recover","打った後にポジションを戻す","打球後に相手の打てる角度を意識して戻る。","相手が打つ直前に体勢を整えられたかを振り返る。"]
  ],
  "ダブルス": [
    ["low","相手前衛につかまらないリターン","クロスへ低く返し、狙ったコースに入った本数を数える。","相手前衛がいるポイント練習で、前衛に触れられずに返せた回数を記録する。"],
    ["poach","ペアとポーチの合図を合わせる","サーブ前に合図とカバー範囲を決める。","合図を使ったポイントで、互いにカバーできたか確認する。"],
    ["lob","ロブを声でカバーする","ロブに対する声かけと入れ替わりをペアで練習する。","ポイント中にロブが上がった場面を振り返る。"]
  ]
};
const cards = Object.values(groups).flat();
const json = (value, status = 200) => Response.json(value, { status, headers: {"Cache-Control":"no-store"} });
const trim = (value, size) => typeof value === "string" ? value.trim().slice(0, size) : "";
const levels = ["基本","実戦"];
const customId = /^custom-[\da-f-]{36}$/;
const inviteKey = "settings/active-invite";
const memberLinksKey = "settings/linked-club-members";
const unifiedReadyKey = "unified/ready";
const inviteLifetime = 7 * 24 * 60 * 60 * 1000;
const invitePattern = /^[a-f0-9-]{36}$/;
const calendarKinds = ["練習","練習試合","大会","その他"];
const animals = [
  "🐶","🐱","🐭","🐹","🐰","🦊","🐻","🐼","🐨","🐯","🦁","🐮","🐷","🐸","🐵","🐙",
  "🐥","🐧","🦉","🦆","🦋","🐢","🦔","🐿️","🦝","🦦","🦥","🦒","🐘","🦓","🐬","🐠",
  "🐺","🫎","🫏","🐴","🐑","🐐","🦌","🦬","🐗","🦛","🦏","🐪","🦙","🦘","🦨","🦡",
  "🦫","🐀","🦇","🦅","🦜","🦚","🦩","🦢","🦃","🕊️","🪿","🦤","🐊","🦎","🐍","🦕",
  "🦖","🐳","🦈","🦭","🦀","🦞","🦐","🦑","🪼","🦪","🐌","🐝","🐞","🦗","🪲","🦟",
  "🪰","🪱","🐜","🕷️","🦂","🦧","🦍","🪸"
];

function avatarHash(id) {
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.codePointAt(0),16777619);
  return hash >>> 0;
}

async function assignAvatars(bucket, members) {
  const key = "settings/animal-avatars";
  const ids = members.map(member => member.id).sort();
  for (let attempt = 0; attempt < 5; attempt++) {
    const previous = await bucket.get(key);
    const avatars = new Map(Object.entries(previous ? await previous.json() : {}));
    const missing = ids.filter(id => !avatars.has(id));
    if (missing.length === 0) return Object.fromEntries(avatars);
    const used = new Set(avatars.values());
    for (const id of missing) {
      const preferred = avatarHash(id) % 32;
      if (used.has(preferred)) continue;
      avatars.set(id,preferred);
      used.add(preferred);
    }
    for (const id of missing) {
      if (avatars.has(id)) continue;
      const available = animals.findIndex((_,index) => !used.has(index));
      avatars.set(id,available === -1 ? null : available);
      used.add(available);
    }
    const updated = Object.fromEntries(avatars);
    const written = await bucket.put(key,JSON.stringify(updated),{
      onlyIf:previous ? {etagMatches:previous.etag} : {etagDoesNotMatch:"*"}
    });
    if (written) return updated;
  }
  throw new Error("Avatar assignments changed concurrently");
}

function validCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0,10) === value;
}

async function findCard(bucket, id) {
  const example = cards.find(card => card[0] === id);
  if (example) return example;
  if (typeof id !== "string" || !customId.test(id)) return null;
  return (await bucket.get("cards/" + id))?.json();
}

function memberName(headers) {
  const name = headers.get("oai-authenticated-user-full-name");
  if (name) {
    try {
      return headers.get("oai-authenticated-user-full-name-encoding") === "percent-encoded-utf-8" ? decodeURIComponent(name) : name;
    } catch { return name; }
  }
  return headers.get("oai-authenticated-user-email")?.split("@")[0] || "部員";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/import-club" && request.method === "POST") {
      if (!env.CLUB_IMPORT_KEY || request.headers.get("X-Club-Migration") !== env.CLUB_IMPORT_KEY) {
        return json({error:"認証が必要です。"},401);
      }
      if (await env.BUCKET.head(unifiedReadyKey)) return json({error:"移行済みです。"},409);
      const input = await request.json().catch(()=>null);
      if (!Array.isArray(input?.attendance?.names) || !Array.isArray(input.attendance.practices) ||
          !Array.isArray(input?.baskets?.members) || !["A","B","C","D"].every(id=>Array.isArray(input.baskets.history?.[id]))) {
        return json({error:"移行データを確認してください。"},400);
      }
      const keys = [["unified/attendance.json",input.attendance],["unified/baskets.json",input.baskets]];
      for (const [key,value] of keys) {
        await env.BUCKET.put(key,JSON.stringify(value),{onlyIf:{etagDoesNotMatch:"*"}});
      }
      await env.BUCKET.put(unifiedReadyKey,"ready",{onlyIf:{etagDoesNotMatch:"*"}});
      return json({ok:true});
    }
    if (["/","/note","/note/","/matches","/matches/","/team","/team/"].includes(url.pathname) && request.method === "GET") {
      const showHub = url.pathname === "/" && !url.searchParams.has("join");
      return new Response(showHub ? clubHub(Boolean(request.headers.get("oai-authenticated-user-id"))) : notePage(url.pathname.split("/")[1]), { headers: {"Content-Type":"text/html;charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer"} });
    }
    const clubApp = url.pathname === "/club-app" && request.method === "GET";
    const appWorker = /^\/attendance(?:\/|$)/.test(url.pathname) ? unifiedAttendance
      : /^\/baskets(?:\/|$)/.test(url.pathname) ? unifiedBaskets : null;
    const appPage = appWorker && request.method === "GET" && ["/attendance","/attendance/","/baskets"].includes(url.pathname);
    if (!clubApp && !appWorker && !url.pathname.startsWith("/api/")) return new Response("Not Found", {status:404});
    const id = request.headers.get("oai-authenticated-user-id");
    if (!id && clubApp) {
      const app = url.searchParams.get("app") === "baskets" ? "baskets" : "attendance";
      return Response.redirect(url.origin + "/signin-with-chatgpt?return_to=" + encodeURIComponent("/club-app?app=" + app),302);
    }
    if (!id && appPage) {
      return Response.redirect(url.origin + "/signin-with-chatgpt?return_to=" + encodeURIComponent(url.pathname),302);
    }
    if (!id) return json({error:"ChatGPTでログインしてください。"}, 401);
    const bucket = env.BUCKET;
    const owner = encodeURIComponent(id);
    const profileKey = "members/" + owner;
    const membershipKey = "club-access/" + owner;
    const email = request.headers.get("oai-authenticated-user-email");
    const isOwner = Boolean(env.CLUB_OWNER_EMAIL && email?.toLowerCase() === env.CLUB_OWNER_EMAIL.toLowerCase());
    const path = url.pathname;
    try {
      const membership = isOwner ? null : await bucket.head(membershipKey);
      const revokedAt = Number(membership?.customMetadata?.revokedAt || 0);
      const isMember = isOwner || Boolean(membership && !revokedAt);
      const isAdmin = isOwner || Boolean(isMember && membership?.customMetadata?.role === "admin");
      // The HTML has no member data; only the screen's API needs the shared roster.
      if (appPage && isMember) return appWorker.fetch(request,env);
      if ((appWorker || path === "/api/team") && isOwner && !(await bucket.head("settings/club-owner-id"))) {
        await bucket.put("settings/club-owner-id",id,{onlyIf:{etagDoesNotMatch:"*"}});
      }
      if (clubApp) {
        if (!isMember) return Response.redirect(url.origin + "/",302);
        if (await bucket.head(unifiedReadyKey)) {
          return Response.redirect(url.origin + (url.searchParams.get("app") === "baskets" ? "/baskets" : "/attendance/"),302);
        }
        if (!/^[a-f0-9]{40}$/.test(env.ATTENDANCE_CLUB ?? "")) return json({error:"テニス部サイトへのリンクを設定できませんでした。"},503);
        const target = url.searchParams.get("app") === "baskets" ? "/baskets" : "/";
        return new Response(null,{status:302,headers:{
          Location:"https://tennis-bu-attendance-121.quaintduet8.chatgpt.site/club/" + env.ATTENDANCE_CLUB + target,
          "Cache-Control":"no-store","Referrer-Policy":"no-referrer"
        }});
      }
      if (!isMember && path !== "/api/join") {
        return json({code:"membership_required",error:"部員用の招待リンクから参加してください。"},403);
      }
      if (["/api/attendance-overview","/api/attendance-reminder"].includes(path) && request.method === "GET") {
        const links = (await (await bucket.get(memberLinksKey))?.json()) || [];
        const overview = await unifiedAttendance.overview(bucket,"account:" + id,links.find(link=>link.id===id)?.name);
        return json(path === "/api/attendance-reminder" ? overview.items : overview);
      }
      if (appWorker) {
        if (!await bucket.head(unifiedReadyKey)) return json({error:"統合データを準備しています。"},503);
        if (!(await bucket.head(profileKey))) {
          await bucket.put(profileKey,JSON.stringify({id,name:memberName(request.headers)}),{onlyIf:{etagDoesNotMatch:"*"}});
        }
        const [links,ownerId] = await Promise.all([
          bucket.get(memberLinksKey).then(object=>object?.json() || []),
          bucket.get("settings/club-owner-id").then(object=>object?.text())
        ]);
        const legacyNames = new Map(links.map(link=>[link.id,link.name]));
        const members = [];
        let cursor;
        do {
          const listing = await bucket.list({prefix:"members/",cursor});
          const rows = await Promise.all(listing.objects.map(async ({key})=>{
            const [profile,access] = await Promise.all([
              bucket.get(key).then(object=>object?.json()),
              bucket.head("club-access/" + key.slice("members/".length))
            ]);
            if (!profile) return null;
            return profile.id === ownerId || (access && !access.customMetadata?.revokedAt) ? profile : null;
          }));
          members.push(...rows.filter(Boolean));
          cursor = listing.truncated ? listing.cursor : undefined;
        } while (cursor);
        const icons = await assignAvatars(bucket,members);
        const accounts = members.map(member=>({
          id:"account:" + member.id,name:member.name,icon:animals[icons[member.id]],legacy:legacyNames.get(member.id)
        }));
        return appWorker.fetch(request,{BUCKET:bucket,CLUB_ACCOUNT:{id:"account:" + id,isAdmin,members:accounts}});
      }
      if (request.method === "GET" && path === "/api/team") {
        if (!(await bucket.head(profileKey))) {
          await bucket.put(profileKey, JSON.stringify({id,name:memberName(request.headers)}), {onlyIf:{etagDoesNotMatch:"*"}});
        }
        const data = {id, isAdmin, members:[], records:[], cards:[], events:[]};
        await Promise.all(["members", "records", "cards", "events"].map(async collection => {
          const prefix = collection + "/";
          let cursor;
          do {
            const listing = await bucket.list({prefix,cursor});
            const rows = await Promise.all(listing.objects.map(async ({key}) => (await bucket.get(key))?.json()));
            data[collection].push(...rows.filter(Boolean));
            cursor = listing.truncated ? listing.cursor : undefined;
          } while (cursor);
        }));
        data.members = await Promise.all(data.members.map(async member => {
          const access = await bucket.head("club-access/" + encodeURIComponent(member.id));
          const removed = Boolean(access?.customMetadata?.revokedAt);
          const canRemove = Boolean(isAdmin && member.id !== id && access && !removed &&
            (isOwner || access.customMetadata?.role !== "admin"));
          return {...member,removed,canRemove};
        }));
        data.avatars = await assignAvatars(bucket,data.members);
        return json(data);
      }
      if (request.method !== "POST") return json({error:"ページが見つかりません。"},404);
      if (request.headers.get("Origin") !== url.origin || !request.headers.get("Content-Type")?.startsWith("application/json")) {
        return json({error:"リクエストを確認してください。"},403);
      }
      const input = await request.json().catch(() => null);
      if (!input || typeof input !== "object") return json({error:"入力を確認してください。"},400);
      if (path === "/api/admin") {
        if (isAdmin) return json({ok:true});
        if (!env.CLUB_ADMIN_PIN) return json({error:"管理者用の暗証番号が設定されていません。"},503);
        const pin = trim(input.pin,16).normalize("NFKC");
        if (!/^\d{3}$/.test(pin)) return json({error:"暗証番号を3桁で入力してください。"},400);
        const attemptsKey = "admin-attempts/" + owner;
        const prior = await bucket.get(attemptsKey);
        const initial = prior ? await prior.json() : null;
        const now = Date.now();
        const attemptWindow = initial && initial.until > now ? initial : {count:0,until:now + 15*60*1000};
        if (attemptWindow.count >= 5) return json({error:"入力回数の上限に達しました。15分ほどおいてから再試行してください。"},429);
        const attempt = await bucket.put(attemptsKey,JSON.stringify({...attemptWindow,count:attemptWindow.count + 1}),{
          onlyIf:prior ? {etagMatches:prior.etag} : {etagDoesNotMatch:"*"}
        });
        if (!attempt) return json({error:"少し待ってから再試行してください。"},409);
        if (pin !== env.CLUB_ADMIN_PIN) return json({error:"暗証番号が違います。"},400);
        const promoted = await bucket.put(membershipKey,"admin",{
          onlyIf:{etagMatches:membership.etag},customMetadata:{role:"admin"}
        });
        return promoted ? json({ok:true}) : json({error:"参加状況が更新されました。ページを再読み込みしてください。"},409);
      }
      if (path === "/api/invite") {
        if (!isAdmin) return json({error:"招待リンクは管理者が発行できます。"},403);
        const invite = {token:crypto.randomUUID(),expiresAt:Date.now() + inviteLifetime};
        await bucket.put(inviteKey,JSON.stringify(invite));
        return json(invite);
      }
      if (path === "/api/join") {
        if (isMember) return json({ok:true});
        const token = input.token;
        const invite = typeof token === "string" && invitePattern.test(token) ? await (await bucket.get(inviteKey))?.json() : null;
        if (!invite || token !== invite.token || invite.expiresAt <= Date.now() || invite.expiresAt - inviteLifetime <= revokedAt) {
          return json({error:"この招待リンクは使えません。管理者に新しいリンクをもらってください。"},410);
        }
        const joined = await bucket.put(membershipKey,"active",{onlyIf:membership ? {etagMatches:membership.etag} : {etagDoesNotMatch:"*"}});
        return joined ? json({ok:true}) : json({error:"参加状況が更新されました。ページを再読み込みしてください。"},409);
      }
      if (path === "/api/remove-member") {
        if (!isAdmin) return json({error:"部員を外せるのは管理者だけです。"},403);
        const target = input.id;
        if (typeof target !== "string" || !target || target.length > 200 || target === id) {
          return json({error:"外す部員を確認してください。"},400);
        }
        const targetKey = "club-access/" + encodeURIComponent(target);
        const current = await bucket.head(targetKey);
        if (!current) return json({error:"部員が見つかりません。"},404);
        if (current.customMetadata?.revokedAt) return json({ok:true});
        if (!isOwner && current.customMetadata?.role === "admin") {
          return json({error:"管理者を外せるのはオーナーだけです。"},403);
        }
        const revokedAt = String(Date.now());
        const removed = await bucket.put(targetKey,"revoked:" + revokedAt,{
          onlyIf:{etagMatches:current.etag},customMetadata:{revokedAt}
        });
        return removed ? json({ok:true}) : json({error:"参加状況が更新されました。ページを再読み込みしてください。"},409);
      }
      if (path === "/api/event") {
        const eventId = input.id;
        if (typeof eventId !== "string" || !invitePattern.test(eventId)) return json({error:"予定を確認してください。"},400);
        const key = "events/" + owner + "/" + eventId;
        const previous = await bucket.get(key);
        if (!previous) return json({error:"編集できる予定が見つかりません。"},404);
        const event = {
          id:eventId, author:id, kind:input.kind, date:trim(input.date,10), time:trim(input.time,5),
          title:trim(input.title,100), place:trim(input.place,100), notes:trim(input.notes,1000)
        };
        if (!validCalendarDate(event.date) || !calendarKinds.includes(event.kind) || !event.title ||
            (event.time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(event.time))) {
          return json({error:"日付・開始時刻・予定名を確認してください。"},400);
        }
        const written = await bucket.put(key,JSON.stringify(event),{onlyIf:{etagMatches:previous.etag}});
        return written ? json(event) : json({error:"別の画面で更新されました。再読み込みしてください。"},409);
      }
      if (url.pathname === "/api/card") {
        const cardId = input.id || "custom-" + crypto.randomUUID();
        if (typeof cardId !== "string" || !customId.test(cardId)) return json({error:"課題を確認してください。"},400);
        const key = "cards/" + cardId;
        const previous = input.id ? await bucket.get(key) : null;
        if (input.id && (!previous || (await previous.json()).author !== id)) {
          return json({error:"編集できる課題が見つかりません。"},404);
        }
        const entry = {
          id:cardId, author:id, group:input.group, title:trim(input.title,100),
          basic:trim(input.basic,1000), match:trim(input.match,1000)
        };
        if (typeof entry.group !== "string" || !Object.hasOwn(groups,entry.group) || !entry.title || !(entry.basic || entry.match)) {
          return json({error:"区分と課題名を入力し、練習法を少なくとも1つ書いてください。"},400);
        }
        const written = await bucket.put(key,JSON.stringify(entry),{onlyIf:previous ? {etagMatches:previous.etag} : {etagDoesNotMatch:"*"}});
        return written ? json(entry) : json({error:"別の画面で更新されました。再読み込みしてください。"},409);
      }
      if (url.pathname === "/api/task" || url.pathname === "/api/profile") {
        const previous = await bucket.get(profileKey);
        const profile = previous ? await previous.json() : {id,name:memberName(request.headers)};
        let updated;
        if (url.pathname === "/api/profile") {
          const name = typeof input.name === "string" ? input.name.trim() : "";
          if (!name || name.length > 40) return json({error:"表示名を1〜40文字で入力してください。"},400);
          updated = {...profile,name};
        } else {
          const selected = await findCard(bucket,input.task);
          const practice = Array.isArray(selected) || (input.level === "基本" ? selected?.basic : selected?.match);
          if (!levels.includes(input.level) || !practice) return json({error:"課題と練習法を選んでください。"},400);
          const task = {task:input.task,level:input.level,chosenAt:new Date().toISOString()};
          updated = {...profile,...task,history:[task,...(profile.history || [])]};
        }
        const written = await bucket.put(profileKey,JSON.stringify(updated),{onlyIf:previous ? {etagMatches:previous.etag} : {etagDoesNotMatch:"*"}});
        return written ? json(updated) : json({error:"別の画面で更新されました。再読み込みしてください。"},409);
      }
      if (url.pathname !== "/api/record") return json({error:"ページが見つかりません。"},404);
      const recordId = input.id || crypto.randomUUID();
      if (typeof recordId !== "string" || !/^[\da-f-]{36}$/.test(recordId)) return json({error:"記録を確認してください。"},400);
      const key = "records/" + owner + "/" + recordId;
      const previous = input.id ? await bucket.get(key) : null;
      if (input.id && !previous) return json({error:"編集できる記録が見つかりません。"},404);
      const saved = previous ? await previous.json() : null;
      const match = input.kind === "試合";
      const preserveMatch = match && saved?.kind === "試合";
      const opponentLimit = input.mode === "ダブルス" ? 2 : 1;
      const opponentIds = match ? input.opponentIds ?? saved?.opponentIds ?? [] : [];
      if (!Array.isArray(opponentIds) || opponentIds.length > opponentLimit ||
          new Set(opponentIds).size !== opponentIds.length ||
          opponentIds.some(value => typeof value !== "string" || !value || value.length > 200 || value === id)) {
        return json({error:"対戦相手の部員を確認してください。"},400);
      }
      for (const opponentId of opponentIds) {
        if (saved?.opponentIds?.includes(opponentId)) continue;
        const encoded = encodeURIComponent(opponentId);
        const [profile, access] = await Promise.all([bucket.head("members/" + encoded),bucket.head("club-access/" + encoded)]);
        if (!profile || access?.customMetadata?.revokedAt) return json({error:"対戦相手の部員が見つかりません。"},400);
      }
      const task = input.task ?? (preserveMatch ? saved.task : "");
      const stage = input.stage ?? (preserveMatch ? saved.stage : "");
      const record = {
        id:recordId, author:id, date:trim(input.date,10), kind:input.kind, mode:input.mode,
        task:(await findCard(bucket,task)) ? task : "",
        result:trim(input.result,20), score:trim(input.score,60), stage:trim(stage,20),
        event:input.kind === "試合" ? trim(input.event,100) : "",
        opponent:match && opponentIds.length < opponentLimit ? trim(input.opponent,100) : "",
        opponentIds,
        partner:input.kind === "試合" && input.mode === "ダブルス" ? trim(input.partner,100) : "",
        createdAt:saved ? saved.createdAt || "" : new Date().toISOString(),
        reflection:trim(input.reflection,1000), next:trim(input.next,500)
      };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(record.date) || Number.isNaN(Date.parse(record.date)) ||
          !["練習","試合"].includes(record.kind) || !["シングルス","ダブルス","共通基礎"].includes(record.mode) ||
          ((!match || record.stage) && !["まだ試していない","試した","狙い通りできた"].includes(record.stage)) ||
          (record.kind === "試合" && (!["勝ち","負け","中断"].includes(record.result) || !record.score))) {
        return json({error:"日付・取り組み状況・試合結果の入力を確認してください。"},400);
      }
      if (record.kind === "練習") { record.score = ""; record.result = ""; }
      const written = await bucket.put(key,JSON.stringify(record),{onlyIf:previous ? {etagMatches:previous.etag} : {etagDoesNotMatch:"*"}});
      return written ? json(record) : json({error:"別の画面で更新されました。再読み込みしてください。"},409);
    } catch {
      return json({error:"保存先に接続できませんでした。時間をおいて再度お試しください。"},503);
    }
  }
};

const notePage = section => {
  const matchPage = section === "matches";
  const teamPage = section === "team";
  const pageTitle = matchPage ? "試合結果" : teamPage ? "チーム" : "上達ノート";
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#f3f6f3"><title>テニス部 ${pageTitle}</title>
<style>
:root {
  font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Yu Gothic", Meiryo, sans-serif;
  color: #172f2a;
  background: #f3f6f3;
  line-height: 1.65;
  --green: #145443;
  --deep: #133a30;
  --lime: #dff483;
  --muted: #50655d;
  --line: #dce6df;
  --surface: #fff;
  --shadow: 0 2px 4px #142e2310, 0 12px 28px #193b2908;
}
* { box-sizing: border-box; }
body { margin: 0; }
h1, h2, h3, p { margin-top: 0; }
h1, h2, h3 { line-height: 1.4; overflow-wrap: anywhere; }
h1 { margin: 0 0 .65rem; font-size: clamp(1.75rem, 4.2vw, 2.65rem); letter-spacing: -.04em; }
h2 { margin-bottom: .85rem; font-size: 1.35rem; letter-spacing: -.025em; }
h3 { margin-bottom: .6rem; font-size: 1.125rem; }
p { margin-bottom: .85rem; }
small, .muted, .card p { color: var(--muted); }
small { font-size: .875rem; }
button, input, select, textarea { font: inherit; }
button, a, input, select, textarea, summary { touch-action: manipulation; }
button, summary { cursor: pointer; }
:focus-visible { outline: 3px solid #257c58; outline-offset: 3px; }
.shell { width: min(1080px, 100% - 48px); margin-inline: auto; }
.top { background: var(--surface); border-bottom: 1px solid var(--line); }
.bar { min-height: 78px; display: flex; align-items: center; justify-content: space-between; gap: 20px; }
.brand { font-size: 1.05rem; font-weight: 850; display: flex; align-items: center; gap: 10px; white-space: nowrap; }
.mark { position: relative; width: 34px; height: 34px; overflow: hidden; border-radius: 50%; background: var(--lime); border: 1px solid #28724f40; }
.mark::before, .mark::after { content: ""; position: absolute; width: 25px; height: 25px; border: 2px solid #286045; border-radius: 50%; }
.mark::before { top: -11px; left: -10px; }
.mark::after { bottom: -11px; right: -10px; }
.nav, .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.nav:empty { display:none; }
.nav button, .nav a, .filters button { min-height: 42px; border: 1px solid transparent; padding: 7px 13px; border-radius: 9px; color: var(--muted); background: transparent; font-size: .9rem; font-weight: 700; white-space: nowrap; }
.nav a {display:inline-grid;place-items:center;text-decoration:none}
.nav button[aria-current] { background: #e5f0e9; color: var(--deep); }
.nav button:hover, .nav a:hover, .filters button:hover, .secondary:hover { background: #dcebe1; color: var(--deep); }
main { padding: clamp(22px, 4.5vw, 52px) 0 64px; }
#app > .muted { max-width: 65ch; }
.hero {
  position: relative; isolation: isolate; overflow: hidden;
  min-height: 300px; padding: clamp(28px, 5vw, 56px);
  background: linear-gradient(122deg, #10362e, #176148);
  color: white; border-radius: 26px; box-shadow: var(--shadow);
}
.hero-content { position: relative; z-index: 1; width: min(100%, 38rem); }
.hero h1 { font-size: clamp(1.85rem, 5.2vw, 3.1rem); margin: .45rem 0 .65rem; }
.hero p { max-width: 31rem; color: #e2f1e9; overflow-wrap: anywhere; margin-bottom: 1.3rem; }
.eyebrow { color: var(--lime); font-size: .875rem; font-weight: 750; letter-spacing: .08em; }
.court {
  position: absolute; z-index: -1; top: 50%; right: 1%;
  width: min(43%, 440px); aspect-ratio: 1.83; transform: translateY(-50%) rotate(-13deg);
  border: 2px solid currentColor; color: #d3ffdc60; background: #4f9e6d24;
}
.court::before, .court::after, .court span { position: absolute; content: ""; }
.court::before { inset: 13% 0; border-block: 2px solid currentColor; }
.court::after { inset: 13% 22%; border-inline: 2px solid currentColor; background: linear-gradient(currentColor,currentColor) center / 100% 2px no-repeat; }
.court span { border-left: 2px solid currentColor; inset: 0 0 0 50%; }
.section { margin-top: clamp(25px, 4vw, 40px); }
.grid { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 16px; }
.card, form { min-width: 0; border: 1px solid var(--line); border-radius: 17px; padding: clamp(16px, 2.8vw, 24px); background: var(--surface); box-shadow: var(--shadow); }
.card > :last-child { margin-bottom: 0; }
.grid .card { display: flex; flex-direction: column; align-items: flex-start; }
.grid .card > .row:last-child, .grid .card > button:last-child { margin-top: auto; }
.grid .card small { margin-bottom: .4rem; }
.primary, .secondary, .pick {
  display: inline-flex; align-items: center; min-height: 44px; padding: 8px 15px;
  border: 1px solid transparent; border-radius: 9px; font-size: .925rem; font-weight: 750; text-decoration: none;
}
.primary { background: var(--lime); color: #203624; }
.primary:hover { background: #edf9b7; }
.secondary { background: #eaf2ec; color: var(--deep); }
.pick { background: var(--green); color: white; }
.pick:hover { background: #103e32; }
.filters { margin-bottom: 17px; }
.filters button { border-color: var(--line); background: var(--surface); }
.filters button[aria-pressed="true"] { background: var(--deep); color: #fff; border-color: var(--deep); }
.row { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; }
.stack { display: grid; gap: 11px; }
.pill { border-radius: 999px; background: #e5f2e7; color: #1d593b; padding: 3px 10px; font-size: .875rem; font-weight: 700; }
form { width: min(100%, 800px); }
.fields { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 16px; }
.fields p { margin: 0; }
label { display: block; margin-bottom: 5px; font-size: .925rem; font-weight: 720; color: var(--deep); }
input, textarea, select { width: 100%; min-width: 0; min-height: 44px; padding: 9px 12px; border: 1px solid #b7c8bc; border-radius: 9px; color: inherit; background-color: #fbfcfb; }
select { appearance: none; padding-right: 33px; background-image: linear-gradient(45deg, transparent 50%,#315e4b 50%),linear-gradient(135deg,#315e4b 50%,transparent 50%); background-position: calc(100% - 16px) center,calc(100% - 11px) center; background-repeat: no-repeat; background-size: 5px 5px; }
textarea { display: block; min-height: 82px; resize: vertical; }
.wide { grid-column: 1 / -1; }
.notice { margin-bottom: 14px; padding: 11px 14px; border: 1px solid #eadbb8; border-radius: 9px; background: #fff6e4; }
.note { white-space: pre-wrap; overflow-wrap: anywhere; }
.record { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--line); }
summary { padding-block: 6px; color: var(--deep); font-weight: 650; }
.teammate-tasks { list-style: none; margin: 0; padding: 0; }
.teammate-tasks li { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.teammate-tasks h3 { margin: 3px 0 0; }
.teammate-tasks .pill { display: inline-block; margin-left: 8px; }
.teammate-tasks button { flex-shrink: 0; }
.match-list { display: grid; gap: 12px; }
.member-name { display: inline-flex; align-items: center; gap: .55em; max-width: 100%; overflow-wrap: anywhere; }
.member-avatar {
  display: inline-grid; place-items: center; flex: none;
  width: 2.2em; height: 2.2em; border-radius: 50%;
  background: hsl(var(--avatar-hue), 54%, 92%);
  font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
  font-size: 1em; line-height: 1;
}
.match-entry .member-avatar { width: 1.7em; height: 1.7em; }
.team-list { list-style:none; padding:0; border:1px solid var(--line); border-radius:12px; background:var(--surface); }
.team-row { display:flex; align-items:center; gap:6px; padding:2px 8px; }
.team-row + .team-row { border-top:1px solid var(--line); }
.team-member { flex:1; min-width:0; min-height:44px; display:flex; align-items:center; justify-content:space-between; gap:8px; border:0; border-radius:8px; padding:5px 8px; background:transparent; color:var(--deep); text-align:left; font-weight:700; font-size:.9375rem; }
.team-member:hover { background:#eaf2ec; }
.team-member .member-avatar { width:1.65em; height:1.65em; }
.team-member small { color:var(--muted); font-weight:500; text-align:right; overflow-wrap:anywhere; }
.team-row > .secondary { flex:none; padding-inline:8px; font-size:.8125rem; }
.invite-panel { max-width: 800px; }
.invite-panel label { margin-top: 12px; }
.invite-panel .row { margin-top: 10px; }
.match-heading { justify-content: space-between; margin-bottom: .6rem; }
.match-heading h1 { margin: 0; }
.match-filters { align-items: end; gap: 12px 20px; margin: 18px 0; }
.match-filters .filters { margin-bottom: 0; }
.match-member-filter { width: min(100%, 260px); }
.match-entry { display: grid; grid-template-columns: minmax(0,1fr) minmax(135px,auto); gap: 14px; }
.match-entry h2 { margin: 6px 0; }
.match-entry p { margin: 4px 0; }
.match-lineup, .match-side { display:flex; align-items:center; flex-wrap:wrap; gap:4px 6px; min-width:0; }
.match-lineup { margin-top:7px; font-weight:750; overflow-wrap:anywhere; }
.versus-separator { color:var(--muted); font-size:.875rem; font-weight:650; }
.match-entry time { font-size: .9rem; font-weight: 650; color: var(--muted); }
.match-score { font-size: clamp(1.35rem, 4.5vw, 2.15rem); font-weight: 850; line-height: 1.2; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.match-outcome { text-align: right; align-self: start; background: #f1f6f2; border-radius: 11px; padding: 10px 13px; max-width: 250px; }
.match-outcome .pill { display: inline-block; margin-bottom: 5px; }
.lost { background: #fae8e5; color: #7f2e29; }
.stopped { background: #f5eddb; color: #635024; }
.match-entry details { grid-column: 1 / -1; border-top: 1px solid var(--line); padding-top: 4px; }
@media (max-width: 850px) {
  .bar { align-items: flex-start; flex-direction: column; gap: 10px; padding: 15px 0 10px; }
  .hero-content { max-width: 68%; }
}
@media (max-width: 720px) {
  .grid { grid-template-columns: repeat(2,minmax(0,1fr)); }
}
@media (max-width: 520px) {
  .shell { width: calc(100% - 28px); }
  .nav { width: 100%; justify-content: space-between; gap: 2px; }
  .nav button, .nav a { padding-inline: clamp(4px, 1.8vw, 9px); }
  .grid, .fields { grid-template-columns: 1fr; }
  .hero { min-height: 230px; border-radius: 19px; }
  .hero-content { width: 100%; max-width: none; }
  .court { opacity: .52; right: -17%; width: 74%; }
  .teammate-tasks li { align-items: flex-start; flex-wrap: wrap; }
  .match-entry { grid-template-columns: minmax(0,1fr) minmax(76px,38%); gap: 10px; }
  .match-outcome { padding-inline: 6px; }
  .match-entry h2 { font-size: 1.1rem; }
}
.calendar { max-width: 830px; }
.calendar-header { justify-content: space-between; margin-bottom: 14px; }
.calendar-header h2 { margin: 0; }
.calendar-grid { display: grid; grid-template-columns: repeat(7,minmax(0,1fr)); gap: 4px; text-align: center; }
.calendar-weekday { padding: 5px 0; color: var(--muted); font-size: .875rem; font-weight: 650; }
.calendar-day { display: grid; justify-items: center; align-content: center; gap: 4px; min-height: clamp(45px,8vw,70px); padding: 3px; border: 1px solid transparent; border-radius: 8px; color: var(--deep); background: #f3f7f4; }
.calendar-day:hover { background: #e5f2e7; }
.calendar-day[aria-pressed="true"] { border-color: var(--green); background: #dceee1; font-weight: 750; }
.calendar-day[aria-current="date"] span:first-child { text-decoration: underline; text-underline-offset: 3px; }
.calendar-count { width: 7px; height: 7px; border-radius: 50%; background: var(--green); }
.calendar-header .secondary { padding-inline: 10px; }
@media (max-width: 470px) {
  .nav { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); }
  .calendar-grid { gap: 3px; }
  .calendar { padding-inline: 12px; }
}
${clubBottomStyle}
</style></head><body><header class="top"><div class="shell bar"><div class="brand">${pageTitle}</div><nav class="nav" aria-label="メニュー" id="nav"></nav></div></header><main class="shell"><div id="notice" role="status"></div><div id="app">読み込み中…</div></main>
<script>
const groups = ${JSON.stringify(groups)};
const cards = Object.values(groups).flat();
const app = document.querySelector("#app");
const notice = document.querySelector("#notice");
const nav = document.querySelector("#nav");
const matchPage = ${matchPage};
const teamPage = ${teamPage};
const tabs = ["ホーム","練習方法",null,"記録する",null,"カレンダー"];
const calendarKinds = ${JSON.stringify(calendarKinds)};
const matchModes = ["シングルス","ダブルス"];
const joinToken = new URLSearchParams(location.search).get("join");
let activeInvite;
let matchFilter = "すべて", matchMemberFilter = "", matchForm = false, returnToMatches = false, editProfile = false;
let state, view = matchPage ? 4 : teamPage ? 2 : 0, group = Object.keys(groups)[0], editRecord, editCard;
let memberId = teamPage ? new URLSearchParams(location.search).get("member") : undefined;
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
const cardRow = entry => [entry.id,entry.title,entry.basic,entry.match,entry.author];
const allCards = () => [...cards,...state.cards.map(cardRow)];
const card = id => allCards().find(item => item[0] === id);
const title = id => card(id)?.[1] || "課題なし";
const animals = ${JSON.stringify(animals)};
const avatarHash = ${avatarHash.toString()};
function memberLabel(id, name) {
  const animal = animals[state.avatars[id]];
  const icon = animal || Array.from(name)[0] || "•";
  const hue = (avatarHash(id) >>> 5) % 360;
  return '<span class="member-name"><span class="member-avatar" aria-hidden="true" style="--avatar-hue:'+hue+'">'+esc(icon)+'</span><span>'+esc(name)+'</span></span>';
}
const me = () => state.members.find(member => member.id === state.id);
const dateToday = () => new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo"}).format(new Date());
let calendarDate = dateToday(), calendarMonth = calendarDate.slice(0,7), editEvent;
const button = (label, action, cls = "secondary") => '<button type="button" class="'+cls+'" data-action="'+esc(action)+'">'+esc(label)+'</button>';
const options = (values, selected) => values.map(value => '<option'+(value === selected ? ' selected' : '')+'>'+esc(value)+'</option>').join("");
const message = value => { notice.innerHTML = value ? '<div class="notice">'+esc(value)+'</div>' : ""; };

async function api(path, data) {
  const response = await fetch("/api/"+path, data ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)} : undefined);
  const output = await response.json();
  if (!response.ok) {
    const error = new Error(output.error || "読み込めませんでした。");
    error.status = response.status;
    error.code = output.code;
    throw error;
  }
  return output;
}

function matchOpponents(item) {
  const teammates = (item.opponentIds || []).map(id => {
    const member = state.members.find(profile => profile.id === id);
    return memberLabel(id,member?.name || "部員");
  });
  if (item.opponent) teammates.push('<span class="note">'+esc(item.opponent)+'</span>');
  return teammates.length ? teammates.join('<span class="versus-separator">＋</span>') : '<span class="muted">相手未入力</span>';
}

function opponentSelector(index, record) {
  const selected = record.opponentIds?.[index];
  const choices = state.members.filter(member => member.id !== state.id && (!member.removed || member.id === selected))
    .sort((a,b) => a.name.localeCompare(b.name,"ja"));
  const options = choices.map(member => '<option value="'+esc(member.id)+'"'+(member.id===selected?' selected':'')+'>'+esc(member.name)+'</option>').join("");
  const field = "opponent-team-"+index;
  return '<p id="'+field+'-field"><label for="'+field+'">'+(index===0?"対戦相手（チームメイト）":"対戦相手（チームメイト2人目）")+'</label><select id="'+field+'" name="opponentIds"><option value="">選択しない</option>'+options+'</select></p>';
}

function renderMatches() {
  const members = [...state.members].sort((a,b) => a.name.localeCompare(b.name,"ja"));
  if (!members.some(member => member.id === matchMemberFilter)) matchMemberFilter = "";
  const results = state.records
    .filter(item => item.kind === "試合" &&
      (matchFilter === "すべて" || item.mode === matchFilter) &&
      (!matchMemberFilter || item.author === matchMemberFilter))
    .sort((a,b) => b.date.localeCompare(a.date) || (b.createdAt || "").localeCompare(a.createdAt || ""));
  const filters = ["すべて",...matchModes].map(mode => '<button data-action="match-filter:'+mode+'" aria-pressed="'+(mode===matchFilter)+'">'+mode+'</button>').join("");
  const memberOptions = members.map(member => '<option value="'+esc(member.id)+'"'+
    (member.id===matchMemberFilter?' selected':'')+'>'+esc(member.name+(member.id===state.id?'（自分）':''))+'</option>').join("");
  const entries = results.map(item => {
    const name = state.members.find(member => member.id === item.author)?.name || "部員";
    const side = memberLabel(item.author,name)+(item.partner ? '<span class="versus-separator">＋</span><span>'+esc(item.partner)+'</span>' : '');
    const lineup = '<div class="match-lineup"><span class="match-side">'+side+'</span><span class="versus-separator">vs</span><span class="match-side">'+matchOpponents(item)+'</span></div>';
    const resultClass = item.result === "負け" ? "lost" : item.result === "中断" ? "stopped" : "";
    const details = [
      ["課題",item.task && title(item.task)],["取り組み",item.stage],["振り返り",item.reflection],["次に試すこと",item.next]
    ].filter(([,value]) => value).map(([label,value]) => '<p class="note"><strong>'+label+'</strong>　'+esc(value)+'</p>').join("");
    return '<article class="card match-entry"><div><div class="row"><time datetime="'+esc(item.date)+'">'+esc(item.date)+'</time><span class="pill">'+esc(item.mode)+'</span></div>'+(item.event?'<h2 class="note">'+esc(item.event)+'</h2>':'')+lineup+'</div><div class="match-outcome"><span class="pill '+resultClass+'">'+esc(item.result)+'</span><div class="match-score">'+esc(item.score)+'</div></div><details><summary>試合の詳細</summary>'+details+(item.author===state.id?button("編集する","edit:"+item.id):'')+'</details></article>';
  }).join("");
  app.innerHTML = '<div class="row match-heading"><h1>試合結果</h1>'+button("試合結果を記入","new-match","pick")+'</div><p class="muted">部員の試合結果を新しい順に表示します。</p><div class="row match-filters"><div class="filters" role="group" aria-label="種目で絞り込む">'+filters+'</div><div class="match-member-filter"><label for="match-member">部員で絞り込む</label><select id="match-member"><option value="">全員</option>'+memberOptions+'</select></div></div><div class="match-list">'+(entries || '<div class="card">条件に合う試合結果はありません。</div>')+'</div>';
}

function renderTeammateTasks() {
  const tasks = state.members.filter(member => member.id !== state.id && !member.removed && card(member.task))
    .sort((a,b) => a.name.localeCompare(b.name,"ja"));
  const entries = tasks.map(member => '<li class="card"><div><small>'+memberLabel(member.id,member.name)+'</small><h3>'+esc(title(member.task))+(member.level ? '<span class="pill">'+esc(member.level)+'</span>' : '')+'</h3></div>'+button("記録を見る","member:"+member.id)+'</li>').join("");
  return '<section class="section"><h2>ほかの部員の課題</h2>'+(entries ? '<ul class="stack teammate-tasks">'+entries+'</ul>' : '<p class="muted">ほかの部員が課題を選ぶと、ここに表示されます。</p>')+'</section>';
}

function renderInvitePanel() {
  const expiry = activeInvite && new Intl.DateTimeFormat("ja-JP",{dateStyle:"short",timeStyle:"short",timeZone:"Asia/Tokyo"}).format(activeInvite.expiresAt);
  const link = activeInvite && new URL("/?join="+encodeURIComponent(activeInvite.token),location.origin).href;
  return '<section class="section card invite-panel"><h2>部員を招待</h2><p>7日間使える招待リンクを発行できます。新しく発行すると前のリンクは使えなくなります。</p>'+button("招待リンクを発行","new-invite","pick")+(link?'<label for="invite-link">招待リンク</label><input id="invite-link" readonly value="'+esc(link)+'"><div class="row">'+button("リンクをコピー","copy-invite")+'<small>有効期限 '+esc(expiry)+'</small></div>':'')+'</section>';
}

function renderAccess(error) {
  nav.innerHTML = "";
  if (error.status === 401) {
    const returnTo = joinToken ? "/?join="+encodeURIComponent(joinToken) : matchPage ? "/matches" : teamPage ? location.pathname + location.search : "/note";
    app.innerHTML = '<section class="card invite-panel"><h1>テニス部 上達ノート</h1><p>ChatGPTでログインしてください。</p><a class="pick" href="/signin-with-chatgpt?return_to='+encodeURIComponent(returnTo)+'" target="_top">ChatGPTでログイン</a></section>';
  } else if (error.code === "membership_required" && joinToken) {
    app.innerHTML = '<section class="card invite-panel"><h1>テニス部に参加</h1><p>参加すると部内の課題や試合結果を確認できます。</p>'+button("チームに参加","join-team","pick")+'</section>';
  } else {
    app.innerHTML = '<section class="card invite-panel"><h1>テニス部 上達ノート</h1><p>'+esc(error.message)+'</p></section>';
  }
}

function changeCalendarMonth(month, change) {
  const date = new Date(month+"-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + change);
  return date.toISOString().slice(0,7);
}

function renderCalendar() {
  if (editEvent) {
    app.innerHTML = '<h1>予定を編集</h1><form id="event-form"><div class="fields"><p><label for="event-date">日付</label><input required id="event-date" name="date" type="date" value="'+esc(editEvent.date || calendarDate)+'"></p><p><label for="event-time">開始時刻（任意）</label><input id="event-time" name="time" type="time" value="'+esc(editEvent.time)+'"></p><p><label for="event-kind">種類</label><select id="event-kind" name="kind">'+options(calendarKinds,editEvent.kind)+'</select></p><p><label for="event-title">予定名</label><input required id="event-title" name="title" maxlength="100" value="'+esc(editEvent.title)+'"></p><p class="wide"><label for="event-place">場所（任意）</label><input id="event-place" name="place" maxlength="100" value="'+esc(editEvent.place)+'"></p><p class="wide"><label for="event-notes">メモ（任意）</label><textarea id="event-notes" name="notes" maxlength="1000">'+esc(editEvent.notes)+'</textarea></p><div class="wide row"><button class="pick">予定を保存</button>'+button("キャンセル","cancel-event")+'</div></div></form>';
    return;
  }
  const today = dateToday();
  const first = new Date(calendarMonth+"-01T00:00:00Z");
  const end = new Date(first);
  end.setUTCMonth(first.getUTCMonth()+1,0);
  const numberOfDays = end.getUTCDate();
  const monthLabel = new Intl.DateTimeFormat("ja-JP",{year:"numeric",month:"long",timeZone:"UTC"}).format(first);
  const dateLabel = new Intl.DateTimeFormat("ja-JP",{month:"long",day:"numeric",weekday:"short",timeZone:"UTC"});
  const practices = state.records.filter(item => item.kind === "練習");
  const busyDays = new Set([...state.events,...practices].map(item => item.date));
  let days = '<span></span>'.repeat(first.getUTCDay());
  for (let day = 1; day <= numberOfDays; day++) {
    const date = calendarMonth+"-"+String(day).padStart(2,"0");
    const busy = busyDays.has(date);
    days += '<button class="calendar-day" data-action="calendar-day:'+date+'" aria-label="'+dateLabel.format(new Date(date))+(busy?"、予定または練習記録あり":"")+'" aria-pressed="'+(calendarDate===date)+'"'+(today===date?' aria-current="date"':'')+'><span>'+day+'</span>'+(busy?'<span class="calendar-count" aria-hidden="true"></span>':'')+'</button>';
  }
  const memberName = id => state.members.find(member => member.id === id)?.name || "部員";
  const events = state.events.filter(item => item.date===calendarDate).sort((a,b) => (a.time || "99").localeCompare(b.time || "99"));
  const eventRows = events.map(item => '<article class="card"><div class="row"><span class="pill">'+esc(item.kind)+'</span><strong>'+esc(item.time || "時刻未定")+'</strong></div><h3 class="note">'+esc(item.title)+'</h3>'+(item.place?'<p class="note">'+esc(item.place)+'</p>':'')+(item.notes?'<p class="note">'+esc(item.notes)+'</p>':'')+'<div class="row"><small>登録者　'+esc(memberName(item.author))+'</small>'+(item.author===state.id?button("編集","edit-event:"+item.id):'')+'</div></article>').join("");
  const practiceRows = practices.filter(item => item.date === calendarDate)
    .sort((a,b) => (b.createdAt || "").localeCompare(a.createdAt || ""))
    .map(item => '<article class="card"><div class="row"><span class="pill">練習記録</span>'+memberLabel(item.author,memberName(item.author))+'</div>'+
      '<h3 class="note">'+esc(item.task ? title(item.task) : item.mode || "練習")+'</h3>'+
      (item.stage ? '<p class="note">'+esc(item.stage)+'</p>' : '')+
      (item.reflection ? '<p class="note"><strong>振り返り</strong>　'+esc(item.reflection)+'</p>' : '')+
      (item.next ? '<p class="note"><strong>次に試すこと</strong>　'+esc(item.next)+'</p>' : '')+'</article>').join("");
  const weekdays = [..."日月火水木金土"].map(day => '<span class="calendar-weekday">'+day+'</span>').join("");
  app.innerHTML = '<h1>カレンダー</h1><section class="card calendar"><div class="row calendar-header">'+button("前月","calendar-month:-1")+'<h2 aria-live="polite">'+monthLabel+'</h2>'+button("翌月","calendar-month:1")+'</div><div class="calendar-grid">'+weekdays+days+'</div></section><section class="section calendar"><h2>'+dateLabel.format(new Date(calendarDate))+'の予定・練習記録</h2><div class="stack">'+(eventRows+practiceRows || '<p class="muted">この日の予定・練習記録はありません。</p>')+'</div></section>';
}

function render() {
  nav.innerHTML = matchPage || teamPage ? "" : tabs.map((tab,i) => tab ? '<button data-action="view:'+i+'"'+(view===i?' aria-current="page"':'')+'>'+tab+'</button>' : '').join("");
  const profile = me();
  if (view === 0) {
    const selected = card(profile?.task);
    app.innerHTML = '<section class="hero"><div class="court" aria-hidden="true"><span></span></div><div class="hero-content"><div class="eyebrow">今週の課題</div><h1>'+esc(selected?.[1] || "次の試合に向けて")+'</h1><p>'+esc(selected ? (selected[profile.level === "実戦" ? 3 : 2] || selected[2] || selected[3]) : "シングルス・ダブルス・共通基礎から、次の練習で取り組む課題を選びましょう。")+'</p>'+button(selected ? "練習を記録" : "課題を選ぶ",selected ? "view:3" : "view:1","primary")+'</div></section>'+renderTeammateTasks();
  }
  if (view === 1) {
    if (editCard) {
      app.innerHTML = '<h1>'+(editCard.id?"課題を編集":"課題を追加")+'</h1><p class="muted">練習法は「基本」「実戦」のどちらか一方から登録できます。保存すると部員全員が使えます。</p><form id="card-form"><div class="fields"><p><label for="card-group">区分</label><select name="group" id="card-group">'+options(Object.keys(groups),editCard.group || group)+'</select></p><p><label for="card-title">課題名</label><input required maxlength="100" name="title" id="card-title" value="'+esc(editCard.title)+'" placeholder="例 ロブで前衛の頭上を抜く"></p><p class="wide"><label for="card-basic">基本の練習法</label><textarea id="card-basic" name="basic" maxlength="1000">'+esc(editCard.basic)+'</textarea></p><p class="wide"><label for="card-match">実戦の練習法</label><textarea id="card-match" name="match" maxlength="1000">'+esc(editCard.match)+'</textarea></p><div class="wide row"><button class="pick">課題を保存</button>'+button("キャンセル","cancel-card")+'</div></div></form>';
      return;
    }
    const rows = [...state.cards.filter(entry => entry.group === group).map(cardRow),...groups[group]];
    app.innerHTML = '<h1>練習方法</h1><p class="muted">自分たちで課題と練習法を追加し、今週取り組む課題を1つ選びます。</p><div class="row">'+button("課題を追加","new-card","pick")+'</div><div class="filters section">'+Object.keys(groups).map(key => '<button data-action="group:'+key+'" aria-pressed="'+(group===key)+'">'+key+'</button>').join("")+'</div><div class="grid">'+rows.map(([id,name,basic,match,author]) => {
      const byline = author ? state.members.find(item => item.id===author)?.name || "部員" : "練習例";
      return '<article class="card"><small>'+esc(byline)+'</small><h3>'+esc(name)+'</h3>'+(basic?'<p class="note"><strong>基本</strong>　'+esc(basic)+'</p>':'')+(match?'<p class="note"><strong>実戦</strong>　'+esc(match)+'</p>':'')+'<div class="row">'+[basic && "基本",match && "実戦"].filter(Boolean).map(level => button(profile?.task===id && profile.level===level ? level+" · 選択中" : level+"を選ぶ","pick:"+id+":"+level,"pick")).join("")+(author===state.id ? button("編集","edit-card:"+id) : '')+'</div></article>';
    }).join("")+'</div>';
  }
  if (view === 2) {
    if (editProfile) {
      app.innerHTML = '<h1>表示名を変更</h1><p class="muted">チーム画面や試合結果に、この名前が表示されます。</p><form id="profile-form"><div class="fields"><p class="wide"><label for="display-name">表示名</label><input id="display-name" name="name" required maxlength="40" autocomplete="nickname" value="'+esc(profile?.name)+'"></p><div class="wide row"><button class="pick">表示名を保存</button>'+button("キャンセル","cancel-profile")+'</div></div></form>';
      return;
    }
    const member = state.members.find(item => item.id === memberId);
    if (!member) {
      app.innerHTML = '<h1>チーム</h1><p class="muted">部員の課題・練習記録・振り返りを確認できます。</p><div class="row">'+button("自分の表示名を変更","profile")+'</div><ul class="team-list section">'+state.members.filter(item => !item.removed).map(item =>
        '<li class="team-row"><button type="button" class="team-member" data-action="member:'+esc(item.id)+'">'+
        memberLabel(item.id,item.name+(item.id===state.id?'（自分）':''))+
        (item.task ? '<small>'+esc(title(item.task))+'</small>' : '')+'</button>'+
        (item.canRemove ? button("チームから外す","remove-member:"+item.id) : '')+'</li>'
      ).join("")+'</ul>'+(state.isAdmin ? renderInvitePanel() : '<form class="section invite-panel" id="admin-form"><h2>管理者になる</h2><div class="fields"><p><label for="admin-pin">管理者用の暗証番号</label><input id="admin-pin" name="pin" type="password" inputmode="numeric" maxlength="3" required></p><div class="wide"><button class="pick">管理者に切り替える</button></div></div></form>');
    } else {
      const records = state.records.filter(item => item.author===member.id && item.kind==="練習").sort((a,b)=>b.date.localeCompare(a.date));
      app.innerHTML = button("部員一覧","members")+'<h1>'+memberLabel(member.id,member.name)+'</h1><section class="card"><h2>今週の課題</h2><p>'+esc(title(member.task))+' '+esc(member.level)+'</p><details><summary>課題の履歴</summary>'+((member.history || []).map(item => '<p>'+esc(new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo"}).format(new Date(item.chosenAt)))+'　'+esc(title(item.task))+'・'+esc(item.level)+'</p>').join("") || '<p>まだ課題がありません。</p>')+'</details></section><section class="section card"><h2>練習の記録</h2>'+(records.map(item => '<article class="record"><div class="row"><strong>'+esc(item.date)+'</strong><span class="pill">'+esc(item.kind)+' · '+esc(item.mode)+'</span></div><h3>'+esc(title(item.task))+'</h3><p>'+esc([item.result,item.score,item.stage].filter(Boolean).join("　"))+'</p>'+(item.reflection?'<p class="note"><strong>振り返り</strong>　'+esc(item.reflection)+'</p>':'')+(item.next?'<p class="note"><strong>次に試すこと</strong>　'+esc(item.next)+'</p>':'')+(item.author===state.id?button("編集する","edit:"+item.id):'')+'</article>').join("") || '<p>まだ記録がありません。</p>')+'</section>';
    }
  }
  if (view === 4) renderMatches();
  if (view === 5) renderCalendar();
  if (view === 3) {
    const r = editRecord || {};
    const isMatch = matchForm || r.kind === "試合";
    const selectedMode = r.mode || (isMatch ? "シングルス" : "共通基礎");
    app.innerHTML = '<h1>'+(isMatch ? (editRecord?"試合結果を編集":"試合結果を記入") : (editRecord?"記録を編集":"練習を記録"))+'</h1><p class="muted">保存すると部員全員が閲覧できます。</p><form id="record"><div class="fields"><p><label for="date">日付</label><input required type="date" name="date" id="date" value="'+esc(r.date || dateToday())+'"></p>'+'<input type="hidden" name="kind" id="kind" value="'+(isMatch?"試合":"練習")+'">' +'<p><label for="mode">種目</label><select name="mode" id="mode">'+options(["共通基礎",...matchModes],selectedMode)+'</select></p><p id="taskField"><label for="task">課題</label><select id="task" name="task"><option value="">課題なし</option>'+allCards().map(([id,name])=>'<option value="'+id+'"'+(id===(r.task ?? profile?.task)?' selected':'')+'>'+esc(name)+'</option>').join("")+'</select></p><p id="resultField"><label for="result">勝敗</label><select id="result" name="result">'+options(["勝ち","負け","中断"],r.result)+'</select></p><p id="scoreField"><label for="score">スコア</label><input id="score" name="score" maxlength="60" placeholder="例 6–4, 3–6, 10–8" value="'+esc(r.score)+'"></p><p id="eventField"><label for="event">大会・練習試合名（任意）</label><input id="event" name="event" maxlength="100" value="'+esc(r.event)+'"></p>'+opponentSelector(0,r)+opponentSelector(1,r)+'<p id="opponentField"><label for="opponent">部外の対戦相手（任意）</label><input id="opponent" name="opponent" maxlength="100" value="'+esc(r.opponent)+'"></p><p id="partnerField"><label for="partner">ペア（任意）</label><input id="partner" name="partner" maxlength="100" value="'+esc(r.partner)+'"></p><p class="wide" id="stageField"><label for="stage">課題を試せたか</label><select name="stage" id="stage">'+options(["まだ試していない","試した","狙い通りできた"],r.stage)+'</select></p><p class="wide"><label for="reflection">振り返り</label><textarea id="reflection" name="reflection" maxlength="1000" placeholder="例 5回試して3回クロスに通せた">'+esc(r.reflection)+'</textarea></p><p class="wide"><label for="next">次に試すこと</label><textarea id="next" name="next" maxlength="500">'+esc(r.next)+'</textarea></p><div class="wide row"><button class="pick">記録を保存</button>'+(returnToMatches ? button("キャンセル","view:4") : editRecord ? button("キャンセル","member:"+state.id) : '')+'</div></div></form>';
    toggleScore();
  }
}
function toggleScore() {
  const match = document.querySelector("#kind").value === "試合";
  const mode = document.querySelector("#mode");
  const allowLegacy = editRecord?.kind === "試合" && editRecord.mode === "共通基礎";
  const common = mode.options[0];
  common.disabled = match && !allowLegacy;
  common.hidden = common.disabled;
  if (common.disabled && mode.value === common.value) mode.value = "シングルス";
  const limit = mode.value === "ダブルス" ? 2 : 1;
  const opponentSelects = [0,1].map(index => document.querySelector("#opponent-team-"+index));
  let selectedCount = 0;
  opponentSelects.forEach((select,index) => {
    const shown = match && index < limit;
    document.querySelector("#"+select.id+"-field").hidden = !shown;
    select.disabled = !shown;
    if (shown && select.value) selectedCount++;
    const other = opponentSelects[1-index];
    for (const option of select.options) {
      option.disabled = limit === 2 && Boolean(option.value) && option.value === other.value && option.value !== select.value;
    }
  });
  for (const name of ["score","result","event","opponent","partner","task","stage"]) {
    const practiceOnly = name === "task" || name === "stage";
    const show = practiceOnly ? !match : match &&
      (name !== "partner" || mode.value === "ダブルス") && (name !== "opponent" || selectedCount < limit);
    document.querySelector("#"+name+"Field").hidden = !show;
    const field = document.querySelector("#"+name);
    field.disabled = !show;
    field.required = show && (name === "score" || name === "result");
  }
}
document.addEventListener("change",event => {
  if (["kind","mode","opponent-team-0","opponent-team-1"].includes(event.target.id)) toggleScore();
  if (event.target.id === "match-member") {
    matchMemberFilter = event.target.value;
    renderMatches();
    document.querySelector("#match-member").focus();
  }
});
let saving = false;
async function save(work) {
  if (saving) return;
  saving = true;
  message("");
  try {
    await work();
    render();
  } catch (error) {
    if (error.code === "membership_required" || error.status === 401) { state = undefined; renderAccess(error); }
    else message(error.message);
  } finally {
    saving = false;
  }
}
document.addEventListener("click", event => {
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (!action || saving) return;
  const [type,value,level] = action.split(":");
  message("");
  if (type === "remove-member") {
    const member = state.members.find(item => item.id === value && !item.removed);
    if (!member?.canRemove) return;
    if (!window.confirm(member.name+"さんをチームから外しますか？ 過去の記録は残ります。")) return;
    save(async () => {
      await api("remove-member",{id:member.id});
      state.members = state.members.map(item => item.id === member.id ? {...item,removed:true,canRemove:false} : item);
      message(member.name+"さんをチームから外しました。");
    });
    return;
  }
  if (type === "join-team") {
    save(async () => {
      await api("join",{token:joinToken});
      state = await api("team");
      history.replaceState(null,"","/note");
      message("チームに参加しました。");
    });
    return;
  }
  if (type === "new-invite") {
    save(async () => { activeInvite = await api("invite",{}); });
    return;
  }
  if (type === "copy-invite") {
    const field = document.querySelector("#invite-link");
    navigator.clipboard.writeText(field.value).then(() => message("招待リンクをコピーしました。")).catch(() => { field.select(); message("選択した招待リンクをコピーしてください。"); });
    return;
  }
  if (type === "pick") {
    save(async () => {
      const profile = await api("task",{task:value,level});
      state.members = state.members.map(item => item.id===profile.id ? profile : item);
      view = 0;
      message("今週の課題を更新しました。");
    });
    return;
  }
  if (type === "view") {
    view = Number(value);
    editRecord = undefined;
    editCard = undefined;
    editEvent = undefined;
    editProfile = false;
    matchForm = false;
    returnToMatches = false;
    memberId = undefined;
    if (view !== 3) save(async () => { state = await api("team"); });
  }
  if (type === "group") group = value;
  if (type === "new-card") editCard = {};
  if (type === "edit-card") editCard = state.cards.find(entry => entry.id === value && entry.author === state.id);
  if (type === "cancel-card") editCard = undefined;
  if (type === "profile" || type === "cancel-profile") editProfile = type === "profile";
  if (type === "member" || type === "members") {
    if (!teamPage) {
      location.href = value ? "/team?member=" + encodeURIComponent(value) : "/team";
      return;
    }
    view = 2;
    memberId = value;
  }
  if (type === "match-filter") matchFilter = value;
  if (type === "calendar-month") {
    const next = changeCalendarMonth(calendarMonth,Number(value));
    if (!/^[0-9]{4}-[0-9]{2}$/.test(next) || next.startsWith("0000")) return;
    calendarMonth = next;
    calendarDate = dateToday().startsWith(next+"-") ? dateToday() : next+"-01";
  }
  if (type === "calendar-day") calendarDate = value;
  if (type === "edit-event") editEvent = state.events.find(item => item.id===value && item.author===state.id);
  if (type === "cancel-event") editEvent = undefined;
  if (type === "new-match") {
    editRecord = undefined;
    matchForm = true;
    returnToMatches = true;
    view = 3;
  }
  if (type === "edit") {
    const record = state.records.find(item => item.id===value && item.author===state.id);
    if (!record) return;
    returnToMatches = view === 4;
    matchForm = record.kind === "試合";
    editRecord = record;
    view = 3;
  }
  render();
});
document.addEventListener("submit",event => {
  if (event.target.id === "admin-form") {
    event.preventDefault();
    const form = new FormData(event.target);
    event.target.reset();
    save(async () => {
      await api("admin",{pin:form.get("pin")});
      state = await api("team");
      message("管理者に切り替えました。");
    });
    return;
  }
  if (event.target.id === "event-form") {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    data.id = editEvent.id;
    save(async () => {
      const saved = await api("event",data);
      state.events = [saved,...state.events.filter(item => item.id !== saved.id)];
      calendarDate = saved.date;
      calendarMonth = saved.date.slice(0,7);
      editEvent = undefined;
      message("予定を部内に共有しました。");
    });
    return;
  }
  if (event.target.id === "profile-form") {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    save(async () => {
      const profile = await api("profile",data);
      state.members = state.members.map(member => member.id === profile.id ? profile : member);
      editProfile = false;
      message("表示名を変更しました。");
    });
    return;
  }
  if (event.target.id === "card-form") {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    if (editCard.id) data.id = editCard.id;
    save(async () => {
      const entry = await api("card",data);
      state.cards = [entry,...state.cards.filter(item => item.id !== entry.id)];
      group = entry.group;
      editCard = undefined;
      message("課題と練習法を部内に共有しました。");
    });
    return;
  }
  if (event.target.id !== "record") return;
  event.preventDefault();
  const form = new FormData(event.target);
  const data = Object.fromEntries(form);
  data.opponentIds = form.getAll("opponentIds").filter(Boolean);
  if (editRecord) data.id = editRecord.id;
  save(async () => {
    const record = await api("record",data);
    state.records = [record,...state.records.filter(item => item.id!==record.id)];
    memberId = state.id;
    view = record.kind === "試合" || returnToMatches ? 4 : teamPage ? 2 : 0;
    if (view === 4) {
      matchFilter = "すべて";
      matchMemberFilter = "";
    }
    matchForm = false;
    returnToMatches = false;
    editRecord = undefined;
    message(record.kind === "試合" ? "試合結果を部内に共有しました。" : "部内に記録を共有しました。");
  });
});
api("team").then(data => {
  state = data;
  if (joinToken) history.replaceState(null,"","/note");
  render();
}).catch(renderAccess);
</script>${clubBottomNav(section || "note")}
</body></html>`;
};
