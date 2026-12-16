import type {Playlist} from "../lib/types";
import {useLibrary} from "../stores/library";
import {orderPlaylist} from "../stores/personal";
import { useEffect, useRef, type PointerEvent } from "react";
import { ArtistLinks } from "./ArtistLinks";
import { QueueIcon, XIcon } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { cn, formatTime } from "../lib/format";
import { usePlayer } from "../player/player";
import { Artwork } from "./Artwork";
import { Equalizer } from "./Brand";

function moveUpcoming<T>(list: T[], index: number, from: number, to: number) {
  if (from === to || Math.min(from,to) <= index || Math.max(from,to) >= list.length) return list;
  const result = list.slice();
  result.splice(from, 1);
  result.splice(to, 0, list[from]);
  return result;
}

export function QueueList({ compact = false, playlist }: { playlist?: Playlist; compact?: boolean }) {
  const t = useT();
  const playingQueue = usePlayer((s) => s.queue);
  const queue=playlist?.tracks ?? playingQueue;
  const playingIndex = usePlayer((s) => s.index);
  const index=playlist?-1:playingIndex;
  const live = usePlayer((s) => s.status === "playing" || s.status === "loading");
  const jumpTo = usePlayer((s) => s.jumpTo);
  const removeAt = usePlayer((s) => s.removeAt);
  const clearUpcoming = usePlayer((s) => s.clearUpcoming);
  const autoRadio = usePlayer((s) => s.autoRadio);
  const setAutoRadio = usePlayer((s) => s.setAutoRadio);

  const current = queue[index];
  const upcoming = queue.slice(index + 1);

  const gesture = useRef<{id:number; update:(y:number)=>void; finish:(save:boolean)=>void} | null>(null);
  useEffect(() => () => gesture.current?.finish(false), [queue,index]);

  function move(from:number, to:number) {
    if(playlist){
      const state=useLibrary.getState();
      if(!state.playlists.includes(playlist))return;
      const tracks=moveUpcoming(queue,-1,from,to);
      if(tracks!==queue && orderPlaylist(playlist.id,tracks)){
        useLibrary.setState({playlists:state.playlists.map(p=>p===playlist?{...p,tracks}:p)});
      }
      return;
    }
    const latest = usePlayer.getState();
    if (latest.queue !== queue || latest.index !== index) return;
    const next = moveUpcoming(queue,index,from,to);
    if (next !== queue) usePlayer.setState({queue:next});
  }

  function begin(e:PointerEvent<HTMLButtonElement>, from:number) {
    if (!e.isPrimary || e.button !== 0 || gesture.current) return;
    const handle = e.currentTarget;
    const item = handle.closest("li");
    if (!item || !item.parentElement) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const list = item.parentElement;
    const rows = Array.from(list.children) as HTMLElement[];
    const source = from-index-1;
    const height = item.getBoundingClientRect().height;
    const start = e.clientY;
    let scroll:HTMLElement|null = list.parentElement;
    while (scroll && !/auto|scroll/.test(getComputedStyle(scroll).overflowY)) scroll=scroll.parentElement;
    const initial = scroll?.scrollTop ?? 0;
    let y=start, destination=source, frame=0;
    Object.assign(item.style,{zIndex:"20",background:"var(--surface-2)",borderRadius:"12px",boxShadow:"0 5px 18px #0003"});
    const draw = () => {
      const dy = Math.min((rows.length-1-source)*height, Math.max(-source*height, y-start+(scroll?.scrollTop ?? 0)-initial));
      item.style.transform = "translateY("+dy+"px)";
      const target = source + Math.round(dy/height);
      if (target === destination) return;
      for(let i=Math.min(source,target,destination); i<=Math.max(source,target,destination); i++){
        if(i===source) continue;
        const shift = i<source && i>=target ? height : i>source && i<=target ? -height : 0;
        rows[i].style.transition = "transform 140ms ease";
        rows[i].style.transform = "translateY("+shift+"px)";
      }
      destination = target;
    };
    const tick = () => {
      if(scroll && Math.abs(y-start)>3){
        const bounds = scroll.getBoundingClientRect();
        const speed = Math.max(-10,Math.min(10,(Math.max(0,y-bounds.bottom+46)-Math.max(0,bounds.top+46-y))/4));
        if(speed) scroll.scrollTop += speed;
      }
      draw();
      frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    gesture.current = {id:e.pointerId, update:value=>{y=value}, finish:save=>{
      gesture.current=null;
      cancelAnimationFrame(frame);
      if(save) draw();
      for(const row of rows) {
        row.style.removeProperty("transform");
        row.style.removeProperty("transition");
      }
      for(const key of ["z-index","background","border-radius","box-shadow"]) item.style.removeProperty(key);
      if(save) move(from,index+1+destination);
    }};
  }

  if (!current && !playlist) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
        <span className="grid size-14 place-items-center rounded-[14px] bg-surface-3 text-fg-3">
          <QueueIcon size={26} />
        </span>
        <p className="font-medium">{t.queue.emptyTitle}</p>
        <p className="max-w-[28ch] text-sm text-fg-2">{t.queue.emptyBody}</p>
      </div>
    );
  }

  const row = (i: number, isCurrent: boolean) => {
    const track = queue[i];
    return (
      <li key={`${track.id}-${i}`} className="group relative flex items-center gap-1 sm:gap-3 rounded-xl px-2 py-1.5 hover:bg-surface-3">
        <button type="button" onClick={() => playlist?usePlayer.getState().playList(queue,i):jumpTo(i)} className="absolute inset-0 rounded-xl" aria-label={t.common.playX(track.title)} />
        <Artwork src={track.thumb} className="pointer-events-none size-10 rounded-[8px]" />
        <div className="pointer-events-none min-w-0 flex-1">
          <p className={cn("truncate text-sm font-medium", isCurrent ? "text-accent-text" : "text-fg")}>{track.title}</p>
          <p className="truncate text-xs text-fg-2"><ArtistLinks name={track.artist}/></p>
        </div>
        {isCurrent ? (
          <Equalizer live={live} className="mr-2" />
        ) : i<index ? null : (
          <>
            <span className="pointer-events-none font-mono text-xs text-fg-3 tabular-nums max-[360px]:hidden">
              {track.duration ? formatTime(track.duration) : ""}
            </span>
            {!playlist && <button
              type="button"
              onClick={() => removeAt(i)}
              aria-label={t.queue.removeX(track.title)}
              title={t.queue.remove}
              className="relative z-10 grid size-10 place-items-center rounded-full text-fg-2 hover:bg-surface-4 hover:text-fg group-hover:grid max-md:grid"
            >
              <XIcon size={16} />
            </button>}
            {upcoming.length>1 && <button type="button" aria-label={"Reorder "+track.title}
              className="relative z-10 grid size-11 shrink-0 touch-none cursor-grab place-items-center text-fg-2 active:cursor-grabbing"
              onPointerDown={e=>begin(e,i)}
              onPointerMove={e=>{if(gesture.current?.id===e.pointerId) gesture.current.update(e.clientY)}}
              onPointerUp={e=>{
                const g=gesture.current;
                if(g?.id===e.pointerId){g.update(e.clientY);g.finish(true)}
              }}
              onLostPointerCapture={e=>{if(gesture.current?.id===e.pointerId) gesture.current.finish(false)}}
              onPointerCancel={()=>gesture.current?.finish(false)}
              onContextMenu={e=>e.preventDefault()}
              onKeyDown={e=>{
                if(e.key==="Escape") gesture.current?.finish(false);
                if(e.key!=="ArrowUp" && e.key!=="ArrowDown") return;
                e.preventDefault();
                const target=i+(e.key==="ArrowUp"?-1:1);
                if(target<=index || target>=queue.length) return;
                const list=e.currentTarget.closest("ul");
                move(i,target);
                requestAnimationFrame(()=>list?.children[target-index-1]?.querySelector<HTMLButtonElement>("button:last-child")?.focus());
              }}>
              <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true">
                <path d="M2 6H20M2 11H20M2 16H20" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/>
              </svg>
            </button>}
          </>
        )}
      </li>
    );
  };

  if(playlist)return <div className="z-queue select-none"><ul>{queue.map((_,i)=>row(i,false))}</ul></div>;
  return (
    <div style={{WebkitUserSelect:"none",userSelect:"none",WebkitTouchCallout:"none"} as React.CSSProperties} className={cn("z-queue select-none flex flex-col gap-4", compact ? "" : "pb-4")}>
      <section>
        <h3 className="px-2 pb-1.5 text-xs font-medium text-fg-3">{t.queue.nowPlaying}</h3>
        <ul>{row(index, true)}</ul>
        {index>0 && <details className="z-played"><summary>Earlier in queue · {index}</summary><ul>{queue.slice(0,index).map((_,i)=>row(index-1-i,false))}</ul></details>}
      </section>

      <section>
        <div className="flex items-center justify-between px-2 pb-1.5">
          <h3 className="text-xs font-medium text-fg-3">
            {t.queue.upNext} <span className="font-mono">{upcoming.length}</span>
          </h3>
          {upcoming.length > 0 && (
            <button type="button" onClick={clearUpcoming} className="text-xs font-medium text-fg-2 hover:text-fg">
              {t.queue.clear}
            </button>
          )}
        </div>
        {upcoming.length ? (
          <ul>{upcoming.map((_, k) => row(index + 1 + k, false))}</ul>
        ) : (
          <p className="px-2 text-sm text-fg-2">
            {t.queue.nothingQueued} {autoRadio ? t.queue.radioContinues : ""}
          </p>
        )}
      </section>

      <label className="mx-2 flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-surface-1 px-3 py-2.5 ring-1 ring-line">
        <span>
          <span className="block text-sm font-medium">{t.queue.autoRadio}</span>
          <span className="block text-xs text-fg-2">{t.queue.autoRadioBody}</span>
        </span>
        <input
          type="checkbox"
          checked={autoRadio}
          onChange={(e) => setAutoRadio(e.target.checked)}
          className="peer sr-only"
        />
        <span
          aria-hidden="true"
          className={cn(
            "relative h-6 w-10 shrink-0 rounded-full transition-colors duration-200 peer-focus-visible:outline-2 peer-focus-visible:outline-accent",
            autoRadio ? "bg-accent" : "bg-surface-4",
          )}
        >
          <span
            className={cn(
              "absolute top-1 left-1 size-4 rounded-full transition-transform duration-200 ease-out-expo",
              autoRadio ? "translate-x-4 bg-accent-ink" : "bg-fg-2",
            )}
          />
        </span>
      </label>
    </div>
  );
}
