import {LiveCharts} from "./components/ChartCard";
import { ArtistLookup } from "./components/ArtistLinks";
import { SidebarSimpleIcon, GearSixIcon } from "@phosphor-icons/react";
import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from "react-router";
import { AddToPlaylistDialog, ShortcutsDialog } from "./components/Dialogs";
import { MiniPlayer, TabBar } from "./components/MobileChrome";
import { NowPlayingSheet, PanelDrawer, SidePanel } from "./components/NowPlaying";
import { PlayerBar } from "./components/PlayerBar";
import { Rail } from "./components/Rail";
import { TitleBar } from "./components/TitleBar";
import { desktop } from "./lib/desktop";
import { SettingsDialog } from "./components/SettingsDialog";
import { Toasts } from "./components/Toasts";
import { TrackMenu } from "./components/TrackMenu";
import { FloatingVideo, Theater } from "./components/Video";
import { MD, useMediaQuery } from "./hooks/useMediaQuery";
import { useShortcuts } from "./hooks/useShortcuts";
import { getT, useT } from "./i18n";
import { capabilities } from "./lib/api";
import { cn } from "./lib/format";
import { legacyRedirect, NOW_PLAYING_HASH, paths } from "./lib/routes";
import { usePlayer } from "./player/player";
import { useLibrary } from "./stores/library";
import { openSettings, useSystem } from "./stores/system";
import { toast, useUi } from "./stores/ui";
import Album from "./views/Album";
import Artist from "./views/Artist";
import BatchSearch from "./views/BatchSearch";
import Collection from "./views/Collection";
import Genre from "./views/Genre";
import Home from "./views/Home";
import { Capacitor } from "@capacitor/core";
import Library from "./views/Library";
import New from "./views/New";
import Search from "./views/Search";

const SHEET_HASH = `#${NOW_PLAYING_HASH}`;

/** On the iPhone/iPad shell the native glass bars are the only chrome; the web draws none (Android keeps its own). */
const iosNative = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";

export default function App() {
  const location = useLocation();
  const legacy = legacyRedirect(location.pathname, location.search, location.hash);
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const isMd = useMediaQuery(MD);
  const panelOpen = useUi((s) => s.panelOpen);
  const hasTrack = usePlayer((s) => s.queue.length > 0);
  const libraryFailed = useLibrary(s => s.status === "error");
  const labels = useT();
  const loadLibrary = useLibrary((s) => s.load);
  const loadSystem = useSystem((s) => s.load);
  const main = useRef<HTMLElement>(null);

  // The native miniplayer opens Now Playing; the web picks the right surface for the width:
  // the full sheet on phones, the docked panel (or drawer) on tablets and desktops.
  useEffect(() => {
    (window as { __musikeOpenNowPlaying?: () => void }).__musikeOpenNowPlaying = () => {
      if (!iosNative && window.matchMedia(MD).matches) useUi.getState().openPanel("playing");
      else window.location.hash = NOW_PLAYING_HASH;
    };
    return () => {
      delete (window as { __musikeOpenNowPlaying?: unknown }).__musikeOpenNowPlaying;
    };
  }, []);

  useShortcuts();

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  // Check yt-dlp shortly after start and say so once if something needs doing (not on Android: no yt-dlp there).
  useEffect(() => {
    if (!capabilities.engineSettings) return;
    const t = setTimeout(async () => {
      await loadSystem();
      const info = useSystem.getState().info;
      if (!info) return;
      const t = getT();
      if (!info.ytdlp.path) {
        toast(t.toasts.ytdlpMissing, "error", { label: t.common.install, run: openSettings });
        return;
      }
      const latest = info.ytdlp.latest[info.ytdlp.channel];
      if (info.ytdlp.updateAvailable && latest) {
        try {
          if (sessionStorage.getItem("musike:update-notice") === latest) return;
          sessionStorage.setItem("musike:update-notice", latest);
        } catch {
          /* private mode */
        }
        toast(t.toasts.ytdlpUpdate(latest), "info", { label: t.common.update, run: openSettings });
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [loadSystem]);

  // Where each history entry was scrolled to, so Back returns to the same spot (say, deep in a genre's artists).
  const scrollMemo = useRef(new Map<string, number>());
  const entryKey = useRef(location.key);
  useEffect(() => {
    const el = main.current;
    if (!el) return;
    const onScroll = () => {
      const memo = scrollMemo.current;
      memo.set(entryKey.current, el.scrollTop);
      if (memo.size > 100) memo.delete(memo.keys().next().value!);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  // New page, back to the top; Back and Forward return to where it was (the sheet hash is not a page change).
  // A layout effect, so the scroll the old page's removal causes is already filed under the new entry.
  useLayoutEffect(() => {
    entryKey.current = location.key;
    const saved = navigationType === "POP" ? scrollMemo.current.get(location.key) : undefined;
    main.current?.scrollTo({ top: 0 });
    // Pages that keep their data (genre, artist) render in full right away, so one frame is enough.
    if (!saved) return;
    const frame = requestAnimationFrame(() => main.current?.scrollTo({ top: saved }));
    return () => cancelAnimationFrame(frame);
  }, [location.pathname, location.search]);

  const tablet=iosNative && isMd;
  const [sidebar,setSidebar]=useState(()=>localStorage.getItem("zidon.sidebar")==="open");
  const sheetOpen = (iosNative || !isMd) && location.hash === SHEET_HASH;
  const closeSheet = () => {
    // Pop the history entry the sheet pushed, so Back and the close button behave the same.
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate({ hash: "" }, { replace: true });
  };

  return (
    <div className={cn("grain flex h-dvh flex-col bg-bg md:gap-2 md:p-2", iosNative && "zidon-shell", desktop && "md:pt-0")}>
      {desktop && <TitleBar />}
      {tablet && <header className="z-top">
        <button type="button" aria-label="Toggle sidebar" aria-expanded={sidebar} onClick={()=>{
          setSidebar(!sidebar);localStorage.setItem("zidon.sidebar",sidebar?"closed":"open");
        }}><SidebarSimpleIcon size={24}/></button>
        {sidebar ? <strong>Zidon</strong> : <nav aria-label={labels.nav.main}>
          {[[paths.home,labels.nav.home],[paths.new,labels.nav.new],[paths.library,labels.nav.library],[paths.search,labels.nav.search]].map(([to,label])=>
            <NavLink key={to} to={to} end={to==="/"}>{label}</NavLink>)}
        </nav>}
        <button type="button" aria-label={labels.nav.settings} onClick={()=>openSettings()}><GearSixIcon size={23}/></button>
      </header>}
      <div className="flex min-h-0 flex-1 md:gap-2">
        {(!iosNative || (tablet && sidebar)) && <Rail />}
        <main
          ref={main}
          className={cn(
            "scroll-area relative min-w-0 flex-1 overflow-y-auto md:rounded-[20px] md:bg-surface-1 md:ring-1 md:ring-line",
            hasTrack ? "pb-[calc(152px+env(safe-area-inset-bottom))]" : "pb-[calc(88px+env(safe-area-inset-bottom))]",
            "md:pb-0",
          )}
        >
          {libraryFailed && <div role="alert" className="safe-top mx-4 my-3 flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-4 py-3 text-sm">
            <span>{labels.library.loadError}</span>
            <button className="min-h-11 shrink-0 font-semibold text-accent-text" onClick={() => void loadLibrary()}>{labels.common.retry}</button>
          </div>}
          {legacy ? (
            <Navigate to={legacy} replace />
          ) : (
            <Routes>
              <Route path={paths.home} element={<Home />} />
              <Route path="/new" element={<New />} />
              <Route path={paths.search} element={<Search />} />
              <Route path={paths.searchList} element={<BatchSearch />} />
              <Route path="/search/genre/:id" element={<Genre />} />
              <Route path="/search/performer" element={<ArtistLookup />} />
              <Route path="/search/artist/:id" element={<Artist />} />
              <Route path="/search/album/:id" element={<Album />} />
              <Route path="/library/charts" element={<LiveCharts />} />
              <Route path={paths.library} element={<Library />} />
              <Route path={paths.favorites} element={<Collection kind="favorites" />} />
              <Route path={paths.history} element={<Collection kind="history" />} />
              <Route path="/playlist/:id" element={<Collection kind="playlist" />} />
              <Route path="*" element={<Home />} />
            </Routes>
          )}
        </main>
        {!iosNative && panelOpen && hasTrack && <SidePanel />}
      </div>

      {!iosNative &&
        (isMd ? (
          <PlayerBar />
        ) : (
          <>
            <MiniPlayer />
            <TabBar />
          </>
        ))}

      {!iosNative && <PanelDrawer />}
      <NowPlayingSheet open={sheetOpen} onClose={closeSheet} />
      <FloatingVideo />
      <Theater />
      <TrackMenu />
      <AddToPlaylistDialog />
      <ShortcutsDialog />
      <SettingsDialog />
      <Toasts />
    </div>
  );
}
