/**
 * Apple Music-style live charts for Home and New: Apple's public RSS charts, fetched through the
 * app's `musikeLive` bridge (the RSS host sends no CORS headers, so only native code can read it),
 * cached briefly in localStorage by storefront and category.
 */
import { useEffect, useState } from "react";
import { api } from "./api";
import { usePlayer } from "../player/player";
import type { Track } from "./types";

export interface ChartItem {
  id?:string;
  genres?:{name:string}[];
  name: string;
  artistName: string;
  artworkUrl100: string;
  releaseDate?: string;
}

export interface Charts {
  topSongs: ChartItem[];
  ghanaSongs: ChartItem[];
  nigeriaSongs: ChartItem[];
  topAlbums: ChartItem[];
  /** Released in the last month, newest first: Apple publishes no release feed, so these come
   *  from the release dates carried by every chart item. */
  freshSongs: ChartItem[];
  freshAlbums: ChartItem[];
}

type Feed = "topSongs" | "ghanaSongs" | "nigeriaSongs" | "topAlbums" | "ghanaAlbums" | "nigeriaAlbums";

const CACHE_KEY = "musike:charts:v4";
const TTL = 15 * 60 * 1000;
const TIMEOUT = 18000;
/** How often an open app re-checks: a fresh cache answers without any network. */
const RECHECK = 15 * 60 * 1000;
/** How far back "new" reaches, and the most one fresh list keeps. */
const FRESH_DAYS = 30;
const FRESH_LIMIT = 30;

const chart = (storefront: string, kind: "songs" | "albums") =>
  `https://rss.marketingtools.apple.com/api/v2/${storefront}/music/most-played/100/${kind}.json`;
const FEEDS: Record<Feed, string> = {
  topSongs: chart("us", "songs"),
  ghanaSongs: chart("gh", "songs"),
  nigeriaSongs: chart("ng", "songs"),
  topAlbums: chart("us", "albums"),
  ghanaAlbums: chart("gh", "albums"),
  nigeriaAlbums: chart("ng", "albums"),
};

interface LiveBridge {
  postMessage(message: unknown): void;
}

const live = (globalThis as { webkit?: { messageHandlers?: { musikeLive?: LiveBridge } } }).webkit
  ?.messageHandlers?.musikeLive;

const pending = new Map<string, (json: string) => void>();
let wired = false;

function wire() {
  if (wired || !live) return;
  wired = true;
  (globalThis as { __musikeLiveResult?: (id: string, json: string) => void }).__musikeLiveResult = (id, json) => {
    pending.get(id)?.(json);
    pending.delete(id);
  };
}

interface Snapshot {items:ChartItem[];updated:string;checked:number;previous:Record<string,number>}
function fetchFeed(url: string): Promise<Snapshot | null> {
  if (!live) return Promise.resolve(null);
  wire();
  const id = `chart-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve(null);
    }, TIMEOUT);
    pending.set(id, (json) => {
      clearTimeout(timer);
      try {
        const data = JSON.parse(json) as { feed?: { results?: ChartItem[];updated?:string;country?:string } };
        const results=data.feed?.results;
        if(!results?.length || !results.every(t=>t.id && typeof t.name==="string" && typeof t.artistName==="string" && typeof t.artworkUrl100==="string") ||
          (data.feed?.country && !url.includes("/"+data.feed.country+"/"))){resolve(null);return}
        resolve({items:results.slice(0,100).map(({id,name,artistName,artworkUrl100,releaseDate,genres})=>({id,name,artistName,artworkUrl100,releaseDate,genres:genres?.map(g=>({name:g.name}))})),updated:data.feed?.updated??"",checked:Date.now(),previous:{}});

      } catch {
        resolve(null);
      }
    });
    live.postMessage({ id, url });
  });
}

const inFlight=new Map<string,Promise<Snapshot|null>>();
export type Ranking=Snapshot;
export function cachedRanking(country:string,kind:string):Ranking|null{
  try{
    const value=JSON.parse(localStorage.getItem("zidon.ranks."+country+kind)??"null");
    return value?.items?.length?value:null;
  }catch{return null}
}
export function ranking(country:string,kind:"songs"|"albums",force=false){
  const key="zidon.ranks."+country+kind;
  const old=cachedRanking(country,kind);
  const current=inFlight.get(key);
  if(current)return current;
  if(!force && old && Date.now()-old.checked<900000)return Promise.resolve(old);
  const request=fetchFeed(chart(country,kind)).then(result=>{
    if(!result)return null;
    if(old){
      const changed=old.items.length!==result.items.length || result.items.some((t,i)=>t.id!==old.items[i]?.id);
      result.previous=changed?Object.fromEntries(old.items.map((t,i)=>[t.id!,i+1])):old.previous;
    }
    try{
      const keys=Object.keys(localStorage).filter(k=>k.startsWith("zidon.ranks.") && k!==key);
      if(keys.length>=8){
        const time=(k:string)=>JSON.parse(localStorage.getItem(k)??"{}").checked??0;
        localStorage.removeItem(keys.sort((a,b)=>time(a)-time(b))[0]);
      }
      localStorage.setItem(key,JSON.stringify(result));
    }catch{/* Show the live result even without storage. */}
    return result;
  }).finally(()=>inFlight.delete(key));
  inFlight.set(key,request);
  return request;
}

/** Whole days since a YYYY-MM-DD release date; negative when it is dated ahead (a pre-order). */
function ageInDays(releaseDate: string): number {
  const [y, m, d] = releaseDate.split("-").map(Number);
  const today = new Date();
  const released = Date.UTC(y, m - 1, d);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Number.isFinite(released) ? Math.round((now - released) / 86_400_000) : Number.POSITIVE_INFINITY;
}

/** One list per type across the storefronts, de-duplicated, newest release first. Local charts lead. */
function fresh(...lists: (ChartItem[] | null)[]): ChartItem[] {
  const seen = new Set<string>();
  const dated: [number, ChartItem][] = [];
  for (const list of lists) {
    for (const item of list ?? []) {
      if (!item.releaseDate) continue;
      const age = ageInDays(item.releaseDate);
      if (age < -1 || age > FRESH_DAYS) continue;
      const key = `${item.name.trim().toLowerCase()}|${item.artistName.trim().toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      dated.push([age, item]);
    }
  }
  // The sort is stable, so same-day releases keep their chart order.
  return dated.sort((a, b) => a[0] - b[0]).map(([, item]) => item).slice(0, FRESH_LIMIT);
}

export async function loadCharts(): Promise<Charts | null> {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) {
      const c = JSON.parse(cached) as { at: number; charts: Charts };
      if (Date.now() - c.at < TTL && c.charts.freshSongs && c.charts.freshAlbums) return c.charts;
    }
  } catch {
    /* an unreadable cache is just refetched */
  }
  const once = (key: Feed): Promise<ChartItem[] | null> =>
    ranking(FEEDS[key].split("/")[5],key.endsWith("Albums")?"albums":"songs").then(r=>r?.items??null);
  const [topSongs, ghanaSongs, nigeriaSongs, topAlbums, ghanaAlbums, nigeriaAlbums] = await Promise.all([
    once("topSongs"),
    once("ghanaSongs"),
    once("nigeriaSongs"),
    once("topAlbums"),
    once("ghanaAlbums"),
    once("nigeriaAlbums"),
  ]);
  const charts: Charts = {
    topSongs: topSongs ?? [],
    ghanaSongs: ghanaSongs ?? [],
    nigeriaSongs: nigeriaSongs ?? [],
    topAlbums: topAlbums ?? [],
    freshSongs: fresh(ghanaSongs, nigeriaSongs, topSongs),
    freshAlbums: fresh(ghanaAlbums, nigeriaAlbums, topAlbums),
  };
  const any = Object.values(charts).some((list) => list.length > 0);
  if (!any) return null;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), charts }));
  } catch {
    /* storage may be unavailable; the feed is refetched next time */
  }
  return charts;
}

/** A chart entry as a displayable track; playback resolves the real stream by search. */
export function chartTrack(item: ChartItem, i: number): Track {
  return {
    id: `chart-${item.name}-${i}`,
    title: item.name,
    artist: item.artistName,
    duration: 0,
    thumb: item.artworkUrl100,
    art: item.artworkUrl100.replace("100x100bb", "600x600bb"),
    kind: "song",
  };
}

/** Keep the requested version and reject unrelated covers with a similar name. */
export function chartMatch(item: Pick<ChartItem,"name"|"artistName">, title:string, artist:string) {
  const normalize = (s:string) => s.normalize("NFKD").toLowerCase()
    .replace(/\p{M}/gu,"").replace(/\s+[(\[]?(?:feat\.?|ft\.?)\s+.*$/i,"")
    .replace(/[^\p{L}\p{N}]/gu,"");
  const name = normalize(item.name);
  if (!name || name !== normalize(title)) return false;
  const lead = (s:string) => normalize(s.split(/, | & | x /i)[0]);
  return !!lead(artist) && lead(artist) === lead(item.artistName);
}

let chartRequest = 0;
export async function playChartSong(item: ChartItem): Promise<boolean> {
  const ticket = ++chartRequest;
  const {queue,index} = usePlayer.getState();
  const page = window.location.href;
  const current = () => ticket === chartRequest && window.location.href === page &&
    queue === usePlayer.getState().queue && index === usePlayer.getState().index;
  try {
    const found = await api.search((item.name+" "+item.artistName).trim(), "song");
    if (!current()) return true;
    const track = found.find(t => chartMatch(item,t.title,t.artist));
    if (track) {
      usePlayer.getState().playTrack(track);
      return true;
    }
  } catch {
    // The active request falls back to the search page.
  }
  return !current();
}

export type ChartsState = { status: "loading" } | { status: "ok"; data: Charts | null };

/**
 * The charts as the pages read them: loaded once, then re-checked whenever the app comes back and
 * every fifteen minutes while it is open, so a release that charts after this build shows up without an
 * app update. The pages themselves are memoised, which is why this is not `useRemote`.
 */
export function useCharts(): ChartsState {
  const [state, setState] = useState<ChartsState>({ status: "loading" });
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const charts = await loadCharts();
      if (!alive) return;
      setState({ status: "ok", data: charts });
      timer = setTimeout(() => void load(), RECHECK);
    };
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      clearTimeout(timer);
      void load();
    };
    void load();
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, []);
  return state;
}

export type ShelfItem={name:string;artistName:string;artworkUrl100:string;url:string;explicit:boolean};
export type Shelves=Record<string,ShelfItem[]>;
interface AppleTile {
  title?:string;titleLinks?:{title:string}[];subtitleLinks?:{title:string}[];artistName?:string;
  artwork?:{dictionary?:{url?:string}};contentDescriptor?:{url?:string};showExplicitBadge?:boolean;
}
export function parseShelves(json:string):Shelves {
  const output:Shelves={};
  const sections=JSON.parse(json).data?.[0]?.data?.sections??[];
  for(const section of sections){
    const key=section.id?.startsWith("track-list -")?"Tracks":section.header?.item?.titleLink?.title;
    if(!["Tracks","Top Songs","City Charts","Daily Top 100","Top Playlists","Top Albums","Top Videos"].includes(key))continue;
    const tiles:ShelfItem[]=[];
    if(!Array.isArray(section.items))continue;
    for(const entry of section.items as AppleTile[]){
      if(!entry)continue;
      const name=entry.title||entry.titleLinks?.[0]?.title;
      const artistName=entry.artistName||entry.subtitleLinks?.[0]?.title||"Apple Music";
      const url=entry.contentDescriptor?.url??"";
      const art=entry.artwork?.dictionary?.url??"";
      if(!name||!art.startsWith("https://"))continue;
      const artworkUrl100=art.replace("{w}","480").replace("{h}",key==="Top Videos"?"270":"480").replace("{f}","jpg");
      tiles.push({name,artistName,url,artworkUrl100,explicit:!!entry.showExplicitBadge});
    }
    if(tiles.length)output[key]=tiles;
  }
  return output;
}
const shelfCache=new Map<string,{time:number;data:Shelves}>();
export function applePage(url:string,force=false):Promise<Shelves|null>{
  const hit=shelfCache.get(url);
  if(!force&&hit&&Date.now()-hit.time<900000)return Promise.resolve(hit.data);
  if(!live)return Promise.resolve(null);
  wire();
  const id="page-"+Math.random().toString(36).slice(2);
  return new Promise(resolve=>{
    const timer=setTimeout(()=>{pending.delete(id);resolve(null)},28000);
    pending.set(id,json=>{
      clearTimeout(timer);
      try{
        const data=parseShelves(json);
        if(!Object.keys(data).length){resolve(null);return}
        if(shelfCache.size>=12)shelfCache.delete(Array.from(shelfCache.keys())[0]);
        shelfCache.set(url,{time:Date.now(),data});
        resolve(data);
      }catch{resolve(null)}
    });
    live.postMessage({id,url});
  });
}
