/**
 * Apple Music-style live charts for Home and New: Apple's public RSS charts, fetched through the
 * app's `musikeLive` bridge (the RSS host sends no CORS headers, so only native code can read it),
 * cached briefly in localStorage, with the baked Ghana fallback for when the network is unreachable.
 */
import { useEffect, useState } from "react";
import { api } from "./api";
import { usePlayer } from "../player/player";
import type { Track } from "./types";

export interface ChartItem {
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

const CACHE_KEY = "musike:charts:v3";
const TTL = 3 * 60 * 60 * 1000;
const TIMEOUT = 10000;
/** How often an open app re-checks: a fresh cache answers without any network. */
const RECHECK = 30 * 60 * 1000;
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

function fetchFeed(url: string): Promise<ChartItem[] | null> {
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
        const data = JSON.parse(json) as { feed?: { results?: ChartItem[] } };
        resolve(data.feed?.results ?? null);
      } catch {
        resolve(null);
      }
    });
    live.postMessage({ id, url });
  });
}

/** The baked Ghana chart: what Home showed before the live feed existed. */
async function ghanaFallback(): Promise<ChartItem[] | null> {
  try {
    const res = await fetch("chart-fallback.json");
    if (!res.ok) return null;
    const data = (await res.json()) as { results?: ChartItem[] };
    return data.results ?? null;
  } catch {
    return null;
  }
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
    fetchFeed(FEEDS[key]).then((r) => r ?? fetchFeed(FEEDS[key]));
  const [topSongs, ghanaSongs, nigeriaSongs, topAlbums, ghanaAlbums, nigeriaAlbums] = await Promise.all([
    once("topSongs"),
    once("ghanaSongs").then((r) => r ?? ghanaFallback()),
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

/** Resolves a chart entry to a real, playable track through the app's own search. */
export async function playChartSong(item: ChartItem): Promise<boolean> {
  try {
    const found = await api.search(`${item.name} ${item.artistName}`.trim(), "song");
    if (found.length > 0) {
      usePlayer.getState().playList(found, 0);
      return true;
    }
  } catch {
    /* the caller falls back to the search page */
  }
  return false;
}

export type ChartsState = { status: "loading" } | { status: "ok"; data: Charts | null };

/**
 * The charts as the pages read them: loaded once, then re-checked whenever the app comes back and
 * every half hour while it is open, so a release that charts after this build shows up without an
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
