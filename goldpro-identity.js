/* GoldPro Identity Migration v1
   Adds globally unique record UUIDs without changing legacy IDs, voucher numbers,
   accounting amounts, weights, or balances. A verified IndexedDB backup is mandatory. */
(function(){
 'use strict';
 const DATA_KEY='goldpro_v8', DEVICE_KEY='goldpro_device_id_v1';
 const DB_NAME='GoldProIdentityDB', DB_VERSION=1, STORE='backups';
 const ROOT_ARRAYS=['items','sales','purchases','partners','dist','cash','journal','stocktakes','users','audit','docs','periods','accounts','employees','reviews','expenses','withdrawals','settlements'];
 const OPENING_ARRAYS=['gold','debts','movements'];
 const isUuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
 const uuid=()=>{
  if(crypto&&typeof crypto.randomUUID==='function')return crypto.randomUUID();
  if(crypto&&typeof crypto.getRandomValues==='function'){
   const b=new Uint8Array(16);crypto.getRandomValues(b);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
   const h=Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
   return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
  }
  throw new Error('مولد UUID الآمن غير متاح على هذا الجهاز');
 };
 function getDeviceId(){
  let id=localStorage.getItem(DEVICE_KEY);
  if(!id){id=uuid();localStorage.setItem(DEVICE_KEY,id);if(localStorage.getItem(DEVICE_KEY)!==id)throw new Error('تعذر تثبيت هوية الجهاز');}
  return id;
 }
 function openDb(){
  return new Promise((resolve,reject)=>{
   const req=indexedDB.open(DB_NAME,DB_VERSION);
   req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains(STORE))d.createObjectStore(STORE,{keyPath:'id'});};
   req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error||new Error('تعذر فتح مخزن النسخ الاحتياطية'));
  });
 }
 async function putBackup(record){
  const d=await openDb();
  await new Promise((resolve,reject)=>{const tx=d.transaction(STORE,'readwrite');tx.objectStore(STORE).put(record);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('أُلغي حفظ النسخة الاحتياطية'));});
  const check=await getBackup(record.id);
  if(!check||check.raw!==record.raw||check.sha256!==record.sha256)throw new Error('فشل التحقق من النسخة الاحتياطية؛ أُوقف الترحيل');
  return check;
 }
 async function getBackup(id){
  const d=await openDb();
  return new Promise((resolve,reject)=>{const tx=d.transaction(STORE,'readonly'),req=tx.objectStore(STORE).get(id);req.onsuccess=()=>resolve(req.result||null);req.onerror=()=>reject(req.error);});
 }
 async function digest(raw){
  if(!crypto?.subtle)throw new Error('التشفير التجزئي SHA-256 غير متاح؛ لن يبدأ الترحيل');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
 }
 function parse(){
  const raw=localStorage.getItem(DATA_KEY);if(!raw)throw new Error('لم يتم العثور على قاعدة GoldPro المحلية');
  let data;try{data=JSON.parse(raw)}catch(e){throw new Error('بيانات GoldPro ليست JSON صالحًا؛ أوقفنا الترحيل حفاظًا عليها');}
  if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('شكل قاعدة البيانات غير صالح');
  return {raw,data};
 }
 function collect(data){
  const records=[],seen=new Set(),duplicates=[];
  const walkArray=(arr,path)=>{
   if(!Array.isArray(arr))return;
   arr.forEach((obj,index)=>{
    if(!obj||typeof obj!=='object'||Array.isArray(obj))return;
    const loc=path+'['+index+']';records.push({obj,path:loc});
    if(typeof obj.globalId==='string'&&obj.globalId){if(seen.has(obj.globalId))duplicates.push({globalId:obj.globalId,path:loc});else seen.add(obj.globalId);}
    Object.keys(obj).forEach(k=>{if(Array.isArray(obj[k]))walkArray(obj[k],loc+'.'+k);});
   });
  };
  ROOT_ARRAYS.forEach(k=>walkArray(data[k],k));
  OPENING_ARRAYS.forEach(k=>walkArray(data.opening?.[k],'opening.'+k));
  return {records,duplicates};
 }
 function preview(){
  const {data}=parse(),c=collect(data),missing=c.records.filter(x=>!isUuid(x.obj.globalId)).length;
  const deviceId=localStorage.getItem(DEVICE_KEY)||'سيُنشأ عند التنفيذ';
  return {total:c.records.length,missing,duplicates:c.duplicates.length,deviceId,alreadyMigrated:data._identity?.schemaVersion>=2};
 }
 async function run(){
  const before=parse(),counts=collect(before.data);
  if(before.data._identity?.schemaVersion>=2&&counts.records.every(x=>x.obj.globalId)&&!counts.duplicates.length)
   return {status:'already-migrated',...preview()};
  const deviceId=getDeviceId(),backupId='identity-backup-'+uuid(),sha256=await digest(before.raw);
  const backup={id:backupId,createdAt:new Date().toISOString(),deviceId,sha256,raw:before.raw,reason:'pre-uuid-migration'};
  await putBackup(backup);
  const used=new Set(),duplicates=counts.duplicates.length;let added=0,repaired=0;
  counts.records.forEach(({obj})=>{
   if(!isUuid(obj.globalId)){obj.globalId=uuid();if(obj.globalId)added++;}
   else if(used.has(obj.globalId)){obj.globalId=uuid();repaired++;}
   used.add(obj.globalId);
  });
  const migratedAt=new Date().toISOString();
  before.data._identity={...(before.data._identity||{}),schemaVersion:2,deviceId,migratedAt,backupId,recordsVisited:counts.records.length,globalIdsAdded:added,duplicateIdsRepaired:repaired};
  const next=JSON.stringify(before.data);
  try{
   localStorage.setItem(DATA_KEY,next);
   const verify=JSON.parse(localStorage.getItem(DATA_KEY)||'null'),after=collect(verify);
   if(!verify||verify._identity?.backupId!==backupId||after.records.some(x=>!x.obj.globalId)||after.duplicates.length)throw new Error('فشل فحص بيانات ما بعد الترحيل');
  }catch(error){
   try{localStorage.setItem(DATA_KEY,before.raw);}catch(restoreError){throw new Error('تعذر الترحيل وتعذر إعادة كتابة النسخة الأصلية تلقائيًا. النسخة الأصلية المحفوظة في IndexedDB لم تُحذف. '+error.message);}
   throw new Error('أُلغي الترحيل وأُعيدت البيانات الأصلية: '+error.message);
  }
  localStorage.setItem('goldpro_identity_last_backup',backupId);
  return {status:'migrated',deviceId,backupId,total:counts.records.length,added,repaired,duplicatesDetected:duplicates,migratedAt};
 }
 async function downloadBackup(){
  const d=await openDb();
  const all=await new Promise((resolve,reject)=>{const tx=d.transaction(STORE,'readonly'),req=tx.objectStore(STORE).getAll();req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error);});
  if(!all.length)throw new Error('لا توجد نسخة احتياطية محفوظة بعد');
  all.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  const wanted=localStorage.getItem('goldpro_identity_last_backup');
  const item=all.find(x=>x.id===wanted)||all[0],blob=new Blob([item.raw],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='GoldPro-before-UUID-'+item.createdAt.slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
  return {backupId:item.id,sha256:item.sha256};
 }
 function mount(){
  const section=document.getElementById('settings');if(!section||document.getElementById('gpIdentityMigration'))return;
  const panel=document.createElement('div');panel.className='panel';panel.id='gpIdentityMigration';panel.style.marginTop='15px';
  panel.innerHTML='<h3>الهوية العالمية للسجلات — المرحلة الثانية</h3><div class="notice">إضافة UUID مستقل لكل سجل مع الاحتفاظ بالمعرف القديم ورقم السند. تُحفظ نسخة أصلية موثقة في IndexedDB قبل أي تعديل. لا يجري هذا الإجراء أي تسوية أو تغيير في الأوزان أو الأجور أو الأرصدة.</div><div id="gpIdentityStatus" class="small" style="margin:12px 0">جارٍ فحص السجلات…</div><div class="actions"><button class="btn" type="button" id="gpIdentityPreview">فحص فقط دون تعديل</button><button class="btn gold" type="button" id="gpIdentityRun">تنفيذ ترحيل UUID بعد النسخ الاحتياطي</button><button class="btn green" type="button" id="gpIdentityBackup" disabled>تنزيل آخر نسخة احتياطية</button></div>';
  section.appendChild(panel);
  const status=panel.querySelector('#gpIdentityStatus');
  panel.querySelector('#gpIdentityBackup').disabled=!localStorage.getItem('goldpro_identity_last_backup');
  const show=async()=>{try{const p=preview();status.textContent='السجلات المكتشفة: '+p.total+' — تحتاج UUID: '+p.missing+' — معرفات مكررة: '+p.duplicates+' — حالة الترحيل: '+(p.alreadyMigrated?'منفذ سابقًا':'لم ينفذ')+' — هوية الجهاز: '+p.deviceId; }catch(e){status.textContent='تعذر الفحص: '+e.message;}};
  panel.querySelector('#gpIdentityPreview').onclick=show;
  panel.querySelector('#gpIdentityRun').onclick=async()=>{
   if(!confirm('سيتم أولًا حفظ نسخة أصلية والتحقق منها، ثم إضافة globalId فقط. لن تتغير أرقام السندات أو القيود أو الأرصدة. هل تريد المتابعة؟'))return;
   const btn=panel.querySelector('#gpIdentityRun');btn.disabled=true;status.textContent='جارٍ حفظ النسخة الأصلية والتحقق منها ثم ترحيل المعرفات…';
   try{const r=await run();status.textContent=r.status==='migrated'?'نجح الترحيل: '+r.added+' معرفًا جديدًا، '+r.repaired+' معرفًا مكررًا أُصلح. عدد السجلات: '+r.total+' — نسخة الأمان: '+r.backupId+' — هوية الجهاز: '+r.deviceId:'لا حاجة للترحيل؛ الهوية العالمية موجودة بالفعل.';panel.querySelector('#gpIdentityBackup').disabled=false;alert('انتهت عملية المرحلة الثانية. سيتم إعادة تحميل GoldPro لقراءة المعرفات الجديدة بأمان.');setTimeout(()=>location.reload(),500);}
   catch(e){status.textContent='لم يكتمل الترحيل: '+e.message;alert('توقف الترحيل حفاظًا على البيانات: '+e.message);}
   finally{btn.disabled=false;await show();}
  };
  panel.querySelector('#gpIdentityBackup').onclick=async()=>{try{const r=await downloadBackup();status.textContent+=' — تم تجهيز تنزيل النسخة الاحتياطية '+r.backupId;}catch(e){alert(e.message);}};
  show();
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
 window.GoldProIdentity={preview,run,downloadBackup};
})();