(function rmtcPushWorker() {
  self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));
  self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
  self.addEventListener("push",event=>{
    let data;
    try { data=event.data?.json(); } catch {}
    if (!data) return;
    event.waitUntil(self.registration.showNotification(data.test?"RMTC｜テスト通知":data.kind==="board"?"RMTC｜掲示板のお知らせ":"RMTC｜新しい練習",{
      body:data.body,tag:(data.kind||"practice")+"-"+data.id,data:{id:data.id,fromPages:data.fromPages,test:data.test,kind:data.kind}
    }));
  });
  self.addEventListener("notificationclick",event=>{
    event.notification.close();
    const {id,fromPages,test,kind}=event.notification.data || {};
    const board=kind==="board";
    const target=new URL(fromPages||test?"./":board?"team":"attendance/",self.registration.scope);
    if (fromPages && !test) target.searchParams.set("screen",board?"/team":"/attendance/");
    if (id && !test) target.searchParams.set(board?"board":"practice",id);
    event.waitUntil(clients.openWindow(target.href));
  });
})();