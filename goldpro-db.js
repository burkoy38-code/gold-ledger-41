/* GoldProDB v1 — non-destructive IndexedDB persistence bridge.
   localStorage remains the live compatibility source in this release.
   This layer mirrors verified snapshots; it never overwrites newer app data on startup. */
(function(){
 'use strict';
 const DB_NAME='GoldProDB', DB_VERSION=1, STORE='snapshots', KEY='goldpro_v8';
 let dbPromise=null, writeQueue=Promise.resolve();
 const now=()=>new Date().toISOString();
 function open(){
  if(!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB غير مدعوم'));
  if(dbPromise)return dbPromise;
  dbPromise=new Promise((resolve,reject)=>{
   const req=indexedDB.open(DB_NAME,DB_VERSION);
   req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains(STORE))d.createObjectStore(STORE,{keyPath:'id'});};
   req.onsuccess=()=>resolve(req.result);
   req.onerror=()=>reject(req.error||new Error('تعذر فتح قاعدة البيانات'));
   req.onblocked=()=>reject(new Error('قاعدة البيانات مشغولة في نافذة أخرى'));
  });
  return dbPromise;
 }
 async function read(){
  const d=await open();
  return new Promise((resolve,reject)=>{
   const tx=d.transaction(STORE,'readonly'),req=tx.objectStore(STORE).get('current');
   req.onsuccess=()=>resolve(req.result||null);req.onerror=()=>reject(req.error);
  });
 }
 async function write(snapshot,reason){
  const d=await open(),record={id:'current',schemaVersion:1,updatedAt:now(),reason:reason||'save',data:snapshot};
  return new Promise((resolve,reject)=>{
   const tx=d.transaction(STORE,'readwrite');
   tx.objectStore(STORE).put(record);
   tx.oncomplete=()=>resolve(record);tx.onerror=()=>reject(tx.error||new Error('فشل حفظ النسخة'));tx.onabort=()=>reject(tx.error||new Error('أُلغي الحفظ'));
  });
 }
 function currentData(){
  try{const raw=localStorage.getItem(KEY);if(!raw)return null;const value=JSON.parse(raw);return value&&typeof value==='object'&&!Array.isArray(value)?value:null;}
  catch(e){console.warn('[GoldProDB] تعذر قراءة بيانات GoldPro المحلية',e);return null;}
 }
 async function migrate(){
  const existing=await read();
  if(existing)return {status:'already-initialized',updatedAt:existing.updatedAt};
  const data=currentData();
  if(!data)return {status:'no-local-data'};
  await write(data,'initial-localStorage-migration');
  return {status:'migrated',updatedAt:now()};
 }
 async function mirror(reason){
  const data=currentData();if(!data)throw new Error('لا توجد بيانات محلية صالحة للمزامنة');
  return write(data,reason||'application-save');
 }
 window.GoldProDB={
  version:DB_VERSION,
  ready:Promise.resolve().then(migrate).then(result=>{console.info('[GoldProDB]',result.status);return result;}).catch(error=>{console.warn('[GoldProDB] التخزين الإضافي غير متاح؛ يستمر GoldPro بالتخزين المحلي الحالي.',error);return {status:'unavailable',message:error.message};}),
  getSnapshot:read,
  mirror:mirror,
  getStatus:async()=>{try{const r=await read();return {available:true,initialized:!!r,updatedAt:r?.updatedAt||null,schemaVersion:r?.schemaVersion||DB_VERSION};}catch(e){return {available:false,message:e.message};}}
 };
 // Preserve the existing save path and add a best-effort IndexedDB mirror.
 if(typeof window.save==='function'){
  const originalSave=window.save;
  window.save=function(){
   const result=originalSave.apply(this,arguments);
   writeQueue=writeQueue.then(()=>window.GoldProDB.ready).then(()=>mirror('application-save')).catch(e=>console.warn('[GoldProDB] تعذر تحديث النسخة المساندة؛ البيانات الأصلية باقية في localStorage.',e));
   return result;
  };
 }
 window.addEventListener('pagehide',()=>{try{const data=currentData();if(data&&navigator.storage?.persist) navigator.storage.persist().catch(()=>{});}catch(e){}});
})();