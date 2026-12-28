import { useState, useEffect, useRef } from 'react';
import { placeBadge } from '../../utils/placeBadge';
import { useParams, useNavigate, useLocation, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import SEO from '../../components/SEO';
import {
  Calendar, Clock, MapPin, DollarSign, Users, Share2, Heart,
  ExternalLink, Mail, Phone, Globe, Bookmark, ArrowLeft,
  CheckCircle, Navigation, Ticket, CreditCard, Lock, Layers, MessageCircle, BadgeCheck
} from 'lucide-react';
import {
  doc, getDoc, collection, getDocs,
  updateDoc, arrayUnion, arrayRemove, query, where, setDoc, serverTimestamp
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import VendorStandsSection from '../../components/VendorStandsSection';
import FreeRegistrationSection, { CustomQuestionField } from '../../components/FreeRegistrationSection';
import SessionBookingSection from '../../components/SessionBookingSection';
import LocationMapCard from '../../components/LocationMapCard';
import { formatEventDateFull, formatEventTime } from '../../utils/dateTimeHelpers';
import { PaystackButton } from 'react-paystack';
import {
  formatCredits,
  calculateAvailableCredits,
  calculateMaxCreditUsage,
  areCreditsUsable,
  hasUsedCreditsOnEvent,
  canApplyCreditsToTicket,
} from '../../utils/referralUtils';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const openInMaps = (event) => {
  if (event.mapLocation) { window.open(event.mapLocation, '_blank'); return; }
  const location = event.address || event.location;
  if (!location) { toast.error('No location information available'); return; }
  window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`, '_blank');
};

const calculateServiceFee = (event) => {
  if (event.serviceFeeType === 'fixed') return event.serviceFeeAmount || 100;
  if (event.serviceFeeType === 'percentage') return Math.round((event.ticketPrice || 0) * ((event.serviceFeePercentage || 2) / 100));
  return 0;
};

const calculatePaystackFee = (event) => {
  const subtotal = (event.ticketPrice || 0) + calculateServiceFee(event);
  return Math.round((subtotal * 0.015) + 100);
};

const calculateTotal = (event) => {
  return (event.ticketPrice || 0) + calculateServiceFee(event) + calculatePaystackFee(event);
};

const generateTicketId = () => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const random = Array.from({ length: 8 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `OS-${new Date().getFullYear()}-${random}`;
};

// ─── Image Carousel ───────────────────────────────────────────────────────────

function EventImageCarousel({ event, isPlace }) {
  // EXTENDED, was capped at 10, now 20, matching mobile
  const allImages = [
    ...(event.imageUrl ? [event.imageUrl] : []),
    ...(event.images || []).filter(img => img && img !== event.imageUrl),
  ].slice(0, 20);

  if (allImages.length === 0) {
    allImages.push('https://images.unsplash.com/photo-1540575467063-178a50c2df87?w=1200&q=80');
  }

  const [currentIndex, setCurrentIndex] = useState(0);
  const [showFullScreen, setShowFullScreen] = useState(false);

  const prev = (e) => {
    e?.stopPropagation();
    setCurrentIndex(i => (i - 1 + allImages.length) % allImages.length);
  };

  const next = (e) => {
    e?.stopPropagation();
    setCurrentIndex(i => (i + 1) % allImages.length);
  };

  useEffect(() => {
    if (!showFullScreen) return;
    const handleKey = (e) => {
      if (e.key === 'ArrowLeft') prev();
      if (e.key === 'ArrowRight') next();
      if (e.key === 'Escape') setShowFullScreen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [showFullScreen]);

  return (
    <>
      <div className="relative rounded-2xl overflow-hidden mb-6 shadow-lg group">
        <div
          className="relative h-64 sm:h-96 cursor-zoom-in"
          onClick={() => setShowFullScreen(true)}
        >
          <img
            src={allImages[currentIndex]}
            alt={event.title}
            className="w-full h-full object-cover transition-all duration-500"
            onError={(e) => {
              e.target.src = 'https://images.unsplash.com/photo-1540575467063-178a50c2df87?w=1200&q=80';
            }}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/30 to-transparent pointer-events-none" />

          {allImages.length > 1 && (
            <div className="absolute top-4 left-4 bg-black/50 backdrop-blur-sm text-white px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 z-10">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="white">
                <path d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z"/>
              </svg>
              {currentIndex + 1} / {allImages.length}
            </div>
          )}

          <div className="absolute top-4 right-28 bg-black/40 backdrop-blur-sm text-white px-2.5 py-1.5 rounded-full text-xs font-medium opacity-0 group-hover:opacity-100 transition z-10 flex items-center gap-1">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
              <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>
            </svg>
            View
          </div>

          {allImages.length > 1 && (
            <button
              onClick={prev}
              className="absolute left-3 top-1/2 -translate-y-1/2 bg-black/50 hover:bg-black/70 text-white p-2.5 rounded-full transition opacity-0 group-hover:opacity-100 z-10"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
                <path d="M15 18l-6-6 6-6"/>
              </svg>
            </button>
          )}

          {allImages.length > 1 && (
            <button
              onClick={next}
              className="absolute right-3 top-1/2 -translate-y-1/2 bg-black/50 hover:bg-black/70 text-white p-2.5 rounded-full transition opacity-0 group-hover:opacity-100 z-10"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
                <path d="M9 18l6-6-6-6"/>
              </svg>
            </button>
          )}

          {allImages.length > 1 && (
            <div className="absolute bottom-4 left-0 right-0 flex justify-center gap-1.5 z-10 pointer-events-auto">
              {allImages.map((_, i) => (
                <button
                  key={i}
                  onClick={(e) => { e.stopPropagation(); setCurrentIndex(i); }}
                  className={`transition-all duration-300 rounded-full ${
                    i === currentIndex ? 'w-5 h-2 bg-white' : 'w-2 h-2 bg-white/50 hover:bg-white/80'
                  }`}
                />
              ))}
            </div>
          )}

          <div className="absolute top-4 right-4 flex flex-col gap-2 z-10">
            {event.eventType && (
              <span className="bg-purple-500 text-white px-4 py-2 rounded-full text-sm font-semibold">
                {event.eventType === 'campus' && '🎓 Campus'}
                {event.eventType === 'webinar' && '📹 Virtual'}
                {event.eventType === 'regular' && '🎉 Event'}
              </span>
            )}
            {isPlace && (
              <span className="bg-orange-500 text-white px-4 py-2 rounded-full text-sm font-semibold">
                📍 PLACE
              </span>
            )}
            {event.subCategory === 'experiences' && (
              <span className="bg-pink-500 text-white px-4 py-2 rounded-full text-sm font-semibold">
                ✨ EXPERIENCE
              </span>
            )}
          </div>

          <div className="absolute z-10" style={{ top: '1rem', left: allImages.length > 1 ? '7rem' : '1rem' }}>
            <span className="bg-white/90 backdrop-blur-sm text-cyan-500 px-4 py-2 rounded-full text-sm font-semibold">
              #{event.category}
            </span>
          </div>

          {event.isFree && (
            <div className="absolute right-4 z-10" style={{ bottom: allImages.length > 1 ? '3rem' : '1rem' }}>
              <span className="bg-emerald-500 text-white px-4 py-2 rounded-lg font-semibold">
                Free {isPlace ? 'Entry' : 'Event'}
              </span>
            </div>
          )}
        </div>

        {allImages.length > 1 && (
          <div className="flex gap-2 p-3 bg-white overflow-x-auto">
            {allImages.map((img, i) => (
              <button
                key={i}
                onClick={() => setCurrentIndex(i)}
                className={`flex-shrink-0 w-16 h-12 rounded-lg overflow-hidden border-2 transition-all duration-200 ${
                  i === currentIndex
                    ? 'border-cyan-500 scale-105 shadow-md'
                    : 'border-transparent opacity-60 hover:opacity-100 hover:border-gray-300'
                }`}
              >
                <img
                  src={img}
                  alt={`Photo ${i + 1}`}
                  className="w-full h-full object-cover"
                  onError={(e) => {
                    e.target.src = 'https://images.unsplash.com/photo-1540575467063-178a50c2df87?w=200';
                  }}
                />
              </button>
            ))}
          </div>
        )}
      </div>

      {showFullScreen && (
        <div
          className="fixed inset-0 bg-black/96 z-50 flex items-center justify-center"
          onClick={() => setShowFullScreen(false)}
        >
          <button
            onClick={() => setShowFullScreen(false)}
            className="absolute top-4 right-4 text-white bg-white/20 hover:bg-white/30 p-3 rounded-full transition z-10"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>

          <div className="absolute top-4 left-1/2 -translate-x-1/2 text-white text-sm font-medium bg-white/20 px-4 py-2 rounded-full z-10">
            {currentIndex + 1} / {allImages.length}
          </div>

          <img
            src={allImages[currentIndex]}
            alt={event.title}
            className="max-w-[90vw] max-h-[80vh] object-contain rounded-lg shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            onError={(e) => {
              e.target.src = 'https://images.unsplash.com/photo-1540575467063-178a50c2df87?w=1200&q=80';
            }}
          />

          {allImages.length > 1 && (
            <button
              onClick={prev}
              className="absolute left-4 top-1/2 -translate-y-1/2 bg-white/20 hover:bg-white/40 text-white p-3 rounded-full transition"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
                <path d="M15 18l-6-6 6-6"/>
              </svg>
            </button>
          )}

          {allImages.length > 1 && (
            <button
              onClick={next}
              className="absolute right-4 top-1/2 -translate-y-1/2 bg-white/20 hover:bg-white/40 text-white p-3 rounded-full transition"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
                <path d="M9 18l6-6-6-6"/>
              </svg>
            </button>
          )}

          {allImages.length > 1 && (
            <div className="absolute bottom-4 left-0 right-0 flex justify-center gap-2 px-4 overflow-x-auto py-2">
              {allImages.map((img, i) => (
                <button
                  key={i}
                  onClick={(e) => { e.stopPropagation(); setCurrentIndex(i); }}
                  className={`flex-shrink-0 w-14 h-10 rounded-md overflow-hidden border-2 transition-all ${
                    i === currentIndex
                      ? 'border-cyan-400 scale-110 shadow-lg'
                      : 'border-white/30 opacity-50 hover:opacity-100 hover:border-white/60'
                  }`}
                >
                  <img src={img} alt="" className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}

// Only real WhatsApp links are ever shown as a button.
const isWhatsAppLink = (url) => {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    return u.protocol === 'https:' && ['chat.whatsapp.com', 'wa.me', 'whatsapp.com'].includes(host);
  } catch { return false; }
};

// ─── Compact Ticket Modal ─────────────────────────────────────────────────────

function CompactTicketModal({ ticketData, onClose }) {
  const qrCanvasRef = useRef(null);
  const verifyUrl = `https://www.outingstation.com/verify-ticket/${ticketData.ticketId}`;

  useEffect(() => {
    generateQRCode();
  }, [ticketData]);

  const generateQRCode = async () => {
    try {
      const QRCode = (await import('qrcode')).default;
      if (qrCanvasRef.current) {
        await QRCode.toCanvas(qrCanvasRef.current, verifyUrl, {
          width: 100,
          margin: 1,
          color: { dark: '#0e7490', light: '#ffffff' }
        });
      }
    } catch (err) {
      console.error('QR error:', err);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[90vh] overflow-y-auto">

        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 sticky top-0 bg-white z-10 rounded-t-3xl">
          <div className="flex items-center gap-2">
            <CheckCircle className="text-emerald-500" size={20} />
            <div>
              <p className="text-sm font-bold text-gray-900">Payment Successful!</p>
              <p className="text-xs text-gray-400">Check your email for ticket</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 hover:bg-gray-100 rounded-full transition">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        <div className="p-4">
          <div style={{
            background: 'linear-gradient(135deg, #06b6d4 0%, #0891b2 100%)',
            borderRadius: 14, padding: '14px 16px', marginBottom: 12,
            position: 'relative', overflow: 'hidden'
          }}>
            <div style={{
              position: 'absolute', top: -16, right: -16,
              width: 70, height: 70, borderRadius: '50%',
              background: 'rgba(255,255,255,0.1)'
            }} />
            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              <span style={{
                background: 'rgba(255,255,255,0.2)', borderRadius: 6,
                padding: '2px 8px', fontSize: 9, fontWeight: 800,
                color: 'white', letterSpacing: 1.5, textTransform: 'uppercase'
              }}>OutingStation</span>
              <span style={{
                background: 'rgba(255,255,255,0.15)', borderRadius: 6,
                padding: '2px 7px', fontSize: 9, color: 'rgba(255,255,255,0.85)'
              }}>🎟️ E-Ticket</span>
              {ticketData.tierName && (
                <span style={{
                  background: 'rgba(255,255,255,0.25)', borderRadius: 6,
                  padding: '2px 8px', fontSize: 9, fontWeight: 700,
                  color: 'white', letterSpacing: 0.5
                }}>{ticketData.tierName}</span>
              )}
            </div>
            <p style={{ color: 'white', fontSize: 14, fontWeight: 800, margin: '0 0 6px', lineHeight: 1.3 }}>
              {ticketData.eventTitle}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {ticketData.eventDate && (
                <span style={{ color: 'rgba(255,255,255,0.85)', fontSize: 10 }}>📅 {ticketData.eventDate}</span>
              )}
              {ticketData.eventLocation && (
                <span style={{ color: 'rgba(255,255,255,0.85)', fontSize: 10 }}>📍 {ticketData.eventLocation}</span>
              )}
            </div>
          </div>

          <div style={{
            background: 'white', borderRadius: 10, padding: '8px 12px',
            marginBottom: 10, border: '1.5px solid #e0f2fe',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between'
          }}>
            <div>
              <p style={{ fontSize: 8, color: '#64748b', margin: '0 0 2px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.8 }}>Ticket ID</p>
              <p style={{ fontSize: 13, fontWeight: 900, color: '#0e7490', margin: 0, fontFamily: 'monospace', letterSpacing: 0.8 }}>
                {ticketData.ticketId}
              </p>
            </div>
            <div style={{ background: '#ecfdf5', borderRadius: 6, padding: '3px 8px', fontSize: 10, fontWeight: 800, color: '#059669' }}>
              ✓ VALID
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginBottom: 10 }}>
            <div style={{ flex: 1 }}>
              <MiniRow label="Name" value={ticketData.buyerName} />
              <MiniRow label="Email" value={ticketData.buyerEmail} />
              <MiniRow label="Phone" value={ticketData.buyerPhone} />
              {ticketData.tierName && (
                <MiniRow label="Tier" value={ticketData.tierName} />
              )}
              <MiniRow label="Qty" value={`${ticketData.quantity} ticket${ticketData.quantity > 1 ? 's' : ''}`} />
              <MiniRow label="Paid" value={`₦${ticketData.totalPaid?.toLocaleString()}`} highlight />
              {ticketData.creditsApplied > 0 && (
                <MiniRow label="Credits" value={`-₦${ticketData.creditsApplied?.toLocaleString()}`} />
              )}
            </div>
            <div style={{ flexShrink: 0, textAlign: 'center' }}>
              <div style={{
                background: 'white', padding: 6, borderRadius: 10,
                border: '1.5px solid #bae6fd', display: 'inline-block'
              }}>
                <canvas ref={qrCanvasRef} style={{ width: 90, height: 90, display: 'block' }} />
              </div>
              <p style={{ fontSize: 8, color: '#94a3b8', marginTop: 4, textAlign: 'center' }}>Scan to verify</p>
            </div>
          </div>

          <div style={{
            background: '#f9fafb', borderRadius: 8, padding: '7px 10px',
            border: '1px solid #e5e7eb', marginBottom: 10
          }}>
            <p style={{ fontSize: 8, color: '#9ca3af', margin: '0 0 2px', textTransform: 'uppercase', letterSpacing: 0.8, fontWeight: 700 }}>Payment Ref</p>
            <p style={{ fontSize: 10, color: '#374151', margin: 0, fontFamily: 'monospace', fontWeight: 600 }}>
              {ticketData.paymentRef}
            </p>
          </div>

          <div style={{
            background: 'linear-gradient(135deg, #ecfeff, #e0f2fe)',
            borderRadius: 8, padding: '8px 10px',
            border: '1px solid #a5f3fc', marginBottom: 12
          }}>
            <p style={{ fontSize: 10, color: '#0e7490', margin: 0, lineHeight: 1.5 }}>
              🎉 Show QR code or Ticket ID at the entrance. Ticket also sent to your email.
            </p>
          </div>
        </div>

        <div className="px-4 pb-6 space-y-2">
          {ticketData.whatsappGroupLink && isWhatsAppLink(ticketData.whatsappGroupLink) && (
            <a href={ticketData.whatsappGroupLink} target="_blank" rel="noopener noreferrer"
              className="w-full flex items-center justify-center gap-2 bg-green-500 text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-green-600 transition">
              <MessageCircle size={15} /> Join the WhatsApp group
            </a>
          )}
          <button
            onClick={() => window.open(verifyUrl, '_blank')}
            className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-cyan-500 to-cyan-600 text-white py-2.5 rounded-xl text-sm font-semibold hover:shadow-lg transition"
          >
            <ExternalLink size={15} />
            View Ticket Online
          </button>
          <button
            onClick={onClose}
            className="w-full py-2 text-gray-400 hover:text-gray-600 text-sm font-medium transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function MiniRow({ label, value, highlight }) {
  return (
    <div style={{ marginBottom: 7 }}>
      <p style={{ fontSize: 8, color: '#9ca3af', margin: '0 0 1px', textTransform: 'uppercase', letterSpacing: 0.8, fontWeight: 700 }}>
        {label}
      </p>
      <p style={{ fontSize: 11, margin: 0, color: highlight ? '#0e7490' : '#111827', fontWeight: highlight ? 800 : 500 }}>
        {value}
      </p>
    </div>
  );
}

// ─── Ticket Tier Selector ─────────────────────────────────────────────────────

function TicketTierSelector({ tiers, selectedTier, onSelect }) {
  const now = new Date();
  return (
    <div className="space-y-2 mb-4">
      <p className="text-sm font-bold text-gray-800 flex items-center gap-2">
        <Layers size={16} className="text-cyan-600" />
        Select Ticket Type
      </p>
      {tiers.map((tier, i) => {
        const isExpired = tier.saleEndDate && new Date(tier.saleEndDate) < now;
        const isSoldOut = tier.quantity != null && (tier.sold ?? 0) >= tier.quantity;
        const isPaused = tier.paused === true;
        const unavailable = isExpired || isSoldOut || isPaused;
        const isSelected = selectedTier?.id === tier.id;
        const remaining = tier.quantity != null ? tier.quantity - (tier.sold ?? 0) : null;

        return (
          <button
            key={tier.id || i}
            type="button"
            disabled={unavailable}
            onClick={() => !unavailable && onSelect(tier)}
            className={`w-full text-left p-3.5 rounded-xl border-2 transition-all ${
              unavailable
                ? 'border-gray-100 bg-gray-50 opacity-50 cursor-not-allowed'
                : isSelected
                ? 'border-cyan-500 bg-cyan-50 shadow-md'
                : 'border-gray-200 bg-white hover:border-cyan-300 hover:bg-cyan-50/50'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${
                  isSelected ? 'border-cyan-500 bg-cyan-500' : 'border-gray-300'
                }`}>
                  {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-bold text-gray-800">{tier.name}</p>
                    {i === 0 && !unavailable && (
                      <span className="text-xs bg-cyan-100 text-cyan-700 px-1.5 py-0.5 rounded font-semibold">Popular</span>
                    )}
                    {isExpired && <span className="text-xs bg-red-100 text-red-600 px-1.5 py-0.5 rounded font-semibold">Expired</span>}
                    {isSoldOut && <span className="text-xs bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded font-semibold">Sold Out</span>}
                    {isPaused && !isSoldOut && <span className="text-xs bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded font-semibold">Sales paused</span>}
                  </div>
                  {tier.benefits && <p className="text-xs text-gray-500 mt-0.5">{tier.benefits}</p>}
                  {Array.isArray(tier.validDays) && tier.validDays.length > 0 && (
                    <p className="text-xs text-cyan-700 font-semibold mt-0.5">
                      Valid on: {tier.validDays.map(k => new Date(k + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })).join(', ')}
                    </p>
                  )}
                  {remaining != null && remaining <= 20 && !isSoldOut && (
                    <p className="text-xs text-orange-500 mt-0.5">⚡ Only {remaining} left</p>
                  )}
                  {tier.saleEndDate && !isExpired && (
                    <p className="text-xs text-gray-400 mt-0.5">Ends {new Date(tier.saleEndDate).toLocaleDateString()}</p>
                  )}
                </div>
              </div>
              <div className="text-right flex-shrink-0 ml-3">
                <p className="text-sm font-black text-cyan-600">₦{Number(tier.price).toLocaleString()}</p>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

// ─── Ticket Purchase Section ──────────────────────────────────────────────────

const TicketPurchaseSection = ({ event, currentUser, navigate, onPurchaseComplete, invitedGroup }) => {
  const [buyerName, setBuyerName] = useState(currentUser?.displayName || '');
  const [buyerEmail, setBuyerEmail] = useState(currentUser?.email || '');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [quantity, setQuantity] = useState(1);
  const buyerQuestions = event.customQuestions || [];
  const [answers, setAnswers] = useState({});
  // Discount code (checked by the server at /api/notify)
  const [discountInput, setDiscountInput] = useState('');
  const [discount, setDiscount] = useState(null); // { code, perTicket }
  const [discountMsg, setDiscountMsg] = useState('');
  const [checkingDiscount, setCheckingDiscount] = useState(false);
  const [showPaystackButton, setShowPaystackButton] = useState(false);
  const [availableCredits, setAvailableCredits] = useState(0);
  const [useCredits, setUseCredits] = useState(false);
  const [creditsToApply, setCreditsToApply] = useState(0);
  const [showTicketModal, setShowTicketModal] = useState(false);
  const [ticketData, setTicketData] = useState(null);

  const [isAmbassador, setIsAmbassador] = useState(false);
  const [creditsUnlocked, setCreditsUnlocked] = useState(false);
  const [creditUsedOnEvents, setCreditUsedOnEvents] = useState([]);

  const hasTiers = event.hasTicketTiers && event.ticketTiers?.length > 0;
  const firstAvailableTier = hasTiers
    ? event.ticketTiers.find(t => {
        const isExpired = t.saleEndDate && new Date(t.saleEndDate) < new Date();
        const isSoldOut = t.quantity != null && (t.sold ?? 0) >= t.quantity;
        return !isExpired && !isSoldOut && !t.paused;
      }) || event.ticketTiers[0]
    : null;
  const [selectedTier, setSelectedTier] = useState(firstAvailableTier);

  const ticketId = useRef(generateTicketId());
  const paymentRef = useRef(`OS-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`);

  useEffect(() => {
    const loadUserData = async () => {
      if (!currentUser) return;
      try {
        const userDoc = await getDoc(doc(db, 'users', currentUser.uid));
        if (userDoc.exists()) {
          const data = userDoc.data();
          setAvailableCredits(calculateAvailableCredits(data.creditsHistory || []));
          setIsAmbassador(data.isAmbassador === true);
          setCreditsUnlocked(data.creditsUnlocked === true);
          setCreditUsedOnEvents(data.creditUsedOnEvents || []);
        }
      } catch (err) {
        console.error('Error loading user data:', err);
      }
    };
    loadUserData();
  }, [currentUser]);

  const creditsUsable = areCreditsUsable(isAmbassador, creditsUnlocked);
  const alreadyUsedCreditsOnEvent = hasUsedCreditsOnEvent(creditUsedOnEvents, event.id);
  const canUseCredits = canApplyCreditsToTicket(
    isAmbassador,
    creditsUnlocked,
    quantity,
    creditUsedOnEvents,
    event.id
  );

  const activeTicketPrice = hasTiers && selectedTier ? selectedTier.price : (event.ticketPrice || 0);

  const ticketPrice = activeTicketPrice;
  const serviceFee = calculateServiceFee(event);
  const paystackFee = calculatePaystackFee(event);
  const baseTotal = ticketPrice + serviceFee + paystackFee;
  const discountPerTicket = discount ? discount.perTicket : 0;
  const totalBeforeCredits = (baseTotal - discountPerTicket) * quantity;
  const maxCreditsAllowed = calculateMaxCreditUsage(totalBeforeCredits, availableCredits);
  const actualCreditsApplied = useCredits && canUseCredits
    ? Math.min(creditsToApply || maxCreditsAllowed, maxCreditsAllowed)
    : 0;
  const finalTotal = totalBeforeCredits - actualCreditsApplied;

  const eventTicketsRemaining = hasTiers && selectedTier
    ? (selectedTier.quantity != null ? selectedTier.quantity - (selectedTier.sold ?? 0) : 9999)
    : (event.ticketsAvailable || 0) - (event.ticketsSold || 0);
  const groupRemaining = invitedGroup
    ? Math.max(0, (invitedGroup.maxGuests || 0) - (invitedGroup.usedGuests || 0))
    : null;
  const ticketsRemaining = invitedGroup
    ? Math.min(eventTicketsRemaining, groupRemaining)
    : eventTicketsRemaining;

  useEffect(() => {
    if (quantity > 1) setUseCredits(false);
  }, [quantity]);

  useEffect(() => {
    setCreditsToApply(useCredits && canUseCredits ? maxCreditsAllowed : 0);
  }, [useCredits, maxCreditsAllowed, canUseCredits]);

  useEffect(() => {
    setShowPaystackButton(false);
    // a code is checked against one ticket type, so start over when it changes
    setDiscount(null);
    setDiscountMsg('');
  }, [selectedTier]);

  const applyDiscountCode = async () => {
    const code = discountInput.trim();
    if (!code) return;
    setCheckingDiscount(true);
    setDiscountMsg('');
    try {
      const res = await fetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'discount_check', eventId: event.id, tierId: selectedTier?.id || null, code }),
      });
      const data = await res.json();
      if (data.valid) {
        setDiscount({ code: data.code, perTicket: data.perTicket });
        setShowPaystackButton(false);
      } else {
        setDiscount(null);
        setDiscountMsg(data.message || 'This code is not valid.');
      }
    } catch (e) {
      setDiscountMsg('Could not check the code. Try again.');
    }
    setCheckingDiscount(false);
  };

  const removeDiscountCode = () => {
    setDiscount(null);
    setDiscountInput('');
    setDiscountMsg('');
    setShowPaystackButton(false);
  };

  const handlePaymentSuccess = async (reference) => {
    if (actualCreditsApplied > 0 && currentUser) {
      try {
        await updateDoc(doc(db, 'users', currentUser.uid), {
          creditUsedOnEvents: arrayUnion(event.id),
        });
      } catch (err) {
        console.error('Error recording credit usage:', err);
      }
    }

    const newTicket = {
      ticketId: ticketId.current,
      eventId: event.id,
      eventTitle: event.title,
      eventDate: formatEventDateFull(event),
      eventLocation: event.location || event.address || '',
      eventImageUrl: event.imageUrl || '',
      buyerName,
      buyerEmail,
      buyerPhone,
      quantity,
      ticketPrice,
      tierName: selectedTier?.name || null,
      tierId: selectedTier?.id || null,
      serviceFee: serviceFee * quantity,
      paystackFee: paystackFee * quantity,
      totalPaid: finalTotal,
      creditsApplied: actualCreditsApplied,
      paymentRef: reference.reference || paymentRef.current,
      status: 'valid',
      whatsappGroupLink: event.whatsappGroupLink || null,
    };
    setTicketData(newTicket);
    setShowTicketModal(true);
    toast.success('🎉 Payment successful! Check your email for your ticket.', { duration: 5000 });

    if (onPurchaseComplete) onPurchaseComplete(selectedTier?.id, quantity);
  };

  const handlePaymentClose = () => {
    toast.error('Payment cancelled');
  };

  const handleProceedToPayment = () => {
    if (hasTiers && !selectedTier) {
      toast.error('Please select a ticket type');
      return;
    }
    if (!buyerName || !buyerEmail || !buyerPhone) {
      toast.error('Please enter your name, email, and phone number');
      return;
    }
    for (const q of buyerQuestions) {
      const a = (answers[q.id] || '').trim();
      if (q.required && !a) { toast.error(`Please answer: ${q.label}`); return; }
      if (a && q.type === 'email' && !/^\S+@\S+\.\S+$/.test(a)) { toast.error(`Please enter a valid email for: ${q.label}`); return; }
      if (a && q.type === 'phone' && a.replace(/\D/g, '').length < 7) { toast.error(`Please enter a valid phone number for: ${q.label}`); return; }
      if (a && q.type === 'number' && Number.isNaN(Number(a))) { toast.error(`Please enter a number for: ${q.label}`); return; }
    }
    if (quantity < 1) { toast.error('Please select at least 1 ticket'); return; }
    if (quantity > ticketsRemaining) {
      toast.error(`Only ${ticketsRemaining} tickets remaining`);
      return;
    }
    setShowPaystackButton(true);
  };

  const paystackConfig = {
    reference: paymentRef.current,
    email: buyerEmail,
    amount: finalTotal * 100,
    publicKey: import.meta.env.VITE_PAYSTACK_PUBLIC_KEY,
    metadata: {
      custom_fields: [
        { display_name: 'EID', variable_name: 'eid', value: event.id },
        { display_name: 'TID', variable_name: 'tid', value: ticketId.current },
        { display_name: 'Name', variable_name: 'buyer_name', value: buyerName },
        { display_name: 'Phone', variable_name: 'buyer_phone', value: buyerPhone },
        { display_name: 'Tier', variable_name: 'tier_name', value: selectedTier?.name || 'Standard' },
        { display_name: 'TierID', variable_name: 'tier_id', value: selectedTier?.id || '' },
        { display_name: 'Price', variable_name: 'ticket_price', value: String(ticketPrice) },
        { display_name: 'Fee', variable_name: 'service_fee', value: String(serviceFee) },
        { display_name: 'Qty', variable_name: 'quantity', value: String(quantity) },
        { display_name: 'Sub', variable_name: 'subtotal', value: String(totalBeforeCredits) },
        { display_name: 'Cr', variable_name: 'credits_applied', value: String(actualCreditsApplied) },
        { display_name: 'Tot', variable_name: 'total_amount', value: String(finalTotal) },
        ...(discount ? [{ display_name: 'Code', variable_name: 'discount_code', value: discount.code }] : []),
        ...(invitedGroup ? [{ display_name: 'Group', variable_name: 'group_code', value: invitedGroup.code }] : []),
      ],
      event_id: event.id,
      ticket_id: ticketId.current,
      tier_id: selectedTier?.id || null,
      total_amount: finalTotal,
      discount_code: discount ? discount.code : null,
      group_code: invitedGroup ? invitedGroup.code : null,
      custom_answers: buyerQuestions.length > 0
        ? Object.fromEntries(buyerQuestions
            .filter(q => (answers[q.id] || '').trim())
            .map(q => [q.id, String(answers[q.id]).trim().slice(0, 300)]))
        : null,
    },
  };

  const getCreditsMessage = () => {
    if (!currentUser || availableCredits === 0) return null;
    if (!creditsUsable) return { type: 'locked' };
    if (alreadyUsedCreditsOnEvent) return { type: 'used' };
    if (quantity > 1) return { type: 'qty' };
    return { type: 'available' };
  };

  const creditsMessage = getCreditsMessage();

  return (
    <>
      <div className="bg-white rounded-xl p-6 shadow-sm border-2 border-cyan-100">
        <div className="flex items-center gap-2 mb-4">
          <Ticket className="text-cyan-500" size={24} />
          <h3 className="text-xl font-bold text-gray-900">Purchase Tickets</h3>
        </div>

        {invitedGroup && (
          <div className="bg-purple-50 border border-purple-200 rounded-lg p-3 mb-4">
            <p className="text-sm text-purple-700">
              Purchasing as <span className="font-semibold">{invitedGroup.groupName}</span>, {' '}
              <span className="font-semibold">{groupRemaining}</span> spot(s) left on this code
            </p>
          </div>
        )}

        <div className="bg-cyan-50 rounded-lg p-3 mb-4">
          <p className="text-sm text-gray-700">
            <span className="font-semibold">{ticketsRemaining >= 9999 ? 'Unlimited' : ticketsRemaining}</span> tickets remaining
            {hasTiers && selectedTier && <span className="text-gray-500 text-xs"> · {selectedTier.name}</span>}
          </p>
          {ticketsRemaining < 10 && ticketsRemaining > 0 && ticketsRemaining < 9999 && (
            <p className="text-xs text-orange-600 mt-1">⚠️ Selling fast!</p>
          )}
          {ticketsRemaining === 0 && (
            <p className="text-xs text-red-600 mt-1">❌ Sold out!</p>
          )}
        </div>

        {hasTiers && (
          <TicketTierSelector
            tiers={event.ticketTiers}
            selectedTier={selectedTier}
            onSelect={(tier) => setSelectedTier(tier)}
          />
        )}

        <div className="space-y-3 mb-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Full Name *</label>
            <input type="text" value={buyerName} onChange={(e) => setBuyerName(e.target.value)}
              placeholder="John Doe"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-cyan-400 focus:border-transparent" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Email *</label>
            <input type="email" value={buyerEmail} onChange={(e) => setBuyerEmail(e.target.value)}
              placeholder="john@example.com"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-cyan-400 focus:border-transparent" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Phone Number *</label>
            <input type="tel" value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)}
              placeholder="+234 800 000 0000"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-cyan-400 focus:border-transparent" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Quantity</label>
            <input type="number" value={quantity}
              onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
              min="1" max={ticketsRemaining >= 9999 ? 10 : ticketsRemaining}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-cyan-400 focus:border-transparent" />
          </div>
        </div>

        {buyerQuestions.length > 0 && (
          <div className="space-y-3 mb-4 pt-3 border-t border-gray-100">
            {buyerQuestions.map(q => (
              <CustomQuestionField key={q.id} question={q} value={answers[q.id]}
                onChange={(v) => setAnswers(prev => ({ ...prev, [q.id]: v }))} />
            ))}
          </div>
        )}

        {creditsMessage && (
          <>
            {creditsMessage.type === 'locked' && (
              <div className="bg-orange-50 border-2 border-orange-200 rounded-lg p-4 mb-4">
                <div className="flex items-center gap-2 mb-2">
                  <Lock size={16} className="text-orange-500" />
                  <p className="text-sm font-bold text-orange-800">Credits Locked 🔒</p>
                </div>
                <p className="text-xs text-orange-600 mb-3">
                  You have {formatCredits(availableCredits)} in credits but they are pending admin approval.
                </p>
                
                <a href="/credit-unlock-request"
                  className="inline-flex items-center gap-1.5 text-xs bg-orange-500 text-white px-3 py-1.5 rounded-lg font-semibold hover:bg-orange-600 transition"
                >
                  🔓 Request Credit Unlock →
                </a>
              </div>
            )}

            {creditsMessage.type === 'used' && (
              <div className="bg-gray-50 border-2 border-gray-200 rounded-lg p-4 mb-4">
                <div className="flex items-center gap-2 mb-1">
                  <CheckCircle size={16} className="text-gray-400" />
                  <p className="text-sm font-bold text-gray-600">Credits Already Used for This Event</p>
                </div>
                <p className="text-xs text-gray-500">
                  You already used credits when purchasing a ticket for this event.
                  Credits can only be used once per event.
                </p>
              </div>
            )}

            {creditsMessage.type === 'qty' && (
              <div className="bg-blue-50 border-2 border-blue-200 rounded-lg p-4 mb-4">
                <div className="flex items-center gap-2 mb-1">
                  <CreditCard size={16} className="text-blue-500" />
                  <p className="text-sm font-bold text-blue-800">Credits Only Available for Single Ticket</p>
                </div>
                <p className="text-xs text-blue-600">
                  Credits can only be applied when purchasing 1 ticket at a time.
                  Reduce quantity to 1 to use your {formatCredits(availableCredits)} credits.
                </p>
              </div>
            )}

            {creditsMessage.type === 'available' && (
              <div className="bg-purple-50 rounded-lg p-4 mb-4 border-2 border-purple-200">
                <div className="flex items-start justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <CreditCard className="text-purple-600" size={20} />
                    <span className="font-semibold text-gray-900">Use Credits</span>
                    
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input type="checkbox" checked={useCredits}
                      onChange={(e) => setUseCredits(e.target.checked)} className="sr-only peer" />
                    <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-purple-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-purple-600"></div>
                  </label>
                </div>
                <div className="text-sm">
                  <p className="text-gray-700 mb-1">
                    Available: <span className="font-bold text-purple-600">{formatCredits(availableCredits)}</span>
                  </p>
                  <p className="text-xs text-gray-500">
                    💡 Credits can only be used for 1 ticket per event
                  </p>
                  {useCredits && (
                    <p className="text-green-600 font-medium mt-1">
                      ✓ Applying {formatCredits(actualCreditsApplied)} (Max 50%)
                    </p>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {ticketPrice > 0 && (
          <div className="mb-4">
            <label className="block text-sm font-medium text-gray-700 mb-1">Discount code (optional)</label>
            {discount ? (
              <div className="flex items-center justify-between bg-green-50 border border-green-200 rounded-lg px-3 py-2">
                <span className="text-sm text-green-700 font-semibold">{discount.code} applied, you save {formatCredits(discount.perTicket)} per ticket</span>
                <button type="button" onClick={removeDiscountCode} className="text-xs text-gray-500 underline">Remove</button>
              </div>
            ) : (
              <>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value.toUpperCase())}
                    placeholder="Enter code"
                    className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm uppercase focus:outline-none focus:ring-2 focus:ring-cyan-400"
                  />
                  <button
                    type="button"
                    onClick={applyDiscountCode}
                    disabled={checkingDiscount || !discountInput.trim()}
                    className="px-4 py-2 bg-gray-900 text-white rounded-lg text-sm font-semibold disabled:opacity-50"
                  >
                    {checkingDiscount ? '...' : 'Apply'}
                  </button>
                </div>
                {discountMsg && <p className="text-xs text-red-600 mt-1">{discountMsg}</p>}
              </>
            )}
          </div>
        )}

        <div className="bg-gray-50 rounded-lg p-4 mb-4">
          <p className="text-sm font-semibold text-gray-900 mb-2">Price Breakdown:</p>
          <div className="space-y-1 text-sm">
            {hasTiers && selectedTier && (
              <div className="flex justify-between text-xs text-gray-500 pb-1 border-b border-gray-200 mb-1">
                <span>Tier:</span>
                <span className="font-semibold text-cyan-600">{selectedTier.name}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-gray-600">Ticket Price ({quantity}x):</span>
              <span className="font-medium">{formatCredits(ticketPrice * quantity)}</span>
            </div>
            {discount && (
              <div className="flex justify-between text-green-600">
                <span>Discount ({discount.code}):</span>
                <span className="font-bold">-{formatCredits(discountPerTicket * quantity)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-gray-600">Service Fee:</span>
              <span className="font-medium">{formatCredits(serviceFee * quantity)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Payment Processing:</span>
              <span className="font-medium">{formatCredits(paystackFee * quantity)}</span>
            </div>
            {actualCreditsApplied > 0 && (
              <>
                <div className="border-t pt-2 mt-2 flex justify-between">
                  <span className="text-gray-700">Subtotal:</span>
                  <span className="font-medium">{formatCredits(totalBeforeCredits)}</span>
                </div>
                <div className="flex justify-between text-green-600">
                  <span>Credits Applied:</span>
                  <span className="font-bold">-{formatCredits(actualCreditsApplied)}</span>
                </div>
              </>
            )}
            <div className="border-t pt-2 mt-2 flex justify-between">
              <span className="font-bold text-gray-900">Total:</span>
              <span className="font-bold text-cyan-600 text-lg">{formatCredits(finalTotal)}</span>
            </div>
          </div>
        </div>

        {ticketsRemaining > 0 ? (
          showPaystackButton ? (
            <PaystackButton
              {...paystackConfig}
              text={`Pay ${formatCredits(finalTotal)}`}
              onSuccess={handlePaymentSuccess}
              onClose={handlePaymentClose}
              className="w-full bg-gradient-to-r from-cyan-400 to-cyan-500 text-white py-3 rounded-xl font-semibold hover:shadow-lg transition"
            />
          ) : (
            <button
              onClick={handleProceedToPayment}
              className="w-full bg-gradient-to-r from-cyan-400 to-cyan-500 text-white py-3 rounded-xl font-semibold hover:shadow-lg transition flex items-center justify-center gap-2"
            >
              <Ticket size={20} />
              {hasTiers && selectedTier ? `Buy ${selectedTier.name} Ticket` : 'Proceed to Payment'}
            </button>
          )
        ) : (
          <button disabled className="w-full bg-gray-300 text-gray-500 py-3 rounded-xl font-semibold cursor-not-allowed">
            Sold Out
          </button>
        )}

        <p className="text-xs text-gray-500 text-center mt-3">
          🔒 Secure payment powered by Paystack
        </p>
      </div>

      {showTicketModal && ticketData && (
        <CompactTicketModal
          ticketData={ticketData}
          onClose={() => setShowTicketModal(false)}
        />
      )}
    </>
  );
};

// ─── Handle Register ──────────────────────────────────────────────────────────

const handleRegister = (event, currentUser, navigate) => {
  toast.dismiss();

  // NEW, Experiences scroll down to the session booking section, same
  // shape as the free-registration/outingstation-ticketing scroll below.
  // Kept as its own branch (rather than folding into the ticketing
  // branch) since an experience is never "places" and never carries
  // ticketingOption at all, subCategory is the one reliable signal.
  if (event.subCategory === 'experiences') {
    const section = document.getElementById('ticket-purchase-section');
    if (section) {
      section.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toast.success('👇 Pick a session below to book');
    }
    return;
  }

  if (event.subCategory === 'places') {
    // Shortlets are booked by messaging the agency directly, not
    // by "visiting the location" like a restaurant or hall, different
    // copy and a WhatsApp button instead of (or alongside) View Map.
    const isShortlet = event.category === 'Shortlet';
    const whatsappHref = event.organizerPhone
      ? `https://wa.me/${event.organizerPhone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(`Hi, I'm interested in "${event.title}" on OutingStation.`)}`
      : null;
    toast((t) => (
      <div className="flex flex-col gap-3">
        <div>
          <p className="font-semibold">{isShortlet ? '🏡 Book This Shortlet' : '📍 Visit Place'}</p>
          <p className="text-sm text-gray-600 mt-1">
            {isShortlet
              ? 'Message the host on WhatsApp to check availability and book.'
              : 'This is a permanent place. Visit the location to purchase tickets or pay entry fees if applicable.'}
          </p>
        </div>
        <div className="flex gap-2">
          {isShortlet && whatsappHref && (
            <a href={whatsappHref} target="_blank" rel="noopener noreferrer" onClick={() => toast.dismiss(t.id)}
              className="flex-1 text-center px-4 py-2 bg-emerald-500 text-white rounded-lg font-medium hover:bg-emerald-600">
              Message on WhatsApp
            </a>
          )}
          {event.mapLocation && (
            <button onClick={() => { openInMaps(event); toast.dismiss(t.id); }}
              className="flex-1 px-4 py-2 bg-cyan-500 text-white rounded-lg font-medium hover:bg-cyan-600">
              View Map
            </button>
          )}
          <button onClick={() => toast.dismiss(t.id)}
            className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg font-medium hover:bg-gray-200">
            Got it
          </button>
        </div>
      </div>
    ), { duration: Infinity, icon: isShortlet ? '🏡' : '🏪', id: 'place-info' });
    return;
  }

  if (event.ticketingOption === 'free_registration') {
    const section = document.getElementById('ticket-purchase-section');
    if (section) {
      section.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toast.success('👇 Register below to reserve your spot');
    }
    return;
  }

  if (event.ticketingOption === 'outingstation' && event.ticketingEnabled) {
    const ticketSection = document.getElementById('ticket-purchase-section');
    if (ticketSection) {
      ticketSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toast.success(
        event.hasTicketTiers
          ? '👇 Select your ticket type below'
          : '👇 Fill in your details below to purchase tickets'
      );
    }
    return;
  }

  if (event.ticketingOption === 'external' && event.externalTicketLink) {
    toast((t) => (
      <div className="flex flex-col gap-3">
        <div>
          <p className="font-semibold">🎟️ External Ticketing</p>
          <p className="text-sm text-gray-600 mt-1">{event.title}</p>
          <p className="text-sm font-semibold text-cyan-600 mt-1">
            Price: ₦{event.price?.toLocaleString()}
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => { window.open(event.externalTicketLink, '_blank'); toast.dismiss(t.id); }}
            className="flex-1 px-4 py-2 bg-cyan-500 text-white rounded-lg font-medium hover:bg-cyan-600">
            Buy Tickets
          </button>
          <button onClick={() => toast.dismiss(t.id)}
            className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg font-medium hover:bg-gray-200">
            Cancel
          </button>
        </div>
      </div>
    ), { duration: Infinity, id: 'external-ticket-info' });
    return;
  }

  if (event.isFree || event.ticketingOption === 'none') {
    toast((t) => (
      <div className="flex flex-col gap-3">
        <div>
          <p className="font-semibold">🎉 Free Event - You're All Set!</p>
          <p className="text-sm text-gray-600 mt-1">
            This event is completely free! Just show up at the venue on the event day.
          </p>
          <div className="mt-3 bg-cyan-50 rounded-lg p-3 text-sm">
            <p className="font-medium text-gray-800 mb-1">📅 Event Details:</p>
            <p className="text-gray-700"><strong>Date:</strong> {formatEventDateFull(event)}</p>
            <p className="text-gray-700"><strong>Location:</strong> {event.location || event.address || 'TBD'}</p>
          </div>
          {(event.organizerEmail || event.organizerPhone) && (
            <div className="mt-2 text-sm text-gray-700">
              <p className="font-medium mb-1">Questions? Contact the organizer:</p>
              {event.organizerEmail && <p>📧 {event.organizerEmail}</p>}
              {event.organizerPhone && <p>📞 {event.organizerPhone}</p>}
            </div>
          )}
        </div>
        <button onClick={() => toast.dismiss(t.id)}
          className="px-4 py-2 bg-cyan-500 text-white rounded-lg font-medium hover:bg-cyan-600">
          Got it, thanks!
        </button>
      </div>
    ), { duration: Infinity, icon: '🎉', id: 'free-event-info' });
    return;
  }
};

// ─── Main Component ───────────────────────────────────────────────────────────

// "This is my place", lets a real owner ask to take over a place that was
// listed by someone else. Nothing changes until an admin approves.
function ClaimPlaceBox({ event, currentUser, navigate }) {
  const [state, setState] = useState('loading'); // loading | none | pending | approved | rejected
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', email: '', proof: '' });
  const claimId = currentUser ? `${event.id}_${currentUser.uid}` : null;

  useEffect(() => {
    let live = true;
    (async () => {
      if (!claimId) { if (live) setState('none'); return; }
      try {
        const snap = await getDoc(doc(db, 'place_claims', claimId));
        if (live) setState(snap.exists() ? (snap.data().status || 'pending') : 'none');
      } catch { if (live) setState('none'); }
    })();
    return () => { live = false; };
  }, [claimId]);

  const submit = async () => {
    if (!form.name.trim() || !form.phone.trim() || form.proof.trim().length < 10) {
      toast.error('Please add your name, phone and some proof.');
      return;
    }
    setBusy(true);
    try {
      await setDoc(doc(db, 'place_claims', claimId), {
        placeId: event.id,
        placeTitle: event.title || '',
        userId: currentUser.uid,
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: (form.email || currentUser.email || '').trim(),
        proof: form.proof.trim(),
        status: 'pending',
        createdAt: serverTimestamp(),
      });
      // Alert admins (same email route used for new listings). Best effort.
      fetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'listing_submitted',
          listingKind: 'Ownership claim',
          title: event.title,
          submittedBy: form.name.trim(),
          submitterEmail: form.email || currentUser.email || '',
          listingId: event.id,
        }),
      }).catch(() => {});
      setState('pending');
      setOpen(false);
      toast.success('Claim sent. We will review it and get back to you.');
    } catch (err) {
      console.error(err);
      toast.error('Could not send your claim. Try again.');
    }
    setBusy(false);
  };

  if (state === 'loading') return null;
  const input = 'w-full px-3 py-2.5 border-2 border-gray-200 rounded-xl text-sm focus:outline-none focus:border-cyan-500';
  return (
    <div className="bg-white rounded-xl p-5 mb-6 shadow-sm border border-gray-100">
      <h3 className="font-bold text-gray-900">Is this your place?</h3>
      {state === 'pending' && <p className="text-sm text-amber-700 mt-1">Your claim is being reviewed.</p>}
      {state === 'approved' && <p className="text-sm text-emerald-700 mt-1">Your claim was approved.</p>}
      {state === 'rejected' && <p className="text-sm text-red-600 mt-1">Your claim was not approved. Contact admin@outingstation.com.</p>}
      {state === 'none' && !open && (
        <>
          <p className="text-sm text-gray-500 mt-1">This place was listed by someone else. If you own it, you can claim it.</p>
          <button
            onClick={() => (currentUser ? setOpen(true) : navigate('/login'))}
            className="mt-3 px-4 py-2 rounded-xl bg-cyan-500 text-white text-sm font-bold hover:bg-cyan-600 transition"
          >
            {currentUser ? 'This is my place' : 'Log in to claim'}
          </button>
        </>
      )}
      {state === 'none' && open && (
        <div className="mt-3 space-y-3">
          <input className={input} placeholder="Your full name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
          <input className={input} placeholder="Phone number we can call" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
          <input className={input} placeholder="Email (optional)" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
          <textarea className={input} rows={3} placeholder="Proof you own it: CAC number, link to the business's Instagram or website, or how you can be verified" value={form.proof} onChange={e => setForm({ ...form, proof: e.target.value })} />
          <div className="flex gap-2">
            <button onClick={submit} disabled={busy} className="px-4 py-2 rounded-xl bg-cyan-500 text-white text-sm font-bold disabled:opacity-50">{busy ? 'Sending...' : 'Send claim'}</button>
            <button onClick={() => setOpen(false)} className="px-4 py-2 rounded-xl border-2 border-gray-200 text-sm text-gray-600">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function EventDetails() {
  const { id, slug } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { currentUser } = useAuth();

  // ✅ NEW, same "Open in App" banner as ShortletsPage.jsx /
  // RentARidePage.jsx's equivalent. Shown only when arriving via the
  // short /e/ share link specifically (not /event/:id, the older
  // direct-ID route) and only on an actual phone. main.dart's deep-link
  // handler ALREADY has working 'e'/'event' cases wired in, this
  // banner is the piece that was actually missing, the visible trigger
  // for logic that was otherwise unreachable.
  const [showOpenAppBanner, setShowOpenAppBanner] = useState(
    typeof window !== 'undefined' && location.pathname.startsWith('/e/')
  );
  const isMobileUA = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');

  const handleOpenInApp = () => {
    const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    // ✅ FIXED, was hardcoded to type=event regardless of what
    // actually resolved on this page. An Experience (or a Place, // business/shortlet) reached via the fallback chain would send
    // type=event to the app, which only ever knows how to look
    // something up in the `events` collection, guaranteed to fail
    // for anything else. Uses event.subCategory (already set correctly
    // by the fallback chain above) to send the right type. Also
    // prefers event.shareCode when present, the same code the mobile
    // share buttons generate, falling back to the raw id only if a
    // code was never generated for this specific item.
    // ✅ CHANGED, extended to also detect a business (Resort/
    // Restaurant/other Place), not just Experience vs generic Event.
    // Safe to trust event.subCategory HERE specifically, unlike the
    // mobile equivalent (which trusted an opaque model class I'd never
    // actually seen, and was proven wrong by testing), this exact
    // value is set directly in THIS file's own mapping code just
    // above, a few lines up, which I've directly read and confirmed.
    const deepLinkType = event?.subCategory === 'experiences'
      ? 'experience'
      : event?.subCategory === 'places'
        ? 'place'
        : 'event';
    const deepLinkId = event?.shareCode || slug || id || '';
    const appLink = `outingstation://open?type=${deepLinkType}&id=${encodeURIComponent(deepLinkId)}`;
    const storeLink = isIOS
      ? 'https://apps.apple.com/ng/app/outingstation/id6774141538'
      : 'https://play.google.com/store/apps/details?id=com.outingstation';

    const fallbackTimer = setTimeout(() => { window.location.href = storeLink; }, 1500);
    const onHide = () => {
      if (document.hidden) {
        clearTimeout(fallbackTimer);
        document.removeEventListener('visibilitychange', onHide);
      }
    };
    document.addEventListener('visibilitychange', onHide);
    window.location.href = appLink;
  };

  const [event, setEvent] = useState(null);
  // Other places of the same owner and type (for example, other branches)
  const [branches, setBranches] = useState([]);
  const [gateCodeInput, setGateCodeInput] = useState('');
  const [gateError, setGateError] = useState('');
  const [gateChecking, setGateChecking] = useState(false);
  const [unlockedGroup, setUnlockedGroup] = useState(null);
  const [similarEvents, setSimilarEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);
  const [showShareMenu, setShowShareMenu] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!event || !event.branchOwnerId || !event.branchType) { setBranches([]); return; }
      try {
        const snap = await getDocs(query(collection(db, 'businesses'), where('ownerId', '==', event.branchOwnerId), where('status', '==', 'approved')));
        const list = snap.docs
          .filter(d => d.id !== event.id && d.data().businessType === event.branchType)
          .map(d => ({ id: d.id, name: d.data().businessName, city: d.data().city, area: d.data().area, logo: d.data().logoUrl, shareCode: d.data().shareCode }));
        if (!cancelled) setBranches(list);
      } catch (err) {
        console.error('Could not load other branches:', err);
      }
    };
    run();
    return () => { cancelled = true; };
  }, [event]);

  useEffect(() => {
    loadEventDetails();
    checkIfSaved();
  }, [id, slug, currentUser]);

  useEffect(() => {
    return () => { toast.dismiss(); };
  }, []);

  const handlePurchaseComplete = (tierId, qty) => {
    if (!tierId || !event?.ticketTiers) return;
    setEvent(prev => ({
      ...prev,
      ticketTiers: prev.ticketTiers.map(t =>
        t.id === tierId ? { ...t, sold: (t.sold || 0) + qty } : t
      )
    }));
  };

  const handleRegistrationComplete = (groupSize) => {
    if (!groupSize) return;
    setEvent(prev => ({
      ...prev,
      ticketsSold: (prev.ticketsSold || 0) + groupSize
    }));
  };

  // NEW, same optimistic-update idea, for experience session bookings.
  // Bumps the specific session's bookedSpots in local state immediately
  // after a successful payment, so "X/Y booked" and the "spots left"
  // count update without waiting on a re-fetch (mirrors
  // handlePurchaseComplete's reasoning for tier sold counts exactly, // the webhook may not have finished writing yet).
  const handleSessionBookingComplete = (sessionId, guestCount) => {
    if (!sessionId || !event?.sessions) return;
    setEvent(prev => ({
      ...prev,
      sessions: prev.sessions.map(s =>
        s.id === sessionId ? { ...s, bookedSpots: (s.bookedSpots || 0) + guestCount } : s
      )
    }));
  };

  const handleCheckGateCode = () => {
    const input = gateCodeInput.trim().toUpperCase();
    if (!input) {
      setGateError('Enter your group code');
      return;
    }
    setGateChecking(true);
    setGateError('');

    const groups = event.groupCodes || [];
    const match = groups.find(g => (g.code || '').toUpperCase() === input);

    if (!match) {
      setGateError('That code was not recognized. Double-check it with whoever invited you.');
      setGateChecking(false);
      return;
    }

    const remaining = (match.maxGuests || 0) - (match.usedGuests || 0);
    if (remaining <= 0) {
      setGateError(`"${match.groupName}"'s guest limit has already been reached. Contact the organizer if you think this is a mistake.`);
      setGateChecking(false);
      return;
    }

    setUnlockedGroup(match);
    setGateChecking(false);
  };

  // ✅ FIXED, "Similar Events" used to include events that had already
  // happened, because it only checked category + published status and
  // never looked at the date. This keeps only events that haven't ended
  // yet (an item with no date at all, e.g. a place, is kept).
  const toDate = (v) => (!v ? null : v.toDate ? v.toDate() : new Date(v));

  const isUpcoming = (e) => {
    const d = toDate(e.endDate) || toDate(e.date) || toDate(e.startDate) || toDate(e.eventDate);
    if (!d || isNaN(d)) return true;
    const endOfDay = new Date(d);
    endOfDay.setHours(23, 59, 59, 999);
    return endOfDay >= new Date();
  };

  const loadEventDetails = async () => {
    try {
      setLoading(true);
      let eventData = null;

      // ✅ FIXED, a real, confirmed bug, not something I introduced:
      // this whole four-way fallback chain (events → businesses →
      // shortlets → experiences) was ONLY ever reachable via the `id`
      // param (/event/:id). The `slug` param (/e/:slug) ran a
      // completely SEPARATE, events-only query with no fallback at
      // all, meaning a short /e/ link to a business, shortlet, or
      // experience always failed, even though the exact same document
      // genuinely existed and /event/{id} would have found it
      // correctly. Confirmed directly: a real experience doc,
      // verified to exist in Firestore, still 404'd via /e/{id}
      // because this function never even looked at `slug` for
      // anything beyond the events-only branch below.
      //
      // effectiveId unifies both entry points into the same value, so
      // the ENTIRE chain below (previously untouched, still exactly
      // as it was) now runs identically regardless of which route
      // param actually carried it in.
      const effectiveId = id || slug;

      if (effectiveId) {
        const eventDoc = await getDoc(doc(db, 'events', effectiveId));
        if (eventDoc.exists()) {
          eventData = { id: eventDoc.id, ...eventDoc.data() };
        } else if (slug) {
          // ✅ NEW, only relevant when we arrived via /e/:slug AND the
          // value isn't a raw event doc ID (the common case, a real
          // shared event link embeds a slug like
          // "made-in-africa-built-for-the-world", not a 20-character
          // ID). Tries the genuine slug query BEFORE falling through
          // to businesses/shortlets/experiences below, so a real event
          // slug still resolves via /e/ exactly as it always did, // this fix only ADDS the missing fallback beyond events, it
          // doesn't change events' own resolution at all.
          const slugQuery = await getDocs(query(collection(db, 'events'), where('slug', '==', slug)));
          if (!slugQuery.empty) {
            eventData = { id: slugQuery.docs[0].id, ...slugQuery.docs[0].data() };
          }
        }

        if (!eventData) {
          let bizDoc = await getDoc(doc(db, 'businesses', effectiveId));
          // ✅ NEW, same shareCode fallback as the experiences branch
          // below. Resorts/Restaurants (both resolved as businesses
          // here) share links that embed a shareCode
          // ("resort-name-abc123"), not the raw document ID, a direct
          // fetch by that string never matches.
          if (!bizDoc.exists() && slug) {
            const shareCode = slug.includes('-') ? slug.split('-').pop() : slug;
            const codeQuery = await getDocs(query(collection(db, 'businesses'), where('shareCode', '==', shareCode), where('status', '==', 'approved')));
            if (!codeQuery.empty) bizDoc = codeQuery.docs[0];
          }
          // Links made before a share code existed end with the plain document id.
          if (!bizDoc.exists() && slug && slug.includes('-')) {
            try {
              const tail = await getDoc(doc(db, 'businesses', slug.split('-').pop()));
              if (tail.exists() && tail.data().status === 'approved') bizDoc = tail;
            } catch { /* not a business */ }
          }
          if (bizDoc.exists()) {
            const biz = bizDoc.data();
            const packageImages = [...new Set(
              (biz.pricingTiers || []).map(t => t.image).filter(img => img)
            )];
            eventData = {
              id: bizDoc.id,
              title: biz.businessName,
              description: biz.description || '',
              category: biz.businessType,
              subCategory: 'places',
              location: biz.city || '',
              organizerPhone: biz.whatsappNumber,
              organizerWebsite: /^https?:\/\//i.test(biz.website || '') ? biz.website : null,
              mapLocation: biz.mapsLink || null,
              isFree: biz.isFree !== false,
              price: biz.isFree === false ? (biz.price || null) : null,
              imageUrl: biz.logoUrl,
              images: [...(biz.placeImages || []), ...packageImages],
              status: 'published',
              ownerVerified: true,
              branchOwnerId: biz.ownerId || null,
              branchType: biz.businessType || null,
              openingTime: biz.openingTime || null,
              closingTime: biz.closingTime || null,
              openingDays: biz.openingDays || [],
            };
          } else {
            const shortletDoc = await getDoc(doc(db, 'shortlets', effectiveId));
            if (shortletDoc.exists()) {
              const listing = shortletDoc.data();
              const priceType = listing.priceType || 'night';
              const priceSuffix = priceType === 'hour' ? '/hour' : priceType === 'day' ? '/day' : '/night';
              const statsLine = [
                listing.bedrooms != null ? `${listing.bedrooms} bed${listing.bedrooms === 1 ? '' : 's'}` : null,
                listing.bathrooms != null ? `${listing.bathrooms} bath${listing.bathrooms === 1 ? '' : 's'}` : null,
                listing.maxGuests != null ? `up to ${listing.maxGuests} guests` : null,
                priceType === 'hour' && listing.minHours ? `min. ${listing.minHours}hrs` : null,
                (listing.amenities || []).length > 0 ? listing.amenities.join(' · ') : null,
              ].filter(Boolean).join(' · ');
              eventData = {
                id: shortletDoc.id,
                title: listing.title,
                description: [statsLine, listing.description].filter(Boolean).join('\n\n'),
                category: 'Shortlet',
                subCategory: 'places',
                location: [listing.area, listing.city].filter(Boolean).join(', '),
                organizerName: listing.agencyName,
                organizerPhone: listing.whatsappNumber,
                mapLocation: listing.mapsLink || null,
                isFree: false,
                price: listing.price || null,
                priceSuffix,
                imageUrl: (listing.images || [])[0] || null,
                images: listing.images || [],
                status: 'published',
              };
            } else {
              // Experience listings live in their own top-level
              // `experiences` collection (published there by admin
              // approval, same as events/places, no business account
              // required to submit, same as events). Without this
              // fourth fallback, every experience link 404'd the same
              // way shortlets did before that fallback was added, the
              // id lookup chain never reached them. Fields not native
              // to the generic event/place shape (pricePerPerson,
              // sessions, included, toBring, bookingMethod,
              // bankAccount) are kept as-is rather than mapped into
              // event-shaped fields, since SessionBookingSection and
              // the sidebar below read them directly off
              // `event.sessions` / `event.pricePerPerson`.
              let expDoc = await getDoc(doc(db, 'experiences', effectiveId));
              // ✅ NEW, closes a real mismatch I introduced myself:
              // both mobile share buttons (experiences_screen.dart's
              // _shareExperience and event_details_screen.dart's
              // _getShareUrlForEvent) and the web grid card now
              // generate a genuine shareCode-based link
              // ("slug-abc123"), but this fallback only ever tried a
              // DIRECT document-ID fetch, which a shareCode string
              // was never going to match, since it isn't the
              // document's actual Firestore ID. Confirmed via a real
              // test: sharing an experience correctly produced
              // "/e/fggg-2jhn40", which then infinite-redirected back
              // to /events because this exact lookup never found it.
              // Falls back to a shareCode QUERY when the direct fetch
              // comes back empty, mirroring exactly how
              // ShortletsPage.jsx / RentARidePage.jsx already resolve
              // their own shareCode-based short links.
              if (!expDoc.exists() && slug) {
                const shareCode = slug.includes('-') ? slug.split('-').pop() : slug;
                const codeQuery = await getDocs(query(collection(db, 'experiences'), where('shareCode', '==', shareCode)));
                if (!codeQuery.empty) expDoc = codeQuery.docs[0];
              }
              if (!expDoc.exists()) { navigate('/events'); return; }
              const exp = expDoc.data();
              eventData = {
                id: expDoc.id,
                title: exp.title,
                description: exp.description || '',
                category: exp.category,
                subCategory: 'experiences',
                city: exp.city,
                location: exp.city || '',
                address: exp.address || '',
                mapLocation: exp.mapsLink || null,
                organizerName: exp.organizerName || null,
                organizerPhone: exp.organizerPhone || null,
                organizerEmail: exp.organizerEmail || null,
                isFree: false,
                imageUrl: exp.imageUrl || (exp.images || [])[0] || null,
                images: exp.images || [],
                status: 'published',
                // Experience-specific fields, read directly by
                // SessionBookingSection and the sidebar price block
                pricePerPerson: exp.pricePerPerson || 0,
                minGuests: exp.minGuests || 1,
                maxGuests: exp.maxGuests || null,
                sessions: exp.sessions || [],
                included: exp.included || [],
                toBring: exp.toBring || [],
                bookingMethod: exp.bookingMethod || 'contact',
              };
            }
          }
        }
      }

      setEvent(eventData);

      const eventsSnapshot = await getDocs(collection(db, 'events'));
      const similar = eventsSnapshot.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(e => e.id !== eventData.id && e.category === eventData.category && e.status === 'published' && isUpcoming(e))
        .slice(0, 3);
      setSimilarEvents(similar);
    } catch (err) {
      console.error('Error loading event:', err);
    }
    setLoading(false);
  };

  const checkIfSaved = async () => {
    if (!currentUser) { setSaved(false); return; }
    try {
      const userDoc = await getDoc(doc(db, 'users', currentUser.uid));
      if (userDoc.exists()) {
        setSaved((userDoc.data().savedEvents || []).includes(id || event?.id));
      }
    } catch (err) {
      console.error('Error checking saved status:', err);
    }
  };

  const handleSaveToggle = async () => {
    if (!currentUser) {
      toast.error('Please login to save events', { icon: '🔒' });
      setTimeout(() => navigate('/login'), 1000);
      return;
    }
    try {
      const userRef = doc(db, 'users', currentUser.uid);
      const eventId = event?.id;
      if (saved) {
        await updateDoc(userRef, { savedEvents: arrayRemove(eventId) });
        setSaved(false);
        toast.success('Event removed from saved', { icon: '💔' });
      } else {
        await updateDoc(userRef, { savedEvents: arrayUnion(eventId) });
        setSaved(true);
        toast.success('Event saved!', { icon: '❤️' });
      }
    } catch (err) {
      console.error('Error toggling save:', err);
      toast.error('Failed to save. Try again.', { icon: '❌' });
    }
  };

  // ✅ FIXED, was falling back to /event/{id} (the raw Firestore ID,
  // no short link at all) whenever event.slug was missing, which is
  // ALWAYS the case for an Experience or a Place, since only genuine
  // Events have a real slug field. A THIRD separate spot with the same
  // underlying issue already fixed for the card link and the "Open in
  // App" banner. Now genuinely GENERATES a shareCode on the spot for a
  // real experience (checked by actual document existence in the
  // `experiences` collection, not a mapped field like subCategory,
  // which a mobile-side bug already proved unreliable to trust) rather
  // than just hoping one already exists. Made async to support the
  // Firestore write this needs.
  const slugify = (str) => (str || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

  // ✅ NEW, shared helper, used for both Experience and Business
  // (Resort/Restaurant/Place) share codes, avoiding duplicating this
  // logic a third time. Checks real document existence directly,
  // same lesson learned from the mobile fix, never trust a mapped
  // field like subCategory when a direct check is just as cheap and
  // completely unambiguous.
  const getOrCreateShareCode = async (collectionName, id) => {
    const docRef = doc(db, collectionName, id);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return null;
    let code = snap.data().shareCode;
    if (!code) {
      code = Array.from({ length: 6 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
      await updateDoc(docRef, { shareCode: code });
    }
    return code;
  };

  const handleShare = async (platform) => {
    let shareUrl;
    if (event?.slug) {
      shareUrl = `https://www.outingstation.com/e/${event.slug}`;
    } else {
      try {
        // Tries Experience first, then Business, whichever this
        // event.id actually belongs to. Only one will ever match.
        const code = (await getOrCreateShareCode('experiences', event.id)) || (await getOrCreateShareCode('businesses', event.id));
        shareUrl = code
          ? `https://www.outingstation.com/e/${slugify(event.title)}-${code}`
          : `https://www.outingstation.com/event/${event.id}`;
      } catch (err) {
        console.error('Error generating share code:', err);
        shareUrl = `https://www.outingstation.com/event/${event.id}`;
      }
    }
    const text = `Check out this event: ${event.title}`;
    const shareUrls = {
      facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`,
      twitter: `https://twitter.com/intent/tweet?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(text)}`,
      whatsapp: `https://wa.me/?text=${encodeURIComponent(text + ' ' + shareUrl)}`,
      linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}`,
    };
    if (platform === 'copy') {
      navigator.clipboard.writeText(shareUrl);
      toast.success('Link copied!', { icon: '📋' });
    } else {
      window.open(shareUrls[platform], '_blank');
    }
    setShowShareMenu(false);
  };

  if (loading) {
    return (
      <>
        <SEO />
        <div className="min-h-screen bg-gray-50">
          <Navbar />
          <div className="flex justify-center items-center py-20">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-500"></div>
          </div>
          <Footer />
        </div>
      </>
    );
  }

  if (!event) {
    return (
      <>
        <SEO title="Event Not Found - OutingStation" />
        <div className="min-h-screen bg-gray-50">
          <Navbar />
          <div className="max-w-4xl mx-auto px-4 py-20 text-center">
            <h1 className="text-2xl font-bold text-gray-900 mb-4">Event Not Found</h1>
            <Link to="/events" className="text-cyan-500 hover:underline">Back to Events</Link>
          </div>
          <Footer />
        </div>
      </>
    );
  }

  const isPlace = event.subCategory === 'places';
  // Organizer social links (Instagram, TikTok...). Only real http(s) links show.
  const SOCIAL_LABELS = { instagram: 'Instagram', tiktok: 'TikTok', x: 'X', facebook: 'Facebook', youtube: 'YouTube' };
  const socialEntries = Object.entries(event.socialLinks || {})
    .filter(([k, v]) => SOCIAL_LABELS[k] && typeof v === 'string' && /^https?:\/\//i.test(v));
  const hasSocialLinks = socialEntries.length > 0;
  // NEW, experience flag, used throughout the render below the same
  // way isPlace already is: swaps in SessionBookingSection instead of
  // TicketPurchaseSection/FreeRegistrationSection, and adjusts the
  // sidebar's price block and CTA button label.
  const isExperience = event.subCategory === 'experiences';
  const eventDate = formatEventDateFull(event);
  const eventTime = formatEventTime(event);
  const hasOutingStationTicketing = event.ticketingOption === 'outingstation' && event.ticketingEnabled;
  const hasFreeRegistration = event.ticketingOption === 'free_registration' && event.ticketingEnabled;
  const hasTiers = event.hasTicketTiers && event.ticketTiers?.length > 0;
  const isCodeGated = event.visibility === 'private' && event.privacyMode === 'code_gated';
  const canonicalUrl = event.slug
    ? `https://www.outingstation.com/e/${event.slug}`
    : `https://www.outingstation.com/event/${event.id}`;

  return (
    <>
      <SEO
        title={`${event.title} - OutingStation`}
        description={event.description?.substring(0, 155) || `Join ${event.title} - an amazing ${isPlace ? 'place' : isExperience ? 'experience' : 'event'} in ${event.location || 'Nigeria'}`}
        image={event.imageUrl}
        url={canonicalUrl}
        type="article"
        keywords={`${event.category}, ${event.location}, ${isPlace ? 'places' : isExperience ? 'experiences' : 'events'} Nigeria, ${event.eventType || ''} events, ${event.isFree ? 'free events' : 'paid events'}`}
      />

      <div className="min-h-screen bg-gray-50">
        <Navbar />

        {/* ✅ NEW, "Open in App" banner, only shown for a real phone
            visitor arriving via the short /e/ share link. Dismissible, never forced. */}
        {showOpenAppBanner && isMobileUA && (
          <div className="bg-gray-900 text-white px-4 py-3 flex items-center justify-between gap-3">
            <p className="text-sm font-semibold">Open this in the OutingStation app for the best experience</p>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button onClick={handleOpenInApp} className="bg-cyan-400 text-gray-900 text-xs font-bold px-4 py-2 rounded-lg">
                Open in App
              </button>
              <button onClick={() => setShowOpenAppBanner(false)} className="text-gray-400 text-lg px-1" aria-label="Dismiss">×</button>
            </div>
          </div>
        )}

        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <button onClick={() => navigate(-1)} className="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6 transition">
            <ArrowLeft size={20} />
            <span>Back</span>
          </button>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">

            <div className="lg:col-span-2">
              <EventImageCarousel event={event} isPlace={isPlace} />
              {(hasOutingStationTicketing || hasFreeRegistration || isExperience) && (
  <div
    onClick={() => {
      document.getElementById('ticket-purchase-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }}
    className="cursor-pointer mb-4 flex items-center justify-center gap-2 bg-gradient-to-r from-cyan-400 to-cyan-500 text-white px-4 py-2.5 rounded-xl font-semibold text-sm shadow-md"
    style={{ animation: 'pulse-banner 1.8s ease-in-out infinite' }}
  >
    <Ticket size={16} />
    <span>
      {isExperience
        ? 'Pick a session below to book'
        : hasFreeRegistration
        ? 'Register for free, scroll down'
        : hasTiers ? 'Select your ticket type below' : 'Get your ticket, scroll down'}
    </span>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
      <path d="M12 5v14M5 12l7 7 7-7"/>
    </svg>
    <style>{`
      @keyframes pulse-banner {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.75; transform: scale(0.98); }
      }
    `}</style>
  </div>
)}

              {branches.length > 0 && (
                <div className="mb-6 rounded-2xl border border-gray-200 bg-white p-4">
                  <p className="text-sm font-bold text-gray-900 mb-3">Other branches</p>
                  <div className="flex gap-3 overflow-x-auto pb-1">
                    {branches.map(b => (
                      <Link key={b.id} to={`/event/${b.id}`} className="flex-shrink-0 w-44 rounded-xl border border-gray-200 overflow-hidden hover:border-cyan-400 transition">
                        {b.logo ? <img src={b.logo} alt={b.name} className="w-full h-24 object-cover" /> : <div className="w-full h-24 bg-gray-100" />}
                        <div className="p-2">
                          <p className="text-xs font-semibold text-gray-900 line-clamp-1">{b.name}</p>
                          <p className="text-xs text-gray-500 line-clamp-1">{[b.area, b.city].filter(Boolean).join(', ')}</p>
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-start justify-between mb-6">
                <div className="flex-1">
                  <h1 className="text-3xl sm:text-4xl font-bold text-gray-900">{event.title}</h1>
                  {isPlace && placeBadge(event) && (
                    <span className={`mt-2 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${placeBadge(event) === 'government' ? 'bg-emerald-50 text-emerald-700' : 'bg-cyan-50 text-cyan-700'}`}>
                      <BadgeCheck size={13} /> {placeBadge(event) === 'government' ? 'Government facility' : 'Verified Owner'}
                    </span>
                  )}
                </div>
                <div className="flex gap-2 ml-4">
                  <button onClick={handleSaveToggle}
                    className={`p-3 rounded-full transition ${saved ? 'bg-red-50 text-red-500' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                    {saved ? <Heart size={24} className="fill-current" /> : <Heart size={24} />}
                  </button>
                  <div className="relative">
                    <button onClick={() => setShowShareMenu(!showShareMenu)}
                      className="p-3 bg-gray-100 text-gray-600 rounded-full hover:bg-gray-200 transition">
                      <Share2 size={24} />
                    </button>
                    {showShareMenu && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setShowShareMenu(false)}></div>
                        <div className="absolute right-0 mt-2 w-48 bg-white rounded-lg shadow-lg border border-gray-200 py-2 z-50">
                          <button onClick={() => handleShare('facebook')} className="w-full px-4 py-2 text-left hover:bg-gray-100 text-sm">Share on Facebook</button>
                          <button onClick={() => handleShare('twitter')} className="w-full px-4 py-2 text-left hover:bg-gray-100 text-sm">Share on Twitter</button>
                          <button onClick={() => handleShare('whatsapp')} className="w-full px-4 py-2 text-left hover:bg-gray-100 text-sm">Share on WhatsApp</button>
                          <button onClick={() => handleShare('linkedin')} className="w-full px-4 py-2 text-left hover:bg-gray-100 text-sm">Share on LinkedIn</button>
                          <hr className="my-2" />
                          <button onClick={() => handleShare('copy')} className="w-full px-4 py-2 text-left hover:bg-gray-100 text-sm">Copy Link</button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-xl p-6 mb-6 shadow-sm">
                <h2 className="text-xl font-bold text-gray-900 mb-4">About This {isPlace ? 'Place' : isExperience ? 'Experience' : 'Event'}</h2>
                <p className="text-gray-700 leading-relaxed whitespace-pre-line">
                  {event.description || 'No description available.'}
                </p>
              </div>

              {/* NEW, What's Included / What to Bring, experience-only.
                  Sits right after the description, same spot Additional
                  Information sits for events below. */}
              {isExperience && (event.included?.length > 0 || event.toBring?.length > 0) && (
                <div className="bg-white rounded-xl p-6 mb-6 shadow-sm grid sm:grid-cols-2 gap-6">
                  {event.included?.length > 0 && (
                    <div>
                      <h3 className="text-sm font-bold text-gray-900 mb-3 flex items-center gap-1.5">✅ What's Included</h3>
                      <ul className="space-y-1.5">
                        {event.included.map((item, i) => (
                          <li key={i} className="text-sm text-gray-600 flex items-start gap-1.5">
                            <span className="text-emerald-500 mt-0.5">•</span> {item}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {event.toBring?.length > 0 && (
                    <div>
                      <h3 className="text-sm font-bold text-gray-900 mb-3 flex items-center gap-1.5">🎒 What to Bring</h3>
                      <ul className="space-y-1.5">
                        {event.toBring.map((item, i) => (
                          <li key={i} className="text-sm text-gray-600 flex items-start gap-1.5">
                            <span className="text-cyan-500 mt-0.5">•</span> {item}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {isCodeGated && !unlockedGroup && (
                <div id="ticket-purchase-section" className="bg-white rounded-2xl p-6 mb-6 shadow-sm border-2 border-purple-100">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-2xl">🔑</span>
                    <h2 className="text-lg font-bold text-gray-900">This event needs a group code</h2>
                  </div>
                  <p className="text-sm text-gray-500 mb-4">Enter the code shared with you by the organizer or the person who invited you.</p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={gateCodeInput}
                      onChange={(e) => { setGateCodeInput(e.target.value); if (gateError) setGateError(''); }}
                      onKeyDown={(e) => e.key === 'Enter' && handleCheckGateCode()}
                      placeholder="e.g. SARAHSFAMILY7X2"
                      className={`flex-1 px-4 py-3 border-2 rounded-xl text-sm font-mono tracking-wider uppercase focus:outline-none transition ${gateError ? 'border-red-300 bg-red-50' : 'border-gray-200 focus:border-purple-500'}`}
                    />
                    <button
                      onClick={handleCheckGateCode}
                      disabled={gateChecking}
                      className="px-6 py-3 bg-gradient-to-r from-purple-600 to-pink-600 text-white rounded-xl text-sm font-bold hover:from-purple-700 hover:to-pink-700 transition disabled:opacity-50 flex-shrink-0"
                    >
                      {gateChecking ? '...' : 'Unlock'}
                    </button>
                  </div>
                  {gateError && <p className="text-xs text-red-500 mt-2 font-semibold">{gateError}</p>}
                </div>
              )}

              {isCodeGated && unlockedGroup && (
                <div className="bg-purple-50 border border-purple-200 rounded-xl px-4 py-3 mb-4 flex items-center gap-2">
                  <span className="text-lg">✅</span>
                  <p className="text-sm text-purple-700">
                    Unlocked as <strong>{unlockedGroup.groupName}</strong>, up to {(unlockedGroup.maxGuests || 0) - (unlockedGroup.usedGuests || 0)} more guest(s) can register with this code.
                  </p>
                </div>
              )}

              {event.visibility === 'private' && event.privacyMode === 'invite_only' && (
                <div className="bg-purple-50 border-2 border-purple-200 rounded-2xl p-6 mb-6 text-center">
                  <p className="text-2xl mb-2">💌</p>
                  <p className="font-bold text-gray-900">This is an invite-only event</p>
                  <p className="text-sm text-gray-500 mt-1">If you were invited, check your email for your ticket and QR code. No registration needed here.</p>
                </div>
              )}

              {/* NEW, Experience session booking. Its own top-level
                  branch (not folded into the outingstation-ticketing
                  check below) since experiences never carry
                  ticketingOption at all, bookingMethod is the
                  equivalent field, and 'contact' vs 'outingstation'
                  is handled inside SessionBookingSection itself. */}
              {isExperience && (
                <div id="ticket-purchase-section" className="mb-6">
                  <SessionBookingSection
                    experience={event}
                    currentUser={currentUser}
                    onBookingComplete={handleSessionBookingComplete}
                  />
                </div>
              )}

              {hasOutingStationTicketing && !isExperience && !(event.visibility === 'private' && event.privacyMode === 'invite_only') && (!isCodeGated || unlockedGroup) && (
                <div id="ticket-purchase-section" className="mb-6">
                  {event.salesPaused ? (
                    <div className="bg-amber-50 border-2 border-amber-200 rounded-xl p-6 text-center">
                      <p className="font-bold text-amber-800">Ticket sales are paused</p>
                      <p className="text-sm text-amber-700 mt-1">The organizer has paused sales for now. Check back soon.</p>
                    </div>
                  ) : (
                    <TicketPurchaseSection event={event} currentUser={currentUser} navigate={navigate} onPurchaseComplete={handlePurchaseComplete} invitedGroup={isCodeGated ? unlockedGroup : null} />
                  )}
                </div>
              )}

              {hasFreeRegistration && !isExperience && !(event.visibility === 'private' && event.privacyMode === 'invite_only') && (!isCodeGated || unlockedGroup) && (
                <div id="ticket-purchase-section" className="mb-6">
                  <FreeRegistrationSection event={event} currentUser={currentUser} onRegistrationComplete={handleRegistrationComplete} invitedGroup={isCodeGated ? unlockedGroup : null} />
                </div>
              )}

              {isPlace && event.isSelfListed === false && event.id && (
                <ClaimPlaceBox event={event} currentUser={currentUser} navigate={navigate} />
              )}

              {!isExperience && <VendorStandsSection event={event} currentUser={currentUser} navigate={navigate} />}

              {(event.university || event.platform || event.religionType) && (
                <div className="bg-white rounded-xl p-6 mb-6 shadow-sm">
                  <h2 className="text-xl font-bold text-gray-900 mb-4">Additional Information</h2>
                  <div className="space-y-3">
                    {event.university && (
                      <div className="flex items-center gap-3">
                        <span className="font-semibold text-gray-700">University:</span>
                        <span className="text-gray-600">{event.university}</span>
                      </div>
                    )}
                    {event.platform && (
                      <div className="flex items-center gap-3">
                        <span className="font-semibold text-gray-700">Platform:</span>
                        <span className="text-gray-600">{event.platform}</span>
                      </div>
                    )}
                    {event.platformLink && (
                      <div className="flex items-center gap-3">
                        <span className="font-semibold text-gray-700">Join Link:</span>
                        <a href={event.platformLink} target="_blank" rel="noopener noreferrer"
                          className="text-cyan-500 hover:underline flex items-center gap-1">
                          Join Meeting <ExternalLink size={16} />
                        </a>
                      </div>
                    )}
                    {event.religionType && (
                      <div className="flex items-center gap-3">
                        <span className="font-semibold text-gray-700">Religion:</span>
                        <span className="text-gray-600">{event.religionType}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {(event.organizerName || event.organizerEmail || event.organizerPhone || event.organizerWebsite || hasSocialLinks) && (
                <div className="bg-white rounded-xl p-6 mb-6 shadow-sm">
                  <h2 className="text-xl font-bold text-gray-900 mb-4">
                    {isPlace ? 'Contact Information' : isExperience ? 'Host' : 'Organizer'}
                  </h2>
                  <div className="space-y-3">
                    {event.organizerName && (
                      <div className="flex items-center gap-3">
                        <Users size={20} className="text-gray-400" />
                        <span className="text-gray-700">{event.organizerName}</span>
                      </div>
                    )}
                    {event.organizerEmail && (
                      <div className="flex items-center gap-3">
                        <Mail size={20} className="text-gray-400" />
                        <a href={`mailto:${event.organizerEmail}`} className="text-cyan-500 hover:underline">{event.organizerEmail}</a>
                      </div>
                    )}
                    {event.organizerPhone && (
                      <div className="flex items-center gap-3">
                        <Phone size={20} className="text-gray-400" />
                        <a href={`tel:${event.organizerPhone}`} className="text-cyan-500 hover:underline">{event.organizerPhone}</a>
                      </div>
                    )}
                    {hasSocialLinks && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {socialEntries.map(([key, url]) => (
                          <a key={key} href={url} target="_blank" rel="noopener noreferrer"
                            className="px-3 py-1.5 rounded-full bg-cyan-50 text-cyan-600 text-sm font-semibold hover:bg-cyan-100 transition">
                            {SOCIAL_LABELS[key]}
                          </a>
                        ))}
                      </div>
                    )}
                    {event.organizerWebsite && (
                      <div className="flex items-center gap-3">
                        <Globe size={20} className="text-gray-400" />
                        <a href={event.organizerWebsite} target="_blank" rel="noopener noreferrer"
                          className="text-cyan-500 hover:underline">Visit Website</a>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-1">
              <div className="bg-white rounded-xl p-6 shadow-lg sticky top-6">
                <h2 className="text-xl font-bold text-gray-900 mb-6">
                  {isPlace ? 'Place Details' : isExperience ? 'Experience Details' : 'Event Details'}
                </h2>
                <div className="space-y-4 mb-6">
                  {/* NEW, experiences show their next upcoming session
                      date here instead of a single fixed date, since an
                      experience can have many sessions across many days */}
                  {isExperience ? (
                    <div className="flex items-start gap-3">
                      <Calendar size={20} className="text-cyan-500 mt-1 flex-shrink-0" />
                      <div>
                        <p className="font-semibold text-gray-900 text-sm">Sessions</p>
                        <p className="text-gray-600 text-sm">
                          {(event.sessions || []).length > 0
                            ? `${event.sessions.length} session${event.sessions.length !== 1 ? 's' : ''} available`
                            : 'No sessions scheduled yet'}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-3">
                      <Calendar size={20} className="text-cyan-500 mt-1 flex-shrink-0" />
                      <div>
                        <p className="font-semibold text-gray-900 text-sm">{isPlace ? 'Availability' : 'Date'}</p>
                        <p className="text-gray-600 text-sm">{eventDate}</p>
                      </div>
                    </div>
                  )}
                  {!isExperience && eventTime && eventTime !== 'TBD' && (
                    <div className="flex items-start gap-3">
                      <Clock size={20} className="text-cyan-500 mt-1 flex-shrink-0" />
                      <div>
                        <p className="font-semibold text-gray-900 text-sm">{isPlace ? 'Hours' : 'Time'}</p>
                        <p className="text-gray-600 text-sm">{eventTime}</p>
                      </div>
                    </div>
                  )}
                  <div className="flex items-start gap-3">
                    <MapPin size={20} className="text-cyan-500 mt-1 flex-shrink-0" />
                    <div className="flex-1">
                      <p className="font-semibold text-gray-900 text-sm">Location</p>
                      {event.address ? (
                        <>
                          <p className="text-gray-600 text-sm mb-1">{event.address}</p>
                          {event.location && <p className="text-gray-500 text-xs mb-2">📍 {event.location}</p>}
                        </>
                      ) : (
                        <p className="text-gray-600 text-sm mb-2">{event.location || 'Online'}</p>
                      )}
                      {(event.mapLocation || event.address) && event.location?.toLowerCase() !== 'online' && (
                        <button onClick={() => openInMaps(event)}
                          className="text-cyan-500 text-xs font-medium hover:underline flex items-center gap-1">
                          <Navigation size={14} />
                          Open in Maps
                        </button>
                      )}
                    </div>
                  </div>
                  {/* Map preview with distance, walking and driving time.
                      Hidden for online events, webinars and shortlets (a
                      shortlet's exact address stays private until booked),
                      and hides itself if no location can be found. */}
                  {event.location?.toLowerCase() !== 'online' && event.eventType !== 'webinar' && event.category !== 'Shortlet' &&
                    (event.mapLocation || event.address || event.location) && (
                    <LocationMapCard
                      mapsLink={event.mapLocation}
                      address={event.address}
                      name={event.title}
                      city={[event.location, event.city].filter((v, i, a) => v && a.indexOf(v) === i).join(', ')}
                    />
                  )}
                  {event.location?.toLowerCase() !== 'online' && event.eventType !== 'webinar' && event.category !== 'Shortlet' && (
                    <Link
                      to={`/book-a-ride?to=${encodeURIComponent(event.address || event.location || '')}&event=${event.id}&title=${encodeURIComponent(event.title || '')}${String(event.mapLocation || '').startsWith('http') ? `&link=${encodeURIComponent(event.mapLocation)}` : ''}`}
                      className="flex items-center justify-between gap-3 p-4 bg-cyan-50 border border-cyan-100 rounded-xl hover:bg-cyan-100 transition"
                    >
                      <span className="text-sm font-semibold text-gray-900">Book a ride to this {isPlace ? 'place' : 'event'}</span>
                      <span className="text-sm font-bold text-cyan-600">Book</span>
                    </Link>
                  )}
                  <div className="flex items-start gap-3">
                    <DollarSign size={20} className="text-cyan-500 mt-1 flex-shrink-0" />
                    <div className="flex-1">
                      <p className="font-semibold text-gray-900 text-sm">{isPlace ? 'Entry Fee' : isExperience ? 'Price' : 'Price'}</p>
                      {/* NEW, experience price is always per-person,
                          shown plainly rather than routed through the
                          tier/free-registration/external ladder below
                          (none of which apply to experiences) */}
                      {isExperience ? (
                        <p className="text-gray-600 text-sm">
                          <span className="font-semibold">₦{Number(event.pricePerPerson || 0).toLocaleString()}</span>
                          <span className="text-gray-400"> /person</span>
                        </p>
                      ) : hasTiers ? (
                        <div className="space-y-1 mt-1">
                          {event.ticketTiers.slice(0, 4).map((tier, i) => (
                            <div key={i} className="flex justify-between items-center">
                              <span className="text-gray-600 text-xs">{tier.name}</span>
                              <span className="font-semibold text-xs text-cyan-600">₦{Number(tier.price).toLocaleString()}</span>
                            </div>
                          ))}
                          {event.ticketTiers.length > 4 && (
                            <p className="text-xs text-gray-400">+{event.ticketTiers.length - 4} more tiers</p>
                          )}
                        </div>
                      ) : hasFreeRegistration ? (
                        <p className="text-gray-600 text-sm">
                          <span className="text-emerald-600 font-semibold">Free · Registration Required</span>
                        </p>
                      ) : (
                        <p className="text-gray-600 text-sm">
                          {hasOutingStationTicketing ? (
                            <span className="font-semibold">₦{event.ticketPrice?.toLocaleString()}</span>
                          ) : event.ticketingOption === 'external' ? (
                            event.price > 0 ? (
                              <span className="font-semibold">₦{event.price.toLocaleString()}</span>
                            ) : event.isFree ? (
                              <span className="text-emerald-600 font-semibold">Free</span>
                            ) : (
                              <span className="font-semibold">See external link</span>
                            )
                          ) : event.isFree ? (
                            <span className="text-emerald-600 font-semibold">Free</span>
                          ) : (
                            <span className="font-semibold">
                              ₦{event.price?.toLocaleString() || 'Contact Organizer'}
                              {event.priceSuffix || ''}
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  <button
                    onClick={() => handleRegister(event, currentUser, navigate)}
                    className="w-full bg-gradient-to-r from-cyan-400 to-cyan-500 text-white py-3 rounded-xl font-semibold hover:shadow-lg transition flex items-center justify-center gap-2"
                  >
                    <CheckCircle size={20} />
                    {isExperience
                      ? 'Book a Session'
                      : hasFreeRegistration
                      ? 'Register'
                      : hasOutingStationTicketing
                      ? (hasTiers ? 'Select Ticket' : 'Buy Tickets')
                      : isPlace ? (event.category === 'Shortlet' ? 'Book Now' : 'Get Info')
                      : (event.isFree ? 'Register' : 'Buy Tickets')}
                  </button>

                  <button
                    onClick={handleSaveToggle}
                    className={`w-full py-3 rounded-xl font-semibold transition flex items-center justify-center gap-2 ${
                      saved ? 'bg-red-50 text-red-500 border-2 border-red-200' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    <Bookmark size={20} className={saved ? 'fill-current' : ''} />
                    {saved ? 'Saved' : `Save ${isPlace ? 'Place' : isExperience ? 'Experience' : 'Event'}`}
                  </button>

                  {!currentUser && (
                    <p className="text-xs text-center text-gray-400">
                      <Link to="/signup" className="text-cyan-500 hover:underline font-medium">
                        Create an account
                      </Link>{' '}
                      to save events & get personalized picks
                    </p>
                  )}

                  <Link
                    to="/campus-events"
                    className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold text-purple-600 border-2 border-purple-100 hover:bg-purple-50 transition"
                  >
                    🎓 Browse Campus Events
                  </Link>
                </div>
              </div>
            </div>
          </div>

          {similarEvents.length > 0 && (
            <div className="mt-12">
              <h2 className="text-2xl font-bold text-gray-900 mb-6">Similar Events</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {similarEvents.map((similar) => (
                  <Link
                    key={similar.id}
                    to={similar.slug ? `/e/${similar.slug}` : `/event/${similar.id}`}
                    className="bg-white rounded-xl overflow-hidden shadow-md hover:shadow-xl transition group"
                  >
                    <div className="relative h-48">
                      <img
                        src={similar.imageUrl || 'https://images.unsplash.com/photo-1540575467063-178a50c2df87?w=600&q=80'}
                        alt={similar.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                      />
                      {similar.isFree && (
                        <span className="absolute top-3 right-3 bg-emerald-500 text-white text-xs px-3 py-1 rounded-lg font-semibold">Free</span>
                      )}
                    </div>
                    <div className="p-4">
                      <h3 className="font-bold text-gray-900 mb-2 group-hover:text-cyan-500 transition line-clamp-2">{similar.title}</h3>
                      <div className="flex items-center gap-2 text-sm text-gray-600">
                        <Calendar size={14} />
                        <span>{formatEventDateFull(similar)}</span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </main>

        <Footer />
      </div>
    </>
  );
}