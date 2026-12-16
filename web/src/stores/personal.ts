import {create} from "zustand";
import {api, streamSource} from "../lib/api";
import type {ArtistPage, AlbumPage, AlbumCard, Track} from "../lib/types";
import {toast} from "./ui";

type Following={id:string;name:string;banner:string;releases:AlbumCard[];checked:number};
interface Personal {pins:string[];plays:{track:Track;count:number}[];songs:Track[]; albums:AlbumPage[]; following:Following[]; downloads:Track[]; order:Record<string,string[]>; added:string[]}
const key="zidon.personal.v1";
const empty:Personal={pins:[],plays:[],songs:[],albums:[],following:[],downloads:[],order:{},added:[]};
function read():Personal{
  try{return {...empty,...JSON.parse(localStorage.getItem(key)||"{}")}}catch{return empty}
}
export const usePersonal=create<Personal>(()=>read());
function update(change:Partial<Personal>){
  const next={...usePersonal.getState(),...change};
  try{localStorage.setItem(key,JSON.stringify(next))}
  catch{toast("Storage full. Changes could not be saved.","error");return false}
  usePersonal.setState(next);
  return true;
}
function recent(tracks:Track[]){
  const ids=new Set(tracks.map(t=>t.id));
  return [...ids,...usePersonal.getState().added.filter(id=>!ids.has(id))].slice(0,3000);
}
export function noteAdded(tracks:Track[]){if(tracks.length)update({added:recent(tracks)})}
export function saveSong(track:Track){
  const {songs}=usePersonal.getState();
  const remove=songs.some(t=>t.id===track.id);
  if(update(remove?{songs:songs.filter(t=>t.id!==track.id)}:{songs:[track,...songs],added:recent([track])}))
    toast(remove?"Removed from Saved Songs":"Saved to Library");
}
export function saveAlbum(album:AlbumPage){
  const {albums}=usePersonal.getState();
  const remove=albums.some(a=>a.id===album.id);
  if(update(remove?{pins:withoutPin("album:"+album.id),albums:albums.filter(a=>a.id!==album.id)}:{albums:[album,...albums],added:recent(album.tracks)}))
    toast(remove?"Removed from Saved Albums":"Album saved to Library");
}
export function orderPlaylist(id:string,tracks:Track[]){
  return update({order:{...usePersonal.getState().order,[id]:tracks.map(t=>t.id)}});
}
export function byOrder(tracks:Track[],ids?:string[]){
  if(!ids)return tracks;
  const rank=new Map(ids.map((id,i)=>[id,i]));
  return tracks.slice().sort((a,b)=>(rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity));
}
export function releases(a:ArtistPage){
  return [...a.singles,...a.albums].map(r=>({...r,artist:r.artist||a.name}))
    .sort((a,b)=>(parseInt(b.year)||0)-(parseInt(a.year)||0)).slice(0,4);
}
function artist(a:ArtistPage):Following{return {id:a.id,name:a.name,banner:a.banner,releases:releases(a),checked:Date.now()}}
export function follow(a:ArtistPage){
  const {following}=usePersonal.getState();
  const on=following.some(f=>f.id===a.id);
  if(update({pins:on?withoutPin("artist:"+a.id):usePersonal.getState().pins,following:on?following.filter(f=>f.id!==a.id):[artist(a),...following]}))
    toast(on?"Unfollowed "+a.name:"Following "+a.name);
}
let refreshing=false;
export async function refreshArtists(force=false){
  if(refreshing)return;
  refreshing=true;
  let failures=0;
  try{
    const pending=usePersonal.getState().following.filter(f=>force||Date.now()-f.checked>3600000);
    async function worker(){
      for(let f=pending.shift();f;f=pending.shift()){
        try{
          const fresh=artist(await api.artist(f.id));
          if(!fresh.name)throw Error();
          update({following:usePersonal.getState().following.map(old=>old.id===fresh.id?fresh:old)});
        }catch{failures++}
      }
    }
    await Promise.all([worker(),worker()]);
    if(force)toast(failures?"Some releases could not be refreshed":"Releases refreshed");
  }finally{refreshing=false}
}

const bridge=(window as Window & {webkit?:{messageHandlers?:{musikeAudio?:{postMessage:(v:object)=>void}}}}).webkit?.messageHandlers?.musikeAudio;
export const offlineAvailable=!!bridge;
export const useBusy=create<{ids:string[]}>(()=>({ids:[]}));
function fileAction(id:string,url?:string){
  return new Promise<void>((resolve,reject)=>{
    const done=(e:Event)=>{
      const detail=(e as CustomEvent<{id:string;ok:boolean}>).detail;
      if(detail.id!==id)return;
      cleanup();
      if(detail.ok)resolve();else reject(Error());
    };
    const cleanup=()=>{window.clearTimeout(timer);window.removeEventListener("zidon-offline",done)};
    const timer=window.setTimeout(()=>{cleanup();reject(Error())},185000);
    window.addEventListener("zidon-offline",done);
    bridge?.postMessage({cmd:"offline",id,url:url??""});
  });
}
export async function download(t:Track,onlyAdd=false){
  if(!/^[A-Za-z0-9_-]{11}$/.test(t.id)){toast("This track is unavailable for download","error");return}
  if(!bridge||useBusy.getState().ids.includes(t.id))return;
  const remove=usePersonal.getState().downloads.some(d=>d.id===t.id);
  if(remove && onlyAdd)return;
  useBusy.setState(s=>({ids:[...s.ids,t.id]}));
  try{
    const url=remove?undefined:await streamSource(t.id,"audio","hd");
    if(!url?.startsWith("file:"))await fileAction(t.id,url);
    const {downloads}=usePersonal.getState();
    if(!update(remove?{downloads:downloads.filter(d=>d.id!==t.id)}:{downloads:[t,...downloads],added:recent([t])})){
      if(!remove)await fileAction(t.id);
      return;
    }
    if(!onlyAdd)toast(remove?"Download removed":"Downloaded "+t.title);
  }catch{if(!onlyAdd)toast(remove?"Could not remove download":"Could not download "+t.title,"error")}
  finally{useBusy.setState(s=>({ids:s.ids.filter(id=>id!==t.id)}))}
}
export async function downloadRelease(id:string){
  const album=await api.album(id);
  if(!album.tracks.length)throw Error();
  for(const track of album.tracks)await download(track,true);
  const saved=usePersonal.getState().downloads;
  const n=album.tracks.filter(t=>saved.some(d=>d.id===t.id)).length;
  toast(n+" of "+album.tracks.length+" songs downloaded",n===album.tracks.length?"info":"error");
}

export function countPlay(track:Track){
  const {plays}=usePersonal.getState();
  const count=(plays.find(p=>p.track.id===track.id)?.count??0)+1;
  update({plays:[{track,count},...plays.filter(p=>p.track.id!==track.id)].sort((a,b)=>b.count-a.count).slice(0,1000)});
}

export function togglePin(key:string){
  const {pins}=usePersonal.getState();
  const on=pins.includes(key);
  if(!on && pins.length>=9){toast("Unpin an item before adding another.","error");return}
  if(update({pins:on?pins.filter(k=>k!==key):[key,...pins]}))toast(on?"Unpinned":"Pinned to Library");
}
export function portable(){
  const {songs,albums,following,added,pins,plays}=usePersonal.getState();
  return {songs,albums,following,added,pins,plays};
}
type Portable=ReturnType<typeof portable>;
export function restorePersonal(data:Portable|undefined,replace:boolean){
  if(!data)return;
  const old=replace?empty:usePersonal.getState();
  function union<T>(a:T[],b:T[],key:(t:T)=>string){
    return Array.from(new Map([...b,...a].map(t=>[key(t),t])).values());
  }
  const track=(t:Track)=>typeof t?.id==="string" && typeof t.title==="string" && typeof t.artist==="string" && typeof t.duration==="number";
  const strings=(list:string[])=>Array.isArray(list)?list.filter(s=>typeof s==="string"):[];
  if(!Array.isArray(data.songs)||!Array.isArray(data.albums)||!Array.isArray(data.following))return;
  const songs=union(old.songs,data.songs.filter(track),t=>t.id);
  const albums=union(old.albums,data.albums.filter(a=>typeof a?.id==="string"&&typeof a.title==="string"&&typeof a.artist==="string"&&Array.isArray(a.tracks)&&a.tracks.every(track)),a=>a.id);
  const following=union(old.following,data.following.filter(a=>typeof a?.id==="string"&&typeof a.name==="string"&&Array.isArray(a.releases)&&a.releases.every(r=>typeof r?.id==="string"&&typeof r.title==="string")),a=>a.id);
  const plays=union(old.plays,Array.isArray(data.plays)?data.plays.filter(p=>track(p?.track)&&Number.isSafeInteger(p.count)):[],p=>p.track.id).sort((a,b)=>b.count-a.count).slice(0,1000);
  const pins=[...new Set([...old.pins,...strings(data.pins)])].slice(0,9);
  const added=[...new Set([...old.added,...strings(data.added)])].slice(0,3000);
  if(!update({songs,albums,following,plays,pins,added,order:old.order}))throw Error("Not enough storage for saved music");
}

function withoutPin(key:string){return usePersonal.getState().pins.filter(k=>k!==key)}
export function forgetPlaylist(id:string){const order={...usePersonal.getState().order};delete order[id];update({order,pins:withoutPin("playlist:"+id)})}
