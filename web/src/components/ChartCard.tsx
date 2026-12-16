import {useEffect,useRef,useState} from "react";
import {Link,useNavigate,useSearchParams} from "react-router";
import {ArrowClockwiseIcon,CaretRightIcon,PlayIcon} from "@phosphor-icons/react";
import {cachedRanking,ranking,type ChartItem} from "../lib/charts";
import {paths} from "../lib/routes";
import {api} from "../lib/api";
import {usePlayer} from "../player/player";
import {Artwork} from "./Artwork";
import {BackButton} from "./Page";

const countries:Record<string,string>={gh:"Ghana",ng:"Nigeria",za:"South Africa",ke:"Kenya",tz:"Tanzania",jm:"Jamaica",us:"United States",gb:"United Kingdom",ca:"Canada",fr:"France",de:"Germany",au:"Australia"};
type Kind="songs"|"albums";
function preferred(){
  try{const id=localStorage.getItem("zidon.country");if(id && Object.hasOwn(countries,id))return id}catch{/* default */}
  return "gh";
}
export function LiveCharts(){
  const [params,setParams]=useSearchParams();
  const selected=params.get("country")||preferred();
  const country=Object.hasOwn(countries,selected)?selected:"gh";
  const kind=params.get("kind")==="albums"?"albums":"songs";
  function choose(code:string,type:Kind){
    try{localStorage.setItem("zidon.country",code)}catch{/* use current tab */}
    setParams({country:code,kind:type},{replace:true});
  }
  return <div className="safe-top mx-auto max-w-6xl px-4 pt-[env(safe-area-inset-top)] pb-8 md:px-7">
    <div className="sticky top-0 z-10 bg-bg py-3 md:bg-surface-1">
      <div className="flex items-center justify-between">
        <BackButton fallback={paths.library}/>
        <select aria-label="Chart country" className="max-w-[58%] rounded-full bg-surface-3 px-4 py-2 font-semibold text-accent-text"
          value={country} onChange={e=>choose(e.target.value,kind)}>
          {Object.entries(countries).map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select>
      </div>
      <h1 className="my-3 text-[34px] font-bold tracking-tight">Live Charts</h1>
      <div className="flex rounded-xl bg-surface-3 p-1">
        {(["songs","albums"] as const).map(type=><button type="button" key={type} aria-pressed={kind===type}
          onClick={()=>choose(country,type)} className="flex-1 rounded-lg py-2 font-semibold capitalize aria-pressed:bg-bg aria-pressed:shadow-sm">{type}</button>)}
      </div>
    </div>
    <Rankings key={country+kind} country={country} kind={kind}/>
  </div>;
}
export function ChartCard(){
  const country=preferred();
  return <section className="mx-4 mt-6 rounded-[22px] bg-gradient-to-br from-[#ba1740] to-[#740e29] p-4 text-white md:mx-6">
    <Link className="flex items-center justify-between text-xl font-bold" to={"/library/charts?country="+country}>
      Top 100 &middot; {countries[country]} <CaretRightIcon weight="bold"/>
    </Link>
    <Rankings key={country} country={country} kind="songs" compact/>
    <Link className="mt-3 inline-flex rounded-full bg-white/15 px-4 py-2 text-sm font-semibold" to={"/library/charts?country="+country}>Explore Live Charts</Link>
  </section>;
}
function Rankings({country,kind,compact=false}:{country:string;kind:Kind;compact?:boolean}){
  const navigate=useNavigate();
  const [data,setData]=useState(()=>cachedRanking(country,kind));
  const [loading,setLoading]=useState(true);
  const [stale,setStale]=useState(false);
  const [filter,setFilter]=useState("Top 100");
  const [genre,setGenre]=useState("");
  const [retry,refresh]=useState(0);
  const [busy,setBusy]=useState("");
  const request=useRef(0);
  useEffect(()=>{
    let alive=true;
    async function load(force=true){
      if(document.visibilityState==="hidden")return;
      setLoading(true);
      const next=await ranking(country,kind,force).catch(()=>null);
      if(!alive)return;
      if(next)setData(next);
      setStale(!next);setLoading(false);
    }
    const reload=()=>void load();
    void load(!compact||retry>0);
    const timer=window.setInterval(reload,900000);
    document.addEventListener("visibilitychange",reload);
    window.addEventListener("online",reload);
    return ()=>{alive=false;window.clearInterval(timer);document.removeEventListener("visibilitychange",reload);window.removeEventListener("online",reload)};
  },[country,kind,retry,compact]);
  useEffect(()=>()=>{request.current++},[]);
  async function open(item:ChartItem){
    const seq=++request.current;
    setBusy(item.id??"");
    const query=(item.name+" "+item.artistName).trim();
    const tidy=(s:string)=>s.toLowerCase().split(/[(]/)[0].replace(/[^\p{L}\p{N}]/gu,"");
    const matches=(name:string,artist:string)=>tidy(name)===tidy(item.name) && !!tidy(artist) &&
      (tidy(artist).includes(tidy(item.artistName))||tidy(item.artistName).includes(tidy(artist)));
    try{
      if(kind==="albums"){
        const album=(await api.searchAlbums(query)).find(a=>matches(a.title,a.artist));
        if(seq!==request.current)return;
        if(album){navigate(paths.album(album.id));return}
      }else{
        const track=(await api.search(query,"song")).find(t=>matches(t.title,t.artist));
        if(seq!==request.current)return;
        if(track){usePlayer.getState().playTrack(track);return}
      }
    }catch{/* Open search if the provider cannot match the chart item. */}
    finally{if(seq===request.current)setBusy("")}
    if(seq===request.current)navigate(paths.search+"?q="+encodeURIComponent(query)+(kind==="albums"?"&type=albums":""));
  }
  const items=data?.items??[];
  const compared=!!data && Object.keys(data.previous).length>0;
  const genres=Array.from(new Set(items.flatMap(t=>t.genres?.map(g=>g.name)??[]))).filter(g=>g!=="Music").sort();
  const rows=items.map((item,i)=>({item,rank:i+1,prior:data?.previous[item.id??""]??0})).filter(({item,rank,prior})=>{
    if(compact)return rank<=5;
    if(genre && !item.genres?.some(g=>g.name===genre))return false;
    if(filter==="Rising")return prior>rank;
    if(filter==="New entries")return compared && !prior;
    if(filter==="Recent releases"){
      const age=Date.now()-Date.parse(item.releaseDate??"");
      return age>=0 && age<30*86400000;
    }
    return true;
  });
  if(filter==="Rising")rows.sort((a,b)=>(b.prior-b.rank)-(a.prior-a.rank));
  const stamp=data && (Date.parse(data.updated)||data.checked);
  return <>
    <div className="flex items-center justify-between gap-1 py-2 text-xs">
      <span className="opacity-80">Apple Music {data?(stale?" / Saved copy ":loading?" / Checking... ":" / ")+(stamp?new Date(stamp).toLocaleString(undefined,{dateStyle:"short",timeStyle:"short"}):""):loading?" / Checking...":" / Unavailable"}</span>
      <button type="button" className="grid size-10 shrink-0 place-items-center" disabled={loading} onClick={()=>refresh(n=>n+1)} aria-label="Refresh charts"><ArrowClockwiseIcon className={loading?"animate-spin":""} size={19}/></button>
    </div>
    {!compact && <div className="no-scrollbar mb-3 flex gap-2 overflow-x-auto pb-1">
      <select aria-label="Filter by genre" className="max-w-44 rounded-full bg-surface-3 px-3 text-sm" value={genre} onChange={e=>setGenre(e.target.value)}>
        <option value="">All genres</option>{genres.map(g=><option key={g}>{g}</option>)}
      </select>
      {["Top 100","Rising","New entries","Recent releases"].map(f=><button type="button" key={f} aria-pressed={filter===f} className="shrink-0 rounded-full bg-surface-3 px-4 py-2.5 text-sm font-semibold aria-pressed:bg-accent aria-pressed:text-accent-ink" onClick={()=>setFilter(f)}>{f}</button>)}
    </div>}
    {!compact && <p className="mb-2 text-xs text-fg-2">{filter==="Recent releases"?"Released in the last 30 days. ":""}{compared?"Movement since the previous different chart on this device.":"Movement appears after the rankings change."}</p>}
    {!loading && !rows.length && <p className="py-5 text-sm">{data?"No matching entries yet.":"Chart unavailable. Tap Refresh to retry."}</p>}
    <ol className={compact?"":"grid gap-x-6 md:grid-cols-2"}>
      {rows.map(({item,prior,rank})=><li key={item.id} className="min-w-0">
        <button type="button" onClick={()=>void open(item)} className="flex w-full items-center gap-3 rounded-xl py-2 text-left active:opacity-60">
          <span className="w-8 shrink-0 text-center text-sm font-bold tabular-nums">{rank}
            {compared && <small className="block text-[10px]">{!prior?"NEW":prior===rank?"=":prior>rank?"↑"+(prior-rank):"↓"+(rank-prior)}</small>}
          </span>
          <Artwork src={item.artworkUrl100} className={compact?"size-10 shrink-0 rounded-lg":"size-14 shrink-0 rounded-lg"}/>
          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{item.name}</span><span className="block truncate text-xs opacity-75">{item.artistName}</span></span>
          {busy===item.id?"...":kind==="songs"?<PlayIcon size={15} weight="fill"/>:<CaretRightIcon/>}
        </button>
      </li>)}
    </ol>
  </>;
}
