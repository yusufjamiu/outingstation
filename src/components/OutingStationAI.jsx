// src/components/OutingStationAI.jsx
import { useState, useRef, useEffect, useCallback } from 'react';
import {
  Compass, X, Send, RefreshCw, RotateCcw, ChevronDown,
  Siren, Store, PartyPopper, Ticket, Heart,
  MapPin, Phone, MessageCircle, CalendarCheck2,
} from 'lucide-react';
import { db, auth } from '../firebase';
import {
  collection, getDocs, doc, getDoc, updateDoc,
  query, where, orderBy, limit
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';

const API_URL              = '/api/ai-recommend';
const BASE_URL             = 'https://www.outingstation.com';
const FREE_PROMPTS_PER_DAY = 3;
const CREDIT_COST          = 50;

const NUDGE_MESSAGES = [
  "Hey 👋 I'm Outing AI",
  "Not sure where to go today?",
  "Ask me about events near you 🎉",
  "I can find your tickets too 🎟️",
  "Need a hall or venue? Ask me 🏛️",
  "Emergency? I can help fast 🚨",
  "Chill spot? Date night? I got you 😌",
];

// ✅ CHANGED, now matches the app's icon+color starter cards, including
// the Emergency option, instead of the old plain pill buttons.
const STARTERS = [
  { icon: Siren,          color: '#DC2626', label: 'I need emergency help' },
  { icon: Store,          color: '#D060C0', label: 'Where can I buy something?' },
  { icon: PartyPopper,    color: '#E0794F', label: 'Events in my city this weekend' },
  { icon: Ticket,         color: '#4FD8A8', label: 'Show my tickets' },
  { icon: CalendarCheck2, color: '#F59E0B', label: 'Book a stay, ride, or experience' },
  { icon: Heart,          color: '#C98BE0', label: 'Chill spot for a date' },
];

// ✅ CHANGED, added 'Resort'. Resorts registered as businesses (via
// OSB, not admin-added place-events) were previously invisible to the
// AI entirely, this list controls which businessTypes get pulled in
// as "services" at all, and Resort was missing from it.
const SERVICE_TYPES = [
  'Event Hall', 'DJ', 'MC', 'Caterer', 'Decorator', 'Photographer',
  'Musician', 'Rentals', 'Security', 'Restaurant', 'Resort',
];

// ✅ CHANGED, added 'Arts & Crafts' and 'Books & Stationery', which
// exist as real Marketplace categories in the app but were never added
// here, so vendors under them were invisible to the AI even though they
// show up fine in the Marketplace tab.
const MARKETPLACE_TYPES = [
  'Tailor', 'Cobbler', 'Footwear Seller', 'Bag & Accessories', 'Caftan Seller',
  'Traditional Caps', 'Premium Watches', 'Jewelry', 'Perfume Seller', 'Baker',
  'Food Stuffs Seller', 'Livestock Seller', 'Beverages Seller', 'Laundry Service',
  'Gift Vendor', 'Souvenirs & Branding', 'Mechanic', 'Furniture Carpenter',
  'Arts & Crafts', 'Books & Stationery',
];

function eventUrl(r) {
  if (r.slug) return `${BASE_URL}/e/${r.slug}`;
  return `${BASE_URL}/event/${r.id}`;
}

function hoursUntilReset(resetAt) {
  if (!resetAt) return 24;
  const resetTime = new Date(resetAt).getTime() + 24 * 60 * 60 * 1000;
  const diff = resetTime - Date.now();
  return Math.max(1, Math.ceil(diff / (60 * 60 * 1000)));
}

// ✅ NEW, matches the app's _timeGreeting()
function timeGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

// ── Preloaded catalog cache ───────────────────────────────────────────────
// ✅ NEW, mirrors _OutingAICatalogCache in the Flutter app. Kicks off all
// catalog fetches (events, vendors, services, marketplace, essential
// services, rides, shortlets, experiences, universities) once, cached at
// module scope so re-opening the widget doesn't refetch. User-specific
// data (name, city, credits, prompts, tickets) is NOT cached here, that
// still loads fresh on every open in loadData(), same as before.
const catalogCache = {
  loaded: false,
  promise: null,
  cachedForCity: null,
  events: [], vendors: [], services: [], marketplace: [],
  essentialServices: [], rides: [], uniNames: [], standEvents: [],
  shortlets: [], experiences: [], // ✅ NEW
};

function preloadCatalog(userCity) {
  if (catalogCache.promise && catalogCache.cachedForCity === userCity) return catalogCache.promise;
  catalogCache.cachedForCity = userCity;
  catalogCache.loaded = false;
  catalogCache.promise = fetchAllCatalog(userCity);
  return catalogCache.promise;
}

async function fetchAllCatalog(userCity) {
  const cityLower = (userCity || '').toLowerCase().split(',')[0].trim();

  // Events + stand events
  try {
    const evSnap = await getDocs(collection(db, 'events'));
    const now = Date.now();
    const allDocs = evSnap.docs.map(d => ({ id: d.id, ...d.data() }));

    catalogCache.events = allDocs
      .filter(e => e.status === 'published')
      // ✅ NEW, private events (unlisted/invite-only/code-gated) were
      // never excluded from the AI's catalog at all. That means the AI
      // could recommend a private wedding or invite-only gathering to
      // literally any stranger who asked it a relevant question,
      // arguably the most severe version of this gap, since it's an
      // active recommendation rather than a passive listing someone
      // might stumble across browsing. `|| 'public'` keeps every event
      // that predates this feature (no visibility field) showing
      // exactly as it always did.
      .filter(e => (e.visibility || 'public') === 'public')
      .filter(e => {
        const isPlace = e.subCategory === 'places', isCampus = e.eventType === 'campus';
        if (isPlace || isCampus) return true;
        return cityLower && (e.location || '').toLowerCase().includes(cityLower);
      })
      .filter(e => {
        if (e.subCategory === 'places' || !e.date) return true;
        const ms = e.date?.seconds ? e.date.seconds * 1000 : new Date(e.date).getTime();
        return ms >= now;
      })
      .map(e => {
        const amount = e.ticketPrice || e.price || 0;
        const hasTiers = Array.isArray(e.ticketTiers) && e.ticketTiers.length > 0;
        let price = 'free', priceLabel = 'Free';
        if (e.isFree) { price = 'free'; priceLabel = 'Free'; }
        else if (hasTiers) {
          const min = Math.min(...e.ticketTiers.map(t => t.price || 0));
          if (min === 0) { price = 'free'; priceLabel = 'Free'; }
          else if (min <= 10000) { price = 'low'; priceLabel = `from ₦${min.toLocaleString()}`; }
          else if (min <= 50000) { price = 'medium'; priceLabel = `from ₦${min.toLocaleString()}`; }
          else { price = 'premium'; priceLabel = `from ₦${min.toLocaleString()}`; }
        } else if (amount > 0) {
          price = amount <= 10000 ? 'low' : amount <= 50000 ? 'medium' : 'premium';
          priceLabel = `₦${Number(amount).toLocaleString()}`;
        } else if (e.ticketingEnabled || e.hasOutingStationTicketing || (e.externalTicketLink || '').trim()) {
          price = 'low'; priceLabel = 'Ticketed';
        }

        // ✅ NEW, makes the "Free" label distinguish walk-in-free from
        // registration-required-free right in the card, ahead of what the
        // AI says in its reply. Doesn't change price/priceNaira/budget
        // logic at all, purely a display tweak layered on top.
        if (e.ticketingOption === 'free_registration') {
          priceLabel = 'Free · Registration Required';
        }

        return {
          id: e.id, slug: e.slug || '', title: e.title || 'Untitled',
          desc: (e.description || '').substring(0, 100),
          kind: e.subCategory === 'places' ? 'place' : 'event',
          city: e.location || '', area: (e.location || '').split(',')[0].trim(),
          price, priceLabel, priceNaira: amount,
          category: e.category || '', campus: e.eventType === 'campus' ? 'yes' : 'no',
          university: e.university || '',
          imageUrl: e.imageUrl || (Array.isArray(e.images) && e.images[0]) || '',
          mapLocation: e.mapLocation || '',
          // ✅ NEW, passed through so /api/ai-recommend can tell a walk-in
          // free event apart from a free event that requires registration
          // (and knows when a registration event is sold out).
          ticketingOption: e.ticketingOption || 'none',
          ticketsAvailable: typeof e.ticketsAvailable === 'number' ? e.ticketsAvailable : null,
          ticketsSold: typeof e.ticketsSold === 'number' ? e.ticketsSold : 0,
        };
      });

    catalogCache.standEvents = allDocs
      .filter(e => e.status === 'published' && (e.visibility || 'public') === 'public' && e.vendorStandsEnabled && Array.isArray(e.vendorStands))
      .map(e => {
        const openStands = (e.vendorStands || []).filter(s => (s.filled || 0) < s.quantityAvailable);
        if (openStands.length === 0) return null;
        const prices = openStands.map(s => s.price || 0);
        return {
          id: e.id, slug: e.slug || '', title: e.title || 'Untitled', kind: 'stand_event',
          city: e.location || '', area: (e.location || '').split(',')[0].trim(),
          standsAvailable: openStands.length,
          standPriceRange: prices.length ? `₦${Math.min(...prices).toLocaleString()}–₦${Math.max(...prices).toLocaleString()}` : '',
          priceLabel: `${openStands.length} stand${openStands.length !== 1 ? 's' : ''} open`,
          priceNaira: prices.length ? Math.min(...prices) : 0,
          imageUrl: e.imageUrl || (Array.isArray(e.images) && e.images[0]) || '',
        };
      }).filter(Boolean);
  } catch (e) { console.error('AI events preload error:', e); }

  // Vendors
  try {
    const vSnap = await getDocs(collection(db, 'vendors'));
    catalogCache.vendors = vSnap.docs.map(d => {
      const data = d.data();
      return { id: d.id, title: data.shopName || data.name || 'Vendor', desc: data.description || '',
        kind: 'vendor', category: data.category || '', university: data.university || '',
        whatsapp: (data.whatsappNumber || '').replace(/[^0-9]/g, ''),
        area: data.university || '', priceLabel: 'Vendor', imageUrl: data.imageUrl || '' };
    });
  } catch (e) { console.error('AI vendors preload error:', e); }

  // Services (Event Hall, DJ, MC, Caterer, Decorator, Photographer, Musician, etc.)
  try {
    const bizSnap = await getDocs(query(collection(db, 'businesses'), where('status', '==', 'approved')));
    const allBiz = bizSnap.docs.map(d => ({ id: d.id, ...d.data() })).filter(b => b.status === 'approved');

    catalogCache.services = allBiz
      .filter(b => b.businessCategory === 'Service Provider' || SERVICE_TYPES.includes(b.businessType))
      .map(b => {
        const packages = (b.pricingTiers?.length ? b.pricingTiers : (b.hourlyPackages || []).map(p => ({ price: p.price })));
        const minPrice = packages.length ? Math.min(...packages.map(p => p.price || 0)) : 0;
        return {
          id: b.id, title: b.businessName || 'Business', kind: 'service',
          category: b.customTypeName || b.businessType || 'Service', desc: b.description || '',
          city: b.city || '', area: b.city || '',
          priceLabel: minPrice > 0 ? `from ₦${minPrice.toLocaleString()}` : 'Contact for pricing',
          priceNaira: minPrice,
          whatsapp: (b.whatsappNumber || '').replace(/[^0-9]/g, ''),
          imageUrl: b.logoUrl || (packages[0]?.image) || '',
        };
      });

    // ✅ Marketplace category (Tailor, Cobbler, Baker, Arts & Crafts, etc.)
    catalogCache.marketplace = allBiz
      .filter(b => MARKETPLACE_TYPES.includes(b.businessType))
      .map(b => {
        const tiers = Array.isArray(b.pricingTiers) ? b.pricingTiers : [];
        const minPrice = tiers.length ? Math.min(...tiers.map(t => t.price || 0)) : 0;
        return {
          id: b.id, title: b.businessName || 'Business', kind: 'marketplace',
          category: b.businessType || '', desc: b.description || '',
          city: b.city || '', area: b.area || b.city || '',
          priceLabel: minPrice > 0 ? `from ₦${minPrice.toLocaleString()}` : 'Contact for pricing',
          priceNaira: minPrice,
          whatsapp: (b.whatsappNumber || '').replace(/[^0-9]/g, ''),
          imageUrl: b.logoUrl || '',
        };
      });

    // ✅ NEW, Rides category (Ride Provider), flattened per pricing tier
    const rideDocs = allBiz.filter(b => b.businessType === 'Ride Provider');
    const flattenedRides = [];
    rideDocs.forEach(b => {
      const tiers = Array.isArray(b.pricingTiers) ? b.pricingTiers : [];
      const businessName = b.businessName || 'Ride Provider';
      const whatsapp = (b.whatsappNumber || '').replace(/[^0-9]/g, '');
      const logoUrl = b.logoUrl || '';
      if (tiers.length === 0) {
        flattenedRides.push({
          id: b.id, title: businessName, kind: 'ride', city: b.city || '', area: b.area || b.city || '',
          priceLabel: 'Contact for pricing', whatsapp, imageUrl: logoUrl,
        });
      } else {
        tiers.forEach((tier, i) => {
          flattenedRides.push({
            id: `${b.id}#${i}`, title: `${tier.name || tier.tierName || 'Vehicle'}, ${businessName}`,
            kind: 'ride', city: b.city || '', area: b.area || b.city || '',
            priceLabel: tier.price ? `₦${Number(tier.price).toLocaleString()}/day` : 'Contact for pricing',
            whatsapp, imageUrl: tier.imageUrl || logoUrl,
          });
        });
      }
    });
    catalogCache.rides = flattenedRides;
  } catch (e) { console.error('AI services/marketplace/rides preload error:', e); }

  // ✅ NEW, Essential services (emergency lines)
  try {
    const esSnap = await getDocs(collection(db, 'essential_services'));
    catalogCache.essentialServices = esSnap.docs.map(d => {
      const data = d.data();
      const phones = Array.isArray(data.phones) && data.phones.length
        ? data.phones.map(p => String(p))
        : (data.phone ? [String(data.phone)] : []);
      return {
        id: d.id, title: data.name || 'Essential Service', kind: 'essentialService',
        group: data.group || '', category: data.category || '',
        city: data.city || '', phones, address: data.address || '',
      };
    });
  } catch (e) { console.error('AI essential services preload error:', e); }

  // ✅ NEW, Shortlets (top-level `shortlets` collection). Was completely
  // absent from the AI's catalog before this change.
  try {
    const shortletSnap = await getDocs(collection(db, 'shortlets'));
    catalogCache.shortlets = shortletSnap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(s => s.available === true)
      .map(s => {
        const images = Array.isArray(s.images) ? s.images : [];
        const priceType = s.priceType || 'night';
        const suffix = priceType === 'hour' ? '/hour' : priceType === 'day' ? '/day' : '/night';
        const price = s.price || 0;
        const statsBits = [
          s.bedrooms != null ? `${s.bedrooms} bed${s.bedrooms === 1 ? '' : 's'}` : null,
          s.bathrooms != null ? `${s.bathrooms} bath${s.bathrooms === 1 ? '' : 's'}` : null,
          s.maxGuests != null ? `up to ${s.maxGuests} guests` : null,
        ].filter(Boolean).join(' · ');
        return {
          id: d.id, title: s.title || 'Shortlet', kind: 'shortlet',
          desc: [statsBits, s.description || ''].filter(Boolean).join(', '),
          city: s.city || '', area: s.area || '',
          priceLabel: `₦${Number(price).toLocaleString()}${suffix}`,
          priceFrom: price,
          whatsapp: (s.whatsappNumber || '').replace(/[^0-9]/g, ''),
          imageUrl: images[0] || '',
          mapLocation: s.mapsLink || '',
        };
      });
  } catch (e) { console.error('AI shortlets preload error:', e); }

  // ✅ NEW, Experiences (top-level `experiences` collection). Was
  // completely absent from the AI's catalog before this change.
  try {
    const expSnap = await getDocs(collection(db, 'experiences'));
    catalogCache.experiences = expSnap.docs.map(d => {
      const data = d.data();
      const images = Array.isArray(data.images) ? data.images : [];
      const imageUrl = (data.imageUrl || '').trim() || images[0] || '';
      const price = data.pricePerPerson || 0;
      return {
        id: d.id, title: data.title || 'Experience', kind: 'experience',
        desc: data.description || '',
        category: data.category || 'Experience',
        city: data.city || '', area: data.address || data.city || '',
        priceLabel: `₦${Number(price).toLocaleString()}/person`,
        priceFrom: price,
        whatsapp: (data.organizerPhone || '').replace(/[^0-9]/g, ''),
        imageUrl,
        mapLocation: data.mapsLink || '',
      };
    });
  } catch (e) { console.error('AI experiences preload error:', e); }

  // Universities
  try {
    const uSnap = await getDocs(collection(db, 'universities'));
    catalogCache.uniNames = uSnap.docs.map(d => d.data().name).filter(Boolean);
  } catch (e) { console.error('AI universities preload error:', e); }

  catalogCache.loaded = true;
}

export default function OutingStationAI({ showFab = true }) {
  const [open, setOpen]             = useState(false);
  const [messages, setMessages]     = useState([]);
  const [history, setHistory]       = useState([]);
  const [input, setInput]           = useState('');
  const [loading, setLoading]       = useState(false);
  const [dataLoaded, setDataLoaded] = useState(false);
  const [showStarters, setShowStarters] = useState(true);
  const [guestQueryUsed, setGuestQueryUsed] = useState(false);

  const [showNudge, setShowNudge]         = useState(false);
  const [nudgeDismissed, setNudgeDismissed] = useState(false);
  const [nudgeText, setNudgeText]         = useState('');
  const nudgeIndexRef  = useRef(0);
  const nudgeTimerRef  = useRef(null);
  const cycleTimerRef  = useRef(null);
  const typeTimerRef   = useRef(null);

  const [user, setUser]               = useState(null);
  const [userName, setUserName]       = useState('');
  const [userCity, setUserCity]       = useState('Lagos');
  const [totalCredits, setTotalCredits] = useState(0);
  const [aiPromptsToday, setAiPromptsToday]     = useState(0);
  const [aiPromptsResetAt, setAiPromptsResetAt] = useState(null);

  const [events, setEvents]   = useState([]);
  const [vendors, setVendors] = useState([]);
  const [services, setServices] = useState([]);
  const [marketplace, setMarketplace] = useState([]);         // ✅ NEW
  const [essentialServices, setEssentialServices] = useState([]); // ✅ NEW
  const [rides, setRides] = useState([]);                      // ✅ NEW
  const [shortlets, setShortlets] = useState([]);              // ✅ NEW
  const [experiences, setExperiences] = useState([]);          // ✅ NEW
  const [standEvents, setStandEvents] = useState([]);
  const [uniNames, setUniNames] = useState([]);
  const [tickets, setTickets] = useState([]);

  // ✅ NEW, scroll-down hint, mirrors _showScrollDownHint in the app
  const [showScrollDownHint, setShowScrollDownHint] = useState(false);

  const scrollBoxRef = useRef(null);
  const inputRef  = useRef(null);
  // ✅ NEW, every message gets a ref so we can scroll to ITS top,
  // mirroring the app's per-message GlobalKey + _scrollToMessageTop.
  const messageRefs = useRef({});

  const typewrite = useCallback((text) => {
    clearInterval(typeTimerRef.current);
    let i = 0;
    setNudgeText('');
    typeTimerRef.current = setInterval(() => {
      i++;
      setNudgeText(text.slice(0, i));
      if (i >= text.length) clearInterval(typeTimerRef.current);
    }, 35);
  }, []);

  const startNudge = useCallback(() => {
    if (nudgeDismissed) return;
    setShowNudge(true);
    nudgeIndexRef.current = 0;
    typewrite(NUDGE_MESSAGES[0]);
    cycleTimerRef.current = setInterval(() => {
      nudgeIndexRef.current = (nudgeIndexRef.current + 1) % NUDGE_MESSAGES.length;
      typewrite(NUDGE_MESSAGES[nudgeIndexRef.current]);
    }, 4000);
  }, [nudgeDismissed, typewrite]);

  const dismissNudge = useCallback(() => {
    clearTimeout(nudgeTimerRef.current);
    clearInterval(cycleTimerRef.current);
    clearInterval(typeTimerRef.current);
    setShowNudge(false);
    setNudgeDismissed(true);
  }, []);

  useEffect(() => {
    nudgeTimerRef.current = setTimeout(startNudge, 2500);
    return () => {
      clearTimeout(nudgeTimerRef.current);
      clearInterval(cycleTimerRef.current);
      clearInterval(typeTimerRef.current);
    };
  }, [startNudge]);

  useEffect(() => {
    const handleOpenRequest = () => {
      dismissNudge();
      setOpen(true);
    };
    window.addEventListener('open-outing-ai', handleOpenRequest);
    return () => window.removeEventListener('open-outing-ai', handleOpenRequest);
  }, [dismissNudge]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, u => setUser(u));
    return unsub;
  }, []);

  // ✅ NEW, kick off the catalog preload as soon as the component mounts
  // (mirrors OutingAIFab.initState calling _preloadAIData), not only when
  // the chat sheet is opened. Uses whatever city is known at mount time;
  // loadData() below re-preloads with the confirmed city if it differs.
  useEffect(() => {
    (async () => {
      let city = 'Lagos';
      const currentUser = auth.currentUser;
      if (currentUser) {
        try {
          const userDoc = await getDoc(doc(db, 'users', currentUser.uid));
          const c = userDoc.exists() ? userDoc.data().city : null;
          if (c) city = c;
        } catch (_) {}
      }
      preloadCatalog(city);
    })();
  }, []);

  useEffect(() => {
    if (open && !dataLoaded) loadData();
  }, [open]);

  // ✅ NEW, scroll listener toggles the "more below" hint, mirrors _onScroll
  useEffect(() => {
    const el = scrollBoxRef.current;
    if (!el) return;
    const onScroll = () => {
      const notAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight > 80;
      setShowScrollDownHint(notAtBottom);
    };
    el.addEventListener('scroll', onScroll);
    return () => el.removeEventListener('scroll', onScroll);
  }, [open, dataLoaded]);

  // ✅ CHANGED, scrolls the TOP of the newest message into view instead of
  // jumping to the bottom of the whole list, mirroring _scrollToMessageTop.
  function scrollToMessageTop(msgId) {
    const attempt = () => {
      const node = messageRefs.current[msgId];
      if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    requestAnimationFrame(attempt);
    [150, 400, 800].forEach(ms => setTimeout(attempt, ms));
  }

  async function loadData() {
    let name = '', city = 'Lagos', credits = 0, promptsToday = 0, resetAt = null;

    const currentUser = auth.currentUser;
    if (currentUser) {
      try {
        const userDoc = await getDoc(doc(db, 'users', currentUser.uid));
        if (userDoc.exists()) {
          const d = userDoc.data();
          name         = d.name || '';
          city         = d.city || 'Lagos';
          credits      = d.totalCredits || 0;
          promptsToday = d.aiPromptsToday || 0;
          resetAt      = d.aiPromptsResetAt || null;
          setUserName(name); setUserCity(city); setTotalCredits(credits);
          setAiPromptsToday(promptsToday); setAiPromptsResetAt(resetAt);
        }
        try {
          // ✅ NEW, two lookups merged together:
          // 1. Tickets already linked to this account (userId match), the
          //    normal case for anything bought/registered while logged in.
          // 2. Tickets registered as a GUEST using this same email, these
          //    have userId: null (no account existed to link to at the
          //    time), so they'd never show up under a userId-only lookup
          //    even after the person logs in later with that same email.
          // Merged and de-duplicated by ticket id, most recent first.
          const [byUserIdSnap, byEmailSnap] = await Promise.all([
            getDocs(query(collection(db, 'tickets'),
              where('userId', '==', currentUser.uid),
              orderBy('purchasedAt', 'desc'), limit(10))),
            currentUser.email
              ? getDocs(query(collection(db, 'tickets'),
                  where('buyerEmail', '==', currentUser.email.toLowerCase().trim()),
                  orderBy('purchasedAt', 'desc'), limit(10)))
              : Promise.resolve({ docs: [] }),
          ]);

          const merged = new Map();
          [...byUserIdSnap.docs, ...byEmailSnap.docs].forEach(d => {
            merged.set(d.id, { id: d.id, ...d.data() });
          });
          const mergedTickets = Array.from(merged.values())
            .sort((a, b) => (b.purchasedAt?.seconds || 0) - (a.purchasedAt?.seconds || 0))
            .slice(0, 10);

          setTickets(mergedTickets);
        } catch (_) {}
      } catch (e) { console.error('AI user load error:', e); }
    }

    // ✅ CHANGED, awaits the (usually already-finished) catalog cache
    // instead of re-fetching everything cold. Re-preloads if the confirmed
    // city differs from whatever the mount-time guess used.
    await preloadCatalog(city);
    setEvents(catalogCache.events);
    setStandEvents(catalogCache.standEvents);
    setVendors(catalogCache.vendors);
    setServices(catalogCache.services);
    setMarketplace(catalogCache.marketplace);
    setEssentialServices(catalogCache.essentialServices);
    setRides(catalogCache.rides);
    setShortlets(catalogCache.shortlets);       // ✅ NEW
    setExperiences(catalogCache.experiences);   // ✅ NEW
    setUniNames(catalogCache.uniNames);

    setDataLoaded(true);
    const firstName = name.split(' ')[0];
    const cityStr   = city ? ` in ${city.split(',')[0]}` : '';
    const greeting  = firstName
      ? `Hi ${firstName} 👋 I'm Outing AI. What are you looking for${cityStr}, events, places, halls, campus vibes?`
      : `Hi 👋 I'm Outing AI. Tell me what you're looking for and I'll find the perfect match.`;
    setMessages([{ id: 'greeting', from: 'ai', text: greeting }]);
  }

  function getFreePromptsLeft() {
    if (!user) return 0;
    const resetTime = aiPromptsResetAt ? new Date(aiPromptsResetAt) : null;
    if (!resetTime || (Date.now() - resetTime) >= 24 * 60 * 60 * 1000) return FREE_PROMPTS_PER_DAY;
    return Math.max(0, FREE_PROMPTS_PER_DAY - aiPromptsToday);
  }

  async function checkAndConsumePrompt() {
    if (!user) return { allowed: true };
    const userRef = doc(db, 'users', user.uid);
    const now     = new Date();
    const resetTime = aiPromptsResetAt ? new Date(aiPromptsResetAt) : null;
    const needsReset = !resetTime || (now - resetTime) >= 24 * 60 * 60 * 1000;

    let currentPrompts = aiPromptsToday;
    let currentResetAt = aiPromptsResetAt;

    if (needsReset) {
      currentPrompts = 0; currentResetAt = now.toISOString();
      setAiPromptsToday(0); setAiPromptsResetAt(currentResetAt);
      await updateDoc(userRef, { aiPromptsToday: 0, aiPromptsResetAt: currentResetAt });
    }

    if (currentPrompts < FREE_PROMPTS_PER_DAY) {
      const newCount = currentPrompts + 1;
      setAiPromptsToday(newCount);
      await updateDoc(userRef, { aiPromptsToday: newCount });
      return { allowed: true };
    }

    if (totalCredits >= CREDIT_COST) {
      const newCredits = totalCredits - CREDIT_COST;
      setTotalCredits(newCredits);
      await updateDoc(userRef, { totalCredits: newCredits });
      return { allowed: true };
    }

    return { allowed: false, hoursLeft: hoursUntilReset(currentResetAt) };
  }

  async function send(preset) {
    const text = (preset || input).trim();
    if (!text || loading) return;
    if (!user && guestQueryUsed) return;

    setInput(''); setShowStarters(false);
    const userMsgId = `u-${Date.now()}`;
    setMessages(prev => [...prev, { id: userMsgId, from: 'user', text }]);
    setLoading(true);
    if (!user) setGuestQueryUsed(true);
    scrollToMessageTop(userMsgId); // ✅ CHANGED, was scroll-to-bottom via bottomRef

    const lower = text.toLowerCase();

    if (lower.includes('ticket') && (lower.includes('my') || lower.includes('show') || lower.includes('check'))) {
      await handleTicketsCommand(); return;
    }
    if (lower.includes('credit') || lower.includes('balance') || lower.includes('wallet')) {
      await handleCreditsCommand(); return;
    }

    if (user) {
      const { allowed, hoursLeft } = await checkAndConsumePrompt();
      if (!allowed) {
        const id = `ai-${Date.now()}`;
        setMessages(prev => [...prev, {
          id, from: 'ai', isPromptLimit: true,
          text: `You've used your ${FREE_PROMPTS_PER_DAY} free prompts for today 😊\n\nTo get more prompts:\n• 👥 Refer a friend, earn ₦300 credits\n• 🎉 List an event, earn credits on approval\n• 📍 List a place, earn credits on approval\n\nOr wait ${hoursLeft} hour${hoursLeft !== 1 ? 's' : ''} for your free prompts to reset.`,
        }]);
        setLoading(false);
        scrollToMessageTop(id);
        return;
      }
    }

    try {
      const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text, history,
          events: events.slice(0, 120), vendors: vendors.slice(0, 60),
          services: services.slice(0, 80), standEvents: standEvents.slice(0, 60),
          marketplace: marketplace.slice(0, 100),           // ✅ NEW
          essentialServices: essentialServices.slice(0, 60), // ✅ NEW
          rides: rides.slice(0, 60),                          // ✅ NEW
          shortlets: shortlets.slice(0, 60),                  // ✅ NEW
          experiences: experiences.slice(0, 60),              // ✅ NEW
          universities: uniNames, userCity,
        }),
      });
      if (!res.ok) throw new Error('API error');
      const data    = await res.json();
      const reply   = data.reply || 'Here are some picks for you!';
      const ids     = data.resultIds || [];
      const reasons = data.reasons || {};
      const results = ids.map(id =>
        events.find(e => e.id === id) ||
        vendors.find(v => v.id === id) ||
        services.find(s => s.id === id) ||
        standEvents.find(se => se.id === id) ||
        marketplace.find(m => m.id === id) ||            // ✅ NEW
        essentialServices.find(es => es.id === id) ||     // ✅ NEW
        rides.find(r => r.id === id) ||                   // ✅ NEW
        shortlets.find(s => s.id === id) ||                // ✅ NEW
        experiences.find(e => e.id === id) ||              // ✅ NEW
        null
      ).filter(Boolean);
      const aiId = `ai-${Date.now()}`;
      setMessages(prev => [...prev, { id: aiId, from: 'ai', text: reply, results, reasons, isGuestPreview: !user }]);
      setHistory(prev => [...prev, { role: 'user', content: text }, { role: 'assistant', content: reply }]);
      scrollToMessageTop(aiId); // ✅ CHANGED
    } catch (_) {
      const id = `err-${Date.now()}`;
      setMessages(prev => [...prev, { id, from: 'ai', text: 'Couldn\'t connect right now. Please check your internet and try again 📡', isError: true }]);
      scrollToMessageTop(id);
    }
    setLoading(false);
  }

  async function handleTicketsCommand() {
    await new Promise(r => setTimeout(r, 600));
    const id = `ai-${Date.now()}`;
    if (!user) {
      setMessages(prev => [...prev, { id, from: 'ai', text: 'You need to be logged in to view your tickets 🎟️', isLoginGate: true }]);
    } else if (tickets.length === 0) {
      setMessages(prev => [...prev, { id, from: 'ai', text: 'You haven\'t bought any tickets yet. Browse events and get your first ticket! 🎉' }]);
    } else {
      const upcoming = tickets.filter(t => t.status === 'active');
      setMessages(prev => [...prev, {
        id, from: 'ai',
        text: upcoming.length > 0 ? `You have ${upcoming.length} upcoming ticket(s) 🎟️` : `You have ${tickets.length} ticket(s) in total. No upcoming events right now.`,
        tickets: upcoming.length > 0 ? upcoming.slice(0, 5) : tickets.slice(0, 3),
      }]);
    }
    setLoading(false);
    scrollToMessageTop(id);
  }

  async function handleCreditsCommand() {
    await new Promise(r => setTimeout(r, 500));
    const id = `ai-${Date.now()}`;
    if (!user) {
      setMessages(prev => [...prev, { id, from: 'ai', text: 'Login to check your OutingStation credits 💳', isLoginGate: true }]);
    } else {
      const freeLeft = getFreePromptsLeft();
      setMessages(prev => [...prev, {
        id, from: 'ai',
        text: totalCredits > 0
          ? `You have ₦${totalCredits.toLocaleString()} in OutingStation credits 💳\n\nYou have ${freeLeft} free AI prompt${freeLeft !== 1 ? 's' : ''} left today. Each extra prompt costs ₦${CREDIT_COST}.`
          : `You don't have any credits yet. Refer friends using your referral code to earn ₦300 per signup! 🎁`,
      }]);
    }
    setLoading(false);
    scrollToMessageTop(id);
  }

  function restart() {
    setMessages([{ id: 'greeting-restart', from: 'ai', text: 'Fresh start 👋 What are you looking for?' }]);
    setHistory([]); setShowStarters(true);
  }

  function openChat() {
    dismissNudge();
    setOpen(true);
  }

  function scrollToBottomManual() {
    const el = scrollBoxRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }

  // Draggable button: drag anywhere, it snaps to the nearest side and remembers its place.
  const FAB = 56;
  const [fabPos, setFabPos] = useState(() => {
    try {
      const v = JSON.parse(localStorage.getItem('os_ai_fab') || 'null');
      if (v && typeof v.bottom === 'number' && typeof v.side === 'number') return v;
    } catch { /* ignore */ }
    return { left: false, side: 20, bottom: 96 };
  });
  const fabDrag = useRef({ down: false, moved: false, sx: 0, sy: 0 });
  const clampFab = (p) => ({
    ...p,
    bottom: Math.min(Math.max(p.bottom, 12), Math.max(window.innerHeight - FAB - 12, 12)),
  });
  useEffect(() => {
    const onResize = () => setFabPos(p => clampFab(p));
    window.addEventListener('resize', onResize);
    onResize();
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const onFabDown = (e) => {
    fabDrag.current = { down: true, moved: false, sx: e.clientX, sy: e.clientY };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };
  const onFabMove = (e) => {
    const d = fabDrag.current;
    if (!d.down) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 6) return;
    d.moved = true;
    const x = Math.min(Math.max(e.clientX - FAB / 2, 8), window.innerWidth - FAB - 8);
    setFabPos(clampFab({
      left: true,
      side: x,
      bottom: window.innerHeight - e.clientY - FAB / 2,
    }));
  };
  const onFabUp = () => {
    const d = fabDrag.current;
    if (!d.down) return;
    d.down = false;
    if (!d.moved) return;
    setFabPos(p => {
      const centre = p.side + FAB / 2;
      const left = centre < window.innerWidth / 2;
      const next = clampFab({ left, side: 20, bottom: p.bottom });
      try { localStorage.setItem('os_ai_fab', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
    fabDrag.current.upAt = Date.now();
  };

  const freePromptsLeft = getFreePromptsLeft();
  const inputLocked     = !user && guestQueryUsed;
  const hintText = !user
    ? 'Try a question, 1 free search'
    : freePromptsLeft > 0
    ? `Type what you're looking for… (${freePromptsLeft} free left)`
    : `₦${CREDIT_COST} credits per prompt`;

  const firstName = userName.split(' ')[0];

  return (
    <>
      {showFab && (
      <div
        className={`fixed z-[999] flex flex-col gap-2 ${fabPos.left ? 'items-start' : 'items-end'}`}
        style={{
          bottom: fabPos.bottom,
          ...(fabPos.left ? { left: fabPos.side } : { right: fabPos.side }),
          touchAction: 'none',
        }}
      >

        {showNudge && !open && (
          <div
            onClick={openChat}
            className="cursor-pointer max-w-[200px] bg-white rounded-2xl rounded-br-sm px-3 py-2.5 shadow-lg border border-cyan-100 flex items-start gap-2 animate-fade-in"
          >
            <p className="text-xs font-medium text-slate-700 leading-snug flex-1">{nudgeText}</p>
            <button
              onClick={e => { e.stopPropagation(); dismissNudge(); }}
              className="text-slate-300 hover:text-slate-500 mt-0.5 flex-shrink-0"
            >
              <X size={12} />
            </button>
          </div>
        )}

        {/* ✅ CHANGED, pulsing ring now matches the app's animated cyan ring + gradient circle */}
        <button
          onClick={() => { if (fabDrag.current.moved && Date.now() - (fabDrag.current.upAt || 0) < 400) return; fabDrag.current.moved = false; openChat(); }}
          onPointerDown={onFabDown}
          onPointerMove={onFabMove}
          onPointerUp={onFabUp}
          onPointerCancel={onFabUp}
          style={{ touchAction: 'none', cursor: 'grab' }}
          className="w-14 h-14 rounded-full bg-gradient-to-br from-cyan-400 to-cyan-600 shadow-xl flex items-center justify-center relative select-none"
          aria-label="Open Outing AI"
        >
          <span className="absolute inset-0 rounded-full bg-cyan-400 animate-ping opacity-20" />
          <Compass size={24} className="text-white relative z-10" />
        </button>
      </div>
      )}

      {open && (
        <>
          <div
            className="fixed inset-0 bg-black/40 z-[1000] md:hidden"
            onClick={() => setOpen(false)}
          />

          <div className="
            fixed z-[1001]
            inset-x-0 bottom-0 rounded-t-3xl
            md:inset-auto md:bottom-4 md:right-4 md:w-96 md:rounded-2xl
            bg-[#F4F9FB] shadow-2xl
            flex flex-col overflow-hidden
            h-[88dvh] md:h-[600px]
          ">
            {/* ✅ CHANGED, dark navy gradient header, matching the app exactly */}
            <div
              className="px-4 py-4 flex items-center gap-3 flex-shrink-0 rounded-t-3xl md:rounded-t-2xl"
              style={{ background: 'linear-gradient(135deg, #182e38, #0d1e26)' }}
            >
              <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
                <Compass size={18} className="text-cyan-400" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-white font-bold text-sm">Outing AI</p>
                <p className="text-cyan-400 text-[10px] truncate">Your personal guide to what's happening around you</p>
              </div>
              <span className="text-[10px] bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 px-2 py-0.5 rounded-full font-semibold">Beta</span>
              {messages.length > 1 && (
                <button onClick={restart} className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 transition" title="Restart">
                  <RotateCcw size={11} className="text-white/70" />
                  <span className="text-[10px] text-white/70">Restart</span>
                </button>
              )}
              <button onClick={() => setOpen(false)} className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 transition">
                <X size={16} className="text-white/70" />
              </button>
            </div>

            {!dataLoaded ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="w-6 h-6 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin" />
              </div>
            ) : showStarters ? (
              // ✅ NEW, empty-state greeting + icon starter cards, matching the app's _buildEmptyState
              <div className="flex-1 overflow-y-auto px-5 py-4">
                <p className="text-sm text-[#6a8e9b] font-medium">
                  {firstName ? `${timeGreeting()}, ${firstName}` : timeGreeting()}
                </p>
                <p className="text-2xl font-bold text-[#0d2d36] mt-0.5 mb-4">What are you looking for?</p>
                <div className="space-y-2.5">
                  {STARTERS.map(s => {
                    const Icon = s.icon;
                    return (
                      <button
                        key={s.label}
                        onClick={() => send(s.label)}
                        className="w-full flex items-center gap-3 bg-white border border-[#D8EDF2] rounded-2xl p-3 hover:bg-cyan-50/50 transition text-left"
                      >
                        <span
                          className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
                          style={{ backgroundColor: `${s.color}1F` }}
                        >
                          <Icon size={18} color={s.color} />
                        </span>
                        <span className="text-sm font-medium text-[#1a2a30]">{s.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              // ✅ NEW, Stack-equivalent wrapper so the scroll-down hint can float over the list
              <div className="flex-1 relative overflow-hidden">
                <div ref={scrollBoxRef} className="h-full overflow-y-auto p-3 space-y-3">
                  {messages.map((m) => (
                    <div key={m.id} ref={el => { messageRefs.current[m.id] = el; }}>
                      <Message m={m} user={user} onRestart={restart} />
                    </div>
                  ))}
                  {loading && <TypingIndicator />}
                </div>
                {showScrollDownHint && (
                  <button
                    onClick={scrollToBottomManual}
                    className="absolute bottom-2.5 left-1/2 -translate-x-1/2 bg-white/90 border border-cyan-300/40 rounded-full p-1.5 shadow-md"
                  >
                    <ChevronDown size={18} className="text-cyan-600" />
                  </button>
                )}
              </div>
            )}

            <div className="bg-white border-t border-slate-100 p-3 flex-shrink-0">
              {showStarters && dataLoaded && (
                <div className="flex gap-2 overflow-x-auto pb-2 mb-2 scrollbar-hide">
                  {/* kept as a quick-access row too, in case the person scrolled past the cards above */}
                </div>
              )}

              {inputLocked ? (
                <div className="bg-cyan-50 border border-cyan-200 rounded-xl p-3 text-center">
                  <p className="text-sm font-bold text-slate-800 mb-2">🔒 Login to ask more questions</p>
                  <div className="flex gap-2">
                    <a href="/login" className="flex-1 bg-gradient-to-r from-cyan-500 to-cyan-600 text-white text-xs font-bold py-2 rounded-lg text-center">Login</a>
                    <a href="/signup" className="flex-1 border border-cyan-400 text-cyan-600 text-xs font-bold py-2 rounded-lg text-center">Sign Up Free</a>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex gap-2">
                    <input
                      ref={inputRef}
                      value={input}
                      onChange={e => setInput(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && !loading && send()}
                      placeholder={hintText}
                      disabled={loading}
                      className="flex-1 text-sm bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                    />
                    <button
                      onClick={() => send()}
                      disabled={loading || !input.trim()}
                      className="w-10 h-10 rounded-full bg-gradient-to-br from-cyan-400 to-cyan-600 flex items-center justify-center disabled:opacity-40 transition flex-shrink-0"
                    >
                      <Send size={16} className="text-white" />
                    </button>
                  </div>
                  <div className="mt-1.5 flex items-center justify-center">
                    {user ? (
                      <span className={`text-[10px] ${freePromptsLeft > 0 ? 'text-slate-400' : totalCredits >= CREDIT_COST ? 'text-orange-500' : 'text-red-400'}`}>
                        {freePromptsLeft > 0
                          ? `${freePromptsLeft} free prompt${freePromptsLeft !== 1 ? 's' : ''} left today`
                          : totalCredits >= CREDIT_COST
                          ? `₦${CREDIT_COST} credits per prompt · ₦${totalCredits.toLocaleString()} available`
                          : `No credits, resets in ${hoursUntilReset(aiPromptsResetAt)}hrs`}
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-400">
                        Guest preview, <a href="/login" className="text-cyan-500 font-semibold">login</a> for unlimited access
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}

function Message({ m, user, onRestart }) {
  if (m.from === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] bg-gradient-to-br from-cyan-400 to-cyan-600 text-white rounded-2xl rounded-br-sm px-4 py-2.5 text-sm font-semibold">
          {m.text}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-2">
        <div className="w-6 h-6 rounded-lg bg-cyan-100 border border-cyan-200 flex items-center justify-center flex-shrink-0">
          <Compass size={12} className="text-cyan-600" />
        </div>
        <div className={`max-w-[85%] rounded-2xl rounded-bl-sm px-4 py-2.5 text-sm leading-relaxed whitespace-pre-line ${
          m.isError ? 'bg-red-50 border border-red-200 text-red-700'
          : m.isPromptLimit ? 'bg-amber-50 border border-amber-200 text-amber-800'
          : 'bg-white border border-slate-200 text-slate-800'
        }`}>
          {m.text}
        </div>
      </div>

      {m.isPromptLimit && (
        <div className="flex gap-2 ml-8">
          <a href="/create" className="flex-1 text-center text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg py-2 hover:bg-amber-100 transition">🎉 List Event</a>
          <a href="/settings" className="flex-1 text-center text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg py-2 hover:bg-amber-100 transition">👥 Refer Friend</a>
        </div>
      )}

      {m.results?.length > 0 && (
        <div className="ml-8 space-y-2">
          {m.isGuestPreview ? (
            <>
              <ResultCard r={m.results[0]} reason={m.reasons?.[m.results[0].id]} />
              {m.results.length > 1 && (
                <div className="relative">
                  <div className="opacity-30 blur-sm pointer-events-none space-y-2">
                    {m.results.slice(1).map((r, i) => <ResultCard key={i} r={r} reason={null} />)}
                  </div>
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 rounded-xl p-4 text-center">
                    <span className="text-2xl mb-1">🔒</span>
                    <p className="text-sm font-bold text-slate-800">Login to unlock all picks</p>
                    <div className="flex gap-2 mt-3 w-full">
                      <a href="/login" className="flex-1 bg-gradient-to-r from-cyan-500 to-cyan-600 text-white text-xs font-bold py-2 rounded-lg text-center">Login</a>
                      <a href="/signup" className="flex-1 border border-cyan-400 text-cyan-600 text-xs font-bold py-2 rounded-lg text-center">Sign Up</a>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {m.results.map((r, i) => <ResultCard key={i} r={r} reason={m.reasons?.[r.id]} />)}
              <button onClick={onRestart} className="w-full text-xs font-bold text-cyan-600 border border-cyan-300 rounded-xl py-2.5 hover:bg-cyan-50 transition flex items-center justify-center gap-1.5">
                <RefreshCw size={12} /> Start a new search
              </button>
            </>
          )}
        </div>
      )}

      {m.tickets?.length > 0 && (
        <div className="ml-8 space-y-2">
          {m.tickets.map((t, i) => (
            <div key={i} className="bg-white border border-slate-200 rounded-xl p-3 flex items-center gap-3">
              <div className="w-9 h-9 bg-cyan-100 rounded-lg flex items-center justify-center flex-shrink-0">
                <span className="text-lg">🎟️</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-slate-800 truncate">{t.eventTitle || 'Event'}</p>
                <p className="text-xs text-slate-500">{t.tierName || 'Regular'} · ₦{t.amount?.toLocaleString()}</p>
              </div>
              <span className="text-xs text-emerald-600 font-semibold bg-emerald-50 px-2 py-0.5 rounded-full">Active</span>
            </div>
          ))}
        </div>
      )}

      {m.isLoginGate && (
        <div className="ml-8 flex gap-2">
          <a href="/login" className="flex-1 bg-gradient-to-r from-cyan-500 to-cyan-600 text-white text-xs font-bold py-2 rounded-lg text-center">Login</a>
          <a href="/signup" className="flex-1 border border-cyan-400 text-cyan-600 text-xs font-bold py-2 rounded-lg text-center">Sign Up Free</a>
        </div>
      )}
    </div>
  );
}

function ResultCard({ r, reason }) {
  const isVendor = r.kind === 'vendor';
  const isService = r.kind === 'service';
  const isStandEvent = r.kind === 'stand_event';
  const isMarketplace = r.kind === 'marketplace';
  const isRide = r.kind === 'ride';
  const isEssential = r.kind === 'essentialService';
  const isShortlet = r.kind === 'shortlet';       // ✅ NEW
  const isExperience = r.kind === 'experience';   // ✅ NEW
  // ✅ CHANGED, shortlets and experiences added to the "contact via
  // WhatsApp" bucket, since they're booked the same way (message the
  // host/agency directly) rather than via a "View Details" event page.
  const hasContactAction = isVendor || isService || isMarketplace || isRide || isShortlet || isExperience;
  const url = eventUrl(r);

  // ✅ NEW, flags a free-registration event so the card can badge it
  const isFreeRegistration = r.ticketingOption === 'free_registration';
  const spotsLeft = (isFreeRegistration && typeof r.ticketsAvailable === 'number')
    ? Math.max(0, r.ticketsAvailable - (r.ticketsSold || 0))
    : null;

  const kindLabel = isEssential ? (r.group || 'Essential')
    : isShortlet ? 'Shortlet'
    : isExperience ? (r.category || 'Experience')
    : isMarketplace ? 'Marketplace'
    : isRide ? 'Rent a Ride'
    : isVendor ? 'Vendor'
    : isService ? r.category
    : isStandEvent ? 'Stand Available'
    : r.kind === 'place' ? 'Place' : 'Event';

  const emoji = isEssential ? '🚨'
    : isShortlet ? '🏡'
    : isExperience ? '✨'
    : isMarketplace ? '🛍️'
    : isRide ? '🚗'
    : isVendor ? '🛒'
    : isService ? '💼'
    : isStandEvent ? '🎪'
    : r.kind === 'place' ? '📍' : '🎉';

  // ✅ NEW, essential services get Call + WhatsApp buttons per phone line,
  // matching the app's dedicated essential-service card layout.
  if (isEssential) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="w-full h-16 bg-red-50 flex items-center justify-center text-3xl">{emoji}</div>
        <div className="p-3">
          <div className="flex items-start justify-between gap-2 mb-2">
            <p className="text-sm font-bold text-slate-800 leading-snug">{r.title}</p>
            <span className="text-[10px] font-semibold text-red-600 bg-red-50 px-2 py-0.5 rounded-full flex-shrink-0">{kindLabel}</span>
          </div>
          {(r.phones || []).map((phone, i) => (
            <div key={i} className="mb-2 last:mb-0">
              <p className="text-[10px] text-slate-400 mb-0.5">Line {i + 1}</p>
              <p className="text-sm font-semibold text-slate-700 mb-1.5">{phone}</p>
              <div className="flex gap-1.5">
                <a href={`tel:${phone}`} className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-white bg-red-600 rounded-lg py-1.5">
                  <Phone size={12} /> Call Now
                </a>
                <a href={`https://wa.me/${phone.replace(/[^0-9]/g, '')}`} target="_blank" rel="noreferrer" className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-green-600 border border-green-500 rounded-lg py-1.5">
                  <MessageCircle size={12} /> WhatsApp
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      {r.imageUrl
        ? <img src={r.imageUrl} alt={r.title} className="w-full h-24 object-cover" onError={e => e.target.style.display='none'} />
        : <div className="w-full h-16 bg-cyan-50 flex items-center justify-center text-3xl">{emoji}</div>
      }
      <div className="p-3">
        <div className="flex items-start justify-between gap-2 mb-1">
          <p className="text-sm font-bold text-slate-800 leading-snug">{r.title}</p>
          <span className="text-[10px] font-semibold text-cyan-600 bg-cyan-50 px-2 py-0.5 rounded-full flex-shrink-0">
            {kindLabel}
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500 mb-2">
          {r.area && <span className="flex items-center gap-0.5"><MapPin size={11} />{r.area}</span>}
          <span>{isStandEvent ? r.standPriceRange : r.priceLabel}</span>
        </div>
        {/* ✅ NEW, small badge calling out registration + remaining spots,
            so it's visible on the card itself, not just in the AI's reply text */}
        {isFreeRegistration && (
          <div className="bg-amber-50 border border-amber-100 rounded-lg px-2.5 py-1.5 mb-2">
            <p className="text-[11px] text-amber-700 font-semibold">
              🎟️ Registration required{spotsLeft != null ? ` · ${spotsLeft} spot${spotsLeft !== 1 ? 's' : ''} left` : ''}
            </p>
          </div>
        )}
        {reason && (
          <div className="bg-cyan-50 border border-cyan-100 rounded-lg px-2.5 py-1.5 mb-2">
            <p className="text-[11px] text-cyan-700"><span className="font-bold">Why:</span> {reason}</p>
          </div>
        )}
        <div className="flex gap-1.5">
          {hasContactAction && r.whatsapp
            ? <a href={`https://wa.me/${r.whatsapp}`} target="_blank" rel="noreferrer" className="flex-1 text-[11px] font-bold text-white bg-green-500 rounded-lg py-1.5 text-center">WhatsApp</a>
            : isStandEvent
            ? <a href={url} target="_blank" rel="noreferrer" className="flex-1 text-[11px] font-bold text-white bg-cyan-500 rounded-lg py-1.5 text-center">View Event & Apply</a>
            : !hasContactAction
            ? (
              <a href={url} target="_blank" rel="noreferrer" className="flex-1 text-[11px] font-bold text-white bg-cyan-500 rounded-lg py-1.5 text-center">
                {isFreeRegistration ? 'View & Register' : 'View Details'}
              </a>
            )
            : <span className="flex-1 text-[11px] font-bold text-slate-400 bg-slate-50 rounded-lg py-1.5 text-center">Contact for pricing</span>
          }
          {r.mapLocation && <a href={r.mapLocation} target="_blank" rel="noreferrer" className="text-[11px] font-bold text-slate-600 bg-slate-100 rounded-lg py-1.5 px-2.5">Directions</a>}
          <button onClick={() => navigator.share?.({ title: r.title, url })} className="text-[11px] font-bold text-slate-600 bg-slate-100 rounded-lg py-1.5 px-2.5">Share</button>
        </div>
      </div>
    </div>
  );
}

function TypingIndicator() {
  return (
    <div className="flex items-end gap-2">
      <div className="w-6 h-6 rounded-lg bg-cyan-100 border border-cyan-200 flex items-center justify-center flex-shrink-0">
        <Compass size={12} className="text-cyan-600" />
      </div>
      <div className="bg-white border border-slate-200 rounded-2xl rounded-bl-sm px-4 py-3 flex gap-1">
        {[0,1,2].map(i => (
          <div key={i} className="w-1.5 h-1.5 bg-cyan-400 rounded-full animate-bounce" style={{ animationDelay: `${i*150}ms` }} />
        ))}
      </div>
    </div>
  );
}