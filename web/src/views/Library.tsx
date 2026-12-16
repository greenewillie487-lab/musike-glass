import {byOrder,usePersonal,refreshArtists} from "../stores/personal";
import {AlbumRow} from "../components/AlbumTiles";
import {artistPath} from "../components/ArtistLinks";
import {useEffect} from "react";
import {
  CaretRightIcon,
  DatabaseIcon,
  DownloadSimpleIcon,
  GearSixIcon,
  HeartIcon,
  ListBulletsIcon,
  MicrophoneIcon,
  MusicNotesIcon,
  PlayIcon,
  PlusIcon,
  StackIcon,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Artwork } from "../components/Artwork";
import { ChartCard } from "../components/ChartCard";
import { Cover, type CoverKind } from "../components/Cover";
import { NamePlaylistDialog } from "../components/Dialogs";
import { IconButton } from "../components/IconButton";
import { LibraryGroups, type LibraryGroupRow } from "../components/LibraryGroups";
import { TrackList } from "../components/TrackList";
import { useT } from "../i18n";
import { paths } from "../lib/routes";
import type { Track } from "../lib/types";
import { usePlayer } from "../player/player";
import { useLibrary } from "../stores/library";
import { needsAttention, useSystem } from "../stores/system";
import { useUi } from "../stores/ui";

interface LibraryArtist {
  name: string;
  art: string;
  thumb: string;
}

interface LibraryAlbum {
  id?:string;
  name: string;
  artist: string;
  art: string;
  thumb: string;
}

/** Every distinct track the library actually knows about, in favorites → playlists → history order. */
function collectTracks(groups: Track[][]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const group of groups) {
    for (const track of group) {
      if (!track?.id || seen.has(track.id)) continue;
      seen.add(track.id);
      out.push(track);
    }
  }
  return out;
}

function collectArtists(tracks: Track[]): LibraryArtist[] {
  const byName = new Map<string, LibraryArtist>();
  for (const track of tracks) {
    const name = track.artist?.trim();
    if (!name || byName.has(name.toLowerCase())) continue;
    byName.set(name.toLowerCase(), { name, art: track.art, thumb: track.thumb });
  }
  return [...byName.values()];
}

function collectAlbums(tracks: Track[]): LibraryAlbum[] {
  const byAlbum = new Map<string, LibraryAlbum>();
  for (const track of tracks) {
    const name = track.album?.trim();
    if (!name || byAlbum.has(name.toLowerCase())) continue;
    byAlbum.set(name.toLowerCase(), { name, artist: track.artist, art: track.art, thumb: track.thumb });
  }
  return [...byAlbum.values()];
}

const searchTo = (query: string, type?: "albums") => `${paths.search}?q=${encodeURIComponent(query)}${type ? `&type=${type}` : ""}`;

function Header() {
  const t = useT();
  const [creating, setCreating] = useState(false);
  const setSettingsOpen = useUi((s) => s.setSettingsOpen);
  const attention = useSystem((s) => needsAttention(s.info));
  const createPlaylist = useLibrary((s) => s.createPlaylist);
  const navigate = useNavigate();

  return (
    <>
      <header className="safe-top sticky top-0 z-10 flex items-center justify-between gap-3 bg-bg/85 px-4 pt-3 pb-3 backdrop-blur-xl md:bg-surface-1/85 md:px-6 md:pt-6">
        <h1 className="text-[34px] leading-none font-bold tracking-tight md:text-[40px]">{t.nav.library}</h1>
        <div className="flex items-center gap-1.5">
          <IconButton label={t.library.backup} onClick={() => setSettingsOpen(true)}>
            <DatabaseIcon size={20} />
          </IconButton>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="flex h-10 items-center gap-1.5 rounded-full bg-accent pr-4 pl-3 text-sm font-semibold text-accent-ink transition-transform active:scale-[0.97]"
          >
            <PlusIcon size={18} weight="bold" /> <span className="hidden sm:inline">{t.nav.newPlaylist}</span>
            <span className="sm:hidden">{t.library.newShort}</span>
          </button>
          <IconButton
            label={attention ? t.nav.settingsAttention : t.nav.settings}
            onClick={() => setSettingsOpen(true)}
            className="-mr-2 md:hidden"
          >
            <GearSixIcon size={22} />
            {attention && <span className="absolute top-2 right-2 size-2 rounded-full bg-accent ring-2 ring-bg" />}
          </IconButton>
        </div>
      </header>
      <NamePlaylistDialog
        open={creating}
        title={t.nav.newPlaylist}
        action={t.library.create}
        onClose={() => setCreating(false)}
        onSubmit={async (name) => {
          const playlist = await createPlaylist(name);
          setCreating(false);
          if (playlist) navigate(paths.playlist(playlist.id));
        }}
      />
    </>
  );
}

function SectionTitle({ title }: { title: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-4 md:px-6">
      <h2 className="text-[22px] leading-tight font-bold tracking-tight">{title}</h2>
    </div>
  );
}

function PlaylistTile({ to, name, kind, tracks }: { to: string; name: string; kind: CoverKind; tracks: Track[] }) {
  return (
    <Link to={to} className="group block min-w-0">
      <Cover
        kind={kind}
        tracks={tracks}
        iconSize={24}
        className="aspect-square w-full rounded-[14px] shadow-[0_8px_24px_rgb(0_0_0/0.18)] transition-transform duration-200 ease-out-expo group-hover:scale-[1.03]"
      />
      <span className="mt-1.5 block truncate text-center text-xs font-medium text-fg-2">{name}</span>
    </Link>
  );
}

function ArtistTile({ artist, className = "" }: { artist: LibraryArtist; className?: string }) {
  return (
    <Link to={artistPath(artist.name)} className={`group block min-w-0 ${className}`}>
      <Artwork
        src={artist.art}
        fallback={artist.thumb}
        className="aspect-square w-full rounded-full shadow-[0_8px_24px_rgb(0_0_0/0.18)] transition-transform duration-200 ease-out-expo group-hover:scale-[1.03]"
      />
      <span className="mt-1.5 block truncate text-center text-xs font-medium text-fg-2">{artist.name}</span>
    </Link>
  );
}

export default function Library() {
  const t = useT();
  const lib = useLibrary();
  // A partial or failed API response must never crash the page.
  const favorites = lib.favorites ?? [];
  const playlists = lib.playlists ?? [];
  const history = lib.history ?? [];
  const playList = usePlayer((s) => s.playList);

  const personal=usePersonal();
  const [showAll,setShowAll]=useState(false);
  const [refreshing,setRefreshing]=useState(false);
  useEffect(()=>{void refreshArtists()},[]);
  const tracks = useMemo(()=>byOrder(collectTracks([personal.songs,...personal.albums.map(a=>a.tracks),favorites,...playlists.map(p=>p.tracks),personal.downloads]),personal.added),[personal, favorites,playlists]);
  const artists = useMemo(() => collectArtists(tracks), [tracks]);
  const albums = useMemo<LibraryAlbum[]>(() => [
    ...personal.albums.map(a=>({...a,name:a.title})),
    ...collectAlbums(tracks).filter(a=>!personal.albums.some(b=>a.name===b.title&&a.artist===b.artist))
  ], [tracks,personal.albums]);
  const recentlyAdded=tracks.slice(0,12);
  const ranked=personal.plays.slice(0,100).map(p=>p.track);
  const releases=Array.from(new Map(personal.following.flatMap(a=>a.releases).map(r=>[r.id,r])).values())
    .sort((a,b)=>(parseInt(b.year)||0)-(parseInt(a.year)||0));

  const pinned = personal.pins.map(key=>{
    const [kind,id]=key.split(":");
    const p=playlists.find(p=>p.id===id);
    const a=personal.albums.find(a=>a.id===id);
    const f=personal.following.find(f=>f.id===id);
    if(kind==="playlist" && p)return <PlaylistTile key={key} to={paths.playlist(p.id)} name={p.name} kind="playlist" tracks={p.tracks}/>;
    if(kind==="album" && a)return <Link key={key} to={paths.album(id)}><Artwork src={a.art} fallback={a.thumb} className="aspect-square w-full rounded-xl"/><span className="block truncate text-xs">{a.title}</span></Link>;
    if(kind==="artist" && f)return <Link key={key} to={paths.artist(id)}><Artwork src={f.banner} className="aspect-square w-full rounded-full"/><span className="block truncate text-center text-xs">{f.name}</span></Link>;
    return null;
  }).filter(Boolean);

  const rows: LibraryGroupRow[] = [
    { id: "playlists", label: t.library.sectionPlaylists, icon: <ListBulletsIcon size={20} />, href: "#library-playlists" },
    { id: "artists", label: t.library.sectionArtists, icon: <MicrophoneIcon size={20} />, href: "#library-artists" },
    { id: "albums", label: t.library.sectionAlbums, icon: <StackIcon size={20} />, href: "#library-albums" },
    { id: "songs", label: t.library.sectionSongs, icon: <MusicNotesIcon size={20} />, href: "#library-songs" },
    { id: "downloaded", label: t.library.sectionDownloaded, icon: <DownloadSimpleIcon size={20} />, href: "#library-downloaded" },
  ];

  const tileClass = "grid grid-cols-3 gap-x-3 gap-y-4 px-4 md:grid-cols-6 lg:grid-cols-9 md:px-6";

  return (
    <div className="pt-[env(safe-area-inset-top)] pb-8">
      <Header />
      {tracks.length > 0 && (
        <section className="pt-7" aria-label="Smart playlists">
          <SectionTitle title="Smart playlists" />
          <div className="zidon-mixes">
            {[
              { title: "Back in rotation", songs: favorites.filter(song => !history.slice(0, 20).some(item => item.id === song.id)) },
              { title: "On the short side", songs: tracks.filter(song => song.duration > 0 && song.duration < 180) },
              { title: "Long plays", songs: tracks.filter(song => song.duration >= 300) },
              { title: "Recent favorites", songs: history.filter(song => favorites.some(item => item.id === song.id)) },
              { title: "Library shuffle", songs: tracks },
            ].filter(mix => mix.songs.length).map(({title, songs}) => (
              <button key={title} type="button" onClick={() => {
                const list = songs.slice();
                if (title === "Library shuffle") for (let i=list.length-1;i>0;i--) {
                  const j=Math.floor(Math.random()*(i+1)); [list[i], list[j]]=[list[j],list[i]];
                }
                playList(list, 0);
              }}>
                <img alt="" loading="lazy" src={songs[0].thumb} />
                <span><strong>{title}</strong><small>{songs.length} {songs.length === 1 ? "song" : "songs"}</small></span>
                <span aria-hidden="true">▶</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {pinned.length > 0 && <section className="pt-5"><SectionTitle title="Pinned"/><div className={tileClass+" pt-3"}>{pinned}</div></section>}

      <LibraryGroups rows={rows} />
      {personal.following.length>0 && <section className="pt-6">
        <div className="flex items-center justify-between"><SectionTitle title="Following"/>
          <button type="button" className="mr-4 p-2 text-sm font-semibold text-accent-text" disabled={refreshing}
            onClick={()=>{setRefreshing(true);void refreshArtists(true).finally(()=>setRefreshing(false))}}>{refreshing?"Checking...":"Refresh"}</button></div>
        <div className="no-scrollbar flex gap-4 overflow-x-auto px-4 py-3">
          {personal.following.map(a=><Link key={a.id} to={paths.artist(a.id)} state={{name:a.name}} className="w-24 shrink-0 text-center">
            <Artwork src={a.banner} className="size-24 rounded-full"/><span className="mt-2 block truncate text-sm">{a.name}</span></Link>)}
        </div>
        {!!releases.length && <AlbumRow title="Latest from artists you follow" albums={releases}/>}
      </section>}
      {personal.songs.length>0 && <details className="mx-4 mt-5">
        <summary className="cursor-pointer py-2 text-lg font-semibold">Saved Songs ({personal.songs.length})</summary>
        <TrackList tracks={personal.songs} header={false}/>
      </details>}

      {recentlyAdded.length > 0 && (
        <section className="pt-7">
          <SectionTitle title={t.library.recentlyAdded} />
          <ul className="no-scrollbar mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 md:scroll-px-6 md:px-6">
            {recentlyAdded.map((track, i) => (
              <li key={track.id} className="w-[42vw] max-w-[220px] shrink-0 snap-start">
                <button type="button" onClick={() => playList(recentlyAdded, i)} className="group block w-full text-left">
                  <span className="relative block overflow-hidden rounded-[14px]">
                    <Artwork src={track.art} fallback={track.thumb} className="aspect-square w-full" />
                    <span className="absolute right-2 bottom-2 grid size-9 translate-y-1 place-items-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-[opacity,transform] duration-200 ease-out-expo group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100">
                      <PlayIcon size={16} weight="fill" />
                    </span>
                  </span>
                  <span className="mt-2 block truncate text-sm font-semibold">{track.title}</span>
                  <span className="block truncate text-xs text-fg-2">{track.artist}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ChartCard
        tracks={ranked}
        title={t.library.top100}
        subtitle="Most played on this device"
        onPlay={(_track, position) => playList(ranked, position)}
      />

      <section id="library-playlists" className="scroll-mt-28 pt-8">
        <SectionTitle title={t.library.sectionPlaylists} />
        <ul className={`${tileClass} mt-3`}>
          <li>
            <PlaylistTile to={paths.favorites} name={t.nav.favorites} kind="favorites" tracks={favorites} />
          </li>
          <li>
            <PlaylistTile to={paths.history} name={t.nav.recentlyPlayed} kind="history" tracks={history} />
          </li>
          {playlists.map((p) => (
            <li key={p.id}>
              <PlaylistTile to={paths.playlist(p.id)} name={p.name} kind="playlist" tracks={p.tracks} />
            </li>
          ))}
        </ul>
        {playlists.length === 0 && <p className="px-4 pt-4 text-sm text-fg-2 md:px-6">{t.library.noPlaylists}</p>}
      </section>

      {artists.length > 0 && (
        <section id="library-artists" className="scroll-mt-28 pt-8">
          <SectionTitle title={t.library.sectionArtists} />
          <ul className="no-scrollbar mt-4 flex snap-x gap-4 overflow-x-auto px-4 pb-1 md:scroll-px-6 md:px-6">
            {artists.map((artist) => (
              <li key={artist.name} className="w-24 shrink-0 snap-start">
                <ArtistTile artist={artist} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {albums.length > 0 && (
        <section id="library-albums" className="scroll-mt-28 pt-8">
          <SectionTitle title={t.library.sectionAlbums} />
          <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-5 px-4 sm:grid-cols-3 md:px-6 lg:grid-cols-5 2xl:grid-cols-7">
            {albums.map((album) => (
              <li key={album.id??album.name+album.artist}>
                <Link to={album.id?paths.album(album.id):searchTo(`${album.name} ${album.artist}`.trim(), "albums")} className="group block min-w-0">
                  <Artwork
                    src={album.art}
                    fallback={album.thumb}
                    className="aspect-square w-full rounded-[14px] transition-transform duration-300 ease-out-expo group-hover:scale-[1.03]"
                  />
                  <span className="mt-2 block truncate text-sm font-semibold">{album.name}</span>
                  <span className="block truncate text-xs text-fg-2">{album.artist}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tracks.length > 0 && (
        <section id="library-songs" className="scroll-mt-28 pt-8">
          <SectionTitle title={t.library.sectionSongs} />
          <div className="mt-2 px-2 md:px-3">
            <TrackList tracks={showAll?tracks:tracks.slice(0, 12)} context={tracks} header={false} />
          </div>
          {tracks.length > 12 && (
            <button type="button" onClick={()=>setShowAll(!showAll)} className="ml-6 mt-2 inline-flex items-center gap-0.5 text-sm font-medium text-fg-2 hover:text-fg">
              {showAll?"Show less":t.home.seeAll} <CaretRightIcon size={14} weight="bold" />
            </button>
          )}
        </section>
      )}

      <section id="library-downloaded" className="scroll-mt-28 pt-8">
        <SectionTitle title={t.library.sectionDownloaded} />
        {personal.downloads.length ? <div className="mt-2 px-2"><TrackList tracks={personal.downloads} header={false}/></div> :
          <p className="px-4 pt-3 text-sm text-fg-2">Choose Download from a song menu to listen offline.</p>}
      </section>

      {!tracks.length && !personal.following.length && playlists.length === 0 && history.length === 0 && (
        <div className="mx-4 mt-6 flex items-center gap-3 rounded-[16px] bg-surface-2 p-4 ring-1 ring-line md:mx-6">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text">
            <HeartIcon size={20} />
          </span>
          <div className="min-w-0">
            <p className="text-[15px] font-semibold">{t.library.emptyTitle}</p>
            <p className="text-sm text-fg-2">{t.library.emptyBody}</p>
          </div>
          <Link to={paths.search} className="ml-auto shrink-0 rounded-full bg-surface-3 px-4 py-2 text-sm font-medium hover:bg-surface-4">
            {t.common.searchMusic}
          </Link>
        </div>
      )}
    </div>
  );
}
