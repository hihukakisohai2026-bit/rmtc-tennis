(function rmtcPushWorker() {
  self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));
  self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
  self.addEventListener("push",event=>{
    let data;
    try { data=event.data?.json(); } catch {}
    if (!data) return;
    event.waitUntil(self.registration.showNotification(data.test?"RMTC｜テスト通知":({"practice-change":"RMTC｜練習予定の変更","practice-cancel":"RMTC｜練習予定の取り消し","member-joined":"RMTC｜新しいメンバー",board:"RMTC｜掲示板のお知らせ",ranking:"RMTC｜ランキング戦","rank-provocation":"RMTC｜ランキング戦の挑発",poke:"RMTC｜つつかれました"})[data.kind]||"RMTC｜新しい練習",{
      body:data.body,tag:(data.kind||"practice")+"-"+data.id,data:{id:data.id,fromPages:data.fromPages,test:data.test,kind:data.kind}
    }));
  });
  self.addEventListener("notificationclick",event=>{
    event.notification.close();
    const {id,fromPages,test,kind}=event.notification.data || {};
    const team=["board","poke","ranking","member-joined","rank-provocation"].includes(kind);
    const target=new URL(fromPages||test?"./":team?"team":"attendance/",self.registration.scope);
    if (fromPages && !test) target.searchParams.set("screen",team?"/team":"/attendance/");
    if (id && !test && kind==="board") target.searchParams.set("board",id);
    if (kind==="ranking" || kind==="rank-provocation") target.searchParams.set("tab","ranking");
    if (kind==="poke" || kind==="member-joined") target.searchParams.set("tab","members");
    if (id && !test && !team && kind!=="practice-cancel") target.searchParams.set("practice",id);
    event.waitUntil(clients.openWindow(target.href));
  });
})();