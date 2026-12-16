import { ArtistLinks } from "./ArtistLinks";
import {
  CaretDownIcon,
  ChatTextIcon,
  DotsThreeIcon,
  MagnifyingGlassIcon,
  QueueIcon,
  RadioIcon,
  VideoCameraSlashIcon,
  XIcon,
} from "@phosphor-icons/react";
import { AnimatePresence, motion, useDragControls, useReducedMotion } from "motion/react";
import { useEffect, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useI18n, useT } from "../i18n";
import { cn } from "../lib/format";
import type { Track } from "../lib/types";
import { selectCurrent, usePlayer, useStatusText } from "../player/player";
import { useUi, type PanelTab } from "../stores/ui";
import { Artwork } from "./Artwork";
import { AirplayButton, FavoriteButton, glassCircle, ModeSwitch, QuickActions, Scrubber, Transport, Volume } from "./Controls";
import { IconButton } from "./IconButton";
import { Lyrics, LyricsBackdrop } from "./Lyrics";
import { QueueList } from "./Queue";
import { SLOT, VideoSlot } from "./Video";

/** Artwork or the live video, with a soft ambient glow from the cover behind it. */
function Stage({ track, slot, className }: { track: Track; slot: number; className?: string }) {
  const t = useT();
  const showsVideo = usePlayer((s) => s.mediaKind === "video");
  const aspect = usePlayer((s) => s.videoAspect);
  // In Video mode on a song: say we're looking for its clip, or that it has none.
  const note = usePlayer((s) =>
    s.preferVideo ? (s.videoNote ?? (s.statusText === "findingClip" ? s.statusText : null)) : null,
  );
  if (showsVideo) {
    const portrait = aspect < 1;
    return (
      <div className="flex justify-center">
        <VideoSlot
          priority={slot}
          expandable
          className={cn("rounded-[16px]", portrait ? "h-[min(52dvh,560px)]" : "w-full")}
          style={{ aspectRatio: Math.min(16 / 9, Math.max(9 / 16, aspect)) }}
        />
      </div>
    );
  }
  return (
    <div className={cn("relative mx-auto aspect-square w-full", className)}>
      <img
        src={track.thumb}
        alt=""
        aria-hidden="true"
        className="absolute inset-[8%] h-[84%] w-[84%] scale-110 rounded-full object-cover opacity-50 blur-3xl"
      />
      <Artwork
        src={track.art}
        fallback={track.thumb}
        alt={t.nowPlaying.coverOf(track.title)}
        iconSize={48}
        className="relative size-full rounded-[18px] shadow-[0_24px_60px_rgb(0_0_0/0.45)]"
      />
      {note && (
        <span className="absolute inset-x-3 bottom-3 flex items-center justify-center gap-2 rounded-full bg-black/65 px-3 py-2 text-center text-[13px] font-medium text-white backdrop-blur-md">
          {note === "findingClip" ? (
            <MagnifyingGlassIcon size={16} className="shrink-0" />
          ) : (
            <VideoCameraSlashIcon size={16} className="shrink-0" />
          )}{" "}
          {note === "findingClip" ? t.player.status.findingClip : t.player.noClip}
        </span>
      )}
    </div>
  );
}

function TrackHeading({
  track,
  large = false,
  chrome = false,
}: {
  track: Track;
  large?: boolean;
  /** Star + more circles, as in the Apple Music Now Playing header. */
  chrome?: boolean;
}) {
  const statusText = useStatusText();
  const status = usePlayer((s) => s.status);
  const openMenu = useUi((s) => s.openMenu);
  const t = useT();
  const more = (e: MouseEvent<HTMLButtonElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    openMenu({ track, x: box.right, y: box.bottom });
  };
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="min-w-0 flex-1">
        <h2 className={cn("truncate font-semibold tracking-tight", large ? "text-[22px] leading-tight" : "text-lg")}>{track.title}</h2>
        <p className={cn("truncate", large ? "text-base" : "text-sm", status === "error" ? "text-danger" : "text-fg-2")}>
          {statusText ?? <><ArtistLinks name={track.artist}/>{track.album && " · "+track.album}</>}
        </p>
      </div>
      {chrome ? (
        <div className="flex shrink-0 items-center gap-1.5">
          <FavoriteButton track={track} size="sm" star glass />
          <IconButton label={t.trackList.moreFor(track.title)} className={glassCircle} onClick={more}>
            <DotsThreeIcon size={20} weight="bold" />
          </IconButton>
        </div>
      ) : (
        <FavoriteButton track={track} size={large ? "lg" : "md"} />
      )}
    </div>
  );
}

function SleepTimer() {
  const [until, setUntil] = useState(() => Number(localStorage.getItem("zidon.sleep")) || 0);
  useEffect(() => {
    const refresh = () => setUntil(Number(localStorage.getItem("zidon.sleep")) || 0);
    window.addEventListener("zidon-timer", refresh);
    return () => window.removeEventListener("zidon-timer", refresh);
  }, []);
  return <div className="zidon-tools"><label className="zidon-sleep">Sleep timer
    <select aria-label="Sleep timer" value={until > Date.now() ? "active" : "off"} onChange={event => {
      const minutes = Number(event.currentTarget.value) || 0;
      const deadline = minutes ? Date.now() + minutes*60000 : 0;
      localStorage.setItem("zidon.sleep", String(deadline));
      window.dispatchEvent(new Event("zidon-timer"));
    }}>
      {until > Date.now() && <option value="active" disabled>Until {new Date(until).toLocaleTimeString([], {hour:"numeric", minute:"2-digit"})}</option>}
      <option value="off">Off</option>
      {[5, 10, 15, 30, 45, 60, 90].map(m => <option key={m} value={m}>{m} min</option>)}
    </select>
  </label>
    <label className="zidon-sleep">Crossfade
      <select aria-label="Crossfade" defaultValue={localStorage.getItem("zidon.fade") || "0"} onChange={event=>localStorage.setItem("zidon.fade",event.target.value)}>
        <option value="0">Off</option>
        {[2,4,6,8].map(seconds=><option key={seconds} value={seconds}>{seconds} s</option>)}
      </select>
    </label>
  </div>;
}
function TabletTransport() {
  const track = usePlayer(selectCurrent);
  if (!track) return null;
  return <div className="zidon-transport"><Scrubber touch /><Transport /><SleepTimer /></div>;
}

function PanelBody({ tab, slot }: { tab: PanelTab; slot: number }) {
  const track = usePlayer(selectCurrent);
  const startRadio = usePlayer((s) => s.startRadio);
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const t = useT();

  if (tab === "queue") return <QueueList />;
  if (!track) {
    return <p className="px-2 py-16 text-center text-sm text-fg-2">{t.nowPlaying.playSomething}</p>;
  }
  if (tab === "lyrics") return (
    <div className="lyrics-panel" data-theme="dark">
      <LyricsBackdrop track={track} />
      <div className="relative z-10 px-4 pt-5"><TrackHeading track={track} /></div>
      <Lyrics key={track.id} track={track} />
    </div>
  );
  const nextUp = queue[index + 1];
  return (
    <div className="flex flex-col gap-5 px-1 pb-4">
      <Stage track={track} slot={slot} />
      <TrackHeading track={track} />
      <ModeSwitch />
      <button
        type="button"
        onClick={() => void startRadio(track)}
        className="flex h-11 items-center justify-center gap-2 rounded-full bg-surface-1 text-sm font-medium ring-1 ring-line transition-colors hover:bg-surface-3 active:scale-[0.98]"
      >
        <RadioIcon size={18} /> {t.nowPlaying.startRadio}
      </button>
      {nextUp && (
        <div className="rounded-[14px] bg-surface-1 p-3 ring-1 ring-line">
          <p className="pb-2 text-xs font-medium text-fg-3">{t.nowPlaying.upNext}</p>
          <div className="flex items-center gap-3">
            <Artwork src={nextUp.thumb} className="size-10 rounded-[8px]" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{nextUp.title}</p>
              <p className="truncate text-xs text-fg-2">{nextUp.artist}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PanelTabs({ tab, onTab }: { tab: PanelTab; onTab: (t: PanelTab) => void }) {
  const t = useT();
  return (
    <div role="tablist" className="flex gap-1">
      {(
        [
          ["playing", t.nowPlaying.tabPlaying],
          ["lyrics", t.lyrics.title],
          ["queue", t.nowPlaying.tabQueue],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          role="tab"
          type="button"
          aria-selected={tab === id}
          onClick={() => onTab(id)}
          className={cn(
            "h-9 rounded-full px-3 text-sm font-medium transition-colors",
            tab === id ? "bg-surface-4 text-fg" : "text-fg-2 hover:text-fg",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Docked right column (≥1280px). */
export function SidePanel() {
  const tab = useUi((s) => s.panelTab);
  const openPanel = useUi((s) => s.openPanel);
  const togglePanel = useUi((s) => s.togglePanel);
  const t = useT();
  return (
    <aside className="zidon-panel island hidden w-[360px] shrink-0 xl:flex" aria-label={t.nowPlaying.panel}>
      <div className="island-core flex w-full flex-col overflow-hidden">
        <div className="flex h-16 items-center justify-between px-3">
          <PanelTabs tab={tab} onTab={openPanel} />
          <IconButton label={t.nowPlaying.closePanel} size="sm" onClick={() => togglePanel(tab)}>
            <XIcon size={18} />
          </IconButton>
        </div>
        <div className={cn("min-h-0 flex-1", tab === "lyrics" ? "overflow-hidden" : "scroll-area overflow-y-auto px-2")}>
          <PanelBody tab={tab} slot={SLOT.panel} />
        </div>
          <TabletTransport />
      </div>
    </aside>
  );
}

/** Same content as an overlay drawer for tablets and small laptops (768-1279px). */
export function PanelDrawer() {
  const open = useUi((s) => s.drawerOpen);
  const tab = useUi((s) => s.panelTab);
  const openPanel = useUi((s) => s.openPanel);
  const close = useUi((s) => s.closePanel);
  const reduce = useReducedMotion();
  const t = useT();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-40 hidden md:block xl:hidden">
          <motion.div className="absolute inset-0 bg-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
          <motion.aside
            aria-label={t.nowPlaying.panel}
            data-escape-closes
            initial={reduce ? { opacity: 0 } : { x: "105%" }}
            animate={{ x: 0, opacity: 1 }}
            exit={reduce ? { opacity: 0 } : { x: "105%" }}
            transition={{ type: "spring", stiffness: 380, damping: 38 }}
            className="zidon-drawer island drawer-top absolute right-2 bottom-2 flex w-[380px] max-w-[calc(100vw-16px)]"
          >
            <div className="island-core flex w-full flex-col overflow-hidden">
              <div className="flex h-16 items-center justify-between px-3">
                <PanelTabs tab={tab} onTab={openPanel} />
                <IconButton label={t.common.close} size="sm" onClick={close}>
                  <XIcon size={18} />
                </IconButton>
              </div>
              <div className={cn("min-h-0 flex-1", tab === "lyrics" ? "overflow-hidden" : "scroll-area overflow-y-auto px-2")}>
                <PanelBody tab={tab} slot={SLOT.panel} />
              </div>
          <TabletTransport />
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/** Short landscape phones need a tighter control column beside the artwork. */
function useLandscape() {
  const [landscape, setLandscape] = useState(() => window.matchMedia("(orientation: landscape)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(orientation: landscape)");
    const update = () => setLandscape(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return landscape;
}

/** Apple-immersive lyrics: the player chrome fades after a few idle seconds and returns on any touch. */
function useIdleControls(active: boolean, delay = 3500) {
  const [visible, setVisible] = useState(true);
  const [pokeAt, setPokeAt] = useState(0);
  const [touching,setTouching]=useState(false);
  useEffect(() => {
    setVisible(true);
    if (!active || touching) return;
    const timer = setTimeout(() => setVisible(false), delay);
    return () => clearTimeout(timer);
  }, [active, pokeAt, delay, touching]);
  useEffect(()=>{
    if(!active)setTouching(false);
    if(!touching)return;
    const release=()=>setTouching(false);
    window.addEventListener("pointerup",release);
    window.addEventListener("pointercancel",release);
    window.addEventListener("blur",release);
    return ()=>{
      window.removeEventListener("pointerup",release);
      window.removeEventListener("pointercancel",release);
      window.removeEventListener("blur",release);
    };
  },[active,touching]);
  return { visible, poke: () => setPokeAt(n=>n+1), hold:()=>setTouching(true), release:()=>setTouching(false) };
}

/** Full-screen Now Playing for phones. Drag down (or Back) to close. */
export function NowPlayingSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const track = usePlayer(selectCurrent);
  const reduce = useReducedMotion();
  const drag = useDragControls();
  const [view, setView] = useState<"player" | "queue" | "lyrics">("player");
  const t = useT();
  const lang = useI18n((s) => s.lang);
  const landscape = useLandscape();
  const heading = view === "queue" ? "QUEUE" : (view === "lyrics" ? t.lyrics.title : t.nowPlaying.title).toLocaleUpperCase(lang);
  // In the lyrics view the chrome (top bar, track header, controls) hides while idle and returns on touch.
  const idle = useIdleControls(open && view === "lyrics");
  const immersive = view === "lyrics" && !idle.visible;
  const toggleQueue = () => setView(view === "queue" ? "player" : "queue");

  return createPortal(
    <AnimatePresence onExitComplete={() => setView("player")}>
      {open && track && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={t.nowPlaying.title}
          initial={reduce ? { opacity: 0 } : { y: "100%" }}
          animate={{ y: 0, opacity: 1 }}
          exit={reduce ? { opacity: 0 } : { y: "100%" }}
          transition={{ type: "spring", stiffness: 380, damping: 36 }}
          drag="y"
          dragListener={false}
          dragControls={drag}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.9 }}
          onDragEnd={(_, info) => {
            if (info.offset.y > 120 || info.velocity.y > 700) onClose();
          }}
          data-theme={view === "lyrics" ? "dark" : undefined}
          className="z-player fixed inset-0 z-40 flex flex-col overflow-hidden bg-bg"
        >
          {view === "lyrics" ? <LyricsBackdrop track={track} /> : <><img
            src={track.thumb}
            alt=""
            aria-hidden="true"
            key={track.id} className="zidon-glow pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover blur-3xl"
          />
          <div className="pointer-events-none absolute inset-0 bg-linear-to-b from-transparent via-bg/70 to-bg" />
          </>}

          <div className="z-stage overlay-top relative flex min-h-0 flex-1 flex-col px-4 landscape:px-6"
            data-lyrics-idle={immersive?"true":undefined}
            onPointerDown={view==="lyrics" && !immersive?idle.hold:undefined}
            onPointerUp={view==="lyrics"?idle.release:undefined}
            onPointerCancel={view==="lyrics"?idle.release:undefined}
            onClickCapture={immersive?e=>{
              if((e.target as HTMLElement).closest(".lyrics-scroll")){
                e.preventDefault();
                e.stopPropagation();
              }
              idle.poke();
            }:undefined}
            onKeyDown={view==="lyrics"?idle.poke:undefined}>
            <div className={view==="lyrics"?"lyric-fold":"contents"}><div className={view==="lyrics"?"lyric-fold-inner":"contents"}>
            <div className="flex h-12 shrink-0 touch-none items-center justify-between landscape:h-10" onPointerDown={(e) => { if (!(e.target as HTMLElement).closest("button")) drag.start(e); }}>
              <IconButton label={t.common.close} size="sm" onClick={onClose} className={cn(glassCircle, "-ml-1 text-fg")}>
                <CaretDownIcon size={22} />
              </IconButton>
              <div className="flex flex-col items-center gap-1">
                <span aria-hidden="true" className="h-1 w-9 rounded-full bg-fg-3/60" />
                <span className="text-[10px] font-semibold tracking-[0.16em] text-fg-2">{heading}</span>
              </div>
              {view === "player" ? <span aria-hidden="true" className="size-8" /> : <IconButton
                label={view === "queue" ? t.nowPlaying.backToPlayer : t.nowPlaying.showQueue}
                active={view === "queue"}
                size="sm"
                onClick={toggleQueue}
                className={cn(glassCircle, "-mr-1")}
              >
                <QueueIcon size={19} />
              </IconButton>}
            </div>

            </div></div>
            {view === "lyrics" ? (
              <div className="lyrics-sheet-content">
                <div className="lyric-fold"><div className="lyric-fold-inner">
                <div className="flex shrink-0 items-center gap-3 pb-3 pt-1">
                  <button type="button" aria-label={t.nowPlaying.backToPlayer} onClick={() => setView("player")} className="shrink-0 rounded-lg">
                    <Artwork src={track.thumb} className="size-12 rounded-lg shadow-lg" />
                  </button>
                  <div className="min-w-0 flex-1"><TrackHeading track={track} /></div>
                </div>
                </div></div>
                <Lyrics key={track.id} track={track} />
                <div className="lyric-fold"><div className="lyric-fold-inner">
                <div className="lyrics-sheet-controls">
                  <Scrubber touch />
                  <Transport big discClassName="lyrics-play-disc" />
                  <div className="flex justify-center pt-2">
                    <IconButton label={t.lyrics.hide} active aria-pressed={true} onClick={() => setView("player")} className="lyrics-toggle">
                      <ChatTextIcon size={23} weight="fill" />
                    </IconButton>
                  </div>
                </div>
                </div></div>
              </div>
            ) : view === "queue" ? (
              <>
                <div className="scroll-area -mx-2 min-h-0 flex-1 overflow-y-auto pb-6"><QueueList /></div>
                <div className="z-queue-player"><Scrubber touch/><Transport big minimal discPx={52}/></div>
              </>
            ) : (
              <div className="z-deck scroll-area flex min-h-0 flex-1 flex-col justify-between gap-2 overflow-y-auto pb-[calc(12px+env(safe-area-inset-bottom))] landscape:flex-row landscape:items-center landscape:gap-4 landscape:overflow-hidden landscape:pb-2">
                <div className="flex shrink-0 touch-none justify-center landscape:w-[42%] landscape:max-w-[420px]" onPointerDown={(e) => drag.start(e)}>
                  <Stage
                    track={track}
                    slot={SLOT.sheet}
                    className="max-w-[min(100%,35dvh)] landscape:max-h-[76dvh] landscape:max-w-none"
                  />
                </div>
                <div className="scroll-area flex min-h-0 flex-1 flex-col justify-between gap-2 landscape:max-h-full landscape:justify-start landscape:gap-[3px] landscape:overflow-y-auto landscape:rounded-[20px] landscape:bg-fg/5 landscape:p-2 landscape:ring-1 landscape:ring-fg/10">
                  <TrackHeading track={track} large={!landscape} chrome />
                  <QuickActions />
                  <SleepTimer />
                  <div className="landscape:-my-1"><ModeSwitch className="justify-center" /></div>
                  <div className="flex flex-col gap-1.5 landscape:gap-1">
                    <Scrubber touch />
                    <Transport big minimal discPx={landscape ? 56 : 72} />
                    <Volume wide />
                  </div>
                  <div className="flex items-center justify-around pt-1 landscape:pt-0">
                    <IconButton
                      label={t.lyrics.show}
                      size={landscape ? "md" : "lg"}
                      aria-pressed={false}
                      onClick={() => setView("lyrics")}
                      className={glassCircle}
                    >
                      <ChatTextIcon size={22} />
                    </IconButton>
                    <AirplayButton large={!landscape} className={glassCircle} />
                    <IconButton
                      label={t.nowPlaying.showQueue}
                      size={landscape ? "md" : "lg"}
                      onClick={() => setView("queue")}
                      className={glassCircle}
                    >
                      <QueueIcon size={22} />
                    </IconButton>
                  </div>
                </div>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
