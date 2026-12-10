(function rmtcPushWorker() {
  self.addEventListener("push",event=>{
    let data;
    try { data=event.data?.json(); } catch {}
    if (!data) return;
    event.waitUntil(self.registration.showNotification("RMTC｜新しい練習",{
      body:data.body,tag:"practice-"+data.id,data:{id:data.id,fromPages:data.fromPages}
    }));
  });
  self.addEventListener("notificationclick",event=>{
    event.notification.close();
    const {id,fromPages}=event.notification.data || {};
    const target=new URL(fromPages?"./":"attendance/",self.registration.scope);
    if (fromPages) target.searchParams.set("screen","/attendance/");
    if (id) target.searchParams.set("practice",id);
    event.waitUntil(clients.openWindow(target.href));
  });
})();