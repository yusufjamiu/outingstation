import { useEffect, useRef, useState, useCallback } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { collection, query, where, orderBy, limit, getDocs, getDoc, doc, startAfter } from 'firebase/firestore';
import { Volume2, VolumeX, Share2, Heart, MessageCircle, Eye, BadgeCheck, ArrowLeft, Play, Download } from 'lucide-react';
import { db } from '../firebase';
import SEO from '../components/SEO';

const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.outingstation';
const APP_STORE_URL = 'https://apps.apple.com/ng/app/outingstation/id6774141538';
const PAGE_SIZE = 12;

const TICK_COLOR = { blue: 'text-sky-400', green: 'text-emerald-400', gold: 'text-amber-400', official: 'text-yellow-400', grey: 'text-gray-300' };

function slugify(text) {
  return (text || 'moment')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'moment';
}

function formatCount(n) {
  const v = Number(n) || 0;
  if (v >= 1000000) return `${(v / 1000000).toFixed(1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}K`;
  return String(v);
}

// The downloaded copy carries the OutingStation name in the corner. The video on the page stays clean.
function stampedUrl(url, plain = false) {
  if (!url || !url.includes('res.cloudinary.com') || !url.includes('/upload/')) return null;
  // The name sits on a soft dark strip so it stays readable on white pictures.
  const strip = plain ? '' : ',b_rgb:00000073';
  const pad = plain ? '' : '%20';
  const stamp = 'c_limit,w_720/'
    + `l_text:Arial_30_bold:${pad}OutingStation${pad},co_white,o_90${strip}/fl_layer_apply,g_south_east,x_20,y_62/`
    + `l_text:Arial_20:${pad}outingstation.com${pad},co_white,o_85${strip}/fl_layer_apply,g_south_east,x_20,y_26/`;
  return url.replace('/upload/', `/upload/${stamp}`);
}

function appLink() {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/i.test(ua) ? APP_STORE_URL : PLAY_STORE_URL;
}

function MomentCard({ item, active, muted, onToggleMute }) {
  const videoRef = useRef(null);
  const [imgIndex, setImgIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [paused, setPaused] = useState(false);
  const isVideo = item.postType === 'video' && item.videoUrl;
  const images = Array.isArray(item.imageUrls) ? item.imageUrls : [];

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (active && !paused) {
      const p = v.play();
      if (p && p.catch) p.catch(() => {});
    } else {
      v.pause();
      if (!active) { v.currentTime = 0; setPaused(false); }
    }
  }, [active, paused]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted]);

  useEffect(() => {
    if (!active || isVideo || images.length < 2) return undefined;
    const t = setInterval(() => setImgIndex(i => (i + 1) % images.length), 4000);
    return () => clearInterval(t);
  }, [active, isVideo, images.length]);

  const share = async () => {
    const link = item.shareCode
      ? `https://www.outingstation.com/o/${slugify(item.caption || item.posterName)}-${item.shareCode}`
      : `https://www.outingstation.com/moments?post=${item.id}`;
    const text = `${item.posterName || 'Someone'} posted on OutingStation Moments`;
    try {
      if (navigator.share) {
        await navigator.share({ title: text, text, url: link });
        return;
      }
      await navigator.clipboard.writeText(link);
      alert('Link copied');
    } catch {
      /* cancelled */
    }
  };

  const [downloading, setDownloading] = useState(false);
  const downloadSource = isVideo ? item.videoUrl : images[imgIndex];
  const canDownload = item.allowDownload !== false && !!stampedUrl(downloadSource);

  const saveBlob = (blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `outingstation-moment.${isVideo ? 'mp4' : 'jpg'}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };

  // Plan B for photos: draw the name on the picture in the browser.
  const stampInBrowser = async (src) => {
    const res = await fetch(src);
    if (!res.ok) throw new Error('fetch');
    const bmp = await createImageBitmap(await res.blob());
    const scale = Math.min(1, 1080 / bmp.width);
    const w = Math.round(bmp.width * scale);
    const h = Math.round(bmp.height * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.drawImage(bmp, 0, 0, w, h);
    const big = Math.max(18, Math.round(w * 0.04));
    // soft dark band behind the name so it shows on white pictures
    const band = Math.round(big * 3.1);
    const grad = g.createLinearGradient(0, h - band, 0, h);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = grad;
    g.fillRect(0, h - band, w, band);
    g.textAlign = 'right';
    g.shadowColor = 'rgba(0,0,0,0.6)';
    g.shadowBlur = 6;
    g.fillStyle = 'rgba(255,255,255,0.88)';
    g.font = `bold ${big}px Arial, sans-serif`;
    g.fillText('OutingStation', w - 24, h - 24 - big * 0.9);
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.font = `${Math.round(big * 0.7)}px Arial, sans-serif`;
    g.fillText('outingstation.com', w - 24, h - 24);
    return await new Promise((resolve, reject) => c.toBlob(b => (b ? resolve(b) : reject(new Error('blob'))), 'image/jpeg', 0.92));
  };

  const download = async () => {
    const url = stampedUrl(downloadSource);
    if (!url || downloading) return;
    setDownloading(true);
    try {
      let blob = null;
      try {
        for (const candidate of [url, stampedUrl(downloadSource, true)]) {
          let res = null;
          // The first request for a video can take a moment while it is prepared.
          for (let i = 0; i < 8; i += 1) {
            res = await fetch(candidate);
            if (res.ok) break;
            if (res.status !== 423 && res.status !== 202) break;
            await new Promise(r => setTimeout(r, 4000));
          }
          if (res && res.ok) { blob = await res.blob(); break; }
        }
        if (!blob) throw new Error('not ready');
      } catch {
        if (!isVideo) {
          try { blob = await stampInBrowser(downloadSource); } catch { blob = null; }
        }
        if (!blob) {
          // Last resort: the original file, without the name on it.
          const res = await fetch(downloadSource);
          if (!res.ok) throw new Error('original');
          blob = await res.blob();
        }
      }
      saveBlob(blob);
    } catch {
      window.open(downloadSource, '_blank', 'noopener');
    }
    setDownloading(false);
  };

  const caption = item.caption || '';
  const isLong = caption.length > 90;
  const isGovPost = item.posterSubName === 'Government facility';
  const tickClass = isGovPost ? TICK_COLOR.green : (TICK_COLOR[item.posterVerificationTick] || '');
  const place = [item.locationTag, item.city].filter(Boolean).join(', ');
  const linkedEventId = item.linkType === 'event' && item.linkedId ? item.linkedId : null;

  return (
    <section className="relative h-[100dvh] w-full snap-start snap-always bg-black flex items-center justify-center overflow-hidden" data-moment-id={item.id}>
      {isVideo ? (
        <video
          ref={videoRef}
          src={item.videoUrl}
          poster={item.thumbnailUrl || undefined}
          className="h-full w-full object-contain"
          playsInline
          loop
          muted={muted}
          preload={active ? 'auto' : 'metadata'}
          onClick={() => setPaused(p => !p)}
        />
      ) : images.length > 0 ? (
        <img src={images[imgIndex]} alt={caption || 'Moment'} className="h-full w-full object-contain" loading="lazy" />
      ) : (
        <div className="text-gray-500 text-sm">This moment has no media</div>
      )}

      {isVideo && paused && (
        <button onClick={() => setPaused(false)} className="absolute inset-0 m-auto h-16 w-16 rounded-full bg-black/50 text-white flex items-center justify-center" aria-label="Play">
          <Play size={28} fill="white" />
        </button>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/80 to-transparent" />

      {isVideo && (
        <button onClick={onToggleMute} className="absolute top-16 right-4 h-10 w-10 rounded-full bg-black/45 text-white flex items-center justify-center" aria-label={muted ? 'Unmute' : 'Mute'}>
          {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
        </button>
      )}

      {!isVideo && images.length > 1 && (
        <div className="absolute top-16 inset-x-0 flex justify-center gap-1.5">
          {images.map((_, i) => (
            <span key={i} className={`h-1 rounded-full ${i === imgIndex ? 'w-6 bg-white' : 'w-3 bg-white/40'}`} />
          ))}
        </div>
      )}

      <div className="absolute right-3 bottom-28 flex flex-col items-center gap-5 text-white">
        {item.allowEngagement !== false && (<>
        <a href={appLink()} target="_blank" rel="noreferrer" className="flex flex-col items-center gap-1 text-[11px]" title="Like and comment in the app">
          <span className="h-11 w-11 rounded-full bg-white/15 flex items-center justify-center"><Heart size={20} /></span>
          {formatCount(item.likeCount)}
        </a>
        <a href={appLink()} target="_blank" rel="noreferrer" className="flex flex-col items-center gap-1 text-[11px]" title="Like and comment in the app">
          <span className="h-11 w-11 rounded-full bg-white/15 flex items-center justify-center"><MessageCircle size={20} /></span>
          {formatCount(item.commentCount)}
        </a>
        </>)}
        <span className="flex flex-col items-center gap-1 text-[11px]">
          <span className="h-11 w-11 rounded-full bg-white/15 flex items-center justify-center"><Eye size={20} /></span>
          {formatCount(item.viewCount)}
        </span>
        <button onClick={share} className="flex flex-col items-center gap-1 text-[11px]">
          <span className="h-11 w-11 rounded-full bg-white/15 flex items-center justify-center"><Share2 size={20} /></span>
          Share
        </button>
        {canDownload && (
          <button onClick={download} disabled={downloading} className="flex flex-col items-center gap-1 text-[11px] disabled:opacity-60">
            <span className="h-11 w-11 rounded-full bg-white/15 flex items-center justify-center">
              {downloading ? <span className="h-4 w-4 rounded-full border-2 border-white/40 border-t-white animate-spin" /> : <Download size={20} />}
            </span>
            {downloading ? 'Preparing' : 'Save'}
          </button>
        )}
      </div>

      <div className="absolute left-4 right-20 bottom-8 text-white">
        <div className="flex items-center gap-2.5 mb-2">
          {item.posterAvatarUrl ? (
            <img src={item.posterAvatarUrl} alt="" className="h-9 w-9 rounded-full object-cover border border-white/40" />
          ) : (
            <span className="h-9 w-9 rounded-full bg-white/20 flex items-center justify-center font-bold">{(item.posterName || '?').charAt(0)}</span>
          )}
          <div className="min-w-0">
            <p className="font-semibold text-sm leading-tight flex items-center gap-1 truncate">
              {item.posterName || 'OutingStation'}
              {tickClass && <BadgeCheck size={15} className={tickClass} />}
            </p>
            {((item.posterType === 'campus' || isGovPost) && item.posterSubName) ? (
              <p className="text-[11px] text-white/70 truncate">{item.posterSubName}</p>
            ) : place ? (
              <p className="text-[11px] text-white/70 truncate">{place}</p>
            ) : null}
          </div>
        </div>
        {caption && (
          <p
            className={`text-sm leading-snug ${expanded ? '' : 'line-clamp-2'} cursor-pointer`}
            onClick={() => isLong && setExpanded(e => !e)}
          >
            {caption}
          </p>
        )}
        {item.ctaUrl && (
          <a href={/^https?:/i.test(item.ctaUrl) ? item.ctaUrl : `https://${item.ctaUrl}`} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center rounded-full bg-cyan-400 px-4 py-2 text-xs font-bold text-gray-900">
            {item.ctaLabel || 'Learn more'}
          </a>
        )}
        {linkedEventId && (
          <Link to={`/event/${linkedEventId}`} className="mt-3 inline-flex items-center rounded-full bg-cyan-400 px-4 py-2 text-xs font-bold text-gray-900">
            View event
          </Link>
        )}
      </div>
    </section>
  );
}

export default function MomentsPage() {
  const { slug } = useParams();
  const [searchParams] = useSearchParams();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(true);
  const [activeId, setActiveId] = useState(null);
  const [muted, setMuted] = useState(true);
  const lastDocRef = useRef(null);
  const loadingMoreRef = useRef(false);
  const containerRef = useRef(null);

  const mapDoc = (d) => ({ id: d.id, ...d.data() });

  const loadPage = useCallback(async (first) => {
    if (loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    try {
      const parts = [collection(db, 'outings'), where('status', '==', 'active'), orderBy('createdAt', 'desc')];
      if (!first && lastDocRef.current) parts.push(startAfter(lastDocRef.current));
      parts.push(limit(PAGE_SIZE));
      const snap = await getDocs(query(...parts));
      if (snap.docs.length) lastDocRef.current = snap.docs[snap.docs.length - 1];
      if (snap.docs.length < PAGE_SIZE) setHasMore(false);
      const fresh = snap.docs.map(mapDoc);
      setItems(prev => {
        const seen = new Set(prev.map(p => p.id));
        return [...prev, ...fresh.filter(f => !seen.has(f.id))];
      });
    } catch (err) {
      console.error('Error loading Moments:', err);
      setHasMore(false);
    } finally {
      loadingMoreRef.current = false;
    }
  }, []);

  // First load. If the link points at one post, that post goes first.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      let pinned = null;
      try {
        const postParam = searchParams.get('post');
        if (postParam) {
          const s = await getDoc(doc(db, 'outings', postParam));
          if (s.exists() && s.data().status === 'active') pinned = mapDoc(s);
        } else if (slug) {
          const code = slug.split('-').pop();
          const s = await getDocs(query(collection(db, 'outings'), where('shareCode', '==', code), limit(1)));
          if (!s.empty && s.docs[0].data().status === 'active') pinned = mapDoc(s.docs[0]);
        }
      } catch (err) {
        console.error('Could not load the shared Moment:', err);
      }
      if (!pinned) {
        try {
          const o = await getDocs(query(collection(db, 'outings'), where('posterType', '==', 'official'), where('status', '==', 'active'), limit(10)));
          const list = o.docs.map(mapDoc).filter(x => x.pinned === true)
            .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)).slice(0, 3);
          if (list.length) pinned = list;
        } catch (err) {
          console.error('Could not load official Moments:', err);
        }
      }
      if (cancelled) return;
      if (pinned) setItems(Array.isArray(pinned) ? pinned : [pinned]);
      await loadPage(true);
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [slug, searchParams, loadPage]);

  // Which card is on screen decides which video plays.
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return undefined;
    const obs = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting && e.intersectionRatio >= 0.6) {
          const id = e.target.getAttribute('data-moment-id');
          setActiveId(id);
          const idx = items.findIndex(i => i.id === id);
          if (idx >= items.length - 3 && hasMore) loadPage(false);
        }
      });
    }, { root, threshold: [0.6] });
    root.querySelectorAll('[data-moment-id]').forEach(el => obs.observe(el));
    return () => obs.disconnect();
  }, [items, hasMore, loadPage]);

  useEffect(() => {
    if (!activeId && items.length) setActiveId(items[0].id);
  }, [items, activeId]);

  return (
    <div className="fixed inset-0 z-[60] bg-black text-white">
      <SEO
        title="Moments | OutingStation"
        description="Watch short videos and photos from events, places and campuses near you on OutingStation Moments."
      />
      <header className="absolute top-0 inset-x-0 z-20 flex items-center justify-between px-4 py-3 bg-gradient-to-b from-black/70 to-transparent">
        <Link to="/" className="flex items-center gap-2 text-sm font-semibold">
          <ArrowLeft size={18} /> OutingStation
        </Link>
        <span className="text-sm font-bold">Moments</span>
        <a href={appLink()} target="_blank" rel="noreferrer" className="rounded-full bg-cyan-400 px-3.5 py-1.5 text-xs font-bold text-gray-900">
          Get the app
        </a>
      </header>

      <div ref={containerRef} className="h-full w-full overflow-y-scroll snap-y snap-mandatory">
        {items.map(item => (
          <MomentCard
            key={item.id}
            item={item}
            active={item.id === activeId}
            muted={muted}
            onToggleMute={() => setMuted(m => !m)}
          />
        ))}

        {!loading && items.length === 0 && (
          <div className="h-[100dvh] flex flex-col items-center justify-center text-center px-8">
            <p className="text-lg font-semibold">No Moments yet</p>
            <p className="mt-2 text-sm text-white/60">Post the first one from the OutingStation app.</p>
          </div>
        )}

        {loading && (
          <div className="h-[100dvh] flex items-center justify-center">
            <div className="h-8 w-8 rounded-full border-2 border-white/30 border-t-white animate-spin" />
          </div>
        )}

        {!loading && !hasMore && items.length > 0 && (
          <section className="h-[100dvh] snap-start flex flex-col items-center justify-center text-center px-8">
            <p className="text-lg font-semibold">You're all caught up</p>
            <p className="mt-2 text-sm text-white/60">Post your own Moments and like and comment in the app.</p>
            <a href={appLink()} target="_blank" rel="noreferrer" className="mt-5 rounded-full bg-cyan-400 px-6 py-3 text-sm font-bold text-gray-900">Get the app</a>
          </section>
        )}
      </div>
    </div>
  );
}
