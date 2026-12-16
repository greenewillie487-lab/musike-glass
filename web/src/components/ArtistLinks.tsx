import { Link, Navigate, useSearchParams } from "react-router";
import { useRemote } from "../hooks/useRemote";
import { api } from "../lib/api";
import { paths, NOW_PLAYING_HASH } from "../lib/routes";
import type { GenreArtist } from "../lib/types";
import { useUi } from "../stores/ui";
import { PageHeader, BackButton } from "./Page";

export function artistPath(name: string) {
  return "/search/performer?name="+encodeURIComponent(name.trim());
}

export function ArtistLinks({name,id}:{name:string;id?:string|null}) {
  const parts=name.split(/\s*(?:,|;|\s+(?:feat\.?|ft\.?)\s+)\s*/i).filter(Boolean);
  return <span className="z-credits">{parts.map((part,i)=><span key={i}>
    {i>0 && ", "}<Link className="z-credit" to={id && parts.length===1?paths.artist(id):artistPath(part)}
      state={{name:part}} replace={location.hash==="#"+NOW_PLAYING_HASH}
      onClick={e=>{e.stopPropagation();useUi.getState().closeMenu()}}>{part}</Link>
  </span>)}</span>
}

export function ArtistCards({items,title="Artists"}:{items:GenreArtist[];title?:string}) {
  if (!items.length) return null;
  return <section className="z-artists"><h2>{title}</h2><div>{items.map(a=>
    <Link key={a.id} to={paths.artist(a.id)} state={{name:a.name}}>
      {a.thumb ? <img loading="lazy" alt="" src={a.thumb}/> : <b>{a.name.slice(0,1)}</b>}
      <strong>{a.name}</strong>
    </Link>)}</div></section>
}

export function ArtistMatches({name,direct=false}:{name:string;direct?:boolean}) {
  const result=useRemote<GenreArtist[]>("performer:"+name,signal=>api.searchArtists?.(name,signal) ?? Promise.resolve([]));
  if(result.status==="loading") return direct?<p className="p-6">Finding artist…</p>:null;
  if(result.status==="error") return direct?<button className="p-6" onClick={result.retry}>Try artist search again</button>:null;
  const norm=(v:string)=>v.trim().normalize("NFKC").toLowerCase();
  const exact=result.data.filter(a=>norm(a.name)===norm(name));
  if(direct && exact.length===1) return <Navigate replace to={paths.artist(exact[0].id)} state={{name}}/>;
  if(direct && !exact.length && / & |, /.test(name))
    return <div className="p-5">{name.split(/ & |, /).map(n=><Link className="block py-4 text-accent-text" key={n} to={artistPath(n)}>{n} ›</Link>)}<ArtistCards items={result.data}/></div>;
  if(!result.data.length && direct) return <Link className="block p-6 text-accent-text" to={"/search?q="+encodeURIComponent(name)}>Search songs by {name}</Link>;
  return <ArtistCards items={result.data}/>;
}

export function ArtistLookup(){
  const [q]=useSearchParams();
  const name=q.get("name")||"";
  return <><PageHeader title={name} actions={<BackButton fallback={paths.search}/>}/><ArtistMatches key={name} name={name} direct/></>;
}
