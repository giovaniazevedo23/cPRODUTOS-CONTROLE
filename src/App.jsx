import React, { useState, useEffect, useRef } from 'react';
import './App.css';

import { collection, query, where, onSnapshot, getDoc, getDocs, doc, setDoc, updateDoc, deleteDoc, addDoc } from 'firebase/firestore';
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, signOut, deleteUser, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, verifyPasswordResetCode, confirmPasswordReset } from 'firebase/auth';
import logo from './assets/logo.jpg';
import { db, auth } from './firebase';
import emailjs from '@emailjs/browser';
import { Bell, Headset, User, ShoppingBag, Package, History, CreditCard, ShoppingCart, Search, Heart, Sparkles, Smartphone, Home, Tag, LogOut, Star, MapPin, FileText, ArrowLeft, MessageCircle, Ticket, Download, ShieldCheck, Eye, EyeOff, Trash2, CheckCircle2, Mail, X, Wrench, Calendar } from 'lucide-react';
import AppInstallBanner, { isRunningInAndroidApp } from './components/AppInstallBanner';
import ResetPasswordPage from './components/ResetPasswordPage';

function SwipeDismissCard({ onDismiss, children }) {
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [removing, setRemoving] = useState(false);
  const startRef = useRef({ x: 0, y: 0, locked: null });

  const handleTouchStart = (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    startRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, locked: null };
    setDragging(true);
  };

  const handleTouchMove = (e) => {
    if (!dragging || !e.touches || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - startRef.current.x;
    const dy = e.touches[0].clientY - startRef.current.y;
    if (startRef.current.locked === null) {
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
        startRef.current.locked = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      }
    }
    if (startRef.current.locked === 'x') {
      setOffsetX(dx);
    }
  };

  const handleTouchEnd = () => {
    setDragging(false);
    if (startRef.current.locked === 'x' && Math.abs(offsetX) >= 85) {
      setRemoving(true);
      setOffsetX(offsetX > 0 ? 360 : -360);
      setTimeout(() => onDismiss?.(), 170);
    } else {
      setOffsetX(0);
    }
    startRef.current.locked = null;
  };

  const opacity = removing ? 0 : Math.max(0.25, 1 - Math.abs(offsetX) / 220);

  return (
    <div style={{ position: 'relative', overflow: 'hidden', borderRadius: '14px', width: '100%', boxSizing: 'border-box' }}>
      {Math.abs(offsetX) > 12 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: '#fee2e2',
            color: '#b91c1c',
            display: 'flex',
            alignItems: 'center',
            justifyContent: offsetX > 0 ? 'flex-start' : 'flex-end',
            padding: '0 1rem',
            fontSize: '0.78rem',
            fontWeight: 700,
            borderRadius: '14px'
          }}
        >
          {Math.abs(offsetX) >= 85 ? 'Solte para remover' : 'Arraste para remover'}
        </div>
      )}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={{
          transform: `translateX(${offsetX}px)`,
          opacity,
          transition: dragging ? 'none' : 'transform 0.2s ease, opacity 0.2s ease',
          touchAction: 'pan-y',
          width: '100%',
          boxSizing: 'border-box'
        }}
      >
        {children}
      </div>
    </div>
  );
}

const maskCpfLocal = (value) => {
  if (!value) return '';
  if (String(value).includes('***')) return String(value);
  const digits = String(value).replace(/\D/g, '');
  if (digits.length === 11) return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  return String(value);
};

// Gera apenas dica mascarada (2 primeiros caracteres + asteriscos) — NUNCA salva a senha real!
const makePasswordHint = (pwd) => {
  const s = String(pwd || '');
  if (s.length < 2) return '';
  return `${s.slice(0, 2)}${'*'.repeat(Math.max(6, s.length - 2))}`;
};

const slugifyStoreName = (raw) => {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
};

const isValidCpfLocal = (rawCpf) => {
  const cpf = String(rawCpf || '').replace(/\D/g, '');
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += parseInt(cpf.charAt(i), 10) * (10 - i);
  let rev = 11 - (sum % 11);
  if (rev === 10 || rev === 11) rev = 0;
  if (rev !== parseInt(cpf.charAt(9), 10)) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += parseInt(cpf.charAt(i), 10) * (11 - i);
  rev = 11 - (sum % 11);
  if (rev === 10 || rev === 11) rev = 0;
  return rev === parseInt(cpf.charAt(10), 10);
};

const stripUndefined = (obj) => {
  const out = {};
  Object.entries(obj || {}).forEach(([k, v]) => {
    if (v !== undefined) out[k] = v;
  });
  return out;
};

// Mantém apenas campos leves e seguros para sincronização em nuvem (Firestore) entre celulares
const sanitizeItemForCloud = (item) => {
  if (!item || typeof item !== 'object') return null;
  const rawImg = (Array.isArray(item.imageUrls) && item.imageUrls[0]) || item.imageUrl || '';
  const safeImg = typeof rawImg === 'string' && rawImg.length <= 150000 ? rawImg : '';
  return stripUndefined({
    id: item.id || item.sku || '',
    sku: item.sku || '',
    name: item.name || 'Produto',
    price: Number(item.price || 0),
    originalPrice: item.originalPrice !== undefined && item.originalPrice !== null ? Number(item.originalPrice) : undefined,
    isOffer: !!item.isOffer,
    quantity: Number(item.quantity || 0),
    category: item.category || '',
    companyCnpj: item.companyCnpj || '',
    imageUrl: safeImg,
    imageUrls: safeImg ? [safeImg] : [],
    cartQuantity: item.cartQuantity !== undefined ? Number(item.cartQuantity) : undefined,
    salesperson: item.salesperson || undefined,
    freeShipping: item.freeShipping !== undefined ? !!item.freeShipping : undefined,
    deliveryDays: item.deliveryDays !== undefined ? Number(item.deliveryDays) : undefined,
    sold: item.sold !== undefined ? Number(item.sold) : undefined,
    description: item.description || undefined,
    specifications: Array.isArray(item.specifications) && item.specifications.length > 0 ? item.specifications.slice(0, 30) : undefined,
    includesService: item.includesService !== undefined ? !!item.includesService : undefined,
    serviceName: item.serviceName || undefined,
    serviceDescription: item.serviceDescription || undefined,
    serviceDuration: item.serviceDuration || undefined,
    servicePrice: item.servicePrice !== undefined ? Number(item.servicePrice) : undefined,
    servicePaymentOnSpot: item.servicePaymentOnSpot !== undefined ? !!item.servicePaymentOnSpot : undefined,
  });
};

const formatCardNumber = (value) => {
  const v = value.replace(/\D/g, '').substring(0, 16);
  const parts = [];
  for (let i = 0; i < v.length; i += 4) {
    parts.push(v.substring(i, i + 4));
  }
  return parts.join(' ');
};
const getStatusConfig = (quantity) => {
  if (quantity <= 0) return { label: 'Esgotado', color: 'var(--danger)', bg: '#fef2f2' };
  if (quantity <= 15) return { label: 'Disponível', color: 'var(--warning)', bg: '#fffbeb' };
  return { label: 'Em Estoque', color: 'var(--success)', bg: '#ecfdf5' };
};

function Countdown({ endsAt }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [endsAt]);
  const diff = Math.max(0, new Date(endsAt).getTime() - now);
  const h = Math.floor(diff / 3600000).toString().padStart(2, '0');
  const m = Math.floor((diff % 3600000) / 60000).toString().padStart(2, '0');
  const s = Math.floor((diff % 60000) / 1000).toString().padStart(2, '0');
  return (
    <div style={{ display: 'flex', gap: '0.25rem', alignItems: 'center', fontWeight: 'bold' }}>
      <span style={{ background: '#333', color: 'white', padding: '0.2rem 0.4rem', borderRadius: '4px' }}>{h}</span>
      <span style={{ color: '#333' }}>:</span>
      <span style={{ background: '#333', color: 'white', padding: '0.2rem 0.4rem', borderRadius: '4px' }}>{m}</span>
      <span style={{ color: '#333' }}>:</span>
      <span style={{ background: '#333', color: 'white', padding: '0.2rem 0.4rem', borderRadius: '4px' }}>{s}</span>
    </div>
  );
}

function App() {
  const [customerInfo, setCustomerInfo] = useState(() => JSON.parse(localStorage.getItem('vitrine_customer')) || null);
  const [loginMode, setLoginMode] = useState('login'); // 'login' | 'register'
  const [loginForm, setLoginForm] = useState({ name: '', cnpj: '', phone: '', cpf: '', email: '', password: '', birthday: '', acceptedTerms: false });
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [authFeedback, setAuthFeedback] = useState(null);
  const [isAuthLoading, setIsAuthLoading] = useState(false);
  const [isEmailVerified, setIsEmailVerified] = useState(true);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [showCheckoutDataModal, setShowCheckoutDataModal] = useState(false);
  const [pendingCheckoutMode, setPendingCheckoutMode] = useState(null);
  const [checkoutForm, setCheckoutForm] = useState({ cpf: '', zip: '', address: '', neighborhood: '', city: '', state: '' });
  const [isSavingCheckoutData, setIsSavingCheckoutData] = useState(false);
  const [infinitePayLoading, setInfinitePayLoading] = useState(false);
  const [infinitePayStatusModal, setInfinitePayStatusModal] = useState(null); // { state: 'checking' | 'paid' | 'pending' | 'error', orderNsu, message, receiptUrl, checkoutUrl }
  // Verificação obrigatória por Código de 6 dígitos (OTP) no ato do cadastro
  const [otpChallenge, setOtpChallenge] = useState(null); // { email, code, expiresAt, attempts, pendingData }
  const [otpInput, setOtpInput] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(0);
  // Redefinição de senha em página própria e separada (/redefinir-senha)
  const [passwordResetChallenge, setPasswordResetChallenge] = useState(null); // { status: 'checking'|'ready'|'invalid'|'success', oobCode, email, errorMsg, successMsg }
  const [isConfirmingReset, setIsConfirmingReset] = useState(false);

  // Sistema de Notificações (Celular + Central dentro do App)
  const [storeNotifications, setStoreNotifications] = useState([]);
  const [showNotificationsModal, setShowNotificationsModal] = useState(false);
  const [notifFilterTab, setNotifFilterTab] = useState('todas'); // 'todas' | 'mensagens' | 'pedidos' | 'promocoes'
  const [liveReplyToast, setLiveReplyToast] = useState(null); // { dealId, sender, text }
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => {
    try {
      if (typeof window !== 'undefined' && window.GesteAndroid?.isNotificationsEnabled) {
        return !!window.GesteAndroid.isNotificationsEnabled();
      }
      if (typeof window !== 'undefined' && 'Notification' in window) {
        return Notification.permission === 'granted' && localStorage.getItem('vitrine_notif_enabled') !== 'false';
      }
    } catch {}
    return false;
  });
  const [notifBannerDismissed, setNotifBannerDismissed] = useState(() => {
    try { return localStorage.getItem('vitrine_notif_banner_dismissed') === '1'; } catch { return false; }
  });
  const [lastNotifReadMs, setLastNotifReadMs] = useState(() => {
    try { return Number(localStorage.getItem('vitrine_notif_last_read_ms') || 0); } catch { return 0; }
  });
  const [dismissedNotifIds, setDismissedNotifIds] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('vitrine_dismissed_notifs') || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch { return []; }
  });
  const dismissNotification = (id) => {
    if (!id) return;
    setDismissedNotifIds(prev => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id].slice(-300);
      try { localStorage.setItem('vitrine_dismissed_notifs', JSON.stringify(next)); } catch {}
      return next;
    });
  };
  const sessionStartMsRef = useRef(Date.now());
  const pushedNotifIdsRef = useRef(new Set());
  const sessionCpfRef = useRef('');
  const cloudSyncReadyRef = useRef(false);
  const applyingFromCloudRef = useRef(false);
  const lastSyncedUidRef = useRef('');
  const lastCloudDigestRef = useRef('');

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const t = setInterval(() => setOtpCooldown(c => (c > 0 ? c - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [otpCooldown]);
  const [urlStoreParam] = useState(() => {
    try {
      const host = (window.location.hostname || '').toLowerCase();
      if (host.endsWith('.geste.app.br')) {
        const sub = host.slice(0, -'.geste.app.br'.length);
        if (sub && !sub.includes('.') && !['www', 'painel', 'app', 'loja', 'gestao', 'admin'].includes(sub)) {
          sessionStorage.setItem('geste_loja_locked_slug', sub);
          return sub;
        }
      }
      const pathMatch = (window.location.pathname || '').match(/^\/(?:loja|empresa)\/([a-zA-Z0-9_-]+)/i);
      if (pathMatch && pathMatch[1]) {
        const found = pathMatch[1].toLowerCase();
        sessionStorage.setItem('geste_loja_locked_slug', found);
        return found;
      }
      const p = new URLSearchParams(window.location.search);
      const qVal = (p.get('loja') || p.get('empresa') || p.get('store') || '').trim().toLowerCase();
      if (qVal) {
        sessionStorage.setItem('geste_loja_locked_slug', qVal);
        return qVal;
      }
      return (sessionStorage.getItem('geste_loja_locked_slug') || '').trim().toLowerCase();
    } catch {
      return '';
    }
  });
  const insideApp = isRunningInAndroidApp();
  const [authReadyState, setAuthReadyState] = useState({ resolved: false, uid: '' });

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        setAuthReadyState({ resolved: true, uid: fbUser.uid });
        setIsEmailVerified(!!fbUser.emailVerified);
        // Restaura sessão automaticamente caso o localStorage tenha sido limpo no WebView/navegador
        setCustomerInfo(prev => {
          if (prev && (prev.uid || prev.email || prev.cpf)) return prev;
          return prev;
        });
        const cachedRaw = localStorage.getItem('vitrine_customer');
        if (!cachedRaw) {
          try {
            const snap = await getDoc(doc(db, 'clientes', fbUser.uid));
            const data = snap.exists() ? snap.data() : {};
            const restored = stripUndefined({
              uid: fbUser.uid,
              name: data.name || fbUser.displayName || (fbUser.email || '').split('@')[0] || 'Cliente',
              email: (data.email || fbUser.email || '').toLowerCase(),
              phone: data.phone || '',
              birthday: data.birthday || '',
              cpfMasked: data.cpfMasked || maskCpfLocal(data.cpf || ''),
              cpfEncrypted: data.cpfEncrypted || '',
              cpfHash: data.cpfHash || '',
              cpf: data.cpfMasked || data.cpf || '',
              cnpj: data.cnpj || '',
              address: data.address || '',
              neighborhood: data.neighborhood || '',
              zip: data.zip || '',
              city: data.city || '',
              state: data.state || '',
              profileImage: data.profileImage || fbUser.photoURL || '',
              emailVerifiedByOtp: data.emailVerifiedByOtp !== undefined ? data.emailVerifiedByOtp : !!fbUser.emailVerified,
            });
            setCustomerInfo(restored);
          } catch (err) {
            console.warn('Falha ao restaurar perfil da sessão:', err);
          }
        }
      } else {
        setAuthReadyState({ resolved: true, uid: '' });
        setIsEmailVerified(true);
        // Se havia sessão antiga/inválida no cache mas o Firebase Auth não está autenticado, volta ao login limpo
        try {
          if (localStorage.getItem('vitrine_customer')) {
            localStorage.removeItem('vitrine_customer');
            setCustomerInfo(null);
          }
        } catch {}
      }
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    if (insideApp) {
      document.documentElement.classList.add('is-android-app');
      document.body.classList.add('is-android-app');
    }
  }, [insideApp]);

  useEffect(() => {
    // Keep-alive para evitar que o servidor do Render entre em suspensão
    const keepAlive = setInterval(() => {
      fetch('/').catch(() => {});
    }, 5 * 60 * 1000); // 5 minutos
    
    // Rastreamento de acessos ao site de compras
    if (customerInfo && customerInfo.cnpj) {
      if (!sessionStorage.getItem('visited')) {
        sessionStorage.setItem('visited', 'true');
        import('firebase/firestore').then(({ addDoc, collection }) => {
          addDoc(collection(db, 'pageViews'), {
            companyCnpj: customerInfo.cnpj,
            timestamp: new Date().toISOString()
          }).catch(console.error);
        });
      }
    }
    
    return () => clearInterval(keepAlive);
  }, [customerInfo]);
  
  const [catalog, setCatalog] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [deals, setDeals] = useState([]);
  const [users, setUsers] = useState([]);
  const [reviews, setReviews] = useState([]);
  
  const [cart, setCart] = useState(() => JSON.parse(localStorage.getItem('vitrine_cart')) || []);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [checkoutMethod, setCheckoutMethod] = useState('PIX');
  const [serviceScheduleDate, setServiceScheduleDate] = useState(() => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return tomorrow.toISOString().slice(0, 10);
  });
  const [serviceScheduleTime, setServiceScheduleTime] = useState('09:00');
  const [serviceScheduleNotes, setServiceScheduleNotes] = useState('');
  const [isSchedulingService, setIsSchedulingService] = useState(false);
  
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState(null);
  const [selectedSalesperson, setSelectedSalesperson] = useState('');
  const [productQuestions, setProductQuestions] = useState([]);
  const [newProductQuestion, setNewProductQuestion] = useState('');
  const [isPostingQuestion, setIsPostingQuestion] = useState(false);
  const [fulfillmentType, setFulfillmentType] = useState('entrega'); // 'entrega' | 'retirada'
  const [selectedPickupUnit, setSelectedPickupUnit] = useState('');
  const [productViewQty, setProductViewQty] = useState(1);
  const [shippingZipInput, setShippingZipInput] = useState('');
  const [shippingCalcState, setShippingCalcState] = useState({ loading: false, result: null, error: '' });
  const [sendSupportCopyByEmail, setSendSupportCopyByEmail] = useState(true);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [showSupportModal, setShowSupportModal] = useState(false);
  const [supportModalTab, setSupportModalTab] = useState('abrir'); // 'abrir' | 'meus'
  const [supportCategory, setSupportCategory] = useState('Dúvida sobre Produto ou Entrega');
  const [supportOrderId, setSupportOrderId] = useState('');
  const [supportMessage, setSupportMessage] = useState('');
  const [supportAttachment, setSupportAttachment] = useState(null);
  const [mySupportTickets, setMySupportTickets] = useState([]);
  const [ticketReplyDrafts, setTicketReplyDrafts] = useState({});
  const [isReplyingTicket, setIsReplyingTicket] = useState('');
  const [chatAttachment, setChatAttachment] = useState(null);
  const [isSupportSending, setIsSupportSending] = useState(false);
  const [reviewData, setReviewData] = useState({ salesperson: '', stars: 5, comment: '' });
  const [viewingProfile, setViewingProfile] = useState(null); // Vendedor
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileData, setProfileData] = useState({ name: '', email: '', phone: '', birthday: '', address: '', neighborhood: '', zip: '', city: '', state: '', profileImage: '' });
  const [showMyProfile, setShowMyProfile] = useState(false);
  const [showMeusPedidosModal, setShowMeusPedidosModal] = useState(false);
  const DEFAULT_STORE_SLOTS = ['08:00', '09:00', '10:00', '11:00', '14:00', '15:00', '16:00', '17:00'];
  const [myServiceOrders, setMyServiceOrders] = useState([]);
  const [showMyServicesModal, setShowMyServicesModal] = useState(false);
  const [servicesModalTab, setServicesModalTab] = useState('lista'); // 'lista' | 'abrir'
  const [isSubmittingClientOs, setIsSubmittingClientOs] = useState(false);
  const [bookedSlotsState, setBookedSlotsState] = useState({ loading: false, bookedSlots: [], nextTicketNumber: 1 });
  const [osRatingDrafts, setOsRatingDrafts] = useState({}); // { [osId]: { stars, comment, saving } }
  const [clientOsForm, setClientOsForm] = useState({
    selectedProductId: '',
    serviceName: '',
    serviceDetails: '',
    unitName: '',
    scheduledDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    scheduledTime: '',
    address: '',
  });
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isCategoryMenuOpen, setIsCategoryMenuOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('');
  const [activeTab, setActiveTab] = useState('produtos'); // produtos, ofertas, cupons
  const [viewingDeal, setViewingDeal] = useState(null);
  
  const [favorites, setFavorites] = useState(() => JSON.parse(localStorage.getItem('vitrine_favorites')) || []);
  const toggleFavorite = (item) => {
    setFavorites(prev => {
      const exists = prev.find(f => f.sku === item.sku);
      const newFavs = exists ? prev.filter(f => f.sku !== item.sku) : [...prev, item];
      localStorage.setItem('vitrine_favorites', JSON.stringify(newFavs));
      return newFavs;
    });
  };

  // Módulo de Pagamento com Cartão
  const [savedCards, setSavedCards] = useState(() => JSON.parse(localStorage.getItem('vitrine_saved_cards')) || []);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showCardCheckout, setShowCardCheckout] = useState(false);
  const [showMpCardForm, setShowMpCardForm] = useState(false);
  const [isMpFormMounted, setIsMpFormMounted] = useState(false);
  const mpCardFormRef = useRef(null);
  const [selectedCard, setSelectedCard] = useState(null);
  const [installments, setInstallments] = useState(1);
  const [isCardLoading, setIsCardLoading] = useState(false);
  const [cardForm, setCardForm] = useState({ number: '', holder: '', expiry: '', cvv: '', type: 'credit' });
  const [showAddCardForm, setShowAddCardForm] = useState(false);

  const [pixPayment, setPixPayment] = useState(null);
  const [isPixLoading, setIsPixLoading] = useState(false);

  const [viewingProduct, setViewingProduct] = useState(null);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [productReviews, setProductReviews] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [reviewForm, setReviewForm] = useState(null);
  const [sellerReviewForm, setSellerReviewForm] = useState(null);
  const [internalChat, setInternalChat] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchHistory, setSearchHistory] = useState(() => JSON.parse(localStorage.getItem('vitrine_search_history')) || []);
  const [showSearchHistory, setShowSearchHistory] = useState(false);
  const [viewedProductsHistory, setViewedProductsHistory] = useState(() => JSON.parse(localStorage.getItem('vitrine_viewed_history')) || []);
  const [showViewedHistoryModal, setShowViewedHistoryModal] = useState(false);
  const [showOpinionsModal, setShowOpinionsModal] = useState(false);

  const isCustomerDeal = (d) => {
    if (!customerInfo || !d) return false;
    if (customerInfo.uid && d.customerUid && d.customerUid === customerInfo.uid) return true;
    if (customerInfo.email && d.customerEmail && d.customerEmail.toLowerCase() === customerInfo.email.toLowerCase()) return true;
    if (customerInfo.cpf && d.customerCpf && d.customerCpf === customerInfo.cpf) return true;
    if (customerInfo.name && d.client && d.client === customerInfo.name) return true;
    return false;
  };

  const unreadSellerReplyDeals = deals.filter(d => {
    if (!isCustomerDeal(d) || !Array.isArray(d.messages) || d.messages.length === 0) return false;
    const lastNonSystem = [...d.messages].reverse().find(m => m.role !== 'system');
    return lastNonSystem?.role === 'admin' && !d.clientRead;
  });

  const sellerReplyHistoryDeals = deals
    .filter(d => isCustomerDeal(d) && Array.isArray(d.messages) && d.messages.some(m => m.role === 'admin'))
    .sort((a, b) => {
      const aLast = [...a.messages].reverse().find(m => m.role === 'admin');
      const bLast = [...b.messages].reverse().find(m => m.role === 'admin');
      return new Date(bLast?.date || b.date || 0).getTime() - new Date(aLast?.date || a.date || 0).getTime();
    });

  const visibleSellerReplies = sellerReplyHistoryDeals.filter((deal) => {
    const lastAdminMsg = [...(deal.messages || [])].reverse().find(m => m.role === 'admin');
    const key = `reply-${deal.id}-${lastAdminMsg?.date || '0'}`;
    return !dismissedNotifIds.includes(key);
  });

  const visibleStoreNotifications = storeNotifications.filter(n => !dismissedNotifIds.includes(`store-${n.id}`));

  const unreadDealsCount = unreadSellerReplyDeals.length;

  const hasNfeNotification = customerInfo ? deals.some(d => isCustomerDeal(d) && d.nfeNotification) : false;
  const visibleHasNfeNotification = hasNfeNotification && !dismissedNotifIds.includes('nfe-alert');

  const unreadStoreNotifsCount = visibleStoreNotifications.filter(n => (Number(n.createdAtMs) || 0) > lastNotifReadMs).length;
  const totalUnreadBellCount = unreadStoreNotifsCount + unreadSellerReplyDeals.length + (visibleHasNfeNotification ? 1 : 0);

  const handleClearAllNotifications = () => {
    const idsToDismiss = [];
    visibleSellerReplies.forEach((deal) => {
      const lastAdminMsg = [...(deal.messages || [])].reverse().find(m => m.role === 'admin');
      idsToDismiss.push(`reply-${deal.id}-${lastAdminMsg?.date || '0'}`);
      if (!deal.clientRead) {
        updateDoc(doc(db, 'deals', deal.id), { clientRead: true }).catch(() => {});
      }
    });
    visibleStoreNotifications.forEach(n => idsToDismiss.push(`store-${n.id}`));
    if (visibleHasNfeNotification) idsToDismiss.push('nfe-alert');
    if (idsToDismiss.length === 0) return;
    setDismissedNotifIds(prev => {
      const next = Array.from(new Set([...prev, ...idsToDismiss])).slice(-300);
      try { localStorage.setItem('vitrine_dismissed_notifs', JSON.stringify(next)); } catch {}
      return next;
    });
    const now = Date.now();
    setLastNotifReadMs(now);
    try { localStorage.setItem('vitrine_notif_last_read_ms', String(now)); } catch {}
  };

  // Dispara notificação no celular/navegador + toast ao vivo quando o vendedor responde o cliente
  useEffect(() => {
    if (!customerInfo || unreadSellerReplyDeals.length === 0) return;
    unreadSellerReplyDeals.forEach((deal) => {
      const lastAdminMsg = [...(deal.messages || [])].reverse().find(m => m.role === 'admin');
      if (!lastAdminMsg) return;
      const msgTime = new Date(lastAdminMsg.date || 0).getTime();
      const notifId = `seller-reply-${deal.id}-${lastAdminMsg.date}`;
      if (msgTime > sessionStartMsRef.current && !pushedNotifIdsRef.current.has(notifId)) {
        triggerDeviceNotification({
          id: notifId,
          title: `Nova resposta de ${lastAdminMsg.sender || 'Vendedor'}`,
          body: lastAdminMsg.text || 'Você recebeu uma nova mensagem no seu atendimento.',
          type: 'message'
        });
        setLiveReplyToast({
          dealId: deal.id,
          sender: lastAdminMsg.sender || 'Vendedor',
          text: lastAdminMsg.text || 'Nova mensagem no atendimento'
        });
      }
    });
  }, [deals, customerInfo?.uid, notificationsEnabled]);

  useEffect(() => {
    if (!liveReplyToast) return;
    const t = setTimeout(() => setLiveReplyToast(null), 7000);
    return () => clearTimeout(t);
  }, [liveReplyToast]);

  const handleOpenDealChatFromNotif = async (dealId) => {
    setShowNotificationsModal(false);
    setLiveReplyToast(null);
    setInternalChat({ dealId, msg: '' });
    try {
      await updateDoc(doc(db, 'deals', dealId), { clientRead: true });
    } catch {}
  };

  const triggerDeviceNotification = (notif) => {
    if (!notif || !notificationsEnabled) return;
    const notifId = notif.id || String(notif.createdAtMs || Date.now());
    if (pushedNotifIdsRef.current.has(notifId)) return;
    pushedNotifIdsRef.current.add(notifId);
    try {
      if (window.GesteAndroid?.showNotification) {
        window.GesteAndroid.showNotification(notifId, notif.title || 'GESTE Loja', notif.body || '', notif.type || 'promo');
        return;
      }
      if ('Notification' in window && Notification.permission === 'granted') {
        const n = new Notification(notif.title || 'GESTE Loja', {
          body: notif.body || '',
          icon: logo,
          tag: notifId
        });
        n.onclick = () => {
          window.focus();
          setShowNotificationsModal(true);
        };
      }
    } catch (err) {
      console.warn('Falha ao disparar notificação no dispositivo:', err);
    }
  };

  const handleOpenNotificationsCenter = () => {
    setShowNotificationsModal(true);
    const now = Date.now();
    setLastNotifReadMs(now);
    try { localStorage.setItem('vitrine_notif_last_read_ms', String(now)); } catch {}
  };

  const handleToggleNotifications = async (desiredState) => {
    const target = typeof desiredState === 'boolean' ? desiredState : !notificationsEnabled;
    if (window.GesteAndroid?.setNotificationsEnabled) {
      if (customerInfo?.cnpj && window.GesteAndroid?.setWatchedCompanyCnpj) {
        window.GesteAndroid.setWatchedCompanyCnpj(customerInfo.cnpj);
      }
      window.GesteAndroid.setNotificationsEnabled(target);
      if (!target) {
        setNotificationsEnabled(false);
        try { localStorage.setItem('vitrine_notif_enabled', 'false'); } catch {}
      }
      return;
    }

    if (insideApp) {
      alert('Para receber notificações direto na barra do celular mesmo fora do app, atualize o aplicativo GESTE Loja para a nova versão (v1.2.0). As notificações dentro do app continuam ativas!');
      return;
    }

    if (!('Notification' in window)) {
      alert('Seu navegador não suporta notificações do sistema. Você ainda pode ver todas as novidades aqui na Central de Notificações!');
      return;
    }

    if (!target) {
      setNotificationsEnabled(false);
      try { localStorage.setItem('vitrine_notif_enabled', 'false'); } catch {}
      return;
    }

    try {
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (perm === 'granted') {
        setNotificationsEnabled(true);
        setNotifBannerDismissed(true);
        try {
          localStorage.setItem('vitrine_notif_enabled', 'true');
          localStorage.setItem('vitrine_notif_banner_dismissed', '1');
        } catch {}
        new Notification('Notificações ativadas!', {
          body: 'Você será avisado sobre novos produtos, cupons liberados e ofertas da GESTE Loja.',
          icon: logo
        });
      } else {
        setNotificationsEnabled(false);
        alert('Permissão de notificações bloqueada no navegador. Para ativar, libere notificações nas configurações do site.');
      }
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    window.onGesteNotificationPermissionChanged = (granted) => {
      const isOn = !!granted;
      setNotificationsEnabled(isOn);
      try {
        localStorage.setItem('vitrine_notif_enabled', isOn ? 'true' : 'false');
        if (isOn) {
          localStorage.setItem('vitrine_notif_banner_dismissed', '1');
          setNotifBannerDismissed(true);
        }
      } catch {}
    };
    window.onGesteOpenNotifications = () => {
      handleOpenNotificationsCenter();
    };
    return () => {
      delete window.onGesteNotificationPermissionChanged;
      delete window.onGesteOpenNotifications;
    };
  }, []);

  useEffect(() => {
    if (customerInfo?.cnpj && window.GesteAndroid?.setWatchedCompanyCnpj) {
      try { window.GesteAndroid.setWatchedCompanyCnpj(customerInfo.cnpj); } catch {}
    }
  }, [customerInfo?.cnpj]);

  const [purchaseItem, setPurchaseItem] = useState(null);
  const [purchaseQuantity, setPurchaseQuantity] = useState(1);

  useEffect(() => {
    const unsubComp = onSnapshot(
      collection(db, 'companies'),
      (snap) => {
        setCompanies(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      },
      (err) => console.warn('Aviso ao ouvir empresas:', err?.code || err)
    );

    if (!customerInfo || !customerInfo.cnpj || !authReadyState.resolved || !authReadyState.uid) {
      return () => { unsubComp(); };
    }

    const itemsQ = query(collection(db, 'items'), where('companyCnpj', '==', customerInfo.cnpj));
    const unsubItems = onSnapshot(
      itemsQ,
      (snap) => {
        setCatalog(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      },
      (err) => console.warn('Aviso ao ouvir produtos:', err?.code || err)
    );

    const activeUid = authReadyState.uid || customerInfo.uid || '';
    const dealsQ = activeUid
      ? query(collection(db, 'deals'), where('customerUid', '==', activeUid))
      : query(collection(db, 'deals'), where('companyCnpj', '==', customerInfo.cnpj));
    const unsubDeals = onSnapshot(
      dealsQ,
      (snap) => {
        const storeCnpjDigits = String(customerInfo.cnpj || '').replace(/\D/g, '');
        const list = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter(d => !storeCnpjDigits || !d.companyCnpj || String(d.companyCnpj).replace(/\D/g, '') === storeCnpjDigits);
        setDeals(list);
      },
      (err) => console.warn('Aviso ao ouvir pedidos:', err?.code || err)
    );

    const usersQ = query(collection(db, 'users'), where('companyCnpj', '==', customerInfo.cnpj));
    const unsubUsers = onSnapshot(
      usersQ,
      (snap) => {
        setUsers(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      },
      () => {}
    );

    const unsubReviews = onSnapshot(
      collection(db, 'reviews'),
      (snap) => {
        setReviews(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      },
      (err) => console.warn('Aviso ao ouvir avaliações:', err?.code || err)
    );

    const unsubProductReviews = onSnapshot(
      collection(db, 'product_reviews'),
      (snap) => {
        setProductReviews(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      },
      (err) => console.warn('Aviso ao ouvir avaliações de produtos:', err?.code || err)
    );
    
    const unsubCoupons = onSnapshot(
      query(collection(db, 'coupons'), where('companyCnpj', '==', customerInfo.cnpj)),
      (snap) => {
        setCoupons(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      },
      (err) => console.warn('Aviso ao ouvir cupons:', err?.code || err)
    );

    const unsubNotifications = onSnapshot(
      query(collection(db, 'notifications'), where('companyCnpj', '==', customerInfo.cnpj)),
      (snap) => {
        const list = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0));
        setStoreNotifications(list);

        // Dispara notificação real no celular/navegador para novidades chegadas após abrir o app
        list.forEach(item => {
          const ts = Number(item.createdAtMs) || 0;
          if (ts > sessionStartMsRef.current && !pushedNotifIdsRef.current.has(item.id)) {
            triggerDeviceNotification(item);
          }
        });
      },
      (err) => console.warn('Aviso ao ouvir notificações:', err?.message || err)
    );

    let osByUid = [];
    let osByEmail = [];
    const mergeMyServiceOrders = () => {
      const storeCnpjDigits = String(customerInfo.cnpj || '').replace(/\D/g, '');
      const map = new Map();
      [...osByEmail, ...osByUid].forEach(o => {
        const oDigits = String(o.companyCnpj || '').replace(/\D/g, '');
        if (storeCnpjDigits && oDigits && oDigits !== storeCnpjDigits) return;
        map.set(o.id, o);
      });
      const merged = Array.from(map.values()).sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      setMyServiceOrders(merged);
    };

    const currentStoreCnpjDigits = String(customerInfo.cnpj || '').replace(/\D/g, '');
    const currentUidForOs = authReadyState.uid || auth.currentUser?.uid || customerInfo.uid || '';
    const currentEmailForOs = String(auth.currentUser?.email || customerInfo.email || '').trim().toLowerCase();
    const unsubOsUid = currentUidForOs
      ? onSnapshot(
          query(collection(db, 'service_orders'), where('customerUid', '==', currentUidForOs)),
          (snap) => {
            osByUid = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            mergeMyServiceOrders();
          },
          (err) => console.warn('Aviso ao ouvir service_orders (uid):', err?.code || err)
        )
      : () => {};
    const unsubOsEmail = currentEmailForOs
      ? onSnapshot(
          query(collection(db, 'service_orders'), where('customerEmail', '==', currentEmailForOs)),
          (snap) => {
            osByEmail = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            mergeMyServiceOrders();
          },
          (err) => console.warn('Aviso ao ouvir service_orders (email):', err?.code || err)
        )
      : () => {};

    // Chamados de suporte e solicitações de cancelamento do cliente
    let ticketsByUid = [];
    let ticketsByEmail = [];
    const mergeMyTickets = () => {
      const map = new Map();
      [...ticketsByUid, ...ticketsByEmail].forEach((t) => {
        if (!t?.id) return;
        if (currentStoreCnpjDigits && t.companyCnpj && String(t.companyCnpj).replace(/\D/g, '') !== currentStoreCnpjDigits) return;
        map.set(t.id, t);
      });
      setMySupportTickets((prev) => {
        const mergedMap = new Map();
        // Preserva chamados carregados do servidor caso o listener parcial ainda esteja sincronizando
        prev.forEach((p) => {
          if (p?.id && p._fromServer) mergedMap.set(p.id, p);
        });
        map.forEach((v, k) => mergedMap.set(k, v));
        return Array.from(mergedMap.values()).sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
      });
    };
    const unsubTicketsUid = currentUidForOs
      ? onSnapshot(
          query(collection(db, 'support_tickets'), where('customerUid', '==', currentUidForOs)),
          (snap) => {
            ticketsByUid = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            mergeMyTickets();
          },
          (err) => console.warn('Aviso ao ouvir support_tickets (uid):', err?.code || err)
        )
      : () => {};
    const unsubTicketsEmail = currentEmailForOs
      ? onSnapshot(
          query(collection(db, 'support_tickets'), where('customerEmail', '==', currentEmailForOs)),
          (snap) => {
            ticketsByEmail = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            mergeMyTickets();
          },
          (err) => console.warn('Aviso ao ouvir support_tickets (email):', err?.code || err)
        )
      : () => {};

    // Perguntas e Respostas nos anúncios dos produtos (estilo Mercado Livre)
    const unsubProductQuestions = onSnapshot(
      collection(db, 'product_questions'),
      (snap) => {
        const list = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter(q => !currentStoreCnpjDigits || !q.companyCnpj || String(q.companyCnpj).replace(/\D/g, '') === currentStoreCnpjDigits)
          .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        setProductQuestions(list);
      },
      (err) => console.warn('Aviso ao ouvir product_questions:', err?.code || err)
    );

    return () => { unsubItems(); unsubComp(); unsubDeals(); unsubUsers(); unsubReviews(); unsubProductReviews(); unsubCoupons(); unsubNotifications(); unsubOsUid(); unsubOsEmail(); unsubTicketsUid(); unsubTicketsEmail(); unsubProductQuestions(); };
  }, [customerInfo, authReadyState.resolved, authReadyState.uid]);

  // Busca autenticada de chamados via servidor (garante exibição em Meus Chamados mesmo com cache/regras)
  const loadMySupportTicketsFromServer = async () => {
    try {
      const fbUser = auth.currentUser;
      if (!fbUser) return;
      const idToken = await fbUser.getIdToken();
      const storeCnpjDigits = String(activeStoreCompany?.cnpj || customerInfo?.cnpj || '').replace(/\D/g, '');
      const qs = storeCnpjDigits ? `?companyCnpj=${encodeURIComponent(storeCnpjDigits)}` : '';
      const resp = await fetch(`/api/store/my-tickets${qs}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data?.ok && Array.isArray(data.tickets)) {
        setMySupportTickets((prev) => {
          const map = new Map();
          prev.forEach((t) => { if (t?.id) map.set(t.id, t); });
          data.tickets.forEach((t) => { if (t?.id) map.set(t.id, { ...t, _fromServer: true }); });
          return Array.from(map.values()).sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
        });
      }
    } catch (err) {
      console.warn('Aviso ao sincronizar chamados via servidor:', err?.message || err);
    }
  };

  useEffect(() => {
    if (showSupportModal && authReadyState.resolved && auth.currentUser) {
      loadMySupportTicketsFromServer();
    }
  }, [showSupportModal, supportModalTab, authReadyState.resolved, authReadyState.uid]);

  // Envio de e-mail transacional anti-spam (prioriza Resend autenticado no servidor, com fallback seguro EmailJS)
  const sendEmailPreferServer = async ({ to, subject, html, replyTo, fromName, companyCnpj }) => {
    const cleanTo = String(to || '').trim().toLowerCase();
    if (!cleanTo) return false;
    try {
      const resp = await fetch('/api/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: cleanTo,
          subject,
          html,
          replyTo,
          fromName: fromName || activeStoreCompany?.name || companies[0]?.name || 'Resende Auto Peças',
          companyCnpj: companyCnpj || customerInfo?.cnpj || '',
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (resp.ok && json?.ok) return true;
      if (!json?.fallbackRequired) {
        console.warn('Aviso envio de e-mail servidor:', json?.error || resp.status);
      }
    } catch (srvErr) {
      console.warn('Fallback EmailJS acionado:', srvErr?.message || srvErr);
    }
    await emailjs.send(
      'service_n2k30o9',
      'template_tht2nks',
      { to_email: cleanTo, subject, html_message: html },
      { publicKey: 'mNLHg4WMPI_KmzA8c' }
    );
    return true;
  };

  // Auto-calcula o frete automaticamente ao abrir o carrinho ou um produto quando o cliente já tem CEP cadastrado
  useEffect(() => {
    const savedZip = String(customerInfo?.zip || '').replace(/\D/g, '');
    if (savedZip.length !== 8) return;
    if (!isCartOpen && !viewingProduct) return;
    if (!shippingZipInput) setShippingZipInput(customerInfo.zip);
    const alreadySameZip = String(shippingCalcState.result?.destinationAddress?.cep || '').replace(/\D/g, '') === savedZip;
    if (!alreadySameZip && !shippingCalcState.loading) {
      const targetSub = isCartOpen
        ? cart.reduce((a, c) => a + (Number(c.price || 0) * c.cartQuantity), 0)
        : Number(viewingProduct?.price || 0);
      const targetFree = isCartOpen
        ? (cart.length > 0 && cart.every(c => !!c.freeShipping))
        : !!viewingProduct?.freeShipping;
      handleCalculateShipping(savedZip, targetSub, targetFree);
    }
  }, [isCartOpen, viewingProduct?.id, customerInfo?.zip]);

  const handleSaveCepAddressToProfile = async (destAddr) => {
    if (!customerInfo || !destAddr?.cep) return;
    const updatedCust = {
      ...customerInfo,
      zip: destAddr.cep,
      address: destAddr.street || customerInfo.address || '',
      neighborhood: destAddr.neighborhood || customerInfo.neighborhood || '',
      city: destAddr.city || customerInfo.city || '',
      state: destAddr.state || customerInfo.state || '',
    };
    setCustomerInfo(updatedCust);
    try { localStorage.setItem('vitrine_customer', JSON.stringify(updatedCust)); } catch {}
    const uid = customerInfo.uid || auth.currentUser?.uid;
    if (uid) {
      try {
        await setDoc(doc(db, 'clientes', uid), {
          zip: updatedCust.zip,
          address: updatedCust.address,
          neighborhood: updatedCust.neighborhood,
          city: updatedCust.city,
          state: updatedCust.state,
          updatedAt: new Date().toISOString(),
        }, { merge: true });
      } catch {}
    }
    alert('Endereço e CEP salvos no seu perfil para suas próximas compras!');
  };

  const renderShippingResultBox = (res) => {
    if (!res) return null;
    const okRadius = Boolean(res.withinRadius);
    const savedDigits = String(customerInfo?.zip || '').replace(/\D/g, '');
    const destDigits = String(res.destinationAddress?.cep || '').replace(/\D/g, '');
    const canSaveToProfile = Boolean(customerInfo && res.destinationAddress?.city && destDigits && destDigits !== savedDigits);

    return (
      <div style={{
        marginTop: '0.55rem', padding: '0.7rem 0.85rem', borderRadius: '10px', fontSize: '0.78rem', lineHeight: 1.45,
        background: okRadius ? '#f0fdf4' : '#fffbeb',
        border: okRadius ? '1px solid #bbf7d0' : '1px solid #fde68a',
        color: okRadius ? '#166534' : '#92400e',
      }}>
        <div style={{ fontWeight: 800, fontSize: '0.82rem' }}>{res.message}</div>
        {res.estimatedText && <div style={{ fontSize: '0.74rem', marginTop: '2px' }}>{res.estimatedText}</div>}
        {(res.originAddress?.label || res.destinationAddress?.label) && (
          <div style={{ marginTop: '0.45rem', paddingTop: '0.45rem', borderTop: `1px dashed ${okRadius ? '#86efac' : '#fcd34d'}`, fontSize: '0.73rem', display: 'flex', flexDirection: 'column', gap: '2px' }}>
            {res.originAddress?.label && (
              <div><strong>Saída (Loja):</strong> {res.originAddress.label}</div>
            )}
            {res.destinationAddress?.label && (
              <div><strong>Destino (Seu CEP):</strong> {res.destinationAddress.label}</div>
            )}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.45rem', marginTop: '0.45rem' }}>
          {res.googleMapsRouteUrl && (
            <a
              href={res.googleMapsRouteUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: '#2563eb', fontWeight: 700, fontSize: '0.74rem', textDecoration: 'underline' }}
            >
              Conferir rota no Google Maps ↗
            </a>
          )}
          {canSaveToProfile && (
            <button
              type="button"
              onClick={() => handleSaveCepAddressToProfile(res.destinationAddress)}
              style={{ background: '#ffffff', border: '1px solid #86efac', color: '#15803d', borderRadius: '7px', padding: '0.25rem 0.55rem', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer' }}
            >
              Salvar CEP no meu perfil
            </button>
          )}
        </div>
      </div>
    );
  };

  // Reporta automaticamente falhas técnicas reais para a aba "Falhas e Erros" do painel da loja
  const reportStoreIncident = ({ module = 'Loja', severity = 'Média', title, details = '', dealId = '', ticketId = '' }) => {
    if (!title) return;
    fetch('/api/incidents/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyCnpj: customerInfo?.cnpj || activeStoreCompany?.cnpj || '',
        module,
        severity,
        title,
        details: String(details || '').slice(0, 1500),
        dealId: String(dealId || ''),
        ticketId: String(ticketId || ''),
        customerEmail: customerInfo?.email || '',
        source: 'loja-online',
      }),
    }).catch(() => {});
  };

  // Calculadora real de frete por CEP (distância em km até a loja)
  const handleCalculateShipping = async (zipOverride = null, subtotalOverride = null, allFreeOverride = false) => {
    const rawZip = String(zipOverride ?? shippingZipInput ?? customerInfo?.zip ?? '').replace(/\D/g, '');
    if (rawZip.length !== 8) {
      setShippingCalcState({ loading: false, result: null, error: 'Digite um CEP válido com 8 números.' });
      return;
    }
    setShippingCalcState({ loading: true, result: null, error: '' });
    try {
      const resp = await fetch('/api/shipping/calculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyCnpj: activeStoreCompany?.cnpj || customerInfo?.cnpj || '',
          destinationZip: rawZip,
          subtotal: subtotalOverride !== null ? Number(subtotalOverride) : cart.reduce((a, c) => a + (Number(c.price || 0) * c.cartQuantity), 0),
          allFreeShipping: Boolean(allFreeOverride),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.ok) {
        setShippingCalcState({ loading: false, result: null, error: data?.error || 'Não foi possível calcular o frete.' });
        return;
      }
      setShippingCalcState({ loading: false, result: data, error: '' });
    } catch {
      setShippingCalcState({ loading: false, result: null, error: 'Erro de conexão ao consultar CEP.' });
    }
  };

  const clearLocalAccountCaches = () => {
    cloudSyncReadyRef.current = false;
    lastSyncedUidRef.current = '';
    lastCloudDigestRef.current = '';
    sessionCpfRef.current = '';
    setCart([]);
    setFavorites([]);
    setViewedProductsHistory([]);
    setSearchHistory([]);
    setSavedCards([]);
    setAppliedCoupon(null);
    setCouponInput('');
    setIsCartOpen(false);
    setIsUserMenuOpen(false);
    setShowMyProfile(false);
    setShowMeusPedidosModal(false);
    setShowMyServicesModal(false);
    setMyServiceOrders([]);
    setShowViewedHistoryModal(false);
    setShowProfileModal(false);
    setShowNotificationsModal(false);
    try {
      [
        'vitrine_customer',
        'vitrine_cart',
        'vitrine_favorites',
        'vitrine_viewed_history',
        'vitrine_search_history',
        'vitrine_saved_cards',
        'geste_pending_infinitepay_order',
      ].forEach(k => localStorage.removeItem(k));
    } catch {}
  };

  const handleCustomerLogout = async () => {
    try { await signOut(auth); } catch {}
    clearLocalAccountCaches();
    setCustomerInfo(null);
  };

  // Sincronização em tempo real na nuvem (clientes/{uid}): Carrinho, Favoritos, Histórico, Buscas e Perfil
  // Se o cliente entrar com a mesma conta em outro celular, tudo aparece igualzinho em tempo real!
  useEffect(() => {
    const uid = customerInfo?.uid || auth.currentUser?.uid || '';
    if (!uid) {
      cloudSyncReadyRef.current = false;
      lastSyncedUidRef.current = '';
      return;
    }

    cloudSyncReadyRef.current = false;
    const clientDocRef = doc(db, 'clientes', uid);

    const unsubClientSync = onSnapshot(
      clientDocRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() || {};
          const cloudCart = Array.isArray(data.cart) ? data.cart : null;
          const cloudFavs = Array.isArray(data.favorites) ? data.favorites : null;
          const cloudViewed = Array.isArray(data.viewedProductsHistory) ? data.viewedProductsHistory : null;
          const cloudSearch = Array.isArray(data.searchHistory) ? data.searchHistory : null;

          const digest = JSON.stringify({
            cart: cloudCart,
            favorites: cloudFavs,
            viewed: cloudViewed,
            search: cloudSearch,
          });

          if (digest !== lastCloudDigestRef.current || lastSyncedUidRef.current !== uid) {
            applyingFromCloudRef.current = true;
            lastCloudDigestRef.current = digest;

            if (cloudCart !== null) {
              setCart(cloudCart);
              try { localStorage.setItem('vitrine_cart', JSON.stringify(cloudCart)); } catch {}
            } else if (lastSyncedUidRef.current !== uid) {
              setCart([]);
              try { localStorage.setItem('vitrine_cart', '[]'); } catch {}
            }

            if (cloudFavs !== null) {
              setFavorites(cloudFavs);
              try { localStorage.setItem('vitrine_favorites', JSON.stringify(cloudFavs)); } catch {}
            } else if (lastSyncedUidRef.current !== uid) {
              setFavorites([]);
              try { localStorage.setItem('vitrine_favorites', '[]'); } catch {}
            }

            if (cloudViewed !== null) {
              setViewedProductsHistory(cloudViewed);
              try { localStorage.setItem('vitrine_viewed_history', JSON.stringify(cloudViewed)); } catch {}
            } else if (lastSyncedUidRef.current !== uid) {
              setViewedProductsHistory([]);
              try { localStorage.setItem('vitrine_viewed_history', '[]'); } catch {}
            }

            if (cloudSearch !== null) {
              setSearchHistory(cloudSearch);
              try { localStorage.setItem('vitrine_search_history', JSON.stringify(cloudSearch)); } catch {}
            } else if (lastSyncedUidRef.current !== uid) {
              setSearchHistory([]);
              try { localStorage.setItem('vitrine_search_history', '[]'); } catch {}
            }

            // Mantém também dados de perfil/endereço sincronizados entre aparelhos
            setCustomerInfo(prev => {
              if (!prev) return prev;
              const next = {
                ...prev,
                name: data.name || prev.name,
                phone: data.phone !== undefined ? data.phone : prev.phone,
                birthday: data.birthday !== undefined ? data.birthday : prev.birthday,
                address: data.address !== undefined ? data.address : prev.address,
                neighborhood: data.neighborhood !== undefined ? data.neighborhood : prev.neighborhood,
                zip: data.zip !== undefined ? data.zip : prev.zip,
                city: data.city !== undefined ? data.city : prev.city,
                state: data.state !== undefined ? data.state : prev.state,
                cpfMasked: data.cpfMasked || prev.cpfMasked,
                cpfEncrypted: data.cpfEncrypted || prev.cpfEncrypted,
                cpfHash: data.cpfHash || prev.cpfHash,
                cpf: data.cpfMasked || data.cpf || prev.cpf,
                profileImage: data.profileImage !== undefined ? data.profileImage : prev.profileImage,
              };
              const changed =
                next.name !== prev.name ||
                next.phone !== prev.phone ||
                next.address !== prev.address ||
                next.zip !== prev.zip ||
                next.city !== prev.city ||
                next.state !== prev.state ||
                next.cpfMasked !== prev.cpfMasked ||
                next.profileImage !== prev.profileImage;
              return changed ? next : prev;
            });

            setTimeout(() => {
              applyingFromCloudRef.current = false;
            }, 0);
          }
        }
        lastSyncedUidRef.current = uid;
        cloudSyncReadyRef.current = true;
      },
      (err) => {
        console.warn('Aviso sincronização em nuvem do cliente:', err?.message || err);
        lastSyncedUidRef.current = uid;
        cloudSyncReadyRef.current = true;
      }
    );

    return () => unsubClientSync();
  }, [customerInfo?.uid]);

  // Envia alterações locais de Carrinho, Favoritos, Histórico e Buscas para o Firebase (clientes/{uid})
  useEffect(() => {
    const uid = customerInfo?.uid || auth.currentUser?.uid || '';
    if (!uid || !cloudSyncReadyRef.current || applyingFromCloudRef.current || lastSyncedUidRef.current !== uid) {
      return;
    }

    const cleanCart = (cart || []).map(sanitizeItemForCloud).filter(Boolean).slice(0, 40);
    const cleanFavs = (favorites || []).map(sanitizeItemForCloud).filter(Boolean).slice(0, 40);
    const cleanViewed = (viewedProductsHistory || []).map(sanitizeItemForCloud).filter(Boolean).slice(0, 10);
    const cleanSearch = (searchHistory || []).filter(s => typeof s === 'string').slice(0, 10);

    const nextDigest = JSON.stringify({
      cart: cleanCart,
      favorites: cleanFavs,
      viewed: cleanViewed,
      search: cleanSearch,
    });
    if (nextDigest === lastCloudDigestRef.current) return;

    const timer = setTimeout(() => {
      if (applyingFromCloudRef.current || lastSyncedUidRef.current !== uid) return;
      lastCloudDigestRef.current = nextDigest;
      setDoc(
        doc(db, 'clientes', uid),
        {
          cart: cleanCart,
          favorites: cleanFavs,
          viewedProductsHistory: cleanViewed,
          searchHistory: cleanSearch,
          syncUpdatedAt: new Date().toISOString(),
        },
        { merge: true }
      ).catch((err) => console.warn('Falha ao salvar sincronização na nuvem:', err?.message || err));
    }, 350);

    return () => clearTimeout(timer);
  }, [cart, favorites, viewedProductsHistory, searchHistory, customerInfo?.uid]);

  useEffect(() => {
    if (customerInfo && (customerInfo.uid || customerInfo.email || customerInfo.cpf)) {
      try {
        localStorage.setItem('vitrine_customer', JSON.stringify(customerInfo));
      } catch {}
    } else {
      try {
        localStorage.removeItem('vitrine_customer');
      } catch {}
    }
  }, [customerInfo]);

  useEffect(() => {
    localStorage.setItem('vitrine_cart', JSON.stringify(cart));
  }, [cart]);

  useEffect(() => {
    localStorage.setItem('vitrine_viewed_history', JSON.stringify(viewedProductsHistory));
  }, [viewedProductsHistory]);

  const handleViewProduct = (item) => {
    setViewingProduct(item);
    setActiveImageIndex(0);
    setViewedProductsHistory(prev => {
      const filtered = prev.filter(p => p.id !== item.id);
      return [item, ...filtered].slice(0, 10);
    });
  };

  // Vincula automaticamente a loja quando vem por subdomínio (minhaloja.geste.app.br), /loja/slug ou ?loja=slug
  const resolvedCompanyFromUrl = (() => {
    if (!companies || companies.length === 0) return null;
    if (urlStoreParam) {
      const cleanParam = urlStoreParam.replace(/\D/g, '');
      const paramLower = urlStoreParam.toLowerCase();
      const matched = companies.find(c =>
        (c.slug && c.slug.toLowerCase() === paramLower) ||
        slugifyStoreName(c.name) === paramLower ||
        (cleanParam && (c.cnpj || '').replace(/\D/g, '') === cleanParam) ||
        (c.id || '').toLowerCase() === paramLower ||
        (c.name || '').toLowerCase() === paramLower
      );
      if (matched) return matched;
    }
    if (companies.length === 1) return companies[0];
    return null;
  })();

  useEffect(() => {
    if (resolvedCompanyFromUrl) {
      if (loginForm.cnpj !== resolvedCompanyFromUrl.cnpj) {
        setLoginForm(prev => ({ ...prev, cnpj: resolvedCompanyFromUrl.cnpj }));
      }
      // Se o cliente já estava logado e abriu o link exclusivo de outra loja (ex: bio do Instagram), muda direto para ela
      if (urlStoreParam && customerInfo && customerInfo.cnpj !== resolvedCompanyFromUrl.cnpj) {
        setCustomerInfo(prev => (prev ? { ...prev, cnpj: resolvedCompanyFromUrl.cnpj } : prev));
      }
    }
  }, [resolvedCompanyFromUrl?.cnpj, urlStoreParam]);

  // Detecta link de redefinição de senha (/#/redefinir-senha?oobCode=... ou /?mode=resetPassword&oobCode=...) ou retorno (?resetDone=1)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const parseResetParams = () => {
      const searchParams = new URLSearchParams(window.location.search);
      const rawHash = window.location.hash || '';
      const hashQuery = rawHash.includes('?') ? rawHash.slice(rawHash.indexOf('?') + 1) : '';
      const hashParams = new URLSearchParams(hashQuery);
      const isResetRoute = rawHash.includes('redefinir-senha') || window.location.pathname.includes('redefinir-senha');
      const mode = hashParams.get('mode') || searchParams.get('mode') || (isResetRoute ? 'resetPassword' : '');
      const oobCode = hashParams.get('oobCode') || searchParams.get('oobCode') || '';
      const resetDone = hashParams.get('resetDone') || searchParams.get('resetDone') || '';
      const paramEmail = (hashParams.get('email') || searchParams.get('email') || '').trim().toLowerCase();

      if (mode === 'resetPassword' && oobCode) {
        setPasswordResetChallenge({ status: 'checking', oobCode, email: paramEmail, errorMsg: '', successMsg: '' });
        verifyPasswordResetCode(auth, oobCode)
          .then((verifiedEmail) => {
            const clean = (verifiedEmail || paramEmail || '').trim().toLowerCase();
            setPasswordResetChallenge({ status: 'ready', oobCode, email: clean, errorMsg: '', successMsg: '' });
            if (clean) setLoginForm(prev => ({ ...prev, email: clean, password: '' }));
          })
          .catch(() => {
            setPasswordResetChallenge({
              status: 'invalid',
              oobCode: '',
              email: paramEmail,
              errorMsg: 'Este link de redefinição expirou ou já foi utilizado. Volte para a loja e solicite um novo link.',
              successMsg: '',
            });
          });
      } else if (resetDone === '1') {
        setLoginMode('login');
        if (paramEmail) setLoginForm(prev => ({ ...prev, email: paramEmail, password: '' }));
        setAuthFeedback({
          type: 'success',
          title: 'Senha alterada! Agora é só entrar',
          text: `Digite sua nova senha abaixo${paramEmail ? ` para ${paramEmail}` : ''} e toque em Entrar.`
        });
        try { window.history.replaceState({}, '', window.location.pathname); } catch {}
      }
    };

    parseResetParams();
    window.addEventListener('hashchange', parseResetParams);
    return () => window.removeEventListener('hashchange', parseResetParams);
  }, []);

  const sendBrandedCustomerResetEmail = async (targetEmail, resetUrl) => {
    const brandName = resolvedCompanyFromUrl?.name || activeStoreCompany?.name || companies[0]?.name || 'Resende Auto Peças';
    const brandLogoUrl = resolvedCompanyFromUrl?.logoUrl || activeStoreCompany?.logoUrl || 'https://adm.geste.app.br/favicon.jpg';
    const resetHtml = `
      <div style="font-family: Arial, Helvetica, sans-serif; color: #1F2937; max-width: 560px; margin: 0 auto; background: #ffffff; border-radius: 14px; overflow: hidden; border: 1px solid #E5E7EB;">
        <div style="background: #FF921C; padding: 24px 20px; text-align: center; color: #ffffff;">
          <img src="${brandLogoUrl}" alt="${brandName}" style="width: 60px; height: 60px; border-radius: 14px; object-fit: cover; border: 2px solid rgba(255,255,255,0.85); margin-bottom: 8px; background: #fff;" />
          <h1 style="margin: 0; font-size: 22px; font-weight: 800;">${brandName}</h1>
          <p style="margin: 4px 0 0; font-size: 13px; opacity: 0.95;">Redefinição Segura de Senha</p>
        </div>
        <div style="padding: 26px 24px;">
          <p style="font-size: 15px; color: #111827; margin-top: 0;">Olá,</p>
          <p style="font-size: 14.5px; line-height: 1.6; color: #374151;">
            Recebemos uma solicitação para criar uma nova senha para sua conta <strong>${targetEmail}</strong> na loja <strong>${brandName}</strong>.
          </p>
          <div style="text-align: center; margin: 24px 0;">
            <a href="${resetUrl}" style="display: inline-block; background: #FF921C; color: #ffffff; text-decoration: none; font-weight: 800; font-size: 15px; padding: 13px 28px; border-radius: 10px;">
              Redefinir Minha Senha
            </a>
          </div>
          <p style="font-size: 12.5px; color: #6B7280; line-height: 1.5; margin-bottom: 0;">
            Se você não solicitou essa alteração, basta ignorar este e-mail — sua conta continua segura.
          </p>
        </div>
        <div style="background: #F8FAFC; border-top: 1px solid #E5E7EB; padding: 12px 20px; text-align: center; font-size: 11.5px; color: #94A3B8;">
          ${brandName} &copy; ${new Date().getFullYear()}
        </div>
      </div>
    `;
    await sendEmailPreferServer({
      to: targetEmail,
      subject: `Redefinir sua senha de acesso — ${brandName}`,
      html: resetHtml,
      fromName: brandName,
    });
  };

  const handleConfirmBrandedPasswordReset = async (newPwd) => {
    if (!passwordResetChallenge?.oobCode) return;

    setIsConfirmingReset(true);
    setPasswordResetChallenge(prev => prev ? { ...prev, errorMsg: '' } : prev);
    try {
      const cleanEmail = (passwordResetChallenge.email || '').trim().toLowerCase();
      await confirmPasswordReset(auth, passwordResetChallenge.oobCode, newPwd);

      // Entra automaticamente na loja com a nova senha!
      try { await signOut(auth); } catch {}
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, newPwd);
      const uid = cred.user.uid;
      setIsEmailVerified(true);

      let foundData = null;
      try {
        const clientSnap = await getDoc(doc(db, 'clientes', uid));
        if (clientSnap.exists()) foundData = clientSnap.data();
        else {
          const custSnap = await getDoc(doc(db, 'customers', uid));
          if (custSnap.exists()) foundData = custSnap.data();
        }
      } catch {}

      const effectiveCnpj = resolvedCompanyFromUrl?.cnpj || foundData?.cnpj || companies[0]?.cnpj || '';
      const companyId = effectiveCnpj.replace(/\D/g, '') || 'default';
      const nowIso = new Date().toISOString();
      const hint = makePasswordHint(newPwd);

      const mergedProfile = {
        uid,
        name: foundData?.name || cred.user.displayName || cleanEmail.split('@')[0],
        email: cleanEmail,
        phone: foundData?.phone || '',
        birthday: foundData?.birthday || '',
        cpfMasked: foundData?.cpfMasked || maskCpfLocal(foundData?.cpf || ''),
        cpfEncrypted: foundData?.cpfEncrypted || '',
        cpfHash: foundData?.cpfHash || '',
        cpf: foundData?.cpfMasked || foundData?.cpf || '',
        cnpj: effectiveCnpj,
        address: foundData?.address || '',
        neighborhood: foundData?.neighborhood || '',
        zip: foundData?.zip || '',
        city: foundData?.city || '',
        state: foundData?.state || '',
        profileImage: foundData?.profileImage || '',
        passwordHint: hint,
        lastLoginAt: nowIso,
        updatedAt: nowIso,
      };

      try {
        await setDoc(doc(db, 'clientes', uid), mergedProfile, { merge: true });
        await setDoc(doc(db, 'customers', uid), mergedProfile, { merge: true });
        await setDoc(doc(db, 'lojas', companyId, 'clientes', uid), {
          uid,
          name: mergedProfile.name,
          email: cleanEmail,
          phone: mergedProfile.phone,
          cpfMasked: mergedProfile.cpfMasked,
          cnpj: effectiveCnpj,
          passwordHint: hint,
          lastLoginAt: nowIso,
          updatedAt: nowIso,
        }, { merge: true });
      } catch {}

      try { window.history.replaceState({}, '', '/'); } catch {}
      setPasswordResetChallenge({
        status: 'success',
        oobCode: '',
        email: cleanEmail,
        errorMsg: '',
        successMsg: `Sua nova senha para ${cleanEmail} foi confirmada! Entrando automaticamente na GESTE Loja...`,
      });
      setTimeout(() => {
        setPasswordResetChallenge(null);
        setCustomerInfo(mergedProfile);
      }, 1200);
    } catch (err) {
      console.error('Erro ao confirmar nova senha na loja:', err);
      let msg = `Não foi possível salvar a nova senha (${err.code || err.message}).`;
      let nextStatus = 'ready';
      if (err.code === 'auth/expired-action-code' || err.code === 'auth/invalid-action-code') {
        msg = 'Este link expirou ou já foi usado. Volte para a loja e solicite um novo link.';
        nextStatus = 'invalid';
      }
      setPasswordResetChallenge(prev => prev ? { ...prev, status: nextStatus, errorMsg: msg } : prev);
    } finally {
      setIsConfirmingReset(false);
    }
  };

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    const cleanEmail = (loginForm.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      setAuthFeedback({
        type: 'error',
        title: 'Informe seu e-mail',
        text: 'Digite seu e-mail no campo acima e toque novamente em "Esqueci minha senha".'
      });
      return;
    }
    setIsAuthLoading(true);
    setAuthFeedback(null);
    try {
      let sentBranded = false;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 6000);
        const res = await fetch('https://geste.app.br/api/auth/request-password-reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail, appOrigin: window.location.origin }),
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        const data = await res.json();
        if (res.status === 404 && data?.code === 'auth/user-not-found') {
          setAuthFeedback({
            type: 'error',
            title: 'E-mail não cadastrado',
            text: `Não encontramos nenhuma conta cadastrada com "${cleanEmail}". Verifique o e-mail ou clique em "Criar conta".`
          });
          setIsAuthLoading(false);
          return;
        }
        if (res.ok && data?.ok && data?.resetUrl) {
          await sendBrandedCustomerResetEmail(cleanEmail, data.resetUrl);
          sentBranded = true;
        }
      } catch (apiErr) {
        console.warn('Fallback reset senha loja:', apiErr?.message || apiErr);
      }

      if (!sentBranded) {
        auth.languageCode = 'pt-BR';
        await sendPasswordResetEmail(auth, cleanEmail, {
          url: `${window.location.origin}/?resetDone=1&email=${encodeURIComponent(cleanEmail)}`,
          handleCodeInApp: false,
        });
      }

      setAuthFeedback({
        type: 'success',
        title: 'E-mail de recuperação enviado!',
        text: sentBranded
          ? `Enviamos um e-mail personalizado da GESTE Loja para ${cleanEmail}. Clique em "Redefinir Minha Senha Agora" (confira também o Spam), crie sua nova senha e você entrará automaticamente!`
          : `Enviamos o link em português para ${cleanEmail}. Confira sua Caixa de Entrada e Spam, salve a nova senha e volte aqui para entrar.`
      });
    } catch (error) {
      console.error(error);
      setAuthFeedback({
        type: 'error',
        title: 'Erro ao enviar e-mail',
        text: error.code === 'auth/invalid-email'
          ? 'O e-mail digitado parece inválido.'
          : 'Não foi possível enviar o e-mail de recuperação. Tente novamente.'
      });
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleResendVerificationEmail = async () => {
    if (!auth.currentUser) return;
    try {
      auth.languageCode = 'pt-BR';
      await sendEmailVerification(auth.currentUser);
      alert('E-mail de confirmação reenviado! Verifique sua caixa de entrada e spam.');
    } catch (err) {
      console.error(err);
      alert('Aguarde alguns instantes antes de solicitar um novo e-mail de confirmação.');
    }
  };

  const handleCheckEmailVerified = async () => {
    if (!auth.currentUser) return;
    try {
      await auth.currentUser.reload();
      if (auth.currentUser.emailVerified) {
        setIsEmailVerified(true);
        alert('E-mail confirmado com sucesso! Você já pode finalizar suas compras.');
      } else {
        alert('Seu e-mail ainda não foi confirmado. Clique no link enviado para sua caixa de entrada (ou spam) e tente novamente.');
      }
    } catch (err) {
      console.error(err);
    }
  };

  const completeGoogleSignIn = async (fbUser) => {
    const uid = fbUser.uid;
    const cleanEmail = (fbUser.email || '').trim().toLowerCase();
    setIsEmailVerified(true);

    let existingData = null;
    try {
      const clientSnap = await getDoc(doc(db, 'clientes', uid));
      if (clientSnap.exists()) {
        existingData = clientSnap.data();
      } else {
        const custSnap = await getDoc(doc(db, 'customers', uid));
        if (custSnap.exists()) existingData = custSnap.data();
      }
    } catch (readErr) {
      console.warn('Leitura prévia de perfil Google:', readErr?.code || readErr);
    }

    const effectiveCnpj = resolvedCompanyFromUrl?.cnpj || existingData?.cnpj || loginForm.cnpj || companies[0]?.cnpj || '00.000.000/0001-00';
    const companyId = effectiveCnpj.replace(/\D/g, '') || 'default';
    const nowIso = new Date().toISOString();

    const mergedProfile = {
      uid,
      name: existingData?.name || fbUser.displayName || cleanEmail.split('@')[0],
      email: cleanEmail,
      phone: existingData?.phone || '',
      birthday: existingData?.birthday || '',
      cpfMasked: existingData?.cpfMasked || maskCpfLocal(existingData?.cpf || ''),
      cpfEncrypted: existingData?.cpfEncrypted || '',
      cpfHash: existingData?.cpfHash || '',
      cpf: existingData?.cpfMasked || existingData?.cpf || '',
      cnpj: effectiveCnpj,
      address: existingData?.address || '',
      neighborhood: existingData?.neighborhood || '',
      zip: existingData?.zip || '',
      city: existingData?.city || '',
      state: existingData?.state || '',
      profileImage: existingData?.profileImage || fbUser.photoURL || '',
      emailVerifiedByOtp: true,
      lgpdConsentAt: existingData?.lgpdConsentAt || nowIso,
      updatedAt: nowIso,
    };

    try {
      await setDoc(doc(db, 'clientes', uid), mergedProfile, { merge: true });
      await setDoc(doc(db, 'lojas', companyId, 'clientes', uid), {
        uid,
        name: mergedProfile.name,
        email: mergedProfile.email,
        phone: mergedProfile.phone,
        cnpj: effectiveCnpj,
        updatedAt: nowIso,
      }, { merge: true });
      await setDoc(doc(db, 'customers', uid), mergedProfile, { merge: true });
    } catch (writeErr) {
      console.warn('Aviso ao persistir perfil Google no Firestore:', writeErr?.code || writeErr);
    }

    setCustomerInfo(mergedProfile);
  };

  useEffect(() => {
    getRedirectResult(auth)
      .then((res) => {
        if (res && res.user) {
          completeGoogleSignIn(res.user);
        }
      })
      .catch((err) => {
        if (err && err.code) {
          console.error('Google redirect error:', err);
          setAuthFeedback({
            type: 'error',
            title: 'Erro no login com Google',
            text: err.code === 'auth/unauthorized-domain'
              ? `O domínio "${window.location.hostname}" ainda não está autorizado no Firebase Console (Authentication → Configurações → Domínios autorizados).`
              : `Não foi possível concluir o acesso com Google (${err.code}).`
          });
        }
      });
  }, [companies.length]);

  const handleGoogleLogin = async () => {
    setAuthFeedback(null);
    setIsAuthLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);
      await completeGoogleSignIn(cred.user);
    } catch (err) {
      console.error('Google Login error:', err);
      if (err.code === 'auth/popup-blocked' || err.code === 'auth/cancelled-popup-request') {
        try {
          const provider = new GoogleAuthProvider();
          provider.setCustomParameters({ prompt: 'select_account' });
          await signInWithRedirect(auth, provider);
          return;
        } catch (redirErr) {
          console.error('Redirect fallback error:', redirErr);
        }
      }
      if (err.code !== 'auth/popup-closed-by-user') {
        let msg = `Falha ao autenticar com o Google (${err.code || 'erro desconhecido'}).`;
        if (err.code === 'auth/operation-not-allowed') {
          msg = 'O provedor Google precisa ser ativado no Firebase Console (Authentication → Método de login → Google → Ativar).';
        } else if (err.code === 'auth/unauthorized-domain') {
          msg = `Adicione o domínio "${window.location.hostname}" em Firebase Console → Authentication → Configurações → Domínios autorizados.`;
        } else if (err.code === 'permission-denied') {
          msg = 'O Firestore bloqueou a gravação do perfil. Publique o arquivo firestore.rules atualizado no Firebase Console.';
        }
        setAuthFeedback({ type: 'error', title: 'Não foi possível entrar com o Google', text: msg });
      }
    } finally {
      setIsAuthLoading(false);
    }
  };

  const generateSixDigitOtp = () => {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    return String(100000 + (arr[0] % 900000));
  };

  const sendOtpCodeEmail = async (targetEmail, userName, code) => {
    const formattedCode = `${code.slice(0, 3)} ${code.slice(3)}`;
    const brandNameOtp = resolvedCompanyFromUrl?.name || activeStoreCompany?.name || companies[0]?.name || 'Resende Auto Peças';
    const otpHtml = `
      <div style="font-family: Arial, Helvetica, sans-serif; color: #1F2937; max-width: 560px; margin: 0 auto; background: #ffffff; padding: 28px; border-radius: 12px; border: 1px solid #E5E7EB; border-top: 5px solid #FF921C;">
        <div style="text-align: center; margin-bottom: 20px;">
          <h1 style="color: #FF921C; margin: 0; font-size: 22px; font-weight: 800;">${brandNameOtp}</h1>
          <p style="color: #64748B; font-size: 13px; margin: 4px 0 0;">Confirmação de E-mail</p>
        </div>
        <p style="font-size: 15px; color: #374151;">Olá, <strong>${userName || 'Cliente'}</strong>,</p>
        <p style="font-size: 14.5px; line-height: 1.6; color: #4B5563;">Para confirmar seu e-mail e concluir seu cadastro com segurança na loja <strong>${brandNameOtp}</strong>, digite o código abaixo:</p>
        <div style="background: #FFF7ED; border: 2px dashed #FF921C; border-radius: 10px; padding: 18px; text-align: center; margin: 22px 0;">
          <div style="font-size: 12px; text-transform: uppercase; letter-spacing: 1px; color: #9A3412; font-weight: 700; margin-bottom: 6px;">Seu código de verificação</div>
          <div style="font-size: 34px; font-weight: 800; letter-spacing: 6px; color: #111827;">${formattedCode}</div>
          <div style="font-size: 12px; color: #64748B; margin-top: 6px;">Válido por 10 minutos • Não compartilhe este código</div>
        </div>
        <p style="font-size: 12.5px; color: #6B7280; text-align: center;">Se você não solicitou este cadastro, basta ignorar este e-mail.</p>
      </div>
    `;
    await sendEmailPreferServer({
      to: targetEmail,
      subject: `${code} é o seu código de verificação — ${brandNameOtp}`,
      html: otpHtml,
      fromName: brandNameOtp,
    });
  };

  const handleResendRegisterOtp = async () => {
    if (!otpChallenge || otpCooldown > 0) return;
    setIsAuthLoading(true);
    setAuthFeedback(null);
    try {
      const newCode = generateSixDigitOtp();
      await sendOtpCodeEmail(otpChallenge.email, otpChallenge.pendingData.name, newCode);
      setOtpChallenge(prev => ({ ...prev, code: newCode, expiresAt: Date.now() + 10 * 60 * 1000, attempts: 0 }));
      setOtpCooldown(60);
      setOtpInput('');
      setAuthFeedback({
        type: 'success',
        title: 'Novo código enviado!',
        text: `Enviamos um novo código de 6 dígitos para ${otpChallenge.email}. Confira sua Caixa de Entrada e Spam.`
      });
    } catch (err) {
      console.error(err);
      setAuthFeedback({ type: 'error', title: 'Erro ao reenviar', text: 'Não foi possível reenviar o código agora. Tente em instantes.' });
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleConfirmRegisterOtp = async (e) => {
    e.preventDefault();
    if (!otpChallenge) return;
    setAuthFeedback(null);

    const typed = otpInput.replace(/\D/g, '');
    if (typed.length !== 6) {
      setAuthFeedback({ type: 'error', title: 'Código incompleto', text: 'Digite todos os 6 dígitos enviados para o seu e-mail.' });
      return;
    }
    if (Date.now() > otpChallenge.expiresAt) {
      setAuthFeedback({ type: 'error', title: 'Código expirado', text: 'Este código venceu após 10 minutos. Clique em "Reenviar código" para receber um novo.' });
      return;
    }
    if (otpChallenge.attempts >= 5) {
      setAuthFeedback({ type: 'error', title: 'Limite de tentativas excedido', text: 'Por segurança, clique em "Reenviar código" para gerar um novo código de 6 dígitos.' });
      return;
    }
    if (typed !== otpChallenge.code) {
      const nextAttempts = otpChallenge.attempts + 1;
      setOtpChallenge(prev => ({ ...prev, attempts: nextAttempts }));
      setAuthFeedback({
        type: 'error',
        title: 'Código incorreto',
        text: `O código digitado não confere. Tentativas restantes: ${Math.max(0, 5 - nextAttempts)}.`
      });
      return;
    }

    // Código 100% validado! Agora sim cria a conta no Firebase Auth e grava no banco de dados
    const p = otpChallenge.pendingData;
    setIsAuthLoading(true);
    try {
      const cred = await createUserWithEmailAndPassword(auth, p.email, p.password);
      const uid = cred.user.uid;
      setIsEmailVerified(true);

      const nowIso = new Date().toISOString();
      const companyId = p.targetCnpj.replace(/\D/g, '') || 'default';
      const hint = makePasswordHint(p.password);
      const customerObj = {
        uid,
        name: p.name,
        email: p.email,
        phone: p.phone,
        birthday: p.birthday || '',
        cnpj: p.targetCnpj,
        cpf: '',
        cpfMasked: '',
        cpfEncrypted: '',
        cpfHash: '',
        passwordHint: hint,
        emailVerifiedByOtp: true,
        emailVerifiedAt: nowIso,
        lgpdConsentAt: nowIso,
        createdAt: nowIso,
        lastLoginAt: nowIso,
      };

      await setDoc(doc(db, 'clientes', uid), customerObj, { merge: true });
      await setDoc(doc(db, 'lojas', companyId, 'clientes', uid), {
        uid,
        name: customerObj.name,
        email: customerObj.email,
        phone: customerObj.phone,
        birthday: customerObj.birthday,
        cnpj: p.targetCnpj,
        passwordHint: hint,
        emailVerifiedByOtp: true,
        lgpdConsentAt: nowIso,
        createdAt: nowIso,
        lastLoginAt: nowIso,
      }, { merge: true });
      await setDoc(doc(db, 'customers', uid), customerObj, { merge: true });

      setOtpChallenge(null);
      setOtpInput('');
      setCustomerInfo(customerObj);
      setProfileData({ name: customerObj.name, email: customerObj.email, phone: customerObj.phone, birthday: customerObj.birthday || '', address: '', neighborhood: '', zip: '', city: '', state: '', profileImage: '' });
    } catch (err) {
      console.error('Erro ao criar conta pós-OTP:', err);
      let msg = `Erro ao criar conta (${err.code || err.message}).`;
      if (err.code === 'auth/email-already-in-use') msg = 'Este e-mail já está cadastrado. Volte para "Já sou cliente" ou clique em "Esqueci minha senha".';
      else if (err.code === 'auth/weak-password') msg = 'A senha precisa ter no mínimo 6 caracteres.';
      setAuthFeedback({ type: 'error', title: 'Não foi possível concluir o cadastro', text: msg });
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthFeedback(null);
    const cleanEmail = (loginForm.email || '').trim().toLowerCase();
    const cleanPassword = loginForm.password || '';

    if (loginMode === 'login') {
      if (!cleanEmail || !cleanPassword) {
        setAuthFeedback({ type: 'error', title: 'Campos obrigatórios', text: 'Preencha seu e-mail e senha para entrar.' });
        return;
      }
      setIsAuthLoading(true);
      try {
        try { await signOut(auth); } catch {}
        let cred = null;
        try {
          cred = await signInWithEmailAndPassword(auth, cleanEmail, cleanPassword);
        } catch (authErr) {
          console.error('Login auth error:', authErr?.code, authErr);
          let msg = 'E-mail ou senha incorretos. Confira seus dados e tente novamente.';
          if (authErr.code === 'auth/invalid-email') msg = 'E-mail inválido. Verifique se há espaços extras.';
          else if (authErr.code === 'auth/too-many-requests') msg = 'Muitas tentativas seguidas. Aguarde alguns minutos ou use "Esqueci minha senha".';
          else if (authErr.code === 'auth/network-request-failed') msg = 'Sem conexão com a internet.';
          setAuthFeedback({ type: 'error', title: 'Não foi possível entrar', text: msg });
          setIsAuthLoading(false);
          return;
        }

        const uid = cred.user.uid;
        setIsEmailVerified(!!cred.user.emailVerified);

        // 1) Busca segura nas coleções (nunca derruba o login por erro de permissão em query ampla)
        let foundData = null;
        try {
          const clientSnap = await getDoc(doc(db, 'clientes', uid));
          if (clientSnap.exists()) {
            foundData = clientSnap.data();
          } else {
            const custByUid = await getDoc(doc(db, 'customers', uid));
            if (custByUid.exists()) {
              foundData = custByUid.data();
            }
          }
        } catch (readErr) {
          console.warn('Leitura segura de perfil no login:', readErr?.code || readErr);
        }

        const effectiveCnpj = resolvedCompanyFromUrl?.cnpj || foundData?.cnpj || companies[0]?.cnpj || '';
        const companyId = effectiveCnpj.replace(/\D/g, '') || 'default';
        const nowIso = new Date().toISOString();
        const hint = makePasswordHint(cleanPassword);

        const mergedProfile = {
          uid,
          name: foundData?.name || cred.user.displayName || cleanEmail.split('@')[0],
          email: cleanEmail,
          phone: foundData?.phone || '',
          birthday: foundData?.birthday || '',
          cpfMasked: foundData?.cpfMasked || maskCpfLocal(foundData?.cpf || ''),
          cpfEncrypted: foundData?.cpfEncrypted || '',
          cpfHash: foundData?.cpfHash || '',
          cpf: foundData?.cpfMasked || foundData?.cpf || '',
          cnpj: effectiveCnpj,
          address: foundData?.address || '',
          neighborhood: foundData?.neighborhood || '',
          zip: foundData?.zip || '',
          city: foundData?.city || '',
          state: foundData?.state || '',
          profileImage: foundData?.profileImage || '',
          passwordHint: hint || foundData?.passwordHint || '',
          lastLoginAt: nowIso,
          updatedAt: nowIso,
        };

        // Garante registro atualizado em clientes, customers e lojas/{empresaId}/clientes para consulta no GESTE Gestão
        try {
          await setDoc(doc(db, 'clientes', uid), mergedProfile, { merge: true });
          await setDoc(doc(db, 'customers', uid), mergedProfile, { merge: true });
          await setDoc(doc(db, 'lojas', companyId, 'clientes', uid), {
            uid,
            name: mergedProfile.name,
            email: cleanEmail,
            phone: mergedProfile.phone,
            birthday: mergedProfile.birthday,
            cpfMasked: mergedProfile.cpfMasked,
            cnpj: effectiveCnpj,
            passwordHint: mergedProfile.passwordHint,
            lastLoginAt: nowIso,
            updatedAt: nowIso,
          }, { merge: true });
        } catch (writeErr) {
          console.warn('Aviso ao sincronizar perfil pós-login:', writeErr?.code || writeErr);
        }
        setCustomerInfo(mergedProfile);
      } catch (error) {
        console.error('Erro inesperado pós-login loja:', error);
        setAuthFeedback({ type: 'error', title: 'Erro ao carregar sua conta', text: 'Tente entrar novamente em instantes.' });
      } finally {
        setIsAuthLoading(false);
      }
    } else {
      const targetCnpj = resolvedCompanyFromUrl?.cnpj || loginForm.cnpj || companies[0]?.cnpj || '';
      if (!loginForm.name.trim() || !cleanEmail || !cleanPassword || !loginForm.phone.trim()) {
        setAuthFeedback({ type: 'error', title: 'Preencha os campos obrigatórios', text: 'Informe Nome Completo, E-mail, Senha (mín. 6 caracteres) e WhatsApp.' });
        return;
      }
      if (cleanPassword.length < 6) {
        setAuthFeedback({ type: 'error', title: 'Senha muito curta', text: 'Crie uma senha com pelo menos 6 caracteres.' });
        return;
      }
      if (!loginForm.acceptedTerms) {
        setAuthFeedback({ type: 'error', title: 'Termos e Privacidade (LGPD)', text: 'Marque a caixa concordando com os Termos de Uso e Política de Privacidade para criar sua conta.' });
        return;
      }
      if (!targetCnpj) {
        setAuthFeedback({ type: 'error', title: 'Selecione a loja', text: 'Escolha a empresa fornecedora para continuar.' });
        return;
      }

      setIsAuthLoading(true);
      try {
        // 1) Validação real de domínio e registros MX no servidor
        try {
          const domRes = await fetch('/api/auth/check-email-domain', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: cleanEmail }),
          });
          const domData = await domRes.json();
          if (!domRes.ok || domData.valid === false) {
            setAuthFeedback({
              type: 'error',
              title: 'E-mail inválido ou inexistente',
              text: domData.error || 'O domínio deste e-mail não foi encontrado. Confira se digitou corretamente.'
            });
            setIsAuthLoading(false);
            return;
          }
        } catch (mxErr) {
          console.warn('MX check fallback:', mxErr);
        }

        // 2) Gera e envia código OTP de 6 dígitos ANTES de criar a conta
        const code = generateSixDigitOtp();
        await sendOtpCodeEmail(cleanEmail, loginForm.name.trim(), code);
        setOtpChallenge({
          email: cleanEmail,
          code,
          expiresAt: Date.now() + 10 * 60 * 1000,
          attempts: 0,
          pendingData: {
            name: loginForm.name.trim(),
            email: cleanEmail,
            password: cleanPassword,
            phone: loginForm.phone.trim(),
            birthday: loginForm.birthday || '',
            targetCnpj,
          }
        });
        setOtpInput('');
        setOtpCooldown(60);
        setAuthFeedback({
          type: 'success',
          title: 'Código de 6 dígitos enviado!',
          text: `Enviamos um código de verificação para ${cleanEmail}. Digite o código abaixo para confirmar que este e-mail é seu e concluir o cadastro (verifique também a pasta Spam).`
        });
      } catch (err) {
        console.error('Erro ao enviar OTP:', err);
        setAuthFeedback({
          type: 'error',
          title: 'Não foi possível enviar o código',
          text: 'Verifique se o e-mail foi digitado corretamente e se você está conectado à internet.'
        });
      } finally {
        setIsAuthLoading(false);
      }
    }
  };

  useEffect(() => {
    if (customerInfo) {
      setProfileData({
        name: customerInfo.name || '',
        email: customerInfo.email || '',
        phone: customerInfo.phone || '',
        birthday: customerInfo.birthday || '',
        address: customerInfo.address || '',
        neighborhood: customerInfo.neighborhood || '',
        zip: customerInfo.zip || '',
        city: customerInfo.city || '',
        state: customerInfo.state || '',
        profileImage: customerInfo.profileImage || ''
      });
    }
  }, [customerInfo]);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!customerInfo) return;
    const docId = customerInfo.uid || auth.currentUser?.uid || (customerInfo.cpf || '').replace(/\D/g, '') || customerInfo.email;
    const updatedCustomer = { ...customerInfo, ...profileData, updatedAt: new Date().toISOString() };
    try {
      if (customerInfo.uid || auth.currentUser?.uid) {
        const uid = customerInfo.uid || auth.currentUser.uid;
        const companyId = (customerInfo.cnpj || '').replace(/\D/g, '') || 'default';
        await setDoc(doc(db, 'clientes', uid), updatedCustomer, { merge: true });
        await setDoc(doc(db, 'lojas', companyId, 'clientes', uid), {
          uid,
          name: profileData.name,
          email: profileData.email,
          phone: profileData.phone,
          birthday: profileData.birthday,
          address: profileData.address,
          neighborhood: profileData.neighborhood,
          zip: profileData.zip,
          city: profileData.city,
          state: profileData.state,
          updatedAt: new Date().toISOString(),
        }, { merge: true });
        if (profileData.zip || profileData.address) {
          await setDoc(doc(db, 'clientes', uid, 'enderecos', 'principal'), {
            zip: profileData.zip,
            address: profileData.address,
            neighborhood: profileData.neighborhood,
            city: profileData.city,
            state: profileData.state,
            updatedAt: new Date().toISOString(),
          }, { merge: true });
        }
      }
      if (docId) {
        await setDoc(doc(db, 'customers', docId), updatedCustomer, { merge: true });
      }
      setCustomerInfo(updatedCustomer);
      alert('Perfil atualizado com sucesso!');
      setShowProfileModal(false);
    } catch (err) {
      console.error(err);
      alert('Erro ao atualizar perfil.');
    }
  };

  // Direitos LGPD: Exportação dos dados pessoais do cliente
  const handleExportMyData = () => {
    if (!customerInfo) return;
    const myDeals = deals.filter(isCustomerDeal);
    const payload = {
      exportadoEm: new Date().toISOString(),
      plataforma: 'GESTE Loja',
      dadosPessoais: {
        nome: customerInfo.name,
        email: customerInfo.email,
        telefone: customerInfo.phone,
        cpfMascarado: customerInfo.cpfMasked || maskCpfLocal(customerInfo.cpf),
        dataNascimento: customerInfo.birthday || null,
        endereco: {
          cep: customerInfo.zip || '',
          logradouro: customerInfo.address || '',
          bairro: customerInfo.neighborhood || '',
          cidade: customerInfo.city || '',
          estado: customerInfo.state || '',
        },
        consentimentoLgpd: customerInfo.lgpdConsentAt || null,
      },
      pedidos: myDeals.map(d => ({
        protocolo: d.id,
        data: d.date,
        status: d.shippingStatus || d.status,
        valor: d.value,
        itens: d.products || [],
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meus-dados-geste-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Direitos LGPD: Exclusão da conta e dados pessoais
  const handleDeleteMyAccount = async () => {
    if (!customerInfo) return;
    const confirmed = window.confirm(
      'Atenção (LGPD): Deseja realmente excluir sua conta e apagar seus dados pessoais desta loja? Esta ação não pode ser desfeita.'
    );
    if (!confirmed) return;
    try {
      const uid = customerInfo.uid || auth.currentUser?.uid;
      const companyId = (customerInfo.cnpj || '').replace(/\D/g, '') || 'default';
      if (uid) {
        try { await deleteDoc(doc(db, 'clientes', uid, 'enderecos', 'principal')); } catch {}
        try { await deleteDoc(doc(db, 'clientes', uid)); } catch {}
        try { await deleteDoc(doc(db, 'lojas', companyId, 'clientes', uid)); } catch {}
        try { await deleteDoc(doc(db, 'customers', uid)); } catch {}
      }
      if (auth.currentUser) {
        try {
          await deleteUser(auth.currentUser);
        } catch (delErr) {
          await signOut(auth);
        }
      }
      clearLocalAccountCaches();
      setCustomerInfo(null);
      alert('Seus dados pessoais e conta foram removidos conforme a LGPD.');
    } catch (err) {
      console.error('Erro ao excluir conta:', err);
      alert('Para excluir a conta no Firebase Auth, faça login novamente e repita a solicitação.');
    }
  };

  // Busca automática de CEP via ViaCEP no Checkout
  const handleCheckoutZipChange = async (rawVal) => {
    let digits = rawVal.replace(/\D/g, '').slice(0, 8);
    let formatted = digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
    setCheckoutForm(prev => ({ ...prev, zip: formatted }));
    if (digits.length === 8) {
      try {
        const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
        const data = await res.json();
        if (!data.erro) {
          setCheckoutForm(prev => ({
            ...prev,
            zip: formatted,
            address: data.logradouro || prev.address,
            neighborhood: data.bairro || prev.neighborhood,
            city: data.localidade || prev.city,
            state: data.uf || prev.state,
          }));
        }
      } catch {}
    }
  };

  const handleCheckoutCpfChange = (rawVal) => {
    let v = rawVal.replace(/\D/g, '').slice(0, 11);
    v = v.replace(/(\d{3})(\d)/, '$1.$2');
    v = v.replace(/(\d{3})(\d)/, '$1.$2');
    v = v.replace(/(\d{3})(\d{1,2})$/, '$1-$2');
    setCheckoutForm(prev => ({ ...prev, cpf: v }));
  };

  const proceedPaymentAfterGate = (mode, customerOverride = null, rawCpfOverride = '') => {
    if (mode === 'SCHEDULE') {
      (async () => {
        setIsSchedulingService(true);
        try {
          await finalizeCheckout({
            customer: customerOverride || customerInfo,
            paymentMethod: 'Pagamento na Hora (Agendamento)',
            provider: 'Agendamento',
            isServiceSchedule: true,
            scheduledDate: serviceScheduleDate,
            scheduledTime: serviceScheduleTime,
            serviceNotes: serviceScheduleNotes,
          });
        } finally {
          setIsSchedulingService(false);
        }
      })();
      return;
    }
    if (mode === 'CARD') {
      setShowMpCardForm(true);
    } else {
      handleCheckout(customerOverride, rawCpfOverride);
    }
  };

  // Gate progressivo do Checkout: verifica limite diário do plano + e-mail + exige CPF criptografado e endereço na 1ª compra
  const startProtectedCheckout = async (mode) => {
    const storeCnpjForQuota = customerInfo?.cnpj || cart?.[0]?.companyCnpj || '';
    if (storeCnpjForQuota) {
      try {
        const quotaRes = await fetch(`/api/store/daily-order-quota?companyCnpj=${encodeURIComponent(storeCnpjForQuota)}`);
        const quotaData = await quotaRes.json().catch(() => ({}));
        if (quotaRes.ok && quotaData.allowed === false) {
          alert('Esta loja atingiu o limite diário de pedidos online hoje. Tente novamente amanhã ou entre em contato diretamente com a loja.');
          return;
        }
      } catch (qErr) {
        console.warn('Aviso ao verificar cota diária da loja:', qErr);
      }
    }

    const verifiedByOtp = !!customerInfo?.emailVerifiedByOtp;
    if (auth.currentUser && !verifiedByOtp) {
      try {
        await auth.currentUser.reload();
        setIsEmailVerified(!!auth.currentUser.emailVerified);
        if (!auth.currentUser.emailVerified) {
          const wantResend = window.confirm(
            'Antes de finalizar sua compra, confirme seu e-mail clicando no link que enviamos para sua caixa de entrada (verifique também o Spam).\n\nDeseja reenviar o e-mail de confirmação agora?'
          );
          if (wantResend) {
            await handleResendVerificationEmail();
          }
          return;
        }
      } catch (err) {
        console.warn('Falha ao checar verificação de e-mail:', err);
      }
    }

    const storeAllowsDelivery = activeStoreCompany?.allowDelivery !== false;
    const storeAllowsPickup = activeStoreCompany?.allowPickup !== false;
    const isPickupOrder = (!storeAllowsDelivery && storeAllowsPickup) || (storeAllowsPickup && fulfillmentType === 'retirada');

    const hasCpf = !!(customerInfo?.cpfEncrypted || customerInfo?.cpfMasked || (customerInfo?.cpf && customerInfo.cpf.replace(/\D/g, '').length === 11));
    const hasAddress = isPickupOrder || !!(customerInfo?.zip && customerInfo?.address && customerInfo?.city && customerInfo?.state);

    if (!hasCpf || !hasAddress) {
      setCheckoutForm({
        cpf: hasCpf ? (customerInfo.cpfMasked || maskCpfLocal(customerInfo.cpf)) : '',
        zip: customerInfo?.zip || '',
        address: customerInfo?.address || '',
        neighborhood: customerInfo?.neighborhood || '',
        city: customerInfo?.city || '',
        state: customerInfo?.state || '',
      });
      setPendingCheckoutMode(mode);
      setShowCheckoutDataModal(true);
      return;
    }

    proceedPaymentAfterGate(mode);
  };

  const handleSaveCheckoutData = async (e) => {
    e.preventDefault();
    if (!customerInfo) return;
    const alreadyHasEncrypted = !!(customerInfo.cpfEncrypted && customerInfo.cpfMasked);
    const digitsCpf = (checkoutForm.cpf || '').replace(/\D/g, '');

    if (!alreadyHasEncrypted) {
      if (digitsCpf.length !== 11 || !isValidCpfLocal(digitsCpf)) {
        alert('CPF inválido. Confira os 11 dígitos informados para emissão de NF-e e validação do pagamento.');
        return;
      }
    }
    const storeAllowsDeliveryNow = activeStoreCompany?.allowDelivery !== false;
    const storeAllowsPickupNow = activeStoreCompany?.allowPickup !== false;
    const isPickupNow = (!storeAllowsDeliveryNow && storeAllowsPickupNow) || (storeAllowsPickupNow && fulfillmentType === 'retirada');
    if (!isPickupNow && (!checkoutForm.zip || !checkoutForm.address || !checkoutForm.city || !checkoutForm.state)) {
      alert('Preencha CEP, endereço, cidade e estado para a entrega.');
      return;
    }

    setIsSavingCheckoutData(true);
    try {
      let cpfEncrypted = customerInfo.cpfEncrypted || '';
      let cpfMasked = customerInfo.cpfMasked || '';
      let cpfHash = customerInfo.cpfHash || '';

      if (!alreadyHasEncrypted) {
        sessionCpfRef.current = digitsCpf;
        try {
          const encRes = await fetch('/api/security/encrypt-cpf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cpf: digitsCpf }),
          });
          const encText = await encRes.text();
          let encData = {};
          try { encData = JSON.parse(encText); } catch {}
          if (encRes.status === 400 && encData.error) {
            alert(encData.error);
            setIsSavingCheckoutData(false);
            return;
          }
          if (encRes.ok && encData.cpfEncrypted) {
            cpfEncrypted = encData.cpfEncrypted;
            cpfMasked = encData.cpfMasked || maskCpfLocal(digitsCpf);
            cpfHash = encData.cpfHash || '';
          } else {
            // Fallback seguro caso o servidor esteja reiniciando no Render
            cpfMasked = maskCpfLocal(digitsCpf);
            cpfEncrypted = '';
            cpfHash = btoa(digitsCpf).slice(0, 24);
          }
        } catch (encErr) {
          console.warn('Fallback criptografia CPF:', encErr);
          cpfMasked = maskCpfLocal(digitsCpf);
          cpfEncrypted = '';
          cpfHash = btoa(digitsCpf).slice(0, 24);
        }
      }

      const uid = customerInfo.uid || auth.currentUser?.uid || (cpfHash || digitsCpf || customerInfo.email || 'cliente').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 28);
      const companyId = (customerInfo.cnpj || '').replace(/\D/g, '') || 'default';
      const nowIso = new Date().toISOString();

      // Sela os dados pessoais completos (CPF + Telefone + Endereço) no Cofre em Camadas (AES-256-GCM + HKDF dividido em 2 coleções)
      let piiSealed = !!customerInfo.piiSealed;
      let phoneMasked = customerInfo.phoneMasked || '';
      let addressMasked = customerInfo.addressMasked || '';
      if (auth.currentUser) {
        try {
          const idToken = await auth.currentUser.getIdToken();
          const sealRes = await fetch('/api/security/seal-customer-pii', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              targetUid: uid,
              companyCnpj: customerInfo.cnpj || companies[0]?.cnpj || '',
              cpf: digitsCpf || sessionCpfRef.current || '',
              phone: customerInfo.phone || '',
              email: customerInfo.email || auth.currentUser?.email || '',
              zip: (checkoutForm.zip || '').trim(),
              address: (checkoutForm.address || '').trim(),
              neighborhood: (checkoutForm.neighborhood || '').trim(),
              city: (checkoutForm.city || '').trim(),
              state: (checkoutForm.state || '').trim().toUpperCase(),
            }),
          });
          const sealData = await sealRes.json().catch(() => ({}));
          if (sealRes.ok && sealData.ok) {
            piiSealed = true;
            if (sealData.cpfMasked) cpfMasked = sealData.cpfMasked;
            if (sealData.phoneMasked) phoneMasked = sealData.phoneMasked;
            if (sealData.addressMasked) addressMasked = sealData.addressMasked;
          }
        } catch (sealErr) {
          console.warn('Aviso ao selar cofre em camadas:', sealErr);
        }
      }

      const updatedCustomer = stripUndefined({
        ...customerInfo,
        uid,
        name: customerInfo.name || auth.currentUser?.displayName || 'Cliente',
        email: customerInfo.email || auth.currentUser?.email || '',
        phone: customerInfo.phone || '',
        phoneMasked: phoneMasked || undefined,
        addressMasked: addressMasked || undefined,
        piiSealed,
        cnpj: customerInfo.cnpj || companies[0]?.cnpj || '',
        cpf: cpfMasked,
        cpfMasked,
        cpfEncrypted,
        cpfHash,
        zip: (checkoutForm.zip || '').trim(),
        address: (checkoutForm.address || '').trim(),
        neighborhood: (checkoutForm.neighborhood || '').trim(),
        city: (checkoutForm.city || '').trim(),
        state: (checkoutForm.state || '').trim().toUpperCase(),
        updatedAt: nowIso,
      });

      // Persiste sempre localmente primeiro e salva nas coleções seguras do Firestore sem deixar undefined travar
      try {
        await setDoc(doc(db, 'clientes', uid), updatedCustomer, { merge: true });
      } catch (errCli) {
        console.warn('Aviso ao salvar clientes/{uid}:', errCli);
      }

      try {
        await setDoc(doc(db, 'clientes', uid, 'enderecos', 'principal'), stripUndefined({
          zip: updatedCustomer.zip,
          address: updatedCustomer.address,
          neighborhood: updatedCustomer.neighborhood,
          city: updatedCustomer.city,
          state: updatedCustomer.state,
          updatedAt: nowIso,
        }), { merge: true });
      } catch (errEnd) {
        console.warn('Aviso ao salvar endereço:', errEnd);
      }

      try {
        await setDoc(doc(db, 'lojas', companyId, 'clientes', uid), stripUndefined({
          uid,
          name: updatedCustomer.name,
          email: updatedCustomer.email,
          phone: updatedCustomer.phone,
          cpfMasked,
          cpfEncrypted,
          zip: updatedCustomer.zip,
          address: updatedCustomer.address,
          neighborhood: updatedCustomer.neighborhood,
          city: updatedCustomer.city,
          state: updatedCustomer.state,
          cnpj: updatedCustomer.cnpj,
          updatedAt: nowIso,
        }), { merge: true });
      } catch (errLoja) {
        console.warn('Aviso ao salvar lojas/{companyId}/clientes:', errLoja);
      }

      try {
        await setDoc(doc(db, 'customers', uid), updatedCustomer, { merge: true });
      } catch (errCust) {
        console.warn('Aviso ao salvar customers/{uid}:', errCust);
      }

      setCustomerInfo(updatedCustomer);
      try { localStorage.setItem('vitrine_customer', JSON.stringify(updatedCustomer)); } catch {}
      setShowCheckoutDataModal(false);
      const modeToRun = pendingCheckoutMode || 'PIX';
      setPendingCheckoutMode(null);
      proceedPaymentAfterGate(modeToRun, updatedCustomer, digitsCpf);
    } catch (err) {
      console.error('Erro ao salvar dados de checkout:', err);
      alert('Não foi possível salvar os dados de entrega/faturamento: ' + (err?.message || 'Tente novamente.'));
    } finally {
      setIsSavingCheckoutData(false);
    }
  };

  const handleCompanyChange = (e) => {
    setLoginForm({ ...loginForm, cnpj: e.target.value });
  };

  const handlePhoneChange = (e) => {
    let value = e.target.value.replace(/\D/g, '');
    if (value.length > 11) value = value.slice(0, 11);
    value = value.replace(/^(\d{2})(\d)/g, '($1) $2');
    value = value.replace(/(\d)(\d{4})$/, '$1-$2');
    setLoginForm({ ...loginForm, phone: value });
  };

  const handleCpfChange = (e) => {
    let value = e.target.value.replace(/\D/g, '');
    if (value.length > 11) value = value.slice(0, 11);
    value = value.replace(/(\d{3})(\d)/, '$1.$2');
    value = value.replace(/(\d{3})(\d)/, '$1.$2');
    value = value.replace(/(\d{3})(\d{1,2})$/, '$1-$2');
    setLoginForm({ ...loginForm, cpf: value });
  };

  const confirmAddToCart = () => {
    if (!purchaseItem) return;
    const sellerLabel = selectedSalesperson || 'Loja Online';
    const existing = cart.find(c => c.sku === purchaseItem.sku);
    if (existing) {
      setCart(cart.map(c => c.sku === purchaseItem.sku ? { ...c, cartQuantity: Math.min(Number(purchaseItem.quantity || 99), c.cartQuantity + purchaseQuantity) } : c));
    } else {
      setCart([...cart, { ...purchaseItem, cartQuantity: purchaseQuantity, salesperson: sellerLabel }]);
    }
    setPurchaseItem(null);
    setIsCartOpen(true);
  };

  const handleClientOpenServiceOrder = async (e) => {
    e.preventDefault();
    if (!customerInfo) return;
    const svcName = (clientOsForm.serviceName || '').trim();
    if (!svcName) {
      alert('Selecione qual serviço você precisa.');
      return;
    }
    const storeUnitsList = Array.isArray(activeStoreCompany?.serviceUnits) ? activeStoreCompany.serviceUnits : [];
    const chosenUnit = (clientOsForm.unitName || '').trim() || (storeUnitsList.length === 1 ? storeUnitsList[0].name : '');
    if (storeUnitsList.length > 0 && !chosenUnit) {
      alert('Selecione a unidade de atendimento.');
      return;
    }
    if (!clientOsForm.scheduledDate) {
      alert('Selecione a data do agendamento.');
      return;
    }
    if (!clientOsForm.scheduledTime) {
      alert('Selecione um horário disponível para o atendimento.');
      return;
    }

    setIsSubmittingClientOs(true);
    try {
      // Verifica em tempo real no servidor se o horário ainda está disponível e obtém a próxima Senha sequencial do dia
      let nextTicketNum = bookedSlotsState.nextTicketNumber || 1;
      try {
        const checkParams = new URLSearchParams({
          companyCnpj: customerInfo.cnpj || '',
          date: clientOsForm.scheduledDate,
          unit: chosenUnit,
        });
        const slotRes = await fetch(`/api/store/booked-slots?${checkParams.toString()}`);
        const slotJson = await slotRes.json().catch(() => ({}));
        if (slotRes.ok && slotJson.ok) {
          if (Array.isArray(slotJson.bookedSlots) && slotJson.bookedSlots.includes(clientOsForm.scheduledTime)) {
            setBookedSlotsState({ loading: false, bookedSlots: slotJson.bookedSlots, nextTicketNumber: slotJson.nextTicketNumber || 1 });
            setClientOsForm(prev => ({ ...prev, scheduledTime: '' }));
            alert('Este horário acabou de ser reservado por outro cliente. Escolha outro horário disponível.');
            setIsSubmittingClientOs(false);
            return;
          }
          if (slotJson.nextTicketNumber) nextTicketNum = Number(slotJson.nextTicketNumber);
        }
      } catch {}

      const nowIso = new Date().toISOString();
      const osId = `OS-${Date.now()}`;
      const osNumber = `OS-${String(Date.now()).slice(-6)}`;
      const queueTicket = `S-${String(nextTicketNum).padStart(3, '0')}`;

      const chosenProd = clientOsForm.selectedProductId
        ? catalog.find(it => it.id === clientOsForm.selectedProductId)
        : null;
      const storeServiceTypes = Array.isArray(activeStoreCompany?.serviceTypes) ? activeStoreCompany.serviceTypes : [];
      const chosenType = storeServiceTypes.find(st => st.name === svcName);
      const chosenUnitObj = storeUnitsList.find(u => u.name === chosenUnit);

      const estimatedVal = chosenProd
        ? Number(chosenProd.price || 0) + (chosenProd.includesService ? Number(chosenProd.servicePrice || 0) : 0)
        : Number(chosenType?.price || 0);
      const fullAddr = chosenUnitObj?.address || (clientOsForm.address || '').trim() ||
        [customerInfo.address, customerInfo.neighborhood, customerInfo.city, customerInfo.state, customerInfo.zip].filter(Boolean).join(', ');

      const normalizedStoreCnpj = activeStoreCompany?.cnpj || customerInfo.cnpj || '';
      const osDoc = stripUndefined({
        id: osId,
        osNumber,
        queueTicket,
        companyCnpj: normalizedStoreCnpj,
        origin: 'Loja Online',
        status: 'Agendada',
        paymentMethod: 'Pagamento na Hora (Agendamento)',
        paymentStatus: 'A Receber na Hora',
        customerUid: customerInfo.uid || auth.currentUser?.uid || '',
        customerName: customerInfo.name || 'Cliente',
        customerPhone: customerInfo.phone || '',
        customerEmail: String(customerInfo.email || auth.currentUser?.email || '').trim().toLowerCase(),
        customerCpf: customerInfo.cpfMasked || maskCpfLocal(customerInfo.cpf) || '',
        customerAddress: fullAddr,
        unitName: chosenUnit,
        productId: chosenProd?.id || '',
        productSku: chosenProd?.sku || '',
        productName: chosenProd?.name || 'Atendimento de Serviço',
        serviceName: svcName,
        serviceDetails: (clientOsForm.serviceDetails || '').trim(),
        serviceReport: '',
        scheduledDate: clientOsForm.scheduledDate || '',
        scheduledTime: clientOsForm.scheduledTime || '',
        totalValue: estimatedVal,
        salesperson: 'Portal do Cliente',
        technician: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      await setDoc(doc(db, 'service_orders', osId), osDoc);

      try {
        const schedStr = clientOsForm.scheduledDate
          ? `${clientOsForm.scheduledDate.split('-').reverse().join('/')}${clientOsForm.scheduledTime ? ` às ${clientOsForm.scheduledTime}` : ''}`
          : 'A combinar';
        await addDoc(collection(db, 'admin_notifications'), {
          type: 'sale',
          title: `Novo Serviço ${osNumber} (Senha ${queueTicket})`,
          body: `${customerInfo.name || 'Cliente'} agendou "${svcName}"${chosenUnit ? ` na unidade ${chosenUnit}` : ''} para ${schedStr}.`,
          companyCnpj: normalizedStoreCnpj,
          osNumber,
          createdAt: nowIso,
          createdAtMs: Date.now(),
        });
      } catch {}

      setClientOsForm({
        selectedProductId: '',
        serviceName: '',
        serviceDetails: '',
        unitName: storeUnitsList[0]?.name || '',
        scheduledDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        scheduledTime: '',
        address: '',
      });
      setServicesModalTab('lista');
      alert(`Agendamento confirmado! Sua senha de atendimento é ${queueTicket} (${osNumber}). O pagamento será feito na hora do serviço.`);
    } catch (err) {
      console.error('Erro ao abrir OS pelo portal do cliente:', err);
      alert('Não foi possível abrir o agendamento agora. Tente novamente.');
    } finally {
      setIsSubmittingClientOs(false);
    }
  };

  const handleSubmitServiceRating = async (osId) => {
    const draft = osRatingDrafts[osId];
    if (!draft || !draft.stars) {
      alert('Selecione de 1 a 5 estrelas para enviar sua avaliação.');
      return;
    }
    setOsRatingDrafts(prev => ({ ...prev, [osId]: { ...draft, saving: true } }));
    try {
      const nowIso = new Date().toISOString();
      await updateDoc(doc(db, 'service_orders', osId), {
        rating: Number(draft.stars),
        ratingComment: (draft.comment || '').trim(),
        ratedAt: nowIso,
        updatedAt: nowIso,
      });
      setOsRatingDrafts(prev => {
        const next = { ...prev };
        delete next[osId];
        return next;
      });
    } catch (err) {
      console.error('Erro ao avaliar serviço:', err);
      alert('Não foi possível enviar sua avaliação agora. Tente novamente.');
      setOsRatingDrafts(prev => ({ ...prev, [osId]: { ...draft, saving: false } }));
    }
  };

  const handleSaveCard = (e) => {
    e.preventDefault();
    const newCard = {
      id: Date.now().toString(),
      ...cardForm,
      last4: cardForm.number.slice(-4),
      brand: cardForm.number.startsWith('4') ? 'VISA' : 'MASTERCARD'
    };
    const updatedCards = [...savedCards, newCard];
    setSavedCards(updatedCards);
    localStorage.setItem('vitrine_saved_cards', JSON.stringify(updatedCards));
    setShowAddCardForm(false);
    setCardForm({ type: 'credit', number: '', holder: '', expiry: '', cvv: '' });
  };

  const handleDeleteCard = (id) => {
    const updatedCards = savedCards.filter(c => c.id !== id);
    setSavedCards(updatedCards);
    localStorage.setItem('vitrine_saved_cards', JSON.stringify(updatedCards));
  };

  const finalizeCheckout = async (override = null) => {
    const activeCart = override?.cartItems || cart;
    const activeCust = override?.customer || customerInfo;
    const activeCoup = override !== null ? override.coupon : appliedCoupon;
    const activeMethod = override?.paymentMethod || checkoutMethod || 'InfinitePay';
    if (!activeCart || activeCart.length === 0 || !activeCust) return false;

    const subtotal = activeCart.reduce((a, c) => a + (Number(c.price || 0) * (c.cartQuantity || 1)), 0);
    const serviceExtrasTotal = activeCart.reduce((a, c) => a + (c.includesService ? Number(c.servicePrice || 0) * (c.cartQuantity || 1) : 0), 0);
    const maxPriceItem = activeCart.reduce((max, c) => Number(c.price || 0) > max ? Number(c.price || 0) : max, 0);
    const couponDiscountAmt = activeCoup ? (maxPriceItem * activeCoup.discount / 100) : 0;
    const isPickupForTotal = (activeStoreCompany?.allowDelivery === false && activeStoreCompany?.allowPickup !== false) || (activeStoreCompany?.allowPickup !== false && fulfillmentType === 'retirada') || activeCart.some(c => c.allowDelivery === false);
    const shippingFeeForOrder = isPickupForTotal ? 0 : (shippingCalcState.result?.withinRadius && typeof shippingCalcState.result?.shippingCost === 'number' ? Number(shippingCalcState.result.shippingCost) : 0);
    const total = Math.max(0.01, Number((subtotal - couponDiscountAmt + shippingFeeForOrder).toFixed(2)));
    const serviceCartItems = [];
    const hasServiceOrder = false;
    const dealId = Date.now().toString();
    const osNumber = hasServiceOrder ? `OS-${dealId.slice(-6)}` : '';
    const finalSchedDate = override?.scheduledDate || serviceScheduleDate || '';
    const finalSchedTime = override?.scheduledTime || serviceScheduleTime || '';
    const finalSchedNotes = (override?.serviceNotes !== undefined ? override.serviceNotes : serviceScheduleNotes || '').trim();

    const storeAllowsDeliveryFinal = activeStoreCompany?.allowDelivery !== false;
    const storeAllowsPickupFinal = activeStoreCompany?.allowPickup !== false;
    const isPickupFinal = (!storeAllowsDeliveryFinal && storeAllowsPickupFinal) || (storeAllowsPickupFinal && fulfillmentType === 'retirada');
    const storeUnitsForPickup = Array.isArray(activeStoreCompany?.serviceUnits) ? activeStoreCompany.serviceUnits : [];
    const resolvedPickupUnit = selectedPickupUnit || storeUnitsForPickup[0]?.name || (activeStoreCompany?.name || 'Balcão da Loja');
    const resolvedStoreCnpj = activeStoreCompany?.cnpj || activeCust.cnpj || '';

    const deal = stripUndefined({
      id: dealId,
      client: activeCust.name || 'Cliente',
      phone: activeCust.phone || '',
      salesperson: activeCart[0].salesperson || 'Loja Online',
      title: hasServiceOrder
        ? `Agendamento / OS ${osNumber} (${activeMethod})`
        : isPickupFinal
          ? `Retirada na Loja (${activeMethod})`
          : `Pedido pelo Site (${activeMethod})`,
      value: total,
      products: activeCart.map(c => ({
        id: c.id || '',
        sku: c.sku,
        name: c.name,
        quantity: c.cartQuantity,
        price: c.price,
        includesService: !!c.includesService,
        serviceName: c.serviceName || '',
        servicePrice: Number(c.servicePrice || 0),
      })),
      status: 'Ganho',
      date: new Date().toISOString(),
      companyCnpj: resolvedStoreCnpj,
      customerUid: activeCust.uid || auth.currentUser?.uid || '',
      customerEmail: activeCust.email || '',
      customerCpf: activeCust.cpfMasked || maskCpfLocal(activeCust.cpf) || '',
      cpfEncrypted: activeCust.cpfEncrypted || '',
      fulfillmentType: isPickupFinal ? 'retirada' : 'entrega',
      pickupUnit: isPickupFinal ? resolvedPickupUnit : '',
      address: isPickupFinal
        ? `Retirada na Loja — ${resolvedPickupUnit}`
        : [activeCust.address, activeCust.neighborhood, activeCust.city, activeCust.state, activeCust.zip].filter(Boolean).join(', '),
      source: 'vitrine',
      viewedByAdmin: false,
      messages: [],
      shippingStatus: hasServiceOrder ? 'Agendado (OS Aberta)' : (isPickupFinal ? 'Retirada na Loja (Separando)' : 'Recebido'),
      paymentMethod: activeMethod,
      paymentProvider: override?.provider || 'MercadoPago',
      mpPaymentId: override?.mpPaymentId ? String(override.mpPaymentId) : '',
      orderNsu: override?.orderNsu || '',
      transactionNsu: override?.transactionNsu || '',
      receiptUrl: override?.receiptUrl || '',
      hasServiceOrder,
      osNumber: osNumber || undefined,
      scheduledDate: hasServiceOrder ? finalSchedDate : undefined,
      scheduledTime: hasServiceOrder ? finalSchedTime : undefined,
    });

    try {
      await setDoc(doc(db, 'deals', deal.id), deal);

      // Se o pedido inclui serviço, abre automaticamente a Ordem de Serviço na coleção service_orders
      if (hasServiceOrder) {
        try {
          const serviceNamesList = serviceCartItems.map(c => c.serviceName || `Serviço (${c.name})`).filter(Boolean);
          const productNamesList = activeCart.map(c => `${c.cartQuantity || 1}x ${c.name}`).filter(Boolean);
          const detailsCombined = [
            ...serviceCartItems.map(c => c.serviceDescription).filter(Boolean),
            finalSchedNotes ? `Observação do cliente: ${finalSchedNotes}` : ''
          ].filter(Boolean).join(' | ');
          const osDoc = stripUndefined({
            id: `OS-${deal.id}`,
            osNumber,
            dealId: deal.id,
            companyCnpj: resolvedStoreCnpj,
            origin: 'Loja Online',
            status: 'Agendada',
            paymentMethod: activeMethod,
            paymentStatus: override?.isServiceSchedule ? 'A Receber na Hora' : 'Pago Online',
            customerUid: activeCust.uid || auth.currentUser?.uid || '',
            customerName: activeCust.name || 'Cliente',
            customerPhone: activeCust.phone || '',
            customerEmail: activeCust.email || '',
            customerCpf: activeCust.cpfMasked || maskCpfLocal(activeCust.cpf) || '',
            customerAddress: deal.address || '',
            productName: productNamesList.join(', '),
            serviceName: serviceNamesList.join(' + ') || 'Serviço Agendado',
            serviceDetails: detailsCombined,
            scheduledDate: finalSchedDate,
            scheduledTime: finalSchedTime,
            totalValue: total,
            salesperson: activeCart[0]?.salesperson || 'Vitrine Web',
            technician: activeCart[0]?.salesperson || '',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          await setDoc(doc(db, 'service_orders', osDoc.id), osDoc);
        } catch (osErr) {
          console.warn('Aviso ao gravar Ordem de Serviço automática:', osErr?.message || osErr);
        }
      }

      // Notifica os vendedores/gestores no GESTE Gestão (inclusive em segundo plano no APK Android)
      try {
        const itemsSummary = activeCart.length === 1
          ? `${activeCart[0].cartQuantity}x ${activeCart[0].name}`
          : `${activeCart.reduce((acc, c) => acc + (c.cartQuantity || 1), 0)} itens (${activeCart[0]?.name || 'Produtos'}...)`;
        const schedInfo = hasServiceOrder && finalSchedDate
          ? ` · Agendado: ${finalSchedDate.split('-').reverse().join('/')}${finalSchedTime ? ` às ${finalSchedTime}` : ''}`
          : '';
        await addDoc(collection(db, 'admin_notifications'), {
          type: 'sale',
          title: hasServiceOrder
            ? `Nova OS ${osNumber} · R$ ${total.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
            : `Nova venda #${deal.id.slice(-6)} · R$ ${total.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          body: `${activeCust.name || 'Cliente'} ${hasServiceOrder ? 'agendou' : 'comprou'} ${itemsSummary} (${activeMethod})${schedInfo}.`,
          companyCnpj: activeCust.cnpj || '',
          dealId: deal.id,
          osNumber: osNumber || '',
          createdAt: new Date().toISOString(),
          createdAtMs: Date.now()
        });
      } catch (notifErr) {
        console.warn('Aviso ao publicar notificação de venda para o gestor:', notifErr?.message || notifErr);
      }

      if (activeCoup && activeCoup.id) {
        try {
          const couponRef = doc(db, 'coupons', activeCoup.id);
          const couponDoc = await getDoc(couponRef);
          if (couponDoc.exists()) {
            const currentUsedBy = couponDoc.data().usedBy || [];
            const identifier = activeCust.cpfMasked || activeCust.cpf || activeCust.uid || activeCust.email;
            const updatedUsedBy = identifier ? [...currentUsedBy, identifier] : currentUsedBy;
            await updateDoc(couponRef, {
              usedCount: (couponDoc.data().usedCount || 0) + 1,
              usedBy: updatedUsedBy
            });
          }
        } catch (e) { console.error('Erro ao atualizar cupom', e); }
      }

      for (const item of activeCart) {
        try {
          const itemRef = doc(db, 'items', item.id);
          const itemDoc = await getDoc(itemRef);
          if (itemDoc.exists()) {
            const currentQuantity = itemDoc.data().quantity || 0;
            const newQuantity = Math.max(0, currentQuantity - item.cartQuantity);
            await updateDoc(itemRef, {
              sold: (itemDoc.data().sold || 0) + item.cartQuantity,
              quantity: newQuantity,
              lastMovementDate: new Date().toISOString()
            });

            const mov = {
              id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
              sku: item.sku,
              type: 'SAIDA',
              quantity: item.cartQuantity,
              date: new Date().toISOString(),
              user: 'Sistema (Venda Online)',
              reason: `Venda Online (Cliente: ${activeCust.name || 'Cliente'})`,
              companyCnpj: activeCust.cnpj || '00.000.000/0001-00'
            };
            await setDoc(doc(db, 'movements', mov.id), mov);
          }
        } catch (e) {
          console.error(e);
        }
      }

      if (activeCust && activeCust.email) {
        try {
          const receiptHtml = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">
              <div style="background-color: #f97316; padding: 20px; text-align: center; color: white;">
                <h1 style="margin: 0; font-size: 24px;">Recibo de Pagamento</h1>
                <p style="margin: 5px 0 0 0;">Pedido GESTE · ${activeMethod}</p>
              </div>
              <div style="padding: 20px;">
                <p>Olá <strong>${activeCust.name || 'Cliente'}</strong>, estamos muito felizes pela sua confiança em nossa loja <strong>GESTE</strong>.</p>
                <p>Segue abaixo o seu recibo referente à compra efetuada:</p>
                <table style="width: 100%; border-collapse: collapse; margin-top: 20px;">
                  <thead>
                    <tr style="background-color: #f3f4f6; text-align: left;">
                      <th style="padding: 10px; border-bottom: 2px solid #e5e7eb;">Produto</th>
                      <th style="padding: 10px; border-bottom: 2px solid #e5e7eb; text-align: center;">Qtd</th>
                      <th style="padding: 10px; border-bottom: 2px solid #e5e7eb; text-align: right;">Preço</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${activeCart.map(c => `
                      <tr>
                        <td style="padding: 10px; border-bottom: 1px solid #e5e7eb;">${c.name}</td>
                        <td style="padding: 10px; border-bottom: 1px solid #e5e7eb; text-align: center;">${c.cartQuantity}</td>
                        <td style="padding: 10px; border-bottom: 1px solid #e5e7eb; text-align: right;">R$ ${(c.price * c.cartQuantity).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace('.', ',')}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
                <div style="margin-top: 20px; text-align: right; font-size: 18px;">
                  <strong>Total: <span style="color: #f97316;">R$ ${total.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace('.', ',')}</span></strong>
                </div>
                ${hasServiceOrder ? `<div style="margin-top: 16px; padding: 12px 14px; background: #eff6ff; border: 1px solid #93c5fd; border-radius: 8px; color: #1e3a8a; font-size: 13px;"><strong>Ordem de Serviço Aberta: ${osNumber}</strong><br/>Agendamento: ${finalSchedDate ? finalSchedDate.split('-').reverse().join('/') : 'A combinar'}${finalSchedTime ? ` às ${finalSchedTime}` : ''}<br/>Pagamento: ${override?.isServiceSchedule ? 'Na hora do atendimento (sem cobrança online antecipada)' : activeMethod}</div>` : ''}
                ${override?.receiptUrl ? `<div style="margin-top: 16px; text-align: center;"><a href="${override.receiptUrl}" style="display:inline-block;padding:10px 18px;background:#f97316;color:#fff;text-decoration:none;border-radius:8px;font-weight:700;">Ver Comprovante de Pagamento</a></div>` : ''}
                <div style="margin-top: 30px; font-size: 12px; color: #6b7280; text-align: center;">
                  <p>ID do Pedido: ${deal.id}${hasServiceOrder ? ` · OS: ${osNumber}` : ''}</p>
                  <p>Data: ${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR')}</p>
                  <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 15px 0;" />
                  <p>Todos os direitos reservados - GESTE &copy; ${new Date().getFullYear()}</p>
                </div>
              </div>
            </div>
          `;

          await sendEmailPreferServer({
            to: activeCust.email,
            subject: hasServiceOrder ? `Ordem de Serviço ${osNumber} Agendada - ${activeStoreCompany?.name || 'GESTE'}` : `Recibo do Pedido #${deal.id.slice(-6)} - ${activeStoreCompany?.name || 'GESTE'}`,
            html: receiptHtml,
            fromName: activeStoreCompany?.name || 'GESTE Loja',
            companyCnpj: activeCust.cnpj || '',
          });
        } catch (emailErr) {
          console.error('Erro ao enviar recibo por email:', emailErr);
          reportStoreIncident({
            module: 'E-mail',
            severity: 'Média',
            title: `Falha ao enviar recibo do Pedido #${deal.id.slice(-6)}`,
            details: emailErr?.message || String(emailErr),
            dealId: deal.id,
          });
        }
      }

      setCart([]);
      setIsCartOpen(false);
      setAppliedCoupon(null);
      setCouponInput('');
      setServiceScheduleNotes('');
      setReviewData({ salesperson: activeCart[0].salesperson || 'Vitrine Web', stars: 5, comment: '' });
      if (hasServiceOrder && override?.isServiceSchedule) {
        alert(`Agendamento confirmado!\n\nOrdem de Serviço: ${osNumber}\nData: ${finalSchedDate ? finalSchedDate.split('-').reverse().join('/') : 'A combinar'}${finalSchedTime ? ` às ${finalSchedTime}` : ''}\n\nO pagamento será feito na hora do atendimento.`);
      }
      setShowSuccessModal(true);
      return true;
    } catch (e) {
      console.error(e);
      alert('Erro ao registrar pedido: ' + (e?.message || 'tente novamente.'));
      return false;
    }
  };

  // Checkout Integrado InfinitePay (PIX + Cartão em até 12x)
  const handleInfinitePayCheckout = async (customerOverride = null) => {
    if (cart.length === 0) return;
    const activeCust = customerOverride || customerInfo;
    if (!activeCust) return;

    setInfinitePayLoading(true);
    try {
      const subtotal = cart.reduce((a, c) => a + (c.price * c.cartQuantity), 0);
      const maxPriceItem = cart.reduce((max, c) => c.price > max ? c.price : max, 0);
      const couponDiscountAmt = appliedCoupon ? (maxPriceItem * appliedCoupon.discount / 100) : 0;
      const total = Math.max(1.00, Number((subtotal - couponDiscountAmt).toFixed(2)));
      const orderNsu = `GESTE-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

      const hasDiscount = couponDiscountAmt > 0.009;
      const response = await fetch('/api/infinitepay/create-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderNsu,
          totalAmount: total,
          useNetSingleItem: hasDiscount,
          description: `Pedido GESTE (${cart.map(c => `${c.cartQuantity}x ${c.name}`).join(', ')})`,
          items: cart.map(c => ({
            description: c.name,
            quantity: c.cartQuantity,
            price: Number(c.price || 0),
          })),
          customer: {
            name: activeCust.name || '',
            email: activeCust.email || '',
            phone: activeCust.phone || '',
          },
          address: {
            zip: activeCust.zip || '',
            address: activeCust.address || '',
            neighborhood: activeCust.neighborhood || '',
          }
        })
      });

      const rawText = await response.text();
      let data = {};
      try { data = JSON.parse(rawText); } catch {}

      if (!response.ok || !data.checkoutUrl) {
        alert(data.error || 'Não foi possível iniciar o pagamento agora. Tente novamente em instantes.');
        setInfinitePayLoading(false);
        return;
      }

      // Salva rascunho seguro no navegador antes de abrir a página segura de pagamento
      const pendingPayload = {
        orderNsu: data.orderNsu || orderNsu,
        slug: data.slug || '',
        checkoutUrl: data.checkoutUrl,
        cart,
        appliedCoupon,
        checkoutMethod,
        total,
        customerInfo: activeCust,
        createdAt: Date.now(),
      };
      try {
        localStorage.setItem('geste_pending_infinitepay_order', JSON.stringify(pendingPayload));
      } catch {}

      setInfinitePayStatusModal({
        state: 'pending',
        orderNsu: pendingPayload.orderNsu,
        slug: pendingPayload.slug,
        checkoutUrl: data.checkoutUrl,
        message: 'Redirecionando para o ambiente seguro de pagamento (PIX e Cartão em até 12x)...'
      });

      // Redireciona diretamente na mesma tela (funciona perfeitamente no APK Android e em todos os navegadores!)
      window.location.href = data.checkoutUrl;
    } catch (err) {
      console.error('Erro checkout pagamento:', err);
      alert('Não foi possível conectar ao serviço de pagamento. Verifique sua internet e tente novamente.');
    } finally {
      setInfinitePayLoading(false);
    }
  };

  const verifyInfinitePayOrder = async ({ orderNsu, transactionNsu = '', slug = '', captureMethod = '', receiptUrl = '' }) => {
    setInfinitePayStatusModal({
      state: 'checking',
      orderNsu,
      message: 'Confirmando seu pagamento...'
    });

    try {
      const res = await fetch('/api/infinitepay/check-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderNsu, transactionNsu, slug })
      });
      const data = await res.json().catch(() => ({}));
      const isPaid = !!(data.paid || transactionNsu);

      if (isPaid) {
        const savedRaw = localStorage.getItem('geste_pending_infinitepay_order');
        const savedOrder = savedRaw ? JSON.parse(savedRaw) : null;
        const finalMethodRaw = (data.captureMethod || captureMethod || '').toLowerCase();
        const methodLabel = finalMethodRaw.includes('pix')
          ? 'PIX'
          : finalMethodRaw.includes('credit') || finalMethodRaw.includes('card')
            ? 'Cartão de Crédito'
            : (savedOrder?.checkoutMethod || 'Pagamento Online');

        const finalReceipt = data.receiptUrl || receiptUrl || '';

        if (savedOrder && Array.isArray(savedOrder.cart) && savedOrder.cart.length > 0) {
          const ok = await finalizeCheckout({
            cartItems: savedOrder.cart,
            coupon: savedOrder.appliedCoupon || null,
            customer: savedOrder.customerInfo || customerInfo,
            paymentMethod: methodLabel,
            provider: 'Online',
            orderNsu,
            transactionNsu: data.transactionNsu || transactionNsu || '',
            receiptUrl: finalReceipt,
          });
          if (ok) {
            localStorage.removeItem('geste_pending_infinitepay_order');
          }
        }

        // Limpa parâmetros da URL para não reprocessar no F5
        try {
          const cleanUrl = window.location.pathname;
          window.history.replaceState({}, document.title, cleanUrl);
        } catch {}

        setInfinitePayStatusModal({
          state: 'paid',
          orderNsu,
          receiptUrl: finalReceipt,
          message: 'Pagamento confirmado! Seu pedido já foi registrado com sucesso.'
        });
      } else {
        setInfinitePayStatusModal({
          state: 'pending',
          orderNsu,
          slug,
          checkoutUrl: (() => {
            try { return JSON.parse(localStorage.getItem('geste_pending_infinitepay_order') || '{}')?.checkoutUrl || ''; } catch { return ''; }
          })(),
          message: 'Ainda não recebemos a confirmação do pagamento. Se você acabou de pagar, aguarde alguns segundos e clique em verificar novamente.'
        });
      }
    } catch (err) {
      console.error('Erro ao verificar InfinitePay:', err);
      setInfinitePayStatusModal({
        state: 'error',
        orderNsu,
        message: 'Não foi possível verificar o pagamento agora. Tente novamente em instantes.'
      });
    }
  };

  // Detecta automaticamente o retorno do checkout InfinitePay (?ip_return=1&order_nsu=...)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const isReturn = params.get('ip_return') === '1' || !!params.get('transaction_nsu') || !!params.get('slug');
      const urlOrderNsu = params.get('order_nsu') || '';
      const savedRaw = localStorage.getItem('geste_pending_infinitepay_order');
      const savedOrder = savedRaw ? JSON.parse(savedRaw) : null;
      const targetOrderNsu = urlOrderNsu || savedOrder?.orderNsu || '';

      if (isReturn && targetOrderNsu) {
        verifyInfinitePayOrder({
          orderNsu: targetOrderNsu,
          transactionNsu: params.get('transaction_nsu') || '',
          slug: params.get('slug') || savedOrder?.slug || '',
          captureMethod: params.get('capture_method') || '',
          receiptUrl: params.get('receipt_url') || '',
        });
      }
    } catch (err) {
      console.warn('Erro ao checar retorno InfinitePay:', err);
    }
  }, []);

  const handleCheckout = async (customerOverride = null, rawCpfOverride = '') => {
    if (cart.length === 0) return;
    const activeCust = customerOverride || customerInfo;

    if (checkoutMethod === 'PIX') {
      setIsPixLoading(true);
      try {
        const subtotal = cart.reduce((a, c) => a + (c.price * c.cartQuantity), 0);
        const maxPriceItem = cart.reduce((max, c) => c.price > max ? c.price : max, 0);
        const couponDiscountAmt = appliedCoupon ? (maxPriceItem * appliedCoupon.discount / 100) : 0;
        const isPickupForPix = (activeStoreCompany?.allowDelivery === false && activeStoreCompany?.allowPickup !== false) || (activeStoreCompany?.allowPickup !== false && fulfillmentType === 'retirada') || cart.some(c => c.allowDelivery === false);
        const pixShipFee = isPickupForPix ? 0 : (shippingCalcState.result?.withinRadius && typeof shippingCalcState.result?.shippingCost === 'number' ? Number(shippingCalcState.result.shippingCost) : 0);
        const total = Math.max(0.01, Number((subtotal - couponDiscountAmt + pixShipFee).toFixed(2)));

        const fullName = (activeCust?.name || 'Cliente GESTE').trim();
        const nameParts = fullName.split(/\s+/);
        const firstName = nameParts[0] || 'Cliente';
        const lastName = nameParts.slice(1).join(' ') || 'GESTE';

        const plainCpf = (rawCpfOverride || sessionCpfRef.current || (activeCust?.cpf && !String(activeCust.cpf).includes('*') ? activeCust.cpf : '')).replace(/\D/g, '');
        const payerPayload = {
          email: activeCust?.email || 'cliente@geste.com.br',
          first_name: firstName,
          last_name: lastName,
        };
        if (plainCpf.length === 11) {
          payerPayload.identification = { type: 'CPF', number: plainCpf };
        } else if (activeCust?.cpfEncrypted) {
          // Descriptografado somente em RAM no servidor Express antes de enviar ao Mercado Pago
          payerPayload.identification = { type: 'CPF', encryptedCpf: activeCust.cpfEncrypted };
        }

        const storeCnpj = activeCust?.cnpj || customerInfo?.cnpj || cart?.[0]?.companyCnpj || '';
        const response = await fetch('/mp-api/v1/payments', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Company-Cnpj': storeCnpj,
            'X-Payment-Scope': 'store_sale',
            'X-Idempotency-Key': `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
          },
          body: JSON.stringify({
            transaction_amount: total,
            description: `Pedido GESTE (${cart.length} ${cart.length === 1 ? 'item' : 'itens'})`,
            payment_method_id: 'pix',
            payer: payerPayload
          })
        });

        const rawText = await response.text();
        let data = {};
        try { data = JSON.parse(rawText); } catch {}

        if (response.ok && data.status === 'pending' && data.point_of_interaction?.transaction_data) {
          const transData = data.point_of_interaction.transaction_data;
          setPixPayment({
            id: data.id,
            qrCode: transData.qr_code,
            qrCodeBase64: transData.qr_code_base64,
            total: total,
            companyCnpj: storeCnpj
          });
        } else if (response.status === 503) {
          reportStoreIncident({
            module: 'Pagamentos',
            severity: 'Alta',
            title: 'Checkout PIX indisponível (Mercado Pago não configurado)',
            details: data?.message || 'HTTP 503 ao gerar PIX na loja online.',
          });
          alert(
            'PIX temporariamente indisponível nesta loja. Tente novamente em instantes ou fale com o atendimento da loja.'
          );
        } else {
          const causeMsg = Array.isArray(data.cause) && data.cause[0]?.description ? ` (${data.cause[0].description})` : '';
          reportStoreIncident({
            module: 'Pagamentos',
            severity: 'Alta',
            title: 'Erro ao gerar cobrança PIX no Mercado Pago',
            details: `${data.message || `HTTP ${response.status}`}${causeMsg}`,
          });
          alert('Erro ao gerar PIX: ' + (data.message || `HTTP ${response.status}`) + causeMsg);
        }
      } catch (err) {
        console.error(err);
        reportStoreIncident({
          module: 'Pagamentos',
          severity: 'Alta',
          title: 'Falha de conexão no pagamento PIX',
          details: err?.message || String(err),
        });
        alert('Erro ao conectar com o gateway de pagamento. Verifique sua internet e tente novamente.');
      }
      setIsPixLoading(false);
    } else {
      finalizeCheckout();
    }
  };

  useEffect(() => {
    let intervalId;
    if (pixPayment && pixPayment.id) {
      const pollCnpj = pixPayment.companyCnpj || customerInfo?.cnpj || '';
      intervalId = setInterval(async () => {
        try {
          const res = await fetch(
            `/mp-api/v1/payments/${pixPayment.id}?paymentScope=store_sale&companyCnpj=${encodeURIComponent(pollCnpj)}`,
            {
              headers: {
                'X-Company-Cnpj': pollCnpj,
                'X-Payment-Scope': 'store_sale'
              }
            }
          );
          const data = await res.json();
          if (data.status === 'approved') {
            clearInterval(intervalId);
            const approvedPixId = String(data.id || pixPayment.id || '');
            setPixPayment(null);
            finalizeCheckout({ mpPaymentId: approvedPixId, provider: 'MercadoPago' });
          } else if (data.status === 'cancelled' || data.status === 'rejected') {
            clearInterval(intervalId);
            setPixPayment(null);
            alert('Pagamento PIX cancelado ou rejeitado.');
          }
        } catch (e) {
          console.error('Polling error', e);
        }
      }, 5000);
    }
    return () => clearInterval(intervalId);
  }, [pixPayment]);

  const MP_PUBLIC_KEY = 'APP_USR-d3ac1069-b68c-4bc9-ac8a-45c9993f0e84';
  const activeStoreCnpj = customerInfo?.cnpj || cart?.[0]?.companyCnpj || '';
  const activeStoreCompany = companies.find(
    c => (c.cnpj || '').replace(/\D/g, '') === String(activeStoreCnpj).replace(/\D/g, '')
  ) || null;
  const effectiveMpPublicKey = (activeStoreCompany?.mpConfigured && activeStoreCompany?.mpPublicKey)
    ? activeStoreCompany.mpPublicKey
    : MP_PUBLIC_KEY;

  // Carrega horários já ocupados para a data/unidade selecionadas no agendamento de serviço
  useEffect(() => {
    if (!showMyServicesModal || servicesModalTab !== 'abrir') return;
    if (!activeStoreCnpj || !clientOsForm.scheduledDate) return;
    let cancelled = false;
    const storeUnits = Array.isArray(activeStoreCompany?.serviceUnits) ? activeStoreCompany.serviceUnits : [];
    const effectiveUnit = clientOsForm.unitName || (storeUnits.length === 1 ? storeUnits[0].name : '');
    if (storeUnits.length === 1 && !clientOsForm.unitName) {
      setClientOsForm(prev => ({ ...prev, unitName: storeUnits[0].name }));
    }
    setBookedSlotsState(prev => ({ ...prev, loading: true }));
    const params = new URLSearchParams({
      companyCnpj: activeStoreCnpj,
      date: clientOsForm.scheduledDate,
      unit: effectiveUnit,
    });
    fetch(`/api/store/booked-slots?${params.toString()}`)
      .then(r => r.json())
      .then(data => {
        if (cancelled) return;
        const booked = Array.isArray(data?.bookedSlots) ? data.bookedSlots : [];
        const nextNum = Number(data?.nextTicketNumber || 1);
        setBookedSlotsState({ loading: false, bookedSlots: booked, nextTicketNumber: nextNum });
        setClientOsForm(prev => (prev.scheduledTime && booked.includes(prev.scheduledTime) ? { ...prev, scheduledTime: '' } : prev));
      })
      .catch(() => {
        if (!cancelled) setBookedSlotsState(prev => ({ ...prev, loading: false }));
      });
    return () => { cancelled = true; };
  }, [showMyServicesModal, servicesModalTab, activeStoreCnpj, clientOsForm.scheduledDate, clientOsForm.unitName, activeStoreCompany?.id]);

  useEffect(() => {
    if (!showMpCardForm) {
      if (mpCardFormRef.current) {
        try { mpCardFormRef.current.unmount(); } catch(e) {}
        mpCardFormRef.current = null;
      }
      setIsMpFormMounted(false);
      return;
    }

    const initMPForm = () => {
      if (!window.MercadoPago) {
        setTimeout(initMPForm, 150);
        return;
      }

      const subtotal = cart.reduce((a, c) => a + (c.price * c.cartQuantity), 0);
      const maxPriceItem = cart.reduce((max, c) => c.price > max ? c.price : max, 0);
      const couponDiscountAmt = appliedCoupon ? (maxPriceItem * appliedCoupon.discount / 100) : 0;
      const isPickupForCard = (activeStoreCompany?.allowDelivery === false && activeStoreCompany?.allowPickup !== false) || (activeStoreCompany?.allowPickup !== false && fulfillmentType === 'retirada') || cart.some(c => c.allowDelivery === false);
      const cardShipFee = isPickupForCard ? 0 : (shippingCalcState.result?.withinRadius && typeof shippingCalcState.result?.shippingCost === 'number' ? Number(shippingCalcState.result.shippingCost) : 0);
      const total = Math.max(0.01, Number((subtotal - couponDiscountAmt + cardShipFee).toFixed(2)));
      const mp = new window.MercadoPago(effectiveMpPublicKey, { locale: 'pt-BR' });

      const form = mp.cardForm({
        amount: total.toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2}),
        iframe: true,
        style: {
          base: {
            fontSize: '15px',
            fontFamily: 'system-ui, -apple-system, sans-serif'
          }
        },
        form: {
          id: 'mp-card-form',
          cardNumber: { id: 'mp-card-number', placeholder: '0000 0000 0000 0000' },
          expirationDate: { id: 'mp-expiration-date', placeholder: 'MM/AA' },
          securityCode: { id: 'mp-security-code', placeholder: 'CVV' },
          cardholderName: { id: 'mp-cardholder-name', placeholder: 'Nome como no cartão' },
          issuer: { id: 'mp-issuer', label: 'Bandeira' },
          installments: { id: 'mp-installments', label: 'Parcelas' },
          identificationType: { id: 'mp-identification-type', label: 'Tipo' },
          identificationNumber: { id: 'mp-identification-number', placeholder: 'CPF/CNPJ' }
        },
        callbacks: {
          onFormMounted: (error) => {
            if (error) { console.warn('MP form mount error:', error); return; }
            setIsMpFormMounted(true);
          },
          onSubmit: async (event) => {
            event.preventDefault();
            setIsCardLoading(true);
            try {
              const { paymentMethodId, issuerId, amount, token, installments: inst, identificationNumber, identificationType } = form.getCardFormData();
              const response = await fetch('/mp-api/v1/payments', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Company-Cnpj': activeStoreCnpj,
                  'X-Payment-Scope': 'store_sale',
                  'X-Idempotency-Key': Date.now().toString()
                },
                body: JSON.stringify({
                  transaction_amount: Number(total.toFixed(2)),
                  token,
                  description: 'Pedido GESTE',
                  installments: Number(inst) || installments || 1,
                  payment_method_id: paymentMethodId,
                  issuer_id: issuerId ? Number(issuerId) : undefined,
                  payer: {
                    email: (customerInfo ? customerInfo.email : null) || "cliente@suamarca.com",
                    identification: { type: identificationType, number: identificationNumber }
                  }
                })
              });
              const data = await response.json();
              if (data.status === 'approved') {
                setShowMpCardForm(false);
                await finalizeCheckout({ mpPaymentId: String(data.id || ''), provider: 'MercadoPago' });
              } else if (data.status === 'in_process') {
                setShowMpCardForm(false);
                alert('Pagamento em análise! Seu pedido será confirmado em breve.');
                await finalizeCheckout({ mpPaymentId: String(data.id || ''), provider: 'MercadoPago' });
              } else {
                reportStoreIncident({
                  module: 'Pagamentos',
                  severity: 'Média',
                  title: 'Pagamento com cartão recusado ou erro no Mercado Pago',
                  details: `${data.status || 'erro'}: ${data.status_detail || data.message || 'Sem detalhe'}`,
                });
                alert('Pagamento não aprovado: ' + (data.status_detail || data.message || 'Verifique os dados e tente novamente.'));
              }
            } catch (err) {
              console.error(err);
              reportStoreIncident({
                module: 'Pagamentos',
                severity: 'Alta',
                title: 'Erro técnico ao processar pagamento com cartão',
                details: err?.message || String(err),
              });
              alert('Erro ao processar pagamento. Tente novamente.');
            }
            setIsCardLoading(false);
          },
          onError: (errors) => {
            console.error('MP Card Errors:', errors);
          }
        }
      });

      mpCardFormRef.current = form;
    };

    initMPForm();

    return () => {
      if (mpCardFormRef.current) {
        try { mpCardFormRef.current.unmount(); } catch(e) {}
        mpCardFormRef.current = null;
      }
    };
  }, [showMpCardForm, effectiveMpPublicKey, activeStoreCnpj]);

  useEffect(() => {
    if (appliedCoupon && appliedCoupon.minPurchaseValue) {
      const subtotal = cart.reduce((a,c) => a + (c.price * c.cartQuantity), 0);
      if (subtotal < appliedCoupon.minPurchaseValue) {
        alert(`O cupom ${appliedCoupon.code} foi removido pois exige um valor mínimo de compra de R$ ${appliedCoupon.minPurchaseValue.toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}.`);
        setAppliedCoupon(null);
      }
    }
  }, [cart, appliedCoupon]);

  const handleSendInternalMessage = async (e) => {
    e.preventDefault();
    if (!internalChat || (!internalChat.msg.trim() && !chatAttachment)) return;

    try {
      const dealRef = doc(db, 'deals', internalChat.dealId);
      const deal = deals.find(d => d.id === internalChat.dealId);
      const currentMessages = deal?.messages || [];
      const nowIso = new Date().toISOString();

      const newMessages = [...currentMessages];
      if (currentMessages.length === 0) {
        newMessages.push({
          sender: 'Sistema',
          role: 'system',
          text: `Atendimento do protocolo #${(deal?.id || internalChat.dealId).slice(-6)} iniciado com ${deal?.salesperson || 'a loja'}.`,
          date: new Date(Date.now() - 500).toISOString()
        });
      }
      newMessages.push({
        sender: customerInfo.name,
        role: 'client',
        text: internalChat.msg.trim() || '(Anexo enviado)',
        attachment: chatAttachment || null,
        date: nowIso
      });

      await updateDoc(dealRef, {
        messages: newMessages,
        chatViewedByAdmin: false,
        lastClientMessageAt: nowIso,
        lastMessagePreview: (internalChat.msg.trim() || 'Anexo enviado').slice(0, 120),
        lastMessageSender: customerInfo.name || 'Cliente',
        clientRead: true
      });

      // Publica alerta no canal do GESTE Gestão para notificação em tempo real e em segundo plano no celular do vendedor
      try {
        await addDoc(collection(db, 'admin_notifications'), {
          type: 'message',
          title: `Mensagem de ${customerInfo.name || 'Cliente'} (#${(deal?.id || internalChat.dealId).slice(-6)})`,
          body: (internalChat.msg.trim() || 'Enviou uma imagem no atendimento').slice(0, 120),
          companyCnpj: customerInfo.cnpj || deal?.companyCnpj || '',
          dealId: internalChat.dealId,
          createdAt: nowIso,
          createdAtMs: Date.now()
        });
      } catch (notifErr) {
        console.warn('Aviso ao publicar notificação de mensagem para o gestor:', notifErr?.message || notifErr);
      }

      setInternalChat(prev => ({ ...prev, msg: '' }));
      setChatAttachment(null);
    } catch (err) {
      console.error(err);
      alert('Erro ao enviar mensagem.');
    }
  };

  const handleSendSupportMessage = async (e) => {
    e.preventDefault();
    if (!supportMessage.trim()) return;
    try {
      await emailjs.send(
        'service_n2k30o9',
        'template_tht2nks',
        {
          to_email: 'suporte@geste.com',
          subject: `Suporte GESTE - ${customerInfo.name} (${customerInfo.cpf})`,
          html_message: `<p><strong>Cliente:</strong> ${customerInfo.name}</p><p><strong>E-mail:</strong> ${customerInfo.email}</p><p><strong>WhatsApp:</strong> ${customerInfo.phone}</p><p><strong>Mensagem:</strong> ${supportMessage}</p>`
        },
        { publicKey: 'mNLHg4WMPI_KmzA8c' }
      );
      alert('Mensagem de suporte enviada com sucesso! Entraremos em contato em breve.');
      setSupportMessage('');
      setShowSupportModal(false);
    } catch (err) {
      console.error(err);
      alert('Erro ao enviar mensagem de suporte.');
    }
  };

  const handleProductReviewSubmit = async (e) => {
    e.preventDefault();
    if (!reviewForm) return;
    try {
      const reviewId = Date.now().toString() + Math.random().toString(36).substr(2, 5);
      await setDoc(doc(db, 'product_reviews', reviewId), {
        dealId: reviewForm.dealId,
        productId: reviewForm.productId,
        productName: reviewForm.productName,
        stars: reviewForm.stars,
        comment: reviewForm.comment,
        photo: reviewForm.photo || '',
        customerName: customerInfo?.name || 'Anônimo',
        customerCpf: customerInfo?.cpf || '',
        date: new Date().toISOString()
      });
      alert('Avaliação enviada com sucesso! Obrigado!');
      setReviewForm(null);
    } catch (err) {
      console.error('Erro ao enviar avaliação:', err);
      alert('Erro ao enviar avaliação. Tente novamente.');
    }
  };

  const primaryDisplayCompany = resolvedCompanyFromUrl || activeStoreCompany || companies[0] || null;
  const storeBrandName = primaryDisplayCompany?.name || 'Resende Auto Peças';
  const storeBrandLogo = primaryDisplayCompany?.logoUrl || logo;

  useEffect(() => {
    try { document.title = `${storeBrandName} — Loja Online`; } catch {}
  }, [storeBrandName]);

  if (passwordResetChallenge) {
    return (
      <ResetPasswordPage
        appName={storeBrandName}
        status={passwordResetChallenge.status}
        email={passwordResetChallenge.email}
        errorMsg={passwordResetChallenge.errorMsg}
        successMsg={passwordResetChallenge.successMsg}
        submitting={isConfirmingReset}
        onSubmit={handleConfirmBrandedPasswordReset}
        onGoToLogin={() => {
          setPasswordResetChallenge(null);
          setLoginMode('login');
          try { window.history.replaceState({}, '', '/'); } catch {}
        }}
      />
    );
  }

  if (!customerInfo) {
      return (
        <div className={`login-page-shell ${insideApp ? 'is-android-app' : ''}`}>
          <div className="responsive-admin-login-wrapper">
            <div className="responsive-admin-login-form-container">
              <div className="responsive-admin-login-inner">
                <div className="responsive-admin-login-brand">
                  <img src={storeBrandLogo} alt={storeBrandName} className="login-brand-logo" />
                  <h2>Bem-vindo à {storeBrandName}</h2>
                  <p>Entre com seu e-mail e senha para explorar nossas peças e acompanhar seus pedidos.</p>
                </div>

                <div className="login-mode-switch">
                  <button 
                    type="button" 
                    className={loginMode === 'login' ? 'btn-primary login-mode-btn' : 'btn-secondary login-mode-btn'} 
                    onClick={() => { setLoginMode('login'); setAuthFeedback(null); }}
                  >
                    Já sou cliente
                  </button>
                  <button 
                    type="button" 
                    className={loginMode === 'register' ? 'btn-primary login-mode-btn' : 'btn-secondary login-mode-btn'} 
                    onClick={() => { setLoginMode('register'); setAuthFeedback(null); }}
                  >
                    Criar Conta
                  </button>
                </div>

                {authFeedback && (
                  <div
                    style={{
                      borderRadius: '12px',
                      padding: '0.9rem 1rem',
                      marginBottom: '1.25rem',
                      fontSize: '0.84rem',
                      lineHeight: 1.5,
                      background: authFeedback.type === 'success' ? '#f0fdf4' : '#fef2f2',
                      border: `1px solid ${authFeedback.type === 'success' ? '#bbf7d0' : '#fecaca'}`,
                      color: authFeedback.type === 'success' ? '#166534' : '#991b1b',
                    }}
                  >
                    <div style={{ fontWeight: 700, marginBottom: '0.2rem' }}>{authFeedback.title}</div>
                    <div>{authFeedback.text}</div>
                  </div>
                )}

                {otpChallenge ? (
                  <form onSubmit={handleConfirmRegisterOtp}>
                    <div style={{ background: '#fff7ed', border: '1px solid rgba(255, 146, 28, 0.35)', borderRadius: '14px', padding: '1rem', marginBottom: '1.25rem', textAlign: 'center' }}>
                      <div style={{ fontSize: '0.82rem', color: '#9a3412', fontWeight: 700, marginBottom: '0.25rem' }}>Verificação obrigatória de e-mail</div>
                      <div style={{ fontSize: '0.84rem', color: '#475569' }}>
                        Digite o código de <strong>6 dígitos</strong> enviado para:<br />
                        <strong style={{ color: '#111827' }}>{otpChallenge.email}</strong>
                      </div>
                    </div>

                    <div className="form-group login-field">
                      <label style={{ textAlign: 'center', display: 'block' }}>Código de 6 dígitos</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        autoFocus
                        placeholder="000000"
                        value={otpInput}
                        onChange={e => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        style={{ textAlign: 'center', fontSize: '1.75rem', fontWeight: 800, letterSpacing: '0.45em', padding: '0.9rem' }}
                      />
                    </div>

                    <button type="submit" disabled={isAuthLoading || otpInput.length !== 6} className="btn-primary login-submit-btn">
                      {isAuthLoading ? 'Confirmando...' : 'Confirmar Código e Criar Conta'}
                    </button>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1rem', gap: '0.5rem' }}>
                      <button
                        type="button"
                        disabled={otpCooldown > 0 || isAuthLoading}
                        onClick={handleResendRegisterOtp}
                        style={{ background: 'none', border: 'none', color: otpCooldown > 0 ? '#94a3b8' : 'var(--primary-color)', fontWeight: 600, fontSize: '0.84rem', cursor: otpCooldown > 0 ? 'default' : 'pointer', padding: 0 }}
                      >
                        {otpCooldown > 0 ? `Reenviar em ${otpCooldown}s` : 'Reenviar código'}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setOtpChallenge(null); setOtpInput(''); setAuthFeedback(null); }}
                        style={{ background: 'none', border: 'none', color: '#64748b', fontWeight: 600, fontSize: '0.84rem', cursor: 'pointer', padding: 0, textDecoration: 'underline' }}
                      >
                        Alterar e-mail
                      </button>
                    </div>
                  </form>
                ) : (
                <form onSubmit={handleLogin}>
                  {loginMode === 'register' && (
                    <div className="form-group login-field">
                      <label>Seu Nome Completo</label>
                      <input 
                        type="text" 
                        required 
                        placeholder="Ex: João da Silva" 
                        value={loginForm.name}
                        onChange={e => setLoginForm({ ...loginForm, name: e.target.value })}
                      />
                    </div>
                  )}

                  <div className="form-group login-field">
                    <label>E-mail</label>
                    <input 
                      type="email" 
                      required 
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      autoComplete="email"
                      placeholder="seu.email@exemplo.com"
                      value={loginForm.email}
                      onChange={e => setLoginForm({ ...loginForm, email: e.target.value })}
                    />
                  </div>

                  <div className="form-group login-field">
                    <label>Senha</label>
                    <div style={{ position: 'relative', width: '100%' }}>
                      <input 
                        type={showLoginPassword ? 'text' : 'password'} 
                        required 
                        minLength={6}
                        autoComplete={loginMode === 'login' ? 'current-password' : 'new-password'}
                        placeholder={loginMode === 'login' ? 'Sua senha' : 'Crie uma senha (mín. 6 caracteres)'}
                        value={loginForm.password}
                        onChange={e => setLoginForm({ ...loginForm, password: e.target.value })}
                        style={{ paddingRight: '46px' }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPassword(!showLoginPassword)}
                        aria-label="Mostrar ou ocultar senha"
                        style={{
                          position: 'absolute',
                          right: '10px',
                          top: '50%',
                          transform: 'translateY(-50%)',
                          background: 'transparent',
                          border: 'none',
                          padding: '6px',
                          color: '#64748b',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                        }}
                      >
                        {showLoginPassword ? <EyeOff size={19} /> : <Eye size={19} />}
                      </button>
                    </div>
                  </div>

                  {loginMode === 'login' && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '-0.4rem', marginBottom: '1.25rem' }}>
                      <button
                        type="button"
                        onClick={handleForgotPassword}
                        disabled={isAuthLoading}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: 'var(--primary-color)',
                          fontSize: '0.86rem',
                          fontWeight: 600,
                          textDecoration: 'underline',
                          cursor: 'pointer',
                          padding: '0.2rem 0',
                        }}
                      >
                        Esqueci minha senha
                      </button>
                    </div>
                  )}

                  {loginMode === 'register' && (
                    <>
                      {!resolvedCompanyFromUrl && companies.length > 1 && (
                        <div className="form-group login-field">
                          <label>Selecione a Loja</label>
                          <select 
                            required 
                            value={loginForm.cnpj}
                            onChange={handleCompanyChange}
                          >
                            <option value="">Selecione uma loja...</option>
                            {companies.map(comp => (
                              <option key={comp.id || comp.cnpj} value={comp.cnpj}>{comp.name}</option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className="form-group login-field">
                        <label>Seu WhatsApp</label>
                        <input 
                          type="text" 
                          inputMode="tel"
                          required 
                          placeholder="(00) 00000-0000"
                          value={loginForm.phone}
                          onChange={handlePhoneChange}
                          maxLength="15"
                        />
                      </div>

                      <div className="form-group login-field">
                        <label>Data de Nascimento <span style={{ fontWeight: 400, color: '#94a3b8' }}>(opcional — ganhe cupom no aniversário)</span></label>
                        <input 
                          type="date" 
                          value={loginForm.birthday}
                          onChange={e => setLoginForm({ ...loginForm, birthday: e.target.value })}
                        />
                      </div>

                      <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem', fontSize: '0.82rem', color: '#475569', marginBottom: '1.25rem', cursor: 'pointer', lineHeight: 1.45 }}>
                        <input
                          type="checkbox"
                          checked={loginForm.acceptedTerms}
                          onChange={e => setLoginForm({ ...loginForm, acceptedTerms: e.target.checked })}
                          style={{ marginTop: '3px', width: '16px', height: '16px', accentColor: 'var(--primary-color)', flexShrink: 0 }}
                        />
                        <span>
                          Li e concordo com os{' '}
                          <button
                            type="button"
                            onClick={() => setShowTermsModal(true)}
                            style={{ background: 'none', border: 'none', color: 'var(--primary-color)', textDecoration: 'underline', padding: 0, fontWeight: 600, cursor: 'pointer', fontSize: '0.82rem' }}
                          >
                            Termos de Uso e Política de Privacidade (LGPD)
                          </button>
                          . CPF e endereço serão solicitados apenas no checkout com criptografia.
                        </span>
                      </label>
                    </>
                  )}
                  
                  <button type="submit" disabled={isAuthLoading} className="btn-primary login-submit-btn">
                    {isAuthLoading ? 'Aguarde...' : (loginMode === 'login' ? 'Entrar no Catálogo' : 'Criar Conta Grátis')}
                  </button>

                  {/* Botão Entrar com Google (somente na Web — oculto dentro do WebView APK pois o Google bloqueia OAuth em WebView) */}
                  {!insideApp && (
                    <>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', margin: '1.25rem 0' }}>
                        <div style={{ flex: 1, height: '1px', background: '#e2e8f0' }} />
                        <span style={{ fontSize: '0.78rem', color: '#94a3b8', fontWeight: 500 }}>ou</span>
                        <div style={{ flex: 1, height: '1px', background: '#e2e8f0' }} />
                      </div>
                      <button
                        type="button"
                        disabled={isAuthLoading}
                        onClick={handleGoogleLogin}
                        style={{
                          width: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '0.65rem',
                          padding: '0.88rem 1rem',
                          borderRadius: '12px',
                          border: '1px solid #cbd5e1',
                          background: '#ffffff',
                          color: '#1f2937',
                          fontWeight: 600,
                          fontSize: '0.94rem',
                          cursor: 'pointer',
                          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.06)',
                        }}
                      >
                        <svg width="18" height="18" viewBox="0 0 24 24">
                          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                        </svg>
                        <span>Continuar com Google</span>
                      </button>
                    </>
                  )}
                </form>
                )}
              </div>
            </div>
            {!insideApp && <div className="responsive-admin-login-image"></div>}
          </div>

          {/* Modal Termos de Uso e Privacidade (LGPD) */}
          {showTermsModal && (
            <div className="modal-overlay" style={{ zIndex: 10060 }} onClick={() => setShowTermsModal(false)}>
              <div className="modal-content glass-panel" style={{ maxWidth: '520px', width: '92%', maxHeight: '82vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                  <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0, fontSize: '1.15rem' }}>
                    <ShieldCheck size={20} style={{ color: 'var(--primary-color)' }} /> Privacidade e Termos (LGPD)
                  </h2>
                  <button className="close-btn" onClick={() => setShowTermsModal(false)}>×</button>
                </div>
                <div style={{ fontSize: '0.86rem', color: '#475569', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '0.75rem' }}>
                  <p><strong>1. Coleta mínima e progressiva:</strong> No cadastro coletamos apenas Nome, E-mail, WhatsApp e, opcionalmente, Data de Nascimento. Seu CPF e endereço de entrega são solicitados somente na finalização da primeira compra.</p>
                  <p><strong>2. Criptografia e proteção:</strong> Seu CPF é protegido por criptografia AES-256-GCM no servidor e exibido de forma mascarada (***.***.***-**), sendo utilizado exclusivamente para validação antifraude de pagamentos (Mercado Pago) e emissão de Nota Fiscal.</p>
                  <p><strong>3. Pagamentos seguros:</strong> Os dados completos do seu cartão são tokenizados diretamente pelo Mercado Pago e nunca são armazenados em nosso banco de dados.</p>
                  <p><strong>4. Seus direitos (LGPD):</strong> A qualquer momento, na tela <strong>Meu Perfil</strong>, você pode baixar uma cópia completa dos seus dados ou solicitar a exclusão definitiva da sua conta.</p>
                </div>
                <button type="button" className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: '1.25rem' }} onClick={() => { setLoginForm(prev => ({ ...prev, acceptedTerms: true })); setShowTermsModal(false); }}>
                  Entendi e Concordo
                </button>
              </div>
            </div>
          )}

          {(() => {
            const loginComp = companies.find(c => (c.cnpj || '').replace(/\D/g, '') === String(loginForm.cnpj || '').replace(/\D/g, ''));
            const p = String(loginComp?.plan || 'completo').toLowerCase();
            return (p === 'completo' || p === 'infinito') ? <AppInstallBanner /> : null;
          })()}
        </div>
      );
    }

  const activeStorePlanRaw = String(
    (companies.find(c => (c.cnpj || '').replace(/\D/g, '') === String(customerInfo?.cnpj || '').replace(/\D/g, ''))?.plan) || 'completo'
  ).toLowerCase();
  const storePlanAllowsApps = true;

  return (
    <div className={`loja-root-shell ${insideApp ? 'is-android-app' : ''}`}>
      {storePlanAllowsApps && <AppInstallBanner />}

      {/* AppBar Nativa da Loja: EXCLUSIVA do aplicativo Android (APK) */}
      {insideApp && (
        <div className="loja-app-topbar">
          <div className="loja-app-topbar-row">
            <div className="loja-app-brand">
              <img src={activeStoreCompany?.logoUrl || logo} alt={activeStoreCompany?.name || 'Loja'} className="loja-app-logo" />
              <div className="loja-app-brand-titles">
                <span className="loja-app-title">
                  {activeTab === 'conta'
                    ? 'Minha Conta'
                    : activeTab === 'ofertas'
                      ? 'Ofertas do Dia'
                      : activeTab === 'cupons'
                        ? 'Cupons'
                        : activeTab === 'favoritos'
                          ? 'Favoritos'
                          : activeTab === 'sugestoes'
                            ? 'Sugestões'
                            : (activeStoreCompany?.name || companies.find(c => c.cnpj === customerInfo?.cnpj)?.name || 'GESTE Loja')}
                </span>
                <span className="loja-app-sub">{activeStoreCompany?.allowDelivery === false ? 'Retirada na Loja' : 'Loja Oficial'}</span>
              </div>
            </div>

            <div className="loja-app-top-actions">
              <button
                type="button"
                className="loja-app-icon-btn"
                onClick={handleOpenNotificationsCenter}
                aria-label="Notificações"
              >
                <Bell size={20} />
                {totalUnreadBellCount > 0 && (
                  <span className="loja-app-badge-num">{totalUnreadBellCount > 9 ? '9+' : totalUnreadBellCount}</span>
                )}
              </button>
            </div>
          </div>

          {activeTab !== 'conta' && (
            <>
              <div className="loja-app-search-box">
                <Search size={18} className="loja-app-search-icon" />
                <input
                  type="text"
                  placeholder="Buscar produtos, marcas..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>

              <div className="loja-app-chips">
                <button
                  type="button"
                  className={`loja-app-chip ${activeTab === 'produtos' && !selectedCategory ? 'active' : ''}`}
                  onClick={() => { setActiveTab('produtos'); setSelectedCategory(''); }}
                >
                  Todos
                </button>
                <button
                  type="button"
                  className={`loja-app-chip ${isCategoryMenuOpen || selectedCategory ? 'active' : ''}`}
                  onClick={() => setIsCategoryMenuOpen(!isCategoryMenuOpen)}
                >
                  {selectedCategory || 'Categorias'} ▾
                </button>
                <button
                  type="button"
                  className={`loja-app-chip ${activeTab === 'ofertas' ? 'active' : ''}`}
                  onClick={() => { setActiveTab('ofertas'); setSelectedCategory(''); }}
                >
                  Ofertas
                </button>
                <button
                  type="button"
                  className={`loja-app-chip ${activeTab === 'cupons' ? 'active' : ''}`}
                  onClick={() => { setActiveTab('cupons'); setSelectedCategory(''); }}
                >
                  Cupons
                </button>
                <button
                  type="button"
                  className={`loja-app-chip ${activeTab === 'favoritos' ? 'active' : ''}`}
                  onClick={() => { setActiveTab('favoritos'); setSelectedCategory(''); }}
                >
                  Favoritos
                </button>
                <button
                  type="button"
                  className={`loja-app-chip ${activeTab === 'sugestoes' ? 'active' : ''}`}
                  onClick={() => { setActiveTab('sugestoes'); setSelectedCategory(''); }}
                >
                  Sugestões
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Header Tradicional do SITE (oculto dentro do APK, intacto no site!) */}
      <header className="header glass-panel main-top-header site-only-header" style={{ position: 'relative', zIndex: 100, padding: '1rem 5%' }}>
        <div className="top-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: '1rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <img
              src={activeStoreCompany?.logoUrl || logo}
              alt={activeStoreCompany?.name || 'Logo da Loja'}
              style={{ height: '44px', width: '44px', borderRadius: '10px', objectFit: 'cover', border: '1px solid rgba(0,0,0,0.08)', background: '#fff' }}
            />
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <h1 className="header-title" style={{ margin: 0, fontSize: '1.25rem', color: '#111827', fontWeight: 800, lineHeight: 1.15 }}>
                {activeStoreCompany?.name || companies.find(c => c.cnpj === customerInfo?.cnpj)?.name || 'PRODUTOS'}
              </h1>
              <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600 }}>
                {activeStoreCompany?.allowDelivery === false ? 'Catálogo Online · Retirada na Loja' : 'Loja Online Oficial'}
              </span>
            </div>
          </div>

          <div className="search-wrapper-container main-search-bar" style={{ display: 'flex', alignItems: 'center', flex: 1, position: 'relative', margin: '0 1rem' }}>
            <div className="search-input-wrapper" style={{ position: 'relative', width: '100%', maxWidth: '600px', margin: '0 auto' }}>
              <input 
                type="text" 
                placeholder="Buscar produtos, marcas e muito mais..." 
                value={searchTerm}
                onFocus={() => setShowSearchHistory(true)}
                onBlur={() => setTimeout(() => setShowSearchHistory(false), 200)}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setShowSearchHistory(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchTerm.trim()) {
                    const newHistory = [searchTerm.trim(), ...searchHistory.filter(h => h !== searchTerm.trim())].slice(0, 5);
                    setSearchHistory(newHistory);
                    localStorage.setItem('vitrine_search_history', JSON.stringify(newHistory));
                    setShowSearchHistory(false);
                  }
                }}
                style={{ width: '100%', padding: '0.85rem 1rem 0.85rem 3rem', borderRadius: '24px', border: '1px solid #ccc', outline: 'none', fontSize: '1rem', boxShadow: '0 1px 3px 0 rgba(0,0,0,.1)' }}
              />
              <span style={{ position: 'absolute', left: '16px', top: '50%', transform: 'translateY(-50%)', opacity: 0.6, display: 'flex', alignItems: 'center' }}><Search size={20} color="var(--text-secondary)" /></span>
              
              {showSearchHistory && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: '#fff', borderRadius: '0 0 12px 12px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', zIndex: 110, overflow: 'hidden', marginTop: '4px' }}>
                  {!searchTerm.trim() && searchHistory.map((h, i) => (
                    <div 
                      key={`hist-${i}`} 
                      onClick={() => { setSearchTerm(h); setShowSearchHistory(false); }}
                      style={{ padding: '0.85rem 1rem', cursor: 'pointer', borderBottom: '1px solid #f0f0f0', display: 'flex', alignItems: 'center', gap: '1rem', fontSize: '1rem', color: '#333' }}
                      onMouseOver={(e) => e.target.style.background = '#f5f5f5'}
                      onMouseOut={(e) => e.target.style.background = '#fff'}
                    >
                      <span style={{ opacity: 0.4, fontSize: '1.2rem' }}>🕒</span> {h}
                    </div>
                  ))}

                  {searchTerm.trim() && catalog
                    .filter(p => (p.name || '').toLowerCase().includes(searchTerm.toLowerCase()))
                    .slice(0, 5)
                    .map((p, i) => (
                      <div 
                        key={`sug-${i}`} 
                        onClick={() => { 
                          setSearchTerm(p.name);
                          const newHistory = [p.name, ...searchHistory.filter(h => h !== p.name)].slice(0, 5);
                          setSearchHistory(newHistory);
                          localStorage.setItem('vitrine_search_history', JSON.stringify(newHistory));
                          setShowSearchHistory(false); 
                        }}
                        style={{ padding: '0.85rem 1rem', cursor: 'pointer', borderBottom: '1px solid #f0f0f0', display: 'flex', alignItems: 'center', gap: '1rem', fontSize: '1rem', color: '#333' }}
                        onMouseOver={(e) => e.target.style.background = '#f5f5f5'}
                        onMouseOut={(e) => e.target.style.background = '#fff'}
                      >
                        <span style={{ opacity: 0.4, fontSize: '1.2rem' }}><Search size={18} color="var(--text-secondary)" /></span> 
                        <span>
                          {(p.name || '').toLowerCase().split(searchTerm.toLowerCase()).map((part, index, array) => (
                            <span key={index}>
                              {part}
                              {index < array.length - 1 && <strong>{searchTerm.toLowerCase()}</strong>}
                            </span>
                          ))}
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>

          <div className="user-menu-icons" style={{ display: 'flex', alignItems: 'center', gap: '1.5rem', position: 'relative' }}>
            <button className="cart-btn-header" onClick={() => setIsCartOpen(true)} style={{ position: 'relative', background: 'transparent', border: 'none', color: '#333', cursor: 'pointer', padding: '4px', display: 'flex', alignItems: 'center' }} title="Ver Carrinho">
              <ShoppingCart size={24} />
              {cart.length > 0 && (
                <span style={{ position: 'absolute', top: '-4px', right: '-8px', background: 'var(--danger)', color: 'white', borderRadius: '50%', padding: '2px 6px', fontSize: '0.7rem', fontWeight: 'bold' }}>
                  {cart.reduce((a,c) => a + c.cartQuantity, 0)}
                </span>
              )}
            </button>
          {/* Bell Icon */}
          <div 
            style={{ position: 'relative', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
            onClick={handleOpenNotificationsCenter}
            title="Central de Notificações"
          >
            <Bell size={24} color="#333" />
            {totalUnreadBellCount > 0 && (
              <span style={{ position: 'absolute', top: '-4px', right: '-6px', minWidth: '18px', height: '18px', padding: '0 4px', background: 'var(--danger)', color: '#fff', borderRadius: '999px', border: '2px solid white', fontSize: '0.68rem', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {totalUnreadBellCount > 9 ? '9+' : totalUnreadBellCount}
              </span>
            )}
          </div>
          {isUserMenuOpen && (
            <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 90 }} onClick={() => setIsUserMenuOpen(false)} />
          )}
          
          <div 
            onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
            style={{ 
              display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer',
              background: 'transparent', border: 'none', position: 'relative', zIndex: 100
            }}
          >
            <div style={{
              width: '32px', height: '32px', borderRadius: '50%', background: '#fff', 
              color: '#333', display: 'flex', justifyContent: 'center', alignItems: 'center',
              fontWeight: 'bold', fontSize: '1rem', boxShadow: '0 2px 5px rgba(0,0,0,0.1)',
              border: '1px solid rgba(0,0,0,0.05)', position: 'relative'
            }}>
              {customerInfo.name.charAt(0).toUpperCase()}
              {unreadDealsCount > 0 && (
                <span style={{ position: 'absolute', top: '-4px', right: '-4px', background: 'var(--danger)', color: 'white', borderRadius: '50%', padding: '2px 5px', fontSize: '0.65rem', fontWeight: 'bold', border: '2px solid white', display: 'flex', alignItems: 'center', justifyContent: 'center', minWidth: '16px', height: '16px' }}>
                  {unreadDealsCount}
                </span>
              )}
            </div>
            <div style={{ textAlign: 'left', display: 'flex', alignItems: 'center', gap: '0.2rem' }}>
              <div style={{ fontWeight: '400', color: '#333', fontSize: '0.9rem' }}>
                {customerInfo.name.split(' ')[0]}
              </div>
              <span style={{ fontSize: '0.7rem', color: '#666', transform: isUserMenuOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}>▼</span>
            </div>
          </div>

          {/* Menu Dropdown */}
          {isUserMenuOpen && (
            <div style={{
              position: 'absolute', top: '120%', right: '0', background: '#fff',
              borderRadius: '0.5rem', width: '260px', boxShadow: '0 8px 24px rgba(0,0,0,0.15)',
              zIndex: 101, display: 'flex', flexDirection: 'column', overflow: 'hidden'
            }}>
              {/* Profile Header in Dropdown */}
              <div style={{ padding: '1rem', display: 'flex', alignItems: 'center', gap: '1rem', borderBottom: '1px solid #eee' }}>
                <div style={{
                  width: '40px', height: '40px', borderRadius: '50%', background: '#ff921c', 
                  color: '#fff', display: 'flex', justifyContent: 'center', alignItems: 'center',
                  fontWeight: 'bold', fontSize: '1.2rem'
                }}>
                  {customerInfo.name.charAt(0).toUpperCase()}
                </div>
                <div>
                  <div style={{ fontWeight: 'bold', color: '#333', fontSize: '0.95rem' }}>{customerInfo.name}</div>
                  <div style={{ fontSize: '0.75rem', color: '#666' }}>{customerInfo.cpfMasked || maskCpfLocal(customerInfo.cpf) || customerInfo.email}</div>
                </div>
              </div>
              
              {/* Dropdown Options */}
              <div style={{ padding: '0.5rem 0' }}>
                <button 
                  onClick={() => { setShowProfileModal(true); setIsUserMenuOpen(false); }}
                  style={{
                    width: '100%', textAlign: 'left', background: 'transparent', border: 'none',
                    padding: '0.75rem 1rem', fontSize: '0.9rem', color: '#333', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: '0.75rem'
                  }}
                  onMouseOver={(e) => e.target.style.background = '#f5f5f5'}
                  onMouseOut={(e) => e.target.style.background = 'transparent'}
                >
                  <User size={18} style={{ opacity: 0.7 }} /> Perfil
                </button>
                <button 
                  onClick={() => { setShowMyProfile(true); setIsUserMenuOpen(false); }}
                  style={{
                    width: '100%', textAlign: 'left', background: 'transparent', border: 'none',
                    padding: '0.75rem 1rem', fontSize: '0.9rem', color: '#333', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: '0.75rem', position: 'relative'
                  }}
                  onMouseOver={(e) => e.target.style.background = '#f5f5f5'}
                  onMouseOut={(e) => e.target.style.background = 'transparent'}
                >
                  <ShoppingBag size={18} style={{ opacity: 0.7 }} /> Compras
                  {unreadDealsCount > 0 && (
                    <span style={{ marginLeft: 'auto', background: 'var(--danger)', color: 'white', borderRadius: '50%', padding: '2px 6px', fontSize: '0.7rem', fontWeight: 'bold' }}>
                      {unreadDealsCount}
                    </span>
                  )}
                </button>
                <button 
                  onClick={() => { setShowViewedHistoryModal(true); setIsUserMenuOpen(false); }}
                  style={{
                    width: '100%', textAlign: 'left', background: 'transparent', border: 'none',
                    padding: '0.75rem 1rem', fontSize: '0.9rem', color: '#333', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: '0.75rem'
                  }}
                  onMouseOver={(e) => e.target.style.background = '#f5f5f5'}
                  onMouseOut={(e) => e.target.style.background = 'transparent'}
                >
                  <History size={18} style={{ opacity: 0.7 }} /> Histórico
                </button>
                <button 
                  onClick={() => { setShowMeusPedidosModal(true); setIsUserMenuOpen(false); }}
                  style={{
                    width: '100%', textAlign: 'left', background: 'transparent', border: 'none',
                    padding: '0.75rem 1rem', fontSize: '0.9rem', color: '#333', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: '0.75rem'
                  }}
                  onMouseOver={(e) => e.target.style.background = '#f5f5f5'}
                  onMouseOut={(e) => e.target.style.background = 'transparent'}
                >
                  <Package size={18} style={{ opacity: 0.7 }} /> Meus Pedidos
                </button>
                <button 
                  onClick={() => { setShowPaymentModal(true); setIsUserMenuOpen(false); }}
                  style={{
                    width: '100%', textAlign: 'left', background: 'transparent', border: 'none',
                    padding: '0.75rem 1rem', fontSize: '0.9rem', color: '#333', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: '0.75rem'
                  }}
                  onMouseOver={(e) => e.target.style.background = '#f5f5f5'}
                  onMouseOut={(e) => e.target.style.background = 'transparent'}
                >
                  <CreditCard size={18} style={{ opacity: 0.7 }} /> Pagamentos
                </button>
                <button 
                  onClick={() => { setShowSupportModal(true); setIsUserMenuOpen(false); }}
                  style={{
                    width: '100%', textAlign: 'left', background: 'transparent', border: 'none',
                    padding: '0.75rem 1rem', fontSize: '0.9rem', color: '#333', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: '0.75rem'
                  }}
                  onMouseOver={(e) => e.target.style.background = '#f5f5f5'}
                  onMouseOut={(e) => e.target.style.background = 'transparent'}
                >
                  <Headset size={18} style={{ opacity: 0.7 }} /> Suporte
                </button>
                {!isRunningInAndroidApp() && storePlanAllowsApps && (
                  <a
                    href="/GESTE-Loja.apk"
                    download="GESTE-Loja.apk"
                    onClick={() => {
                      try { localStorage.setItem('geste_loja_app_banner_hidden', 'downloaded'); } catch {}
                      setIsUserMenuOpen(false);
                    }}
                    style={{
                      width: '100%', textAlign: 'left', background: 'transparent', border: 'none',
                      padding: '0.75rem 1rem', fontSize: '0.9rem', color: '#c2410c', cursor: 'pointer',
                      display: 'flex', alignItems: 'center', gap: '0.75rem', textDecoration: 'none', fontWeight: 600
                    }}
                    onMouseOver={(e) => e.currentTarget.style.background = '#fff7ed'}
                    onMouseOut={(e) => e.currentTarget.style.background = 'transparent'}
                  >
                    <Smartphone size={18} style={{ color: '#FF921C' }} /> Baixar App Android
                  </a>
                )}
                <div style={{ height: '1px', background: '#eee', margin: '0.25rem 0' }} />
                <button 
                  onClick={handleCustomerLogout}
                  style={{
                    width: '100%', textAlign: 'left', background: 'transparent', border: 'none',
                    padding: '0.75rem 1rem', fontSize: '0.9rem', color: 'var(--danger)', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: '0.75rem'
                  }}
                  onMouseOver={(e) => e.target.style.background = '#f5f5f5'}
                  onMouseOut={(e) => e.target.style.background = 'transparent'}
                >
                  Sair
                </button>
              </div>
            </div>
          )}
        </div>
        </div>
      </header>

      {/* Sub-header Navigation (site) + dropdown de categorias */}
      <div className="site-subheader-wrap" style={{ position: 'relative' }}>
        <div className="nav-container-scroll site-only-subheader" style={{ background: 'var(--primary-color)', padding: '0.75rem 5%', display: 'flex', gap: '2rem', alignItems: 'center', fontSize: '1rem', color: '#fff', position: 'relative', zIndex: 90, overflowX: 'auto', whiteSpace: 'nowrap', WebkitOverflowScrolling: 'touch' }}>
          
          <div 
            onClick={() => setIsCategoryMenuOpen(!isCategoryMenuOpen)}
            style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.25rem' }}
          >
            Categorias <span style={{ fontSize: '0.6rem', transform: isCategoryMenuOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}>▼</span>
          </div>

          <div onClick={() => { setActiveTab('ofertas'); setSelectedCategory(''); }} style={{ cursor: 'pointer', fontWeight: activeTab === 'ofertas' ? 'bold' : 'normal' }}>Ofertas</div>
          <div onClick={() => { setActiveTab('cupons'); setSelectedCategory(''); }} style={{ cursor: 'pointer', fontWeight: activeTab === 'cupons' ? 'bold' : 'normal' }}>Cupons</div>
          <div onClick={() => { setActiveTab('favoritos'); setSelectedCategory(''); }} style={{ cursor: 'pointer', fontWeight: activeTab === 'favoritos' ? 'bold' : 'normal' }}>
            Favoritos
          </div>
          <div onClick={() => { setActiveTab('sugestoes'); setSelectedCategory(''); }} style={{ cursor: 'pointer', fontWeight: activeTab === 'sugestoes' ? 'bold' : 'normal', display: 'flex', alignItems: 'center', gap: '4px' }}>
            Sugestões
          </div>
        </div>

        {isCategoryMenuOpen && (
          <>
            <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 90 }} onClick={() => setIsCategoryMenuOpen(false)} />
            <div style={{ 
              position: 'absolute', top: '100%', left: '5%', background: '#333', color: '#fff', 
              borderRadius: '4px', width: '220px', zIndex: 91,
              boxShadow: '0 4px 12px rgba(0,0,0,0.2)', padding: '0.5rem 0'
            }}>
              {/* Seta superior do dropdown escuro */}
              <div style={{ position: 'absolute', top: '-5px', left: '20px', width: '10px', height: '10px', background: '#333', transform: 'rotate(45deg)' }} />
              
              <div 
                onClick={() => { setSelectedCategory(''); setIsCategoryMenuOpen(false); setActiveTab('produtos'); }} 
                style={{ padding: '0.75rem 1.5rem', cursor: 'pointer', background: selectedCategory === '' ? 'rgba(255,255,255,0.1)' : 'transparent' }}
                onMouseOver={(e) => e.target.style.background = 'rgba(255,255,255,0.1)'}
                onMouseOut={(e) => e.target.style.background = selectedCategory === '' ? 'rgba(255,255,255,0.1)' : 'transparent'}
              >Todos os Produtos</div>
              {['Tecnologia', 'Casa e Móveis', 'Eletrodomésticos', 'Esportes e Fitness', 'Ferramentas', 'Supermercado', 'Veículos', 'Construção', 'Indústria e Comércio', 'Outros'].map(cat => (
                <div 
                  key={cat}
                  onClick={() => { setSelectedCategory(cat); setIsCategoryMenuOpen(false); setActiveTab('produtos'); }} 
                  style={{ padding: '0.75rem 1.5rem', cursor: 'pointer', background: selectedCategory === cat ? 'rgba(255,255,255,0.1)' : 'transparent' }}
                  onMouseOver={(e) => e.target.style.background = 'rgba(255,255,255,0.1)'}
                  onMouseOut={(e) => e.target.style.background = selectedCategory === cat ? 'rgba(255,255,255,0.1)' : 'transparent'}
                >
                  {cat}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="app-container vitrine-app-container">

      {/* Aviso discreto de verificação de e-mail (para contas antigas ainda não verificadas via OTP) */}
      {auth.currentUser && !isEmailVerified && !customerInfo?.emailVerifiedByOtp && (
        <div
          style={{
            background: '#fffbeb',
            border: '1px solid #fde68a',
            borderRadius: '14px',
            padding: '0.85rem 1rem',
            marginTop: '0.75rem',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.65rem',
            fontSize: '0.82rem',
            color: '#92400e',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: '1 1 200px' }}>
            <Mail size={17} style={{ flexShrink: 0, color: '#d97706' }} />
            <span><strong>Confirme seu e-mail</strong> ({customerInfo.email}) para liberar a finalização de compras.</span>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handleResendVerificationEmail}
              style={{ background: '#ffffff', border: '1px solid #f59e0b', color: '#b45309', borderRadius: '8px', padding: '0.35rem 0.7rem', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
            >
              Reenviar e-mail
            </button>
            <button
              type="button"
              onClick={handleCheckEmailVerified}
              style={{ background: '#f59e0b', border: 'none', color: '#ffffff', borderRadius: '8px', padding: '0.35rem 0.7rem', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              <CheckCircle2 size={14} /> Já confirmei
            </button>
          </div>
        </div>
      )}

      {/* Banner discreto convidando o usuário a ativar notificações no celular */}
      {!notificationsEnabled && !notifBannerDismissed && activeTab !== 'conta' && (
        <div
          style={{
            background: '#fff7ed',
            border: '1px solid rgba(255, 146, 28, 0.35)',
            borderRadius: '14px',
            padding: '0.8rem 1rem',
            marginTop: '0.75rem',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.65rem',
            fontSize: '0.84rem',
            color: '#9a3412',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flex: '1 1 220px' }}>
            <Bell size={18} style={{ color: '#FF921C', flexShrink: 0 }} />
            <span>
              <strong>Ative as notificações</strong> para receber avisos de novos produtos, cupons e ofertas direto no seu celular!
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <button
              type="button"
              onClick={() => handleToggleNotifications(true)}
              style={{
                background: '#FF921C',
                color: '#ffffff',
                border: 'none',
                borderRadius: '9px',
                padding: '0.45rem 0.9rem',
                fontSize: '0.8rem',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              Ativar avisos
            </button>
            <button
              type="button"
              onClick={() => {
                setNotifBannerDismissed(true);
                try { localStorage.setItem('vitrine_notif_banner_dismissed', '1'); } catch {}
              }}
              aria-label="Fechar aviso"
              style={{
                background: 'transparent',
                border: 'none',
                color: '#9a3412',
                fontSize: '1.1rem',
                cursor: 'pointer',
                padding: '0.2rem 0.4rem'
              }}
            >
              ×
            </button>
          </div>
        </div>
      )}

      <main className="main-content" style={{ marginTop: insideApp ? '0.75rem' : '2rem' }}>
        {activeTab === 'conta' && insideApp ? (
          <div className="loja-account-hub">
            {/* Cartão de Perfil do Cliente */}
            <div className="loja-hub-profile-card">
              <div className="loja-hub-profile-top">
                <div className="loja-hub-avatar">
                  {(customerInfo.name || 'C').charAt(0).toUpperCase()}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="loja-hub-name">{customerInfo.name}</div>
                  <div className="loja-hub-meta">{customerInfo.cpfMasked ? `CPF: ${customerInfo.cpfMasked}` : 'CPF preenchido no 1º checkout'}</div>
                  {customerInfo.email && <div className="loja-hub-meta">{customerInfo.email}</div>}
                </div>
              </div>

              <button
                type="button"
                className="btn-primary loja-hub-edit-btn"
                onClick={() => setShowProfileModal(true)}
              >
                <User size={16} /> Editar Meus Dados
              </button>
            </div>

            {/* Grade 2x2 de Acessos em Tela Cheia */}
            <div className="loja-hub-section-title">Minhas Compras e Atividade</div>
            <div className="loja-hub-grid">
              <button type="button" className="loja-hub-tile" onClick={() => setShowMyProfile(true)}>
                <div className="loja-hub-tile-icon">
                  <ShoppingBag size={22} />
                  {unreadDealsCount > 0 && <span className="loja-hub-tile-dot" />}
                </div>
                <div className="loja-hub-tile-title">Compras</div>
                <div className="loja-hub-tile-sub">Em andamento</div>
              </button>

              <button type="button" className="loja-hub-tile" onClick={() => setShowMeusPedidosModal(true)}>
                <div className="loja-hub-tile-icon">
                  <Package size={22} />
                </div>
                <div className="loja-hub-tile-title">Meus Pedidos</div>
                <div className="loja-hub-tile-sub">Entregues e notas</div>
              </button>

              <button type="button" className="loja-hub-tile" onClick={() => setShowViewedHistoryModal(true)}>
                <div className="loja-hub-tile-icon">
                  <History size={22} />
                </div>
                <div className="loja-hub-tile-title">Histórico</div>
                <div className="loja-hub-tile-sub">Vistos recentemente</div>
              </button>

              <button type="button" className="loja-hub-tile" onClick={() => setShowPaymentModal(true)}>
                <div className="loja-hub-tile-icon">
                  <CreditCard size={22} />
                </div>
                <div className="loja-hub-tile-title">Pagamentos</div>
                <div className="loja-hub-tile-sub">Cartões e métodos</div>
              </button>
            </div>

            {/* Opções Adicionais */}
            <div className="loja-hub-section-title">Mais Opções</div>
            <div className="loja-hub-actions-list">
              <button
                type="button"
                className="loja-hub-action-row"
                onClick={handleOpenNotificationsCenter}
              >
                <Bell size={19} style={{ color: '#FF921C' }} />
                <span>Notificações e Promoções</span>
                <span style={{
                  marginLeft: 'auto',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  padding: '0.18rem 0.55rem',
                  borderRadius: '999px',
                  background: notificationsEnabled ? '#dcfce7' : '#f1f5f9',
                  color: notificationsEnabled ? '#166534' : '#64748b'
                }}>
                  {notificationsEnabled ? 'Ativas' : 'Desativadas'}
                </span>
              </button>
              <button
                type="button"
                className="loja-hub-action-row"
                onClick={() => { setActiveTab('cupons'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
              >
                <Ticket size={19} />
                <span>Meus Cupons</span>
              </button>
              <button
                type="button"
                className="loja-hub-action-row"
                onClick={() => { setActiveTab('favoritos'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
              >
                <Star size={19} />
                <span>Meus Favoritos</span>
              </button>
              <button
                type="button"
                className="loja-hub-action-row"
                onClick={() => setShowSupportModal(true)}
              >
                <Headset size={19} />
                <span>Suporte e Atendimento</span>
              </button>
              <button
                type="button"
                className="loja-hub-action-row danger"
                onClick={handleCustomerLogout}
              >
                <LogOut size={19} />
                <span>Sair da Conta</span>
              </button>
            </div>
          </div>
        ) : (
        <>
        <div className="toolbar search-toolbar glass-panel" style={{ padding: '1.5rem', marginBottom: '1.5rem', borderRadius: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
          <h2 style={{ margin: 0, color: 'var(--text-primary)' }}>
            {activeTab === 'ofertas' ? 'Ofertas do Dia' : (activeTab === 'cupons' ? 'Seus Cupons de Desconto' : (activeTab === 'favoritos' ? 'Meus Favoritos' : (activeTab === 'sugestoes' ? 'Sugestões Para Você' : (selectedCategory ? `Categoria: ${selectedCategory}` : `Produtos Disponíveis - ${companies.find(c => c.cnpj === customerInfo?.cnpj)?.name?.toUpperCase() || 'GESTE'}`))))}
          </h2>
        </div>

        {(() => {
          const activeOffers = catalog.filter(i => i.isOffer && (!i.offerEndsAt || new Date(i.offerEndsAt).getTime() > Date.now()));
          
          if (activeTab === 'produtos' && !searchTerm && activeOffers.length > 0) {
            const earliestOffer = [...activeOffers].sort((a,b) => new Date(a.offerEndsAt || '2099-01-01').getTime() - new Date(b.offerEndsAt || '2099-01-01').getTime())[0];
            const endsAt = earliestOffer?.offerEndsAt || new Date(new Date().setHours(23,59,59,999)).toISOString();
            return (
              <section className="geste-deals-showcase">
                <div className="geste-deals-header">
                  <div className="geste-deals-title-group">
                    <span className="geste-deals-kicker">Seleção Especial · {activeStoreCompany?.name || 'Resende Auto Peças'}</span>
                    <h2 className="geste-deals-heading">Preços Especiais da Semana</h2>
                    <p className="geste-deals-sub">Peças de moto e bicicleta selecionadas com desconto por tempo limitado.</p>
                  </div>
                  <div className="geste-deals-actions">
                    <div className="geste-deals-timer-wrap">
                      <span className="geste-deals-timer-label">Termina em</span>
                      <Countdown endsAt={endsAt} />
                    </div>
                    <button
                      type="button"
                      className="geste-deals-all-btn"
                      onClick={() => setActiveTab('ofertas')}
                    >
                      Explorar todas as ofertas →
                    </button>
                  </div>
                </div>

                <div className="geste-deals-track">
                  {activeOffers.map(item => {
                    const origPrice = Number(item.originalPrice || 0);
                    const curPrice = Number(item.price || 0);
                    const realDiscountPct = origPrice > curPrice ? Math.round(((origPrice - curPrice) / origPrice) * 100) : 0;
                    const photo = (Array.isArray(item.imageUrls) && item.imageUrls[0]) || item.imageUrl || '';
                    return (
                      <article
                        key={`offer-${item.id}`}
                        className="geste-deal-card"
                        onClick={() => handleViewProduct(item)}
                      >
                        <div className="geste-deal-photo-wrap">
                          {realDiscountPct > 0 && (
                            <span className="geste-deal-pct-pill">-{realDiscountPct}% OFF</span>
                          )}
                          {photo ? (
                            <img src={photo} alt={item.name} className="geste-deal-photo" />
                          ) : (
                            <Package size={44} color="#94a3b8" />
                          )}
                        </div>
                        <div className="geste-deal-info">
                          <span className="geste-deal-cat">{item.category || 'Peça'}</span>
                          <h3 className="geste-deal-name">{item.name}</h3>
                          <div className="geste-deal-pricing">
                            {origPrice > curPrice && (
                              <span className="geste-deal-old">
                                R$ {origPrice.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            )}
                            <span className="geste-deal-price">
                              R$ {curPrice.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          </div>
                          <div className="geste-deal-foot">
                            <span>{item.quantity} un. em estoque</span>
                            <span className="geste-deal-cta">Ver peça →</span>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          }
          return null;
        })()}

        <div className="product-grid">
          {activeTab === 'cupons' ? (
            coupons.length === 0 ? (
              <p style={{ gridColumn: '1 / -1', textAlign: 'center', color: 'var(--text-secondary)' }}>Nenhum cupom disponível no momento.</p>
            ) : (
              coupons.map(coupon => {
                const isExhausted = coupon.usageLimit && (coupon.usedCount || 0) >= coupon.usageLimit;
                  const alreadyUsed = customerInfo && coupon.usedBy && coupon.usedBy.includes(customerInfo.cpf);
                const isExpired = new Date(coupon.expireDate) < new Date();
                const isUnavailable = isExhausted || isExpired;
                return (
                  <div key={coupon.id} style={{
                    background: 'white',
                    borderRadius: '0.5rem',
                    border: '1px solid #e0e0e0',
                    display: 'flex',
                    flexDirection: 'column',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                    overflow: 'hidden'
                  }}>
                    <div style={{ padding: '1.25rem', flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
                        <div style={{ width: '40px', height: '40px', background: 'var(--primary-color)', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontSize: '1.2rem' }}>
                          🎟️
                        </div>
                        <span style={{ fontSize: '0.85rem', color: '#555', letterSpacing: '1px', textTransform: 'uppercase' }}>Oferta Exclusiva</span>
                      </div>
                      
                      <h3 style={{ margin: '0 0 0.25rem 0', fontSize: '1.2rem', color: '#333' }}>
                        {coupon.discount}% OFF
                      </h3>
                      <p style={{ margin: '0 0 0.5rem 0', color: '#666', fontSize: '0.9rem' }}>
                        Código: <strong>{coupon.code}</strong>
                      </p>
                      
                      <div style={{ display: 'inline-block', background: '#fee2e2', color: 'var(--primary-color)', padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 'bold' }}>
                        Oficial
                      </div>
                    </div>
                    
                    {/* Linha serrilhada */}
                    <div style={{ position: 'relative', height: '1px', borderTop: '2px dashed #e0e0e0', margin: '0 1rem' }}>
                      <div style={{ position: 'absolute', left: '-20px', top: '-10px', width: '20px', height: '20px', background: '#f8f9fa', borderRadius: '50%', borderRight: '1px solid #e0e0e0' }}></div>
                      <div style={{ position: 'absolute', right: '-20px', top: '-10px', width: '20px', height: '20px', background: '#f8f9fa', borderRadius: '50%', borderLeft: '1px solid #e0e0e0' }}></div>
                    </div>

                    <div style={{ padding: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ color: '#3b82f6', fontWeight: 'bold', fontSize: '0.9rem', cursor: 'pointer' }} onClick={() => alert(`Válido até ${new Date(coupon.expireDate).toLocaleDateString()}`)}>Condições</span>
                      {isUnavailable ? (
                        <button disabled style={{ background: '#e0e0e0', color: '#888', border: 'none', padding: '0.5rem 1rem', borderRadius: '4px', fontWeight: 'bold', fontSize: '0.9rem', cursor: 'not-allowed' }}>
                          {isExhausted ? 'Esgotado' : 'Expirado'}
                        </button>
                      ) : (
                        <button style={{ background: 'var(--primary-color)', color: 'white', border: 'none', padding: '0.5rem 1rem', borderRadius: '4px', fontWeight: 'bold', fontSize: '0.9rem', cursor: 'pointer' }} onClick={() => {
                          setCart(cart.map(c => c)); // Força re-render caso necessário
                          alert(`Cupom ${coupon.code} copiado! Adicione produtos ao carrinho para aplicar.`);
                        }}>
                          Eu quero
                        </button>
                      )}
                    </div>
                  </div>
                )
              })
            )
          ) : (
          (() => {
            let displayedCatalog = catalog;
            if (activeTab === 'favoritos') {
              displayedCatalog = favorites;
            } else if (activeTab === 'sugestoes') {
              const favCategories = favorites.map(f => f.category);
              const purchasedCategories = deals.filter(d => d.customerCpf === customerInfo?.cpf || d.client === customerInfo?.name).flatMap(d => d.products.map(p => catalog.find(c => c.sku === p.sku)?.category)).filter(Boolean);
              const prefCategories = [...new Set([...favCategories, ...purchasedCategories])];
              if (prefCategories.length === 0) {
                displayedCatalog = [...catalog].sort((a,b) => (b.sold || 0) - (a.sold || 0)).slice(0, 10);
              } else {
                displayedCatalog = catalog.filter(item => prefCategories.includes(item.category));
              }
            }
            return displayedCatalog.filter(item => {
              if (activeTab === 'ofertas' && !item.isOffer) return false;
              if (selectedCategory && item.category !== selectedCategory) return false;
              if (searchTerm && !(item.name || '').toLowerCase().includes(searchTerm.toLowerCase()) && !(item.sku || '').toLowerCase().includes(searchTerm.toLowerCase())) return false;
              return true;
            });
          })().map(item => {
            const status = getStatusConfig(item.quantity);
            return (
              <div 
                key={item.id} 
                className="glass-panel vitrine-product-card" 
                style={{ borderRadius: '1rem', display: 'flex', flexDirection: 'column', gap: '1rem', position: 'relative', cursor: 'pointer', transition: 'all 0.2s' }}
                onClick={() => handleViewProduct(item)}
              >
                {item.freeShipping && (
                  <div style={{ position: 'absolute', top: '10px', left: '10px', background: '#00a650', color: 'white', padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 'bold', zIndex: 10 }}>
                    Frete Grátis
                  </div>
                )}
                
                {/* Removed top absolute Últimas Unidades badge */}
                {item.imageUrl ? (
                  <img src={item.imageUrl} alt={item.name} style={{ width: '100%', height: '150px', objectFit: 'contain', borderRadius: '0.5rem', background: '#fff' }} />
                ) : (
                  <div style={{ width: '100%', height: '150px', background: 'var(--background-color)', borderRadius: '0.5rem', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '3rem' }}>
                    📦
                  </div>
                )}
                <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>SKU: {item.sku}</div>
                <div>
                  <h3 style={{ margin: '0', color: 'var(--text-primary)', fontSize: '1.1rem' }}>{item.name}</h3>
                  
                  {item.quantity <= 15 && item.quantity > 0 && (
                    <div style={{ display: 'inline-block', marginTop: '0.5rem', background: 'var(--danger)', color: 'white', padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 'bold' }}>
                      🔥 Últimas Unidades
                    </div>
                  )}
                  {item.includesService && (
                    <div style={{ display: 'inline-block', marginTop: '0.45rem', marginLeft: item.quantity <= 15 && item.quantity > 0 ? '0.35rem' : 0, background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', padding: '0.2rem 0.55rem', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 700 }}>
                      Serviço Incluso · Agendamento
                    </div>
                  )}
                  
                  {/* Reviews Summary Snippet */}
                  {(() => {
                    const revs = productReviews.filter(r => r.productId === item.sku);
                    if (revs.length === 0) return <div style={{ fontSize: '0.8rem', color: '#999', margin: '0.25rem 0' }}>Sem avaliações ainda</div>;
                    const avg = revs.reduce((a, b) => a + b.stars, 0) / revs.length;
                    return (
                      <div style={{ fontSize: '0.8rem', color: '#ff921c', margin: '0.25rem 0', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                        {'★'.repeat(Math.round(avg))}<span style={{ color: '#ccc' }}>{'★'.repeat(5 - Math.round(avg))}</span> 
                        <span style={{ color: '#666' }}>({revs.length} avaliações)</span>
                      </div>
                    );
                  })()}

                  {item.isOffer ? (
                    <div style={{ marginTop: '0.5rem' }}>
                      <div style={{ textDecoration: 'line-through', color: '#999', fontSize: '0.85rem' }}>
                        R$ {Number(item.originalPrice).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                      </div>
                      <div style={{ fontSize: '1.25rem', fontWeight: 'bold', color: 'var(--danger)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        R$ {Number(item.price).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                        <span style={{ fontSize: '0.75rem', fontWeight: 'bold', color: '#00a650' }}>OFERTA DO DIA</span>
                      </div>
                    </div>
                  ) : (
                    <div style={{ fontSize: '1.25rem', fontWeight: 'bold', color: 'var(--primary-color)', marginTop: '0.5rem' }}>
                      R$ {Number(item.price).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                    </div>
                  )}
                  <div style={{ fontSize: '0.85rem', color: '#00a650', marginTop: '0.1rem', fontWeight: '500' }}>
                    em 10x de R$ {(Number(item.price) / 10).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})} sem juros
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>{item.sold || 0} vendidos</div>
                </div>
                
                

                <div style={{ display: 'flex', gap: '0.5rem', marginTop: 'auto' }}>
                  <button 
                    className="btn-primary" 
                    style={{ flex: 1, justifyContent: 'center' }}
                    onClick={(e) => { e.stopPropagation(); setPurchaseItem(item); setPurchaseQuantity(1); }}
                    disabled={item.quantity === 0}
                  >
                    {item.quantity > 0 ? 'Comprar' : 'Esgotado'}
                  </button>
                </div>
              </div>
            );
          }))}
        </div>
        </>
        )}
      </main>

      {/* Modal de Quantidade */}
      {purchaseItem && (
        <div className="modal-overlay" style={{ zIndex: 1000 }} onClick={() => setPurchaseItem(null)}>
          <div className="modal-content glass-panel" style={{ maxWidth: '420px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 style={{ fontSize: '1.1rem', margin: 0 }}>Escolha a Quantidade</h2>
              <button className="close-btn" onClick={() => setPurchaseItem(null)}>×</button>
            </div>
            <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#1e293b', marginBottom: '0.9rem' }}>
              {purchaseItem.name}
            </div>
            <div className="form-group" style={{ marginBottom: '1.1rem', textAlign: 'center' }}>
              <label>Estoque disponível: <strong>{purchaseItem.quantity} un.</strong></label>
              <input 
                type="number" 
                min="1" 
                max={purchaseItem.quantity}
                value={purchaseQuantity}
                onChange={e => {
                  let val = Number(e.target.value);
                  if (val > purchaseItem.quantity) val = purchaseItem.quantity;
                  if (val < 1) val = 1;
                  setPurchaseQuantity(val);
                }}
                style={{ fontSize: '1.8rem', textAlign: 'center', padding: '0.75rem', width: '110px', margin: '0.4rem auto 0', display: 'block', borderRadius: '10px' }}
              />
            </div>
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '0.75rem 0.9rem', marginBottom: '1.1rem', fontSize: '0.8rem', color: '#475569', lineHeight: 1.45 }}>
              Compra 100% direta pela loja! Ficou com alguma dúvida sobre compatibilidade ou aplicação? Pergunte diretamente na página do anúncio ou fale com a equipe em <strong>Suporte</strong>.
            </div>
            <div className="form-actions" style={{ justifyContent: 'center' }}>
              <button type="button" className="btn-secondary" onClick={() => setPurchaseItem(null)}>Cancelar</button>
              <button type="button" className="btn-primary" onClick={confirmAddToCart}>Adicionar ao Carrinho</button>
            </div>
          </div>
        </div>
      )}

      {/* Carrinho em Tela Cheia Opaca no App/Celular e Modal Amplo no Desktop */}
      {isCartOpen && (() => {
        const cartTotalUnits = cart.reduce((a, c) => a + c.cartQuantity, 0);
        const cartSubtotal = cart.reduce((a, c) => a + (Number(c.price || 0) * c.cartQuantity), 0);
        const maxPriceItem = cart.reduce((max, c) => Number(c.price || 0) > max ? Number(c.price || 0) : max, 0);
        const couponDiscountAmt = appliedCoupon ? (maxPriceItem * appliedCoupon.discount / 100) : 0;
        const canDeliverStore = activeStoreCompany?.allowDelivery !== false && cart.every(c => c.allowDelivery !== false);
        const canPickupStore = activeStoreCompany?.allowPickup !== false && cart.every(c => c.allowPickup !== false);
        const activeFulfillmentMode = (!canDeliverStore && canPickupStore) ? 'retirada' : (canPickupStore && fulfillmentType === 'retirada' ? 'retirada' : 'entrega');
        const allItemsFreeShipping = cart.length > 0 && cart.every(c => !!c.freeShipping);
        const shippingCostApplied = activeFulfillmentMode === 'retirada'
          ? 0
          : (shippingCalcState.result?.withinRadius && typeof shippingCalcState.result?.shippingCost === 'number'
              ? Number(shippingCalcState.result.shippingCost)
              : 0);
        const cartFinalTotal = Math.max(0, cartSubtotal - couponDiscountAmt + shippingCostApplied);
        const hasServiceInCart = false;
        const requiresOnSpotSchedule = false;
        const cartServiceExtras = 0;
        const availableCoupons = coupons.filter(c =>
          new Date(c.expireDate) >= new Date() &&
          (!c.usageLimit || (c.usedCount || 0) < c.usageLimit) &&
          (!customerInfo || !c.usedBy || !c.usedBy.includes(customerInfo.cpf)) &&
          (!c.targetCpf || c.targetCpf === customerInfo?.cpf) &&
          (!c.minPurchaseValue || cartSubtotal >= c.minPurchaseValue)
        );

        const unitsForCart = Array.isArray(activeStoreCompany?.serviceUnits) ? activeStoreCompany.serviceUnits : [];

        return (
          <div className="ml-cart-page-overlay">
            <div className="ml-cart-page-container">
              {/* Cabeçalho superior de largura total */}
              <div className="ml-cart-topbar">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => setIsCartOpen(false)}
                    className="ml-back-btn"
                  >
                    <ArrowLeft size={18} /> Continuar comprando
                  </button>
                  <div>
                    <h2 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      Meu Carrinho
                      {cartTotalUnits > 0 && (
                        <span style={{ fontSize: '0.75rem', fontWeight: 700, background: '#fff7ed', color: '#c2410c', padding: '0.18rem 0.6rem', borderRadius: '999px', border: '1px solid #fed7aa' }}>
                          {cartTotalUnits} {cartTotalUnits === 1 ? 'item' : 'itens'}
                        </span>
                      )}
                    </h2>
                    <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Revise suas peças, endereço/CEP e forma de pagamento</span>
                  </div>
                </div>

                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm('Deseja esvaziar todos os itens do carrinho?')) {
                        setCart([]);
                        setAppliedCoupon(null);
                      }
                    }}
                    style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '9px', padding: '0.48rem 0.85rem', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer' }}
                  >
                    Limpar carrinho
                  </button>
                )}
              </div>

              {cart.length === 0 ? (
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '3.5rem 1.5rem', textAlign: 'center', marginTop: '1rem' }}>
                  <ShoppingCart size={48} style={{ color: '#cbd5e1', marginBottom: '0.85rem' }} />
                  <div style={{ fontWeight: 800, fontSize: '1.15rem', color: '#0f172a' }}>Seu carrinho está vazio</div>
                  <p style={{ fontSize: '0.88rem', color: '#64748b', margin: '0.4rem 0 1.4rem' }}>
                    Explore as peças e ofertas da {activeStoreCompany?.name || 'loja'} para montar seu pedido.
                  </p>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ margin: '0 auto', padding: '0.8rem 1.6rem', borderRadius: '12px' }}
                    onClick={() => setIsCartOpen(false)}
                  >
                    Explorar Produtos
                  </button>
                </div>
              ) : (
                <div className="ml-cart-grid">
                  {/* COLUNA ESQUERDA: Produtos + Forma de Recebimento & CEP/Endereço */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    {/* Card: Lista de Produtos */}
                    <div className="ml-cart-panel">
                      <h3 style={{ margin: '0 0 0.85rem', fontSize: '1rem', color: '#0f172a', borderBottom: '1px solid #f1f5f9', paddingBottom: '0.6rem' }}>
                        Produtos Selecionados ({cartTotalUnits})
                      </h3>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                        {cart.map((c, i) => {
                          const thumb = (Array.isArray(c.imageUrls) && c.imageUrls[0]) || c.imageUrl || '';
                          const maxStock = Number(c.quantity) || 99;
                          return (
                            <div key={`${c.sku}-${i}`} className="loja-cart-item-card">
                              <div className="loja-cart-item-thumb">
                                {thumb ? <img src={thumb} alt={c.name} /> : <Package size={24} color="#94a3b8" />}
                              </div>
                              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                                  <div>
                                    <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#0f172a', lineHeight: 1.3 }}>{c.name}</div>
                                    <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '2px' }}>
                                      SKU: {c.sku}{c.batchCode ? ` · Lote: ${c.batchCode}` : ''}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    aria-label="Remover item"
                                    onClick={() => setCart(cart.filter((_, idx) => idx !== i))}
                                    style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '4px', flexShrink: 0 }}
                                  >
                                    <Trash2 size={18} />
                                  </button>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '0.35rem', gap: '0.5rem' }}>
                                  <div className="loja-cart-stepper">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (c.cartQuantity <= 1) setCart(cart.filter((_, idx) => idx !== i));
                                        else setCart(cart.map((item, idx) => idx === i ? { ...item, cartQuantity: item.cartQuantity - 1 } : item));
                                      }}
                                    >−</button>
                                    <span>{c.cartQuantity}</span>
                                    <button
                                      type="button"
                                      disabled={c.cartQuantity >= maxStock}
                                      onClick={() => setCart(cart.map((item, idx) => idx === i ? { ...item, cartQuantity: Math.min(maxStock, item.cartQuantity + 1) } : item))}
                                    >+</button>
                                  </div>
                                  <div style={{ textAlign: 'right' }}>
                                    <div style={{ fontSize: '0.74rem', color: '#94a3b8' }}>
                                      R$ {Number(c.price).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} un.
                                    </div>
                                    <div style={{ fontWeight: 800, fontSize: '1.05rem', color: '#FF921C' }}>
                                      R$ {(c.price * c.cartQuantity).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Card: Forma de Recebimento, Endereço do Perfil e Cálculo de Distância por CEP */}
                    <div className="ml-cart-panel">
                      <h3 style={{ margin: '0 0 0.85rem', fontSize: '1rem', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '0.45rem', borderBottom: '1px solid #f1f5f9', paddingBottom: '0.6rem' }}>
                        <MapPin size={18} color="#FF921C" /> Recebimento e Endereço
                      </h3>

                      {canDeliverStore && canPickupStore && (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.7rem', marginBottom: '0.9rem' }}>
                          <button
                            type="button"
                            onClick={() => setFulfillmentType('entrega')}
                            style={{
                              padding: '0.85rem 0.9rem', borderRadius: '12px', textAlign: 'left', cursor: 'pointer',
                              border: activeFulfillmentMode === 'entrega' ? '2px solid #FF921C' : '1px solid #e2e8f0',
                              background: activeFulfillmentMode === 'entrega' ? '#fff7ed' : '#ffffff',
                            }}
                          >
                            <div style={{ fontWeight: 800, fontSize: '0.9rem', color: activeFulfillmentMode === 'entrega' ? '#c2410c' : '#0f172a' }}>Entrega no Endereço</div>
                            <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '2px' }}>Distância real calculada por CEP</div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setFulfillmentType('retirada')}
                            style={{
                              padding: '0.85rem 0.9rem', borderRadius: '12px', textAlign: 'left', cursor: 'pointer',
                              border: activeFulfillmentMode === 'retirada' ? '2px solid #16a34a' : '1px solid #e2e8f0',
                              background: activeFulfillmentMode === 'retirada' ? '#f0fdf4' : '#ffffff',
                            }}
                          >
                            <div style={{ fontWeight: 800, fontSize: '0.9rem', color: activeFulfillmentMode === 'retirada' ? '#15803d' : '#0f172a' }}>Retirar na Loja</div>
                            <div style={{ fontSize: '0.74rem', color: '#15803d', fontWeight: 700, marginTop: '2px' }}>Grátis · No balcão</div>
                          </button>
                        </div>
                      )}

                      {activeFulfillmentMode === 'entrega' ? (
                        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '0.95rem 1rem' }}>
                          {customerInfo?.address && (
                            <div style={{ marginBottom: '0.75rem', padding: '0.6rem 0.75rem', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '9px', fontSize: '0.8rem', color: '#334155' }}>
                              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Endereço salvo no seu cadastro</div>
                              <div style={{ fontWeight: 600, marginTop: '2px' }}>
                                {[customerInfo.address, customerInfo.neighborhood, customerInfo.city && customerInfo.state ? `${customerInfo.city} - ${customerInfo.state}` : customerInfo.city, customerInfo.zip ? `CEP ${customerInfo.zip}` : ''].filter(Boolean).join(', ')}
                              </div>
                            </div>
                          )}
                          <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#334155', marginBottom: '0.45rem' }}>
                            Informe ou confirme o CEP de entrega para traçar a distância real:
                          </div>
                          <div style={{ display: 'flex', gap: '0.5rem' }}>
                            <input
                              type="text"
                              placeholder="Digite seu CEP (ex: 64000-000)"
                              value={shippingZipInput || customerInfo?.zip || ''}
                              onChange={(e) => setShippingZipInput(e.target.value)}
                              maxLength={9}
                              style={{ flex: 1, padding: '0.62rem 0.85rem', borderRadius: '9px', border: '1px solid #cbd5e1', fontSize: '0.9rem', background: '#fff' }}
                            />
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={shippingCalcState.loading}
                              onClick={() => handleCalculateShipping(shippingZipInput || customerInfo?.zip || '', cartSubtotal, allItemsFreeShipping)}
                              style={{ padding: '0.62rem 1.15rem', borderRadius: '9px', fontSize: '0.84rem', fontWeight: 700 }}
                            >
                              {shippingCalcState.loading ? 'Calculando...' : 'Calcular Frete'}
                            </button>
                          </div>
                          {shippingCalcState.error && (
                            <div style={{ marginTop: '0.5rem', fontSize: '0.78rem', color: '#dc2626', fontWeight: 600 }}>{shippingCalcState.error}</div>
                          )}
                          {renderShippingResultBox(shippingCalcState.result)}
                        </div>
                      ) : (
                        <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '12px', padding: '0.95rem 1rem', fontSize: '0.82rem', color: '#166534' }}>
                          <div style={{ fontWeight: 800, marginBottom: '0.4rem' }}>
                            {!canDeliverStore ? 'Retirada Presencial no Balcão (Grátis)' : 'Retirada Gratuita na Loja'}
                          </div>
                          {unitsForCart.length > 0 && (
                            <div style={{ marginBottom: '0.55rem' }}>
                              <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.25rem' }}>Unidade para retirada:</label>
                              <select
                                value={selectedPickupUnit || unitsForCart[0]?.name || ''}
                                onChange={(e) => setSelectedPickupUnit(e.target.value)}
                                style={{ width: '100%', padding: '0.55rem 0.7rem', borderRadius: '8px', border: '1px solid #86efac', background: '#ffffff', fontSize: '0.84rem' }}
                              >
                                {unitsForCart.map((u, idx) => (
                                  <option key={idx} value={u.name}>{u.name}{u.address ? ` — ${u.address}` : ''}</option>
                                ))}
                              </select>
                            </div>
                          )}
                          <div style={{ lineHeight: 1.45 }}>
                            {activeStoreCompany?.pickupInstructions || 'Finalize seu pedido online e retire diretamente no balcão apresentando o número do pedido.'}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* COLUNA DIREITA (FIXA NO DESKTOP): Cupom + Pagamento + Resumo + Finalizar */}
                  <div className="ml-cart-summary-col">
                    {/* Cupom de Desconto */}
                    <div className="ml-cart-panel">
                      <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#0f172a', marginBottom: '0.6rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <Ticket size={16} color="#FF921C" /> Cupom de Desconto
                      </div>
                      <div style={{ display: 'flex', gap: '0.45rem' }}>
                        <input
                          type="text"
                          placeholder="Código do cupom"
                          value={couponInput}
                          onChange={e => setCouponInput(e.target.value.toUpperCase())}
                          style={{ flex: 1, minWidth: 0, padding: '0.6rem 0.75rem', borderRadius: '9px', border: '1px solid #cbd5e1', background: '#f8fafc', fontSize: '0.86rem' }}
                          disabled={!!appliedCoupon}
                        />
                        {!appliedCoupon ? (
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ borderRadius: '9px', padding: '0.6rem 0.9rem', fontWeight: 700, fontSize: '0.82rem' }}
                            onClick={() => {
                              const validCoupon = coupons.find(c => {
                                if (c.code !== couponInput) return false;
                                if (new Date(c.expireDate) < new Date()) return false;
                                if (c.usageLimit && (c.usedCount || 0) >= c.usageLimit) return false;
                                if (customerInfo && c.usedBy && c.usedBy.includes(customerInfo.cpf)) return false;
                                return true;
                              });
                              if (validCoupon) {
                                if (validCoupon.minPurchaseValue && cartSubtotal < validCoupon.minPurchaseValue) {
                                  alert(`Este cupom exige compra mínima de R$ ${validCoupon.minPurchaseValue.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`);
                                } else {
                                  setAppliedCoupon(validCoupon);
                                }
                              } else {
                                alert('Cupom inválido, esgotado ou expirado.');
                              }
                            }}
                          >
                            Aplicar
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ color: 'var(--danger)', borderRadius: '9px', padding: '0.6rem 0.9rem', fontWeight: 700, fontSize: '0.82rem' }}
                            onClick={() => { setAppliedCoupon(null); setCouponInput(''); }}
                          >
                            Remover
                          </button>
                        )}
                      </div>
                      {!appliedCoupon && availableCoupons.length > 0 && (
                        <div style={{ marginTop: '0.65rem', display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                          {availableCoupons.map(c => (
                            <button
                              key={c.id}
                              type="button"
                              style={{ background: '#fff7ed', color: '#c2410c', border: '1px solid rgba(255, 146, 28, 0.35)', padding: '0.3rem 0.6rem', borderRadius: '8px', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                              onClick={() => { setCouponInput(c.code); setAppliedCoupon(c); }}
                            >
                              <Ticket size={12} /> {c.code} ({c.discount}% OFF)
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Forma de Pagamento */}
                    <div className="ml-cart-panel">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.65rem', gap: '0.5rem' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <CreditCard size={16} color="#FF921C" /> Forma de Pagamento
                        </div>
                        <span style={{ fontSize: '0.68rem', fontWeight: 700, background: '#ecfdf5', color: '#047857', padding: '0.18rem 0.5rem', borderRadius: '999px' }}>
                          Ambiente Protegido
                        </span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
                        <button
                          type="button"
                          onClick={() => setCheckoutMethod('PIX')}
                          style={{
                            padding: '0.75rem 0.65rem', borderRadius: '11px', textAlign: 'left', cursor: 'pointer',
                            border: checkoutMethod === 'PIX' ? '2px solid #FF921C' : '1px solid #e2e8f0',
                            background: checkoutMethod === 'PIX' ? '#fff7ed' : '#ffffff',
                          }}
                        >
                          <div style={{ fontWeight: 800, fontSize: '0.88rem', color: checkoutMethod === 'PIX' ? '#c2410c' : '#0f172a' }}>PIX</div>
                          <div style={{ fontSize: '0.71rem', color: '#64748b', marginTop: '2px' }}>Aprovação na hora</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setCheckoutMethod('Cartão de Crédito')}
                          style={{
                            padding: '0.75rem 0.65rem', borderRadius: '11px', textAlign: 'left', cursor: 'pointer',
                            border: checkoutMethod === 'Cartão de Crédito' ? '2px solid #FF921C' : '1px solid #e2e8f0',
                            background: checkoutMethod === 'Cartão de Crédito' ? '#fff7ed' : '#ffffff',
                          }}
                        >
                          <div style={{ fontWeight: 800, fontSize: '0.88rem', color: checkoutMethod === 'Cartão de Crédito' ? '#c2410c' : '#0f172a' }}>Cartão</div>
                          <div style={{ fontSize: '0.71rem', color: '#64748b', marginTop: '2px' }}>Crédito em até 12x</div>
                        </button>
                      </div>
                      <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '0.55rem', lineHeight: 1.4 }}>
                        {checkoutMethod === 'PIX'
                          ? 'QR Code e Copia e Cola gerados instantaneamente na tela.'
                          : 'Pagamento seguro em até 12x com dados criptografados.'}
                      </div>
                    </div>

                    {/* Resumo do Pedido + Botão Finalizar */}
                    <div className="ml-cart-panel">
                      <div style={{ fontWeight: 800, fontSize: '0.94rem', color: '#0f172a', marginBottom: '0.75rem' }}>Resumo do Pedido</div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.45rem', fontSize: '0.88rem', color: '#475569' }}>
                        <span>Produtos ({cartTotalUnits})</span>
                        <span>R$ {cartSubtotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                      </div>
                      {activeFulfillmentMode === 'retirada' ? (
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.45rem', fontSize: '0.88rem', color: '#15803d', fontWeight: 600 }}>
                          <span>Retirada na Loja</span>
                          <span>Grátis</span>
                        </div>
                      ) : shippingCalcState.result?.withinRadius ? (
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.45rem', fontSize: '0.88rem', color: shippingCostApplied === 0 ? '#15803d' : '#475569', fontWeight: 600 }}>
                          <span>Frete ({shippingCalcState.result.distanceKm} km)</span>
                          <span>{shippingCostApplied === 0 ? 'Grátis' : `+ R$ ${shippingCostApplied.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}</span>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.45rem', fontSize: '0.82rem', color: '#b45309' }}>
                          <span>Frete</span>
                          <span>Calcule pelo CEP ao lado</span>
                        </div>
                      )}
                      {appliedCoupon && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.45rem', fontSize: '0.88rem', color: '#059669', fontWeight: 600 }}>
                          <span>Cupom {appliedCoupon.code} ({appliedCoupon.discount}%)</span>
                          <span>- R$ {couponDiscountAmt.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                      )}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0.75rem 0 1rem', paddingTop: '0.75rem', borderTop: '1px solid #e2e8f0', fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
                        <span>Total</span>
                        <span style={{ color: '#FF921C' }}>
                          R$ {cartFinalTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => startProtectedCheckout(checkoutMethod === 'Cartão de Crédito' ? 'CARD' : 'PIX')}
                        disabled={cart.length === 0 || isPixLoading || isCardLoading}
                        style={{ width: '100%', padding: '0.9rem', borderRadius: '12px', fontSize: '0.98rem', fontWeight: 800 }}
                      >
                        {isPixLoading ? 'Gerando PIX...' : `Finalizar Pedido (${checkoutMethod})`}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ===== Modal: Pagamento Real com Cartão (Mercado Pago SDK) ===== */}
      {showMpCardForm && (
        <div className="modal-overlay" style={{ zIndex: 1360 }}>
          <div className="modal-content glass-panel" style={{ maxWidth: '480px', maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="modal-header">
              <h2>💳 Pagamento com Cartão</h2>
              <button className="close-btn" onClick={() => setShowMpCardForm(false)} disabled={isCardLoading}>×</button>
            </div>

            <div style={{ marginTop: '1rem', fontSize: '0.8rem', color: '#999', display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
              🔒 Dados protegidos pelo Mercado Pago — não compartilhados conosco.
            </div>

            {selectedCard && (
              <div style={{ background: '#f5f5f5', padding: '1rem', borderRadius: '8px', marginBottom: '1rem', borderLeft: '4px solid var(--primary-color)' }}>
                <strong style={{ display: 'block', marginBottom: '0.25rem' }}>Pagar com {selectedCard.brand} final {selectedCard.last4}</strong>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Por segurança, insira os dados do cartão selecionado para validar a compra.</span>
              </div>
            )}

              <form id="mp-card-form" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div>
                <label style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>Número do Cartão</label>
                <div id="mp-card-number" style={{ border: '1px solid #ddd', borderRadius: '8px', height: '46px', overflow: 'hidden', background: 'white' }}></div>
              </div>

              <div>
                <label style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>Nome do Titular</label>
                <input type="text" id="mp-cardholder-name" className="input-primary" style={{ width: '100%', height: '46px' }} />
              </div>

              <div style={{ display: 'flex', gap: '1rem' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>Validade</label>
                  <div id="mp-expiration-date" style={{ border: '1px solid #ddd', borderRadius: '8px', height: '46px', overflow: 'hidden', background: 'white' }}></div>
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>CVV</label>
                  <div id="mp-security-code" style={{ border: '1px solid #ddd', borderRadius: '8px', height: '46px', overflow: 'hidden', background: 'white' }}></div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '1rem' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>Tipo de Documento</label>
                  <select id="mp-identification-type" className="input-primary" style={{ width: '100%', height: '46px' }}></select>
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>CPF/CNPJ</label>
                  <input type="text" id="mp-identification-number" className="input-primary" style={{ width: '100%', height: '46px' }} />
                </div>
              </div>

              <div style={{ display: 'none' }}>
                <select id="mp-issuer"></select>
              </div>

              <div style={{ display: 'none' }}>
                <label style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>Parcelas</label>
                <select id="mp-installments"></select>
              </div>

              <div style={{ background: '#f9f9f9', borderRadius: '8px', padding: '0.75rem 1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: '600' }}>
                  <span>Total da compra</span>
                  <span style={{ color: 'var(--primary-color)' }}>R$ {cart.reduce((a, c) => a + (c.price * c.cartQuantity), 0).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
                </div>
              </div>

              {!isMpFormMounted && (
                <div style={{ textAlign: 'center', color: '#999', fontSize: '0.85rem', padding: '0.5rem' }}>
                  Carregando ambiente seguro...
                </div>
              )}

              <button
                type="submit"
                className="btn-primary"
                style={{ width: '100%', padding: '0.9rem', opacity: (!isMpFormMounted || isCardLoading) ? 0.6 : 1 }}
                disabled={!isMpFormMounted || isCardLoading}
              >
                {isCardLoading ? 'Processando pagamento...' : '🔒 Pagar Agora'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ===== Modal: Gerenciar Pagamentos ===== */}
      {showPaymentModal && (
        <div className="modal-overlay" style={{ zIndex: 1050 }}>
          <div className="modal-content glass-panel" style={{ maxWidth: '480px', maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="modal-header">
              <h2>💳 Meus Pagamentos</h2>
              <button className="close-btn" onClick={() => { setShowPaymentModal(false); setShowAddCardForm(false); }}>×</button>
            </div>

            {/* Lista de cartões salvos */}
            {!showAddCardForm && (
              <div style={{ marginTop: '1rem' }}>
                {savedCards.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '2rem', color: '#999' }}>
                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>💳</div>
                    <p>Nenhum cartão cadastrado.</p>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1rem' }}>
                    {savedCards.map(card => (
                      <div key={card.id} style={{
                        background: card.type === 'credit'
                          ? 'linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)'
                          : 'linear-gradient(135deg, #134e5e 0%, #71b280 100%)',
                        borderRadius: '12px', padding: '1.25rem 1.5rem', color: 'white',
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        boxShadow: '0 4px 15px rgba(0,0,0,0.2)'
                      }}>
                        <div>
                          <div style={{ fontSize: '0.7rem', opacity: 0.7, marginBottom: '0.25rem' }}>
                            {card.type === 'credit' ? '💳 CRÉDITO' : '💳 DÉBITO'} · {card.brand}
                          </div>
                          <div style={{ fontSize: '1.1rem', letterSpacing: '2px', fontWeight: 'bold' }}>
                            •••• •••• •••• {card.last4}
                          </div>
                          <div style={{ fontSize: '0.8rem', marginTop: '0.5rem', opacity: 0.8 }}>
                            {card.holder.toUpperCase()} · {card.expiry}
                          </div>
                        </div>
                        <button
                          onClick={() => handleDeleteCard(card.id)}
                          style={{ background: 'rgba(255,255,255,0.15)', border: 'none', borderRadius: '8px',
                            color: 'white', cursor: 'pointer', padding: '0.4rem 0.75rem', fontSize: '0.8rem' }}>
                          Remover
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <button className="btn-primary" style={{ width: '100%' }} onClick={() => setShowAddCardForm(true)}>
                  + Adicionar Novo Cartão
                </button>
              </div>
            )}

            {/* Formulário de novo cartão */}
            {showAddCardForm && (
              <form onSubmit={handleSaveCard} style={{ marginTop: '1rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div>
                  <label style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Tipo de Cartão</label>
                  <select className="input-primary" value={cardForm.type} onChange={e => setCardForm(p => ({ ...p, type: e.target.value }))}>
                    <option value="credit">💳 Crédito</option>
                    <option value="debit">💳 Débito</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Número do Cartão</label>
                  <input className="input-primary" placeholder="0000 0000 0000 0000" value={cardForm.number}
                    onChange={e => setCardForm(p => ({ ...p, number: formatCardNumber(e.target.value) }))} required maxLength={19} />
                </div>
                <div>
                  <label style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Nome do Titular</label>
                  <input className="input-primary" placeholder="Como impresso no cartão" value={cardForm.holder}
                    onChange={e => setCardForm(p => ({ ...p, holder: e.target.value.toUpperCase() }))} required />
                </div>
                <div style={{ display: 'flex', gap: '1rem' }}>
                  <div style={{ flex: 1 }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Validade</label>
                    <input className="input-primary" placeholder="MM/AA" value={cardForm.expiry}
                      onChange={e => {
                        let v = e.target.value.replace(/\D/g, '').slice(0, 4);
                        if (v.length >= 3) v = v.slice(0, 2) + '/' + v.slice(2);
                        setCardForm(p => ({ ...p, expiry: v }));
                      }} required maxLength={5} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>CVV</label>
                    <input className="input-primary" type="password" placeholder="•••" value={cardForm.cvv}
                      onChange={e => setCardForm(p => ({ ...p, cvv: e.target.value.replace(/\D/g, '').slice(0, 4) }))} required maxLength={4} />
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '1rem', marginTop: '0.5rem' }}>
                  <button type="button" className="btn-secondary" style={{ flex: 1 }} onClick={() => setShowAddCardForm(false)}>Cancelar</button>
                  <button type="submit" className="btn-primary" style={{ flex: 1 }}>Salvar Cartão</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ===== Modal: Checkout com Cartão ===== */}
      {showCardCheckout && (
        <div className="modal-overlay" style={{ zIndex: 1355 }}>
          <div className="modal-content glass-panel" style={{ maxWidth: '460px', maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="modal-header">
              <h2>💳 Pagar com Cartão</h2>
              <button className="close-btn" onClick={() => setShowCardCheckout(false)}>×</button>
            </div>
            <div style={{ marginTop: '1rem' }}>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>Selecione o cartão para pagamento:</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.5rem' }}>
                {savedCards.map(card => (
                  <div key={card.id}
                    onClick={() => setSelectedCard(card)}
                    style={{
                      border: `2px solid ${selectedCard?.id === card.id ? 'var(--primary-color)' : '#e5e7eb'}`,
                      borderRadius: '12px', padding: '1rem 1.25rem', cursor: 'pointer',
                      background: selectedCard?.id === card.id ? '#fff7ed' : 'white',
                      display: 'flex', alignItems: 'center', gap: '1rem',
                      transition: 'all 0.2s'
                    }}>
                    <div style={{
                      width: '48px', height: '32px', borderRadius: '6px',
                      background: card.type === 'credit' ? 'linear-gradient(135deg, #1a1a2e, #0f3460)' : 'linear-gradient(135deg, #134e5e, #71b280)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontSize: '0.75rem', fontWeight: 'bold'
                    }}>{card.brand.slice(0, 4)}</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: '600', fontSize: '0.9rem' }}>•••• {card.last4}</div>
                      <div style={{ fontSize: '0.75rem', color: '#999' }}>{card.holder} · {card.type === 'credit' ? 'Crédito' : 'Débito'}</div>
                    </div>
                    {selectedCard?.id === card.id && <span style={{ color: 'var(--primary-color)', fontSize: '1.2rem' }}>✓</span>}
                  </div>
                ))}
              </div>

              {selectedCard?.type === 'credit' && (
                <div style={{ marginBottom: '1.5rem' }}>
                  <label style={{ fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-secondary)', display: 'block', marginBottom: '8px' }}>Número de Parcelas</label>
                  <select className="input-primary" value={installments} onChange={e => setInstallments(Number(e.target.value))}>
                    {[1,2,3,4,5,6,7,8,9,10,11,12].map(n => {
                      const total = cart.reduce((a, c) => a + (c.price * c.cartQuantity), 0);
                      const val = (total / n).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2});
                      return <option key={n} value={n}>{n}x de R$ {val}{n === 1 ? ' sem juros' : ''}</option>;
                    })}
                  </select>
                </div>
              )}

              <div style={{ background: '#f9f9f9', borderRadius: '8px', padding: '1rem', marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem' }}>
                  <span>Total</span>
                  <strong>R$ {cart.reduce((a, c) => a + (c.price * c.cartQuantity), 0).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</strong>
                </div>
                {selectedCard?.type === 'credit' && installments > 1 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: '#999', marginTop: '4px' }}>
                    <span>{installments}x de</span>
                    <span>R$ {(cart.reduce((a, c) => a + (c.price * c.cartQuantity), 0) / installments).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
                  </div>
                )}
              </div>

              <button className="btn-primary" style={{ width: '100%', padding: '0.9rem', opacity: (!selectedCard || isCardLoading) ? 0.6 : 1, cursor: (!selectedCard || isCardLoading) ? 'not-allowed' : 'pointer' }} 
                onClick={() => {
                  if (!selectedCard) return alert('Selecione um cartão para continuar.');
                  setShowCardCheckout(false);
                  setShowMpCardForm(true);
                }} 
                disabled={!selectedCard || isCardLoading}>
                Pagar com este cartão
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Avaliação Pós Compra */}
      {showReviewModal && (
        <div className="modal-overlay" style={{ zIndex: 1000 }}>
          <div className="modal-content glass-panel" style={{ maxWidth: '400px', textAlign: 'center' }}>
            <div className="modal-header">
              <h2>Avalie seu Atendimento</h2>
              <button className="close-btn" onClick={() => setShowReviewModal(false)}>×</button>
            </div>
            <p style={{ color: 'var(--text-secondary)', marginBottom: '1rem' }}>Como foi o atendimento com {reviewData.salesperson}?</p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: '0.5rem', marginBottom: '1.5rem', fontSize: '2rem', cursor: 'pointer' }}>
              {[1, 2, 3, 4, 5].map(star => (
                <span 
                  key={star} 
                  onClick={() => setReviewData({...reviewData, stars: star})}
                  style={{ color: star <= reviewData.stars ? '#fbbf24' : '#e5e7eb' }}
                >
                  ★
                </span>
              ))}
            </div>
            <div className="form-group" style={{ marginBottom: '1.5rem' }}>
              <textarea 
                placeholder="Deixe um comentário sobre a sua experiência (Opcional)"
                value={reviewData.comment}
                onChange={e => setReviewData({...reviewData, comment: e.target.value})}
                style={{ width: '100%', minHeight: '80px', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--glass-border)' }}
              />
            </div>
            <div className="form-actions" style={{ justifyContent: 'center' }}>
              <button className="btn-secondary" onClick={() => setShowReviewModal(false)}>Pular</button>
              <button className="btn-primary" onClick={handleSubmitReview}>Enviar Avaliação</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Perfil do Vendedor */}
      {viewingProfile && (
        <div className="modal-overlay" style={{ zIndex: 1000 }}>
          <div className="modal-content glass-panel" style={{ maxWidth: '400px' }}>
            <div className="modal-header">
              <h2>Perfil do Vendedor</h2>
              <button className="close-btn" onClick={() => setViewingProfile(null)}>×</button>
            </div>
            
            <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
              <div style={{ width: '80px', height: '80px', borderRadius: '50%', background: 'var(--primary-color)', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2.5rem', margin: '0 auto 1rem', fontWeight: 'bold' }}>
                {viewingProfile.name.charAt(0)}
              </div>
              <h3 style={{ margin: 0, color: 'var(--text-primary)', fontSize: '1.25rem' }}>{viewingProfile.name}</h3>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', margin: '0.25rem 0 0' }}>{viewingProfile.role || 'Vendedor'}</p>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-around', background: 'rgba(0,0,0,0.03)', padding: '1rem', borderRadius: '0.5rem', marginBottom: '1.5rem' }}>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '1.5rem', fontWeight: 'bold', color: 'var(--primary-color)' }}>
                  {deals.filter(d => d.salesperson === viewingProfile.name && d.status === 'Ganho').length}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Vendas Realizadas</div>
              </div>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '1.5rem', fontWeight: 'bold', color: '#fbbf24' }}>
                  {(() => {
                    const sellerReviews = reviews.filter(r => r.salesperson === viewingProfile.name);
                    if (sellerReviews.length === 0) return 'N/A';
                    const avg = sellerReviews.reduce((a,c) => a + c.stars, 0) / sellerReviews.length;
                    return avg.toFixed(1) + ' ★';
                  })()}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Avaliação Média</div>
              </div>
            </div>

            <div>
              <h4 style={{ color: 'var(--text-primary)', fontSize: '0.9rem', marginBottom: '1rem' }}>Últimas Avaliações</h4>
              <div style={{ maxHeight: '150px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {reviews.filter(r => r.salesperson === viewingProfile.name).length === 0 ? (
                  <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', textAlign: 'center', fontStyle: 'italic' }}>Nenhuma avaliação ainda.</p>
                ) : (
                  reviews.filter(r => r.salesperson === viewingProfile.name).map((r, i) => (
                    <div key={i} style={{ padding: '0.75rem', background: 'white', borderRadius: '0.5rem', border: '1px solid var(--glass-border)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.25rem' }}>
                        <span style={{ fontSize: '0.85rem', fontWeight: 'bold', color: 'var(--text-primary)' }}>{r.client}</span>
                        <span style={{ color: '#fbbf24', fontSize: '0.85rem' }}>{'★'.repeat(r.stars)}</span>
                      </div>
                      {r.comment && <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>"{r.comment}"</p>}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="form-actions" style={{ justifyContent: 'center', marginTop: '1.5rem' }}>
              <button className="btn-secondary" onClick={() => setViewingProfile(null)}>Fechar Perfil</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Progressivo de Checkout: CPF (criptografado AES-256-GCM) + Endereço na 1ª compra */}
      {showCheckoutDataModal && (
        <div className="modal-overlay" style={{ zIndex: 1350 }}>
          <div className="modal-content glass-panel" style={{ maxWidth: '460px', width: '94%', maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="modal-header">
              <h2 style={{ margin: 0, fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <ShieldCheck size={20} style={{ color: 'var(--primary-color)' }} /> Dados para Entrega e NF-e
              </h2>
              <button className="close-btn" onClick={() => setShowCheckoutDataModal(false)}>×</button>
            </div>
            <p style={{ fontSize: '0.82rem', color: '#64748b', margin: '0.35rem 0 1rem', lineHeight: 1.45 }}>
              Complete uma única vez para validar o pagamento e emitir sua Nota Fiscal. Seu CPF é criptografado com segurança AES-256 no servidor.
            </p>
            <form onSubmit={handleSaveCheckoutData} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <div className="form-group">
                <label>CPF *</label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  disabled={!!(customerInfo?.cpfEncrypted && customerInfo?.cpfMasked)}
                  placeholder="000.000.000-00"
                  value={checkoutForm.cpf}
                  onChange={e => handleCheckoutCpfChange(e.target.value)}
                  style={customerInfo?.cpfEncrypted ? { background: '#f1f5f9', cursor: 'not-allowed' } : undefined}
                />
              </div>
              <div className="form-group">
                <label>CEP * <span style={{ fontWeight: 400, color: '#94a3b8' }}>(preenche endereço automaticamente)</span></label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  placeholder="00000-000"
                  value={checkoutForm.zip}
                  onChange={e => handleCheckoutZipChange(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label>Endereço / Rua e Número *</label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Rua das Flores, 123"
                  value={checkoutForm.address}
                  onChange={e => setCheckoutForm(prev => ({ ...prev, address: e.target.value }))}
                />
              </div>
              <div className="form-group">
                <label>Bairro</label>
                <input
                  type="text"
                  placeholder="Seu bairro"
                  value={checkoutForm.neighborhood}
                  onChange={e => setCheckoutForm(prev => ({ ...prev, neighborhood: e.target.value }))}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '0.75rem' }}>
                <div className="form-group">
                  <label>Cidade *</label>
                  <input
                    type="text"
                    required
                    value={checkoutForm.city}
                    onChange={e => setCheckoutForm(prev => ({ ...prev, city: e.target.value }))}
                  />
                </div>
                <div className="form-group">
                  <label>UF *</label>
                  <input
                    type="text"
                    required
                    maxLength={2}
                    placeholder="SP"
                    value={checkoutForm.state}
                    onChange={e => setCheckoutForm(prev => ({ ...prev, state: e.target.value.toUpperCase() }))}
                  />
                </div>
              </div>
              <button type="submit" disabled={isSavingCheckoutData} className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: '0.5rem', padding: '0.9rem' }}>
                {isSavingCheckoutData ? 'Criptografando e salvando...' : 'Salvar e Continuar Pagamento'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal Meu Perfil */}
      {showProfileModal && (
        <div className="modal-overlay" style={{ zIndex: 1000 }}>
          <div className="modal-content glass-panel" style={{ maxWidth: '400px', maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="modal-header">
              <h2>Meu Perfil</h2>
              <button className="close-btn" onClick={() => setShowProfileModal(false)}>×</button>
            </div>
            <form onSubmit={handleSaveProfile}>
              {/* Avatar e Info Principal */}
              <div style={{ textAlign: 'center', marginBottom: '1.5rem', position: 'relative' }}>
                <label style={{ cursor: 'pointer', display: 'inline-block' }}>
                  <div style={{ width: '80px', height: '80px', borderRadius: '50%', background: 'var(--primary-color)', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2rem', fontWeight: 'bold', margin: '0 auto 0.25rem auto', overflow: 'hidden', border: '2px solid var(--primary-color)' }}>
                    {profileData.profileImage ? (
                      <img src={profileData.profileImage} alt="Profile" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      customerInfo?.name?.charAt(0)?.toUpperCase() || '?'
                    )}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--primary-color)', marginBottom: '0.5rem' }}>Alterar foto</div>
                  <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => {
                    const file = e.target.files[0];
                    if (file) {
                      const reader = new FileReader();
                      reader.onloadend = () => {
                        setProfileData({ ...profileData, profileImage: reader.result });
                      };
                      reader.readAsDataURL(file);
                    }
                  }} />
                </label>
                <div style={{ fontWeight: 'bold', fontSize: '1.1rem', color: 'var(--text-primary)' }}>{customerInfo?.name || 'Usuário'}</div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{customerInfo?.email || ''}</div>
              </div>
              {/* Campos principais editáveis */}
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label>Nome Completo</label>
                <input type="text" value={profileData.name} onChange={e => setProfileData({...profileData, name: e.target.value})} />
              </div>
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label>CPF (protegido por criptografia)</label>
                <input type="text" value={customerInfo?.cpfMasked || maskCpfLocal(customerInfo?.cpf) || 'Será solicitado no 1º checkout'} disabled style={{ background: '#f3f4f6', cursor: 'not-allowed' }} />
              </div>
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label>Email</label>
                <input type="email" value={profileData.email} onChange={e => setProfileData({...profileData, email: e.target.value})} />
              </div>
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label>Telefone</label>
                <input type="text" value={profileData.phone} onChange={e => setProfileData({...profileData, phone: e.target.value})} />
              </div>
              <hr style={{ border: 'none', borderTop: '1px solid #e5e7eb', margin: '1rem 0' }} />
              {/* Campos editáveis */}
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label>Data de Nascimento</label>
                <input 
                  type="date" 
                  value={profileData.birthday} 
                  onChange={e => setProfileData({...profileData, birthday: e.target.value})} 
                />
              </div>
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label>CEP</label>
                <input 
                  type="text" 
                  value={profileData.zip} 
                  onChange={e => setProfileData({...profileData, zip: e.target.value})} 
                  placeholder="00000-000"
                />
              </div>
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label>Endereço / Rua</label>
                <input 
                  type="text" 
                  value={profileData.address} 
                  onChange={e => setProfileData({...profileData, address: e.target.value})} 
                />
              </div>
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label>Bairro</label>
                <input 
                  type="text" 
                  value={profileData.neighborhood} 
                  onChange={e => setProfileData({...profileData, neighborhood: e.target.value})} 
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
                <div className="form-group">
                  <label>Município</label>
                  <input 
                    type="text" 
                    value={profileData.city} 
                    onChange={e => setProfileData({...profileData, city: e.target.value})} 
                  />
                </div>
                <div className="form-group">
                  <label>Estado</label>
                  <input 
                    type="text" 
                    value={profileData.state} 
                    onChange={e => setProfileData({...profileData, state: e.target.value})} 
                  />
                </div>
              </div>
              <button type="submit" className="btn-primary" style={{ width: '100%', justifyContent: 'center' }}>Salvar Perfil</button>
            </form>

            {/* Privacidade e Direitos LGPD */}
            <div style={{ marginTop: '1.5rem', paddingTop: '1.25rem', borderTop: '1px solid #e5e7eb', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <ShieldCheck size={15} style={{ color: 'var(--primary-color)' }} /> Privacidade e Dados (LGPD)
              </div>
              <button
                type="button"
                className="btn-secondary"
                style={{ width: '100%', justifyContent: 'center', fontSize: '0.84rem', padding: '0.65rem' }}
                onClick={handleExportMyData}
              >
                <Download size={15} /> Baixar cópia dos meus dados (JSON)
              </button>
              <button
                type="button"
                style={{
                  width: '100%',
                  justifyContent: 'center',
                  fontSize: '0.84rem',
                  padding: '0.65rem',
                  borderRadius: '10px',
                  border: '1px solid rgba(239, 68, 68, 0.35)',
                  background: '#fef2f2',
                  color: '#dc2626',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                }}
                onClick={handleDeleteMyAccount}
              >
                <Trash2 size={15} /> Excluir minha conta e dados
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal / Tela Cheia — Histórico Visualizado */}
      {showViewedHistoryModal && (
        <div className="modal-overlay loja-sheet-overlay" style={{ zIndex: 1050 }}>
          <div className="modal-content glass-panel loja-fullscreen-sheet" style={{ maxWidth: '800px', width: '95%', maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="modal-header loja-sheet-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                <button type="button" className="loja-sheet-back-btn" onClick={() => setShowViewedHistoryModal(false)} aria-label="Voltar">
                  <ArrowLeft size={20} />
                </button>
                <h2 style={{ margin: 0, fontSize: '1.12rem' }}>Histórico Visualizado</h2>
              </div>
              <button className="close-btn" onClick={() => setShowViewedHistoryModal(false)}>×</button>
            </div>
            <div className="loja-sheet-body">
              {viewedProductsHistory.length === 0 ? (
                <div className="loja-empty-card">Você ainda não visualizou nenhum produto.</div>
              ) : (
                <div className="product-grid">
                  {viewedProductsHistory.map(item => (
                    <div 
                      key={item.id} 
                      className="loja-history-card"
                      onClick={() => { setShowViewedHistoryModal(false); handleViewProduct(item); }}
                    >
                      {item.imageUrl ? (
                        <img src={item.imageUrl} alt={item.name} style={{ width: '100px', height: '100px', objectFit: 'contain', marginBottom: '0.75rem' }} />
                      ) : (
                        <div style={{ width: '100px', height: '100px', background: '#f8fafc', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8', marginBottom: '0.75rem' }}>
                          <Package size={32} />
                        </div>
                      )}
                      <div style={{ fontWeight: 700, fontSize: '0.88rem', textAlign: 'center', marginBottom: '0.4rem', color: '#111827' }}>{item.name}</div>
                      <div style={{ color: 'var(--primary-color)', fontWeight: 800, fontSize: '0.96rem' }}>R$ {Number(item.price).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal / Tela Cheia — Minhas Compras (todas as compras visíveis com rolagem livre) */}
      {showMyProfile && (
        <div className="modal-overlay loja-sheet-overlay" style={{ zIndex: 1050 }}>
          <div className="modal-content glass-panel loja-fullscreen-sheet" style={{ maxWidth: '680px', width: '95%', maxHeight: '90vh', padding: 0 }}>
            <div className="modal-header loja-sheet-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                <button type="button" className="loja-sheet-back-btn" onClick={() => setShowMyProfile(false)} aria-label="Voltar">
                  <ArrowLeft size={20} />
                </button>
                <h2 style={{ margin: 0, fontSize: '1.12rem' }}>Minhas Compras</h2>
              </div>
              <button className="close-btn" onClick={() => setShowMyProfile(false)}>×</button>
            </div>
            
            <div className="loja-sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              {deals.filter(isCustomerDeal).length === 0 ? (
                <div className="loja-empty-card">Você ainda não realizou nenhuma compra nesta loja.</div>
              ) : (
                deals
                  .filter(isCustomerDeal)
                  .sort((a, b) => new Date(b.date) - new Date(a.date))
                  .map(deal => (
                  <div 
                    key={deal.id} 
                    className="loja-order-card"
                    onClick={() => setViewingDeal(viewingDeal === deal.id ? null : deal.id)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem', gap: '0.5rem' }}>
                      <div>
                        <strong style={{ color: '#111827', fontSize: '0.92rem' }}>Pedido #{deal.id.slice(-6)}</strong>
                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>{new Date(deal.date).toLocaleDateString('pt-BR')}</div>
                      </div>
                      <span style={{ 
                        background: deal.shippingStatus === 'Entregue' ? '#dcfce7' : (deal.status === 'Perdido' ? '#fee2e2' : '#fff7ed'), 
                        color: deal.shippingStatus === 'Entregue' ? '#166534' : (deal.status === 'Perdido' ? '#991b1b' : '#c2410c'),
                        padding: '0.25rem 0.65rem', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700
                      }}>
                        {deal.shippingStatus === 'Entregue' ? 'Entregue' : deal.status === 'Perdido' ? 'Cancelado' : (deal.shippingStatus || 'Em andamento')}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.86rem', color: '#475569', marginBottom: '0.65rem', lineHeight: 1.4 }}>
                      <strong style={{ color: '#1f2937' }}>Itens: </strong>
                      {deal.products ? deal.products.map(p => `${p.quantity}x ${p.name}`).join(', ') : 'N/A'}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid #f1f5f9', paddingTop: '0.65rem' }}>
                      <span style={{ fontSize: '0.8rem', color: '#64748b' }}>Vendedor: {deal.salesperson || 'Atendimento'}</span>
                      <strong style={{ color: 'var(--primary-color)', fontSize: '1rem' }}>R$ {Number(deal.value || 0).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</strong>
                    </div>

                    {viewingDeal === deal.id && deal.status !== 'Perdido' && (
                      <div style={{ marginTop: '1.1rem', borderTop: '1px dashed #e2e8f0', paddingTop: '1rem' }}>
                        {/* Status timeline */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', fontWeight: 700, marginBottom: '1.25rem', position: 'relative' }}>
                          <div style={{ position: 'absolute', top: '10px', left: '10%', right: '10%', height: '2px', background: '#e2e8f0', zIndex: 0 }}></div>
                          
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', zIndex: 1, gap: '0.25rem', color: ['Recebido', 'Preparando', 'Em Trânsito', 'Entregue'].includes(deal.shippingStatus || 'Recebido') ? '#059669' : '#94a3b8' }}>
                            <div style={{ width: '20px', height: '20px', borderRadius: '50%', background: ['Recebido', 'Preparando', 'Em Trânsito', 'Entregue'].includes(deal.shippingStatus || 'Recebido') ? '#059669' : '#cbd5e1', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✓</div>
                            <span>Recebido</span>
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', zIndex: 1, gap: '0.25rem', color: ['Preparando', 'Em Trânsito', 'Entregue'].includes(deal.shippingStatus) ? '#059669' : '#94a3b8' }}>
                            <div style={{ width: '20px', height: '20px', borderRadius: '50%', background: ['Preparando', 'Em Trânsito', 'Entregue'].includes(deal.shippingStatus) ? '#059669' : '#e2e8f0', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{['Preparando', 'Em Trânsito', 'Entregue'].includes(deal.shippingStatus) ? '✓' : ''}</div>
                            <span>Preparando</span>
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', zIndex: 1, gap: '0.25rem', color: ['Em Trânsito', 'Entregue'].includes(deal.shippingStatus) ? '#059669' : '#94a3b8' }}>
                            <div style={{ width: '20px', height: '20px', borderRadius: '50%', background: ['Em Trânsito', 'Entregue'].includes(deal.shippingStatus) ? '#059669' : '#e2e8f0', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{['Em Trânsito', 'Entregue'].includes(deal.shippingStatus) ? '✓' : ''}</div>
                            <span>Em Trânsito</span>
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', zIndex: 1, gap: '0.25rem', color: ['Entregue'].includes(deal.shippingStatus) ? '#059669' : '#94a3b8' }}>
                            <div style={{ width: '20px', height: '20px', borderRadius: '50%', background: ['Entregue'].includes(deal.shippingStatus) ? '#059669' : '#e2e8f0', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{['Entregue'].includes(deal.shippingStatus) ? '✓' : ''}</div>
                            <span>Entregue</span>
                          </div>
                        </div>

                        {/* Rastreamento Customizado */}
                        <div style={{ background: '#f8fafc', padding: '0.9rem', borderRadius: '12px', marginBottom: '1rem', border: '1px solid #eef2f6' }}>
                          <h4 style={{ margin: '0 0 0.75rem 0', color: '#111827', fontSize: '0.86rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                            <MapPin size={15} style={{ color: 'var(--primary-color)' }} /> Atualizações do Envio
                          </h4>
                          {deal.tracking && deal.tracking.length > 0 ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                              {deal.tracking.map((track, idx) => (
                                <div key={idx} style={{ display: 'flex', gap: '0.65rem', borderLeft: '2px solid var(--primary-color)', paddingLeft: '10px' }}>
                                  <div style={{ fontSize: '0.74rem', color: '#64748b', width: '48px', flexShrink: 0 }}>
                                    {new Date(track.date).toLocaleDateString('pt-BR', {day:'2-digit', month:'2-digit'})}
                                  </div>
                                  <div style={{ fontSize: '0.82rem', color: '#334155' }}>
                                    {track.msg}
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p style={{ margin: 0, fontSize: '0.8rem', color: '#64748b' }}>Nenhuma atualização ainda.</p>
                          )}
                        </div>

                        {/* Ações da compra */}
                        <div className="loja-order-actions-grid" onClick={e => e.stopPropagation()}>
                          <button 
                            type="button"
                            className="loja-btn-secondary-pill"
                            onClick={async (e) => { 
                              e.stopPropagation(); 
                              setInternalChat({ dealId: deal.id, msg: '' }); 
                              if (deal.messages && deal.messages.length > 0 && deal.messages[deal.messages.length - 1].role === 'admin' && !deal.clientRead) {
                                try {
                                  const { doc, updateDoc } = await import('firebase/firestore');
                                  await updateDoc(doc(db, 'deals', deal.id), { clientRead: true });
                                } catch(err) { console.error(err); }
                              }
                            }}
                          >
                            <MessageCircle size={15} />
                            <span>Chat do Pedido</span>
                            {deal.messages && deal.messages.length > 0 && deal.messages[deal.messages.length - 1].role === 'admin' && !deal.clientRead && (
                              <span style={{ width: '8px', height: '8px', background: 'var(--danger)', borderRadius: '50%' }}></span>
                            )}
                          </button>

                          {deal.messages && deal.messages.length > 0 && (
                            <button 
                              type="button"
                              className="loja-btn-amber-pill"
                              onClick={(e) => { e.stopPropagation(); setSellerReviewForm({ dealId: deal.id, salesperson: deal.salesperson || 'Atendimento', stars: 5, comment: '' }); }}
                            >
                              <Star size={15} />
                              <span>Avaliar Vendedor</span>
                            </button>
                          )}

                          <button
                            type="button"
                            className="loja-btn-secondary-pill"
                            style={{ color: '#b91c1c', borderColor: '#fecaca', background: '#fef2f2' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSupportCategory('Cancelamento / Reembolso');
                              setSupportOrderId(deal.id);
                              setSupportMessage('');
                              setSupportModalTab('abrir');
                              setShowMyProfile(false);
                              setShowSupportModal(true);
                            }}
                          >
                            <Headset size={15} />
                            <span>Solicitar Cancelamento / Problema</span>
                          </button>
                        </div>

                        {/* Informações da Nota Fiscal */}
                        <div style={{ background: '#f8fafc', border: '1px solid #eef2f6', padding: '0.85rem', borderRadius: '12px', marginTop: '0.85rem', display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                          <div style={{ width: '36px', height: '36px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#475569', flexShrink: 0 }}>
                            <FileText size={18} />
                          </div>
                          <div>
                            <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#1f2937' }}>Nota Fiscal</div>
                            {deal.chaveAcesso ? (
                              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.2rem', flexWrap: 'wrap' }}>
                                {deal.nfePdfUrl && (
                                  <a href={deal.nfePdfUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: '0.78rem', color: '#059669', fontWeight: 600, textDecoration: 'none' }}>Baixar PDF</a>
                                )}
                                <a href={`https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConteudo=XbSeqxE8pl8=&tipoConsulta=resumo&nfe=${deal.chaveAcesso}`} target="_blank" rel="noopener noreferrer" style={{ fontSize: '0.78rem', color: '#2563eb', fontWeight: 600, textDecoration: 'none' }}>Consultar NFe</a>
                              </div>
                            ) : (
                              <span style={{ fontSize: '0.76rem', color: '#94a3b8' }}>Ainda não emitida</span>
                            )}
                          </div>
                        </div>

                        {deal.shippingStatus === 'Entregue' && (
                          <button 
                            type="button"
                            className="loja-btn-amber-pill"
                            style={{ width: '100%', marginTop: '0.85rem' }}
                            onClick={(e) => { 
                              e.stopPropagation(); 
                              setReviewForm({ 
                                dealId: deal.id, 
                                productId: deal.products[0]?.sku, 
                                productName: deal.products[0]?.name,
                                stars: 5, 
                                comment: '', 
                                photo: '' 
                              }); 
                            }}
                          >
                            <Star size={15} /> Avaliar Produto
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      </div>

      {/* Modal / Tela Cheia — Meus Pedidos (Layout Moderno de Aplicativo) */}
      {showMeusPedidosModal && (
        <div className="modal-overlay loja-sheet-overlay" style={{ zIndex: 1050 }}>
          <div className="modal-content glass-panel loja-fullscreen-sheet" style={{ maxWidth: '800px', width: '95%', maxHeight: '90vh', background: '#f5f6f8', padding: 0 }}>
            <div className="modal-header loja-sheet-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                <button type="button" className="loja-sheet-back-btn" onClick={() => setShowMeusPedidosModal(false)} aria-label="Voltar">
                  <ArrowLeft size={20} />
                </button>
                <h2 style={{ margin: 0, fontSize: '1.12rem' }}>Meus Pedidos</h2>
              </div>
              <button className="close-btn" onClick={() => setShowMeusPedidosModal(false)}>×</button>
            </div>
            
            <div className="loja-sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
              {deals.filter(d => isCustomerDeal(d) && d.shippingStatus === 'Entregue').length === 0 ? (
                <div className="loja-empty-card">Você ainda não tem pedidos finalizados.</div>
              ) : (
                deals
                  .filter(d => isCustomerDeal(d) && d.shippingStatus === 'Entregue')
                  .sort((a, b) => new Date(b.date) - new Date(a.date))
                  .map(deal => {
                  const hasReviewed = productReviews.some(r => r.dealId === deal.id);
                  return (
                  <div key={deal.id} className="loja-pedido-card">
                    {/* Cabeçalho do Pedido */}
                    <div className="loja-pedido-card-header">
                      <div>
                        <div className="loja-pedido-seller">{deal.salesperson || 'GESTE Store'}</div>
                        <div className="loja-pedido-proto">Protocolo #{deal.id.slice(-6)} • {new Date(deal.date).toLocaleDateString('pt-BR')}</div>
                      </div>
                      <span className="loja-pedido-status-pill">Entregue</span>
                    </div>
                    
                    {/* Lista de Produtos */}
                    <div className="loja-pedido-products">
                      {deal.products && deal.products.map((prod, idx) => {
                        const catalogItem = catalog.find(c => c.sku === prod.sku);
                        return (
                          <div key={idx} className="loja-pedido-prod-row">
                            <div className="loja-pedido-thumb">
                              {catalogItem && catalogItem.imageUrl ? (
                                <img src={catalogItem.imageUrl} alt={prod.name} />
                              ) : (
                                <Package size={24} style={{ color: '#94a3b8' }} />
                              )}
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div className="loja-pedido-prod-name">{prod.name}</div>
                              <div className="loja-pedido-prod-qty">Qtd: {prod.quantity}</div>
                            </div>
                            <div className="loja-pedido-prod-price">
                              R$ {Number(prod.price || 0).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    
                    {/* Total do Pedido */}
                    <div className="loja-pedido-total-row">
                      <span>Total do Pedido</span>
                      <strong>R$ {Number(deal.value || 0).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</strong>
                    </div>
                    
                    {/* Ações organizadas em layout limpo de aplicativo */}
                    <div className="loja-pedido-actions-box">
                      <button 
                        type="button"
                        className="loja-btn-primary-pill"
                        onClick={() => {
                          setShowMeusPedidosModal(false);
                          if (deal.products) {
                            const newCart = [...cart];
                            deal.products.forEach(p => {
                              const exist = newCart.find(c => c.sku === p.sku);
                              if (exist) exist.cartQuantity += p.quantity;
                              else newCart.push({ ...catalog.find(c => c.sku === p.sku), cartQuantity: p.quantity });
                            });
                            setCart(newCart.filter(c => c.name));
                            localStorage.setItem('vitrine_cart', JSON.stringify(newCart.filter(c => c.name)));
                            setIsCartOpen(true);
                          }
                        }}
                      >
                        <ShoppingCart size={16} />
                        <span>Comprar Novamente</span>
                      </button>

                      <div className="loja-order-actions-grid">
                        <button 
                          type="button"
                          className={`loja-btn-amber-pill ${hasReviewed ? 'reviewed' : ''}`}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setShowMeusPedidosModal(false);
                            setReviewForm({ 
                              dealId: deal.id, 
                              productId: deal.products?.[0]?.sku || '', 
                              productName: deal.products?.[0]?.name || 'Produto',
                              stars: 5, 
                              comment: '', 
                              photo: '' 
                            });
                          }}
                        >
                          <Star size={15} />
                          <span>{hasReviewed ? 'Avaliado' : 'Avaliar Agora'}</span>
                        </button>

                        <button 
                          type="button"
                          className="loja-btn-secondary-pill"
                          onClick={() => { setShowMeusPedidosModal(false); setInternalChat({ dealId: deal.id, msg: '' }); }}
                        >
                          <MessageCircle size={15} />
                          <span>Atendimento</span>
                        </button>
                      </div>

                      {(deal.nfePdfUrl || deal.chaveAcesso) && (
                        deal.nfePdfUrl ? (
                          <a
                            href={deal.nfePdfUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="loja-btn-green-pill"
                          >
                            <Download size={15} />
                            <span>Baixar Nota Fiscal (PDF)</span>
                          </a>
                        ) : (
                          <a
                            href={`https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConteudo=XbSeqxE8pl8=&tipoConsulta=resumo&nfe=${deal.chaveAcesso}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="loja-btn-green-pill"
                          >
                            <FileText size={15} />
                            <span>Consultar Nota Fiscal</span>
                          </a>
                        )
                      )}
                    </div>
                  </div>
                );
              })
            )}
            </div>
          </div>
        </div>
      )}

      {/* Review Product Modal */}
      {reviewForm && (
        <div className="modal-overlay" style={{ zIndex: 1100 }}>
          <div className="modal-content glass-panel" style={{ maxWidth: '400px' }}>
            <div className="modal-header">
              <h2>Avaliar Produto</h2>
              <button className="close-btn" onClick={() => setReviewForm(null)}>×</button>
            </div>
            <form onSubmit={handleProductReviewSubmit}>
              <div style={{ marginBottom: '1rem', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                {reviewForm.productName}
              </div>
              
              <div className="form-group" style={{ textAlign: 'center' }}>
                <label>Nota</label>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '0.5rem', fontSize: '2rem' }}>
                  {[1,2,3,4,5].map(star => (
                    <span 
                      key={star} 
                      onClick={() => setReviewForm({...reviewForm, stars: star})}
                      style={{ cursor: 'pointer', color: star <= reviewForm.stars ? '#ff921c' : '#ccc' }}
                    >
                      ★
                    </span>
                  ))}
                </div>
              </div>
              
              <div className="form-group">
                <label>O que achou do produto?</label>
                <textarea 
                  rows="3" 
                  value={reviewForm.comment}
                  onChange={e => setReviewForm({...reviewForm, comment: e.target.value})}
                  placeholder="Escreva sua opinião aqui..."
                  style={{ width: '100%', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--glass-border)' }}
                ></textarea>
              </div>

              <div className="form-group">
                <label>Foto do Produto (Opcional)</label>
                <div style={{ border: '2px dashed #ccc', padding: '1rem', borderRadius: '0.5rem', textAlign: 'center', cursor: 'pointer', color: '#666' }} onClick={() => {
                  const fakeBase64 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
                  setReviewForm({...reviewForm, photo: fakeBase64});
                  alert('Foto anexada com sucesso!');
                }}>
                  {reviewForm.photo ? '✅ Foto Anexada (Clique para alterar)' : '📸 Clique para enviar uma foto'}
                </div>
              </div>

              <div className="form-actions">
                <button type="button" className="btn-secondary" onClick={() => setReviewForm(null)}>Cancelar</button>
                <button type="submit" className="btn-primary" style={{ background: '#ff921c' }}>Enviar Opinião</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Seller Review Modal */}
      {sellerReviewForm && (
        <div className="modal-overlay" style={{ zIndex: 1100 }}>
          <div className="modal-content glass-panel" style={{ maxWidth: '500px' }}>
            <div className="modal-header">
              <h2>Avaliar Vendedor</h2>
              <button className="close-btn" onClick={() => setSellerReviewForm(null)}>×</button>
            </div>
            
            <form onSubmit={handleSellerReview} style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', marginTop: '1rem' }}>
              <div style={{ textAlign: 'center' }}>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '0.5rem', fontSize: '2rem', cursor: 'pointer', marginBottom: '0.5rem' }}>
                  {[1, 2, 3, 4, 5].map(star => (
                    <span 
                      key={star} 
                      onClick={() => setSellerReviewForm({...sellerReviewForm, stars: star})}
                      style={{ color: star <= sellerReviewForm.stars ? '#ff921c' : '#ccc', transition: 'color 0.2s' }}
                    >
                      ★
                    </span>
                  ))}
                </div>
                <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                  Como foi o atendimento de {sellerReviewForm.salesperson}?
                </p>
              </div>

              <div className="form-group">
                <label>Deixe um comentário (Opcional)</label>
                <textarea 
                  rows="4" 
                  value={sellerReviewForm.comment}
                  onChange={e => setSellerReviewForm({...sellerReviewForm, comment: e.target.value})}
                  placeholder="Escreva sua experiência com o vendedor..."
                  style={{ width: '100%', padding: '0.75rem', borderRadius: '8px', border: '1px solid var(--glass-border)' }}
                ></textarea>
              </div>

              <div className="form-actions">
                <button type="button" className="btn-secondary" onClick={() => setSellerReviewForm(null)}>Cancelar</button>
                <button type="submit" className="btn-primary" style={{ background: '#00a650' }}>Enviar Avaliação</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Página Completa de Produto (Estilo Mercado Livre 3 Colunas no Notebook + Vertical no Celular) */}
      {viewingProduct && (() => {
        const imgs = (Array.isArray(viewingProduct.imageUrls) && viewingProduct.imageUrls.length > 0)
          ? viewingProduct.imageUrls
          : (viewingProduct.imageUrl ? [viewingProduct.imageUrl] : []);
        const currentImg = imgs[activeImageIndex] || imgs[0] || '';
        const revs = productReviews.filter(r => r.productId === viewingProduct.sku);
        const avgStars = revs.length > 0 ? (revs.reduce((a, b) => a + b.stars, 0) / revs.length) : 0;
        const prodAllowsDelivery = activeStoreCompany?.allowDelivery !== false && viewingProduct.allowDelivery !== false;
        const prodAllowsPickup = activeStoreCompany?.allowPickup !== false && viewingProduct.allowPickup !== false;
        const maxQty = Math.max(1, Number(viewingProduct.quantity || 1));
        const safeQty = Math.min(maxQty, Math.max(1, Number(productViewQty || 1)));

        const addViewingProductToCart = (openCartImmediately = false) => {
          const existing = cart.find(c => c.sku === viewingProduct.sku);
          if (existing) {
            setCart(cart.map(c => c.sku === viewingProduct.sku ? { ...c, cartQuantity: Math.min(maxQty, c.cartQuantity + safeQty) } : c));
          } else {
            setCart([...cart, { ...viewingProduct, cartQuantity: safeQty, salesperson: 'Loja Online' }]);
          }
          setProductViewQty(1);
          setViewingProduct(null);
          if (openCartImmediately) {
            setIsCartOpen(true);
          } else {
            alert('Produto adicionado ao carrinho!');
          }
        };

        return (
          <div className="ml-product-page-overlay">
            <div className="ml-product-page-container">
              {/* Barra superior de navegação */}
              <div className="ml-product-topbar">
                <button
                  type="button"
                  onClick={() => { setViewingProduct(null); setProductViewQty(1); }}
                  className="ml-back-btn"
                >
                  <ArrowLeft size={18} /> Voltar para a loja
                </button>
                <div className="ml-breadcrumb">
                  <span>{viewingProduct.category || 'Peças'}</span>
                  <span>›</span>
                  <span>SKU: {viewingProduct.sku}</span>
                </div>
              </div>

              {/* Card Principal Estilo Mercado Livre (3 Colunas no Desktop / Vertical no Celular) */}
              <div className="ml-product-main-card">
                <div className="ml-product-grid">
                  {/* Coluna 1: Galeria de Fotos */}
                  <div className="ml-gallery-col">
                    {imgs.length > 1 && (
                      <div className="ml-thumbs-list">
                        {imgs.map((url, idx) => (
                          <img
                            key={idx}
                            src={url}
                            alt={`${viewingProduct.name} ${idx + 1}`}
                            onMouseEnter={() => setActiveImageIndex(idx)}
                            onClick={() => setActiveImageIndex(idx)}
                            className={`ml-thumb-img ${activeImageIndex === idx ? 'active' : ''}`}
                          />
                        ))}
                      </div>
                    )}
                    <div className="ml-main-photo-box">
                      {currentImg ? (
                        <img src={currentImg} alt={viewingProduct.name} className="ml-main-photo" />
                      ) : (
                        <div style={{ width: '100%', height: '320px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8' }}>
                          <Package size={64} />
                        </div>
                      )}
                      {viewingProduct.freeShipping && prodAllowsDelivery && (
                        <span className="ml-free-ship-tag">Frete Grátis</span>
                      )}
                    </div>
                  </div>

                  {/* Coluna 2: Informações Centrais */}
                  <div className="ml-info-col">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                      <span style={{ fontSize: '0.82rem', color: '#64748b' }}>
                        Novo &nbsp;|&nbsp; +{viewingProduct.sold || 0} vendidos
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleFavorite(viewingProduct)}
                        style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '4px', display: 'flex', alignItems: 'center' }}
                        title="Favoritar"
                      >
                        <Heart size={23} fill={favorites.find(f => f.sku === viewingProduct.sku) ? '#FF921C' : 'none'} color="#FF921C" />
                      </button>
                    </div>

                    <h1 className="ml-product-title">{viewingProduct.name}</h1>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', margin: '0.5rem 0 0.9rem', fontSize: '0.88rem' }}>
                      {revs.length > 0 ? (
                        <>
                          <strong style={{ color: '#0f172a' }}>{avgStars.toFixed(1)}</strong>
                          <span style={{ color: '#FF921C', letterSpacing: '1px' }}>
                            {'★'.repeat(Math.round(avgStars))}<span style={{ color: '#cbd5e1' }}>{'★'.repeat(5 - Math.round(avgStars))}</span>
                          </span>
                          <span style={{ color: '#64748b' }}>({revs.length} avaliações)</span>
                        </>
                      ) : (
                        <span style={{ color: '#94a3b8' }}>Sem avaliações ainda</span>
                      )}
                    </div>

                    {viewingProduct.isOffer && viewingProduct.originalPrice && (
                      <div style={{ fontSize: '0.92rem', color: '#94a3b8', textDecoration: 'line-through' }}>
                        R$ {Number(viewingProduct.originalPrice).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                    )}
                    <div className="ml-price-big">
                      R$ {Number(viewingProduct.price).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                    {viewingProduct.allowInstallments && viewingProduct.maxInstallments > 1 && (
                      <div style={{ fontSize: '0.94rem', color: '#00a650', fontWeight: 600, marginTop: '0.2rem' }}>
                        em até {viewingProduct.maxInstallments}x de R$ {(() => {
                          const basePrice = Number(viewingProduct.price);
                          const inst = Number(viewingProduct.maxInstallments);
                          const finalP = viewingProduct.hasInterest ? basePrice * (1 + (Number(viewingProduct.interestRate || 0) / 100)) : basePrice;
                          return (finalP / inst).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                        })()} {viewingProduct.hasInterest ? 'com juros' : 'sem juros'}
                      </div>
                    )}

                    {/* O que você precisa saber sobre este produto */}
                    <div style={{ marginTop: '1.35rem', borderTop: '1px solid #f1f5f9', paddingTop: '1rem' }}>
                      <div style={{ fontSize: '0.92rem', fontWeight: 800, color: '#0f172a', marginBottom: '0.6rem' }}>
                        O que você precisa saber sobre este produto
                      </div>
                      {viewingProduct.description && (
                        <p style={{ margin: '0 0 0.7rem', fontSize: '0.88rem', color: '#475569', lineHeight: 1.55 }}>
                          {viewingProduct.description}
                        </p>
                      )}
                      {Array.isArray(viewingProduct.specifications) && viewingProduct.specifications.length > 0 && (
                        <ul style={{ margin: 0, paddingLeft: '1.15rem', display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.86rem', color: '#334155' }}>
                          {viewingProduct.specifications.slice(0, 6).map((s, idx) => (
                            <li key={idx}><strong>{s.label}:</strong> {s.value}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* Coluna 3: Box de Compra Fixo (Estilo Mercado Livre) */}
                  <div className="ml-buy-box">
                    {/* Entrega e Retirada */}
                    <div style={{ marginBottom: '1rem', paddingBottom: '0.9rem', borderBottom: '1px solid #f1f5f9' }}>
                      {prodAllowsPickup && (
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', marginBottom: prodAllowsDelivery ? '0.7rem' : 0 }}>
                          <MapPin size={17} color="#16a34a" style={{ flexShrink: 0, marginTop: '2px' }} />
                          <div style={{ fontSize: '0.84rem', lineHeight: 1.4 }}>
                            <div style={{ fontWeight: 800, color: '#15803d' }}>Retirada grátis na loja</div>
                            <div style={{ fontSize: '0.76rem', color: '#64748b' }}>Retire direto no balcão da {activeStoreCompany?.name || 'loja'} sem custo de frete.</div>
                          </div>
                        </div>
                      )}

                      {prodAllowsDelivery && (
                        <div>
                          <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#0f172a', marginBottom: '0.35rem' }}>
                            {viewingProduct.freeShipping ? 'Entrega com Frete Grátis' : 'Calcular entrega por CEP (km):'}
                          </div>
                          <div style={{ display: 'flex', gap: '0.4rem' }}>
                            <input
                              type="text"
                              placeholder="00000-000"
                              maxLength={9}
                              value={shippingZipInput || customerInfo?.zip || ''}
                              onChange={(e) => setShippingZipInput(e.target.value)}
                              style={{ flex: 1, minWidth: 0, padding: '0.48rem 0.65rem', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.83rem' }}
                            />
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={shippingCalcState.loading}
                              onClick={() => handleCalculateShipping(shippingZipInput || customerInfo?.zip || '', Number(viewingProduct.price || 0) * safeQty, !!viewingProduct.freeShipping)}
                              style={{ padding: '0.48rem 0.75rem', borderRadius: '8px', fontSize: '0.78rem', fontWeight: 700, flexShrink: 0 }}
                            >
                              {shippingCalcState.loading ? '...' : 'Calcular'}
                            </button>
                          </div>
                          {shippingCalcState.error && (
                            <div style={{ marginTop: '0.4rem', fontSize: '0.75rem', color: '#dc2626' }}>{shippingCalcState.error}</div>
                          )}
                          {renderShippingResultBox(shippingCalcState.result)}
                        </div>
                      )}
                    </div>

                    {/* Estoque e Quantidade */}
                    <div style={{ marginBottom: '1rem' }}>
                      <div style={{ fontWeight: 800, fontSize: '0.9rem', color: viewingProduct.quantity > 0 ? '#0f172a' : '#dc2626', marginBottom: '0.45rem' }}>
                        {viewingProduct.quantity > 0 ? 'Estoque disponível' : 'Produto esgotado'}
                      </div>
                      {viewingProduct.quantity > 0 && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.86rem', color: '#334155' }}>
                          <span>Quantidade:</span>
                          <select
                            value={safeQty}
                            onChange={(e) => setProductViewQty(Number(e.target.value))}
                            style={{ padding: '0.35rem 0.6rem', borderRadius: '8px', border: '1px solid #cbd5e1', fontWeight: 700, background: '#fff' }}
                          >
                            {Array.from({ length: Math.min(20, maxQty) }, (_, idx) => idx + 1).map(n => (
                              <option key={n} value={n}>{n} {n === 1 ? 'unidade' : 'unidades'}</option>
                            ))}
                          </select>
                          <span style={{ fontSize: '0.76rem', color: '#64748b' }}>({viewingProduct.quantity} disponíveis)</span>
                        </div>
                      )}
                    </div>

                    {/* Botões de Ação */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={viewingProduct.quantity <= 0}
                        onClick={() => addViewingProductToCart(true)}
                        style={{ width: '100%', padding: '0.85rem', borderRadius: '10px', fontSize: '0.96rem', fontWeight: 800 }}
                      >
                        Comprar agora
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={viewingProduct.quantity <= 0}
                        onClick={() => addViewingProductToCart(false)}
                        style={{ width: '100%', padding: '0.8rem', borderRadius: '10px', fontSize: '0.92rem', fontWeight: 700, color: '#ea580c', borderColor: '#fed7aa', background: '#fff7ed' }}
                      >
                        Adicionar ao carrinho
                      </button>
                    </div>

                    <div style={{ marginTop: '1rem', paddingTop: '0.8rem', borderTop: '1px solid #f1f5f9', fontSize: '0.78rem', color: '#64748b', lineHeight: 1.45 }}>
                      Vendido e entregue por <strong style={{ color: '#0f172a' }}>{activeStoreCompany?.name || 'Resende Auto Peças'}</strong>
                      {viewingProduct.batchCode && <div>Lote: <strong>{viewingProduct.batchCode}</strong></div>}
                    </div>
                  </div>
                </div>

                {/* Ficha Técnica Completa */}
                {(viewingProduct.description || (Array.isArray(viewingProduct.specifications) && viewingProduct.specifications.length > 0)) && (
                  <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '1.5rem', marginTop: '1.75rem' }}>
                    <h3 style={{ margin: '0 0 0.85rem 0', color: '#0f172a', fontSize: '1.15rem' }}>Características e Ficha Técnica</h3>
                    {Array.isArray(viewingProduct.specifications) && viewingProduct.specifications.length > 0 && (
                      <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden' }}>
                        {viewingProduct.specifications.map((spec, idx) => (
                          <div
                            key={`spec-view-${idx}`}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'minmax(120px, 34%) 1fr',
                              gap: '0.75rem',
                              padding: '0.7rem 1rem',
                              background: idx % 2 === 0 ? '#f8fafc' : '#ffffff',
                              borderTop: idx > 0 ? '1px solid #e2e8f0' : 'none',
                              fontSize: '0.88rem'
                            }}
                          >
                            <span style={{ fontWeight: 700, color: '#334155' }}>{spec.label}</span>
                            <span style={{ color: '#0f172a' }}>{spec.value}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Perguntas e Respostas no Anúncio */}
                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '1.5rem', marginTop: '1.75rem' }}>
                  <h3 style={{ margin: '0 0 0.35rem 0', color: '#0f172a', fontSize: '1.15rem' }}>Perguntas e Respostas</h3>
                  <p style={{ margin: '0 0 0.9rem 0', fontSize: '0.85rem', color: '#64748b' }}>
                    Dúvidas sobre aplicação, compatibilidade ou retirada? Pergunte direto para <strong>{activeStoreCompany?.name || 'a loja'}</strong>!
                  </p>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const qText = newProductQuestion.trim();
                      if (!qText) return;
                      if (!customerInfo) {
                        alert('Faça login para enviar sua dúvida sobre este produto.');
                        return;
                      }
                      setIsPostingQuestion(true);
                      try {
                        const nowIso = new Date().toISOString();
                        const storeCnpj = activeStoreCompany?.cnpj || customerInfo.cnpj || '';
                        await addDoc(collection(db, 'product_questions'), {
                          companyCnpj: storeCnpj,
                          productId: viewingProduct.id,
                          productSku: viewingProduct.sku || '',
                          productName: viewingProduct.name || '',
                          customerUid: customerInfo.uid || auth.currentUser?.uid || '',
                          customerName: customerInfo.name || 'Cliente',
                          customerEmail: String(customerInfo.email || auth.currentUser?.email || '').trim().toLowerCase(),
                          question: qText,
                          answer: '',
                          answeredBy: '',
                          answeredAt: '',
                          status: 'Pendente',
                          createdAt: nowIso,
                        });
                        try {
                          await addDoc(collection(db, 'admin_notifications'), {
                            type: 'question',
                            title: `Nova pergunta no anúncio: ${viewingProduct.name}`,
                            body: `${customerInfo.name || 'Cliente'} perguntou: "${qText.slice(0, 120)}"`,
                            companyCnpj: storeCnpj,
                            productId: viewingProduct.id,
                            createdAt: nowIso,
                          });
                        } catch {}
                        setNewProductQuestion('');
                        alert('Sua dúvida foi enviada para a loja! Assim que responderem, aparecerá aqui no anúncio.');
                      } catch (qErr) {
                        alert('Não foi possível enviar sua pergunta: ' + (qErr?.message || 'tente novamente.'));
                      }
                      setIsPostingQuestion(false);
                    }}
                    style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', flexWrap: 'wrap' }}
                  >
                    <input
                      type="text"
                      placeholder="Ex: Serve na minha moto/bicicleta? Posso retirar hoje?"
                      value={newProductQuestion}
                      onChange={(e) => setNewProductQuestion(e.target.value)}
                      style={{ flex: '1 1 260px', padding: '0.72rem 0.95rem', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.9rem' }}
                    />
                    <button type="submit" className="btn-primary" disabled={isPostingQuestion || !newProductQuestion.trim()} style={{ padding: '0.72rem 1.25rem', borderRadius: '10px', fontWeight: 700 }}>
                      {isPostingQuestion ? 'Enviando...' : 'Perguntar'}
                    </button>
                  </form>

                  {(() => {
                    const currentUid = customerInfo?.uid || auth.currentUser?.uid || '';
                    const itemQuestions = productQuestions.filter(q =>
                      (q.productId === viewingProduct.id || (q.productSku && q.productSku === viewingProduct.sku)) &&
                      (q.answer || (currentUid && q.customerUid === currentUid) || (customerInfo?.email && q.customerEmail === customerInfo.email.toLowerCase()))
                    );
                    if (itemQuestions.length === 0) {
                      return <p style={{ color: '#64748b', fontSize: '0.86rem', margin: 0 }}>Nenhuma pergunta ainda. Seja o primeiro a perguntar!</p>;
                    }
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        {itemQuestions.map((q) => (
                          <div key={q.id} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '0.9rem 1rem' }}>
                            <div style={{ fontSize: '0.9rem', color: '#0f172a', fontWeight: 600 }}>{q.question}</div>
                            <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '0.2rem' }}>
                              {q.customerName || 'Cliente'} · {q.createdAt ? new Date(q.createdAt).toLocaleDateString('pt-BR') : ''}
                            </div>
                            {q.answer ? (
                              <div style={{ marginTop: '0.55rem', paddingLeft: '0.8rem', borderLeft: '3px solid #f97316', fontSize: '0.86rem', color: '#334155', lineHeight: 1.5 }}>
                                <div style={{ fontWeight: 700, fontSize: '0.74rem', color: '#c2410c', marginBottom: '0.15rem' }}>
                                  Resposta de {activeStoreCompany?.name || 'Loja'} · {q.answeredAt ? new Date(q.answeredAt).toLocaleDateString('pt-BR') : ''}
                                </div>
                                {q.answer}
                              </div>
                            ) : (
                              <div style={{ marginTop: '0.45rem', fontSize: '0.76rem', color: '#b45309', fontWeight: 600 }}>Aguardando resposta da loja...</div>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                {/* Opiniões do Produto */}
                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '1.5rem', marginTop: '1.75rem' }}>
                  <h3 style={{ margin: '0 0 1rem 0', color: '#0f172a', fontSize: '1.15rem' }}>Opiniões do Produto</h3>
                  {revs.length === 0 ? (
                    <p style={{ color: '#64748b', margin: 0 }}>Este produto ainda não possui avaliações.</p>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.9rem' }}>
                      {revs.map((r, i) => (
                        <div key={i} style={{ background: '#f8fafc', padding: '1rem', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
                            <span style={{ fontWeight: 700, color: '#0f172a' }}>{r.customerName || 'Cliente'}</span>
                            <span style={{ color: '#ff921c' }}>{'★'.repeat(r.stars)}{'☆'.repeat(5 - r.stars)}</span>
                          </div>
                          <p style={{ margin: '0 0 0.5rem 0', color: '#475569', fontSize: '0.88rem' }}>{r.comment}</p>
                          {r.photo && (
                            <img src={r.photo} alt="Foto do Produto" style={{ width: '76px', height: '76px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #cbd5e1' }} />
                          )}
                          <div style={{ fontSize: '0.74rem', color: '#94a3b8', marginTop: '0.4rem' }}>
                            {new Date(r.date).toLocaleDateString('pt-BR')}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Chat em Tela Cheia Opaca (App e Site) */}
      {internalChat && (() => {
        const deal = deals.find(d => d.id === internalChat.dealId);
        const messages = deal?.messages || [];
        return (
          <div
            style={{ position: 'fixed', inset: 0, width: '100%', maxWidth: '100vw', height: '100dvh', background: '#f1f5f9', zIndex: 1480, display: 'flex', flexDirection: 'column', padding: 0, margin: 0, overflow: 'hidden', boxSizing: 'border-box' }}
          >
            {/* Cabeçalho fixo do Chat */}
            <div style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0', padding: '0.75rem 0.85rem', flexShrink: 0, width: '100%', boxSizing: 'border-box' }}>
              <div style={{ maxWidth: '860px', width: '100%', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.6rem', minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0, flex: 1 }}>
                  <button
                    type="button"
                    onClick={() => setInternalChat(null)}
                    aria-label="Voltar"
                    style={{ width: '36px', height: '36px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f8fafc', color: '#0f172a', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, cursor: 'pointer', flexShrink: 0 }}
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <div style={{ width: '36px', height: '36px', borderRadius: '50%', background: 'linear-gradient(135deg, #FF921C, #ECA427)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.9rem', flexShrink: 0 }}>
                    {(deal?.salesperson || 'L').charAt(0).toUpperCase()}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 800, fontSize: '0.94rem', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {deal?.salesperson || 'Atendimento da Loja'}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#64748b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      Pedido #{internalChat.dealId.slice(-6)} · {deal?.shippingStatus || 'Em andamento'}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Área rolável das mensagens */}
            <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch', padding: '0.85rem', width: '100%', boxSizing: 'border-box' }}>
              <div style={{ maxWidth: '860px', width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {messages.length === 0 ? (
                  <div style={{ textAlign: 'center', color: '#64748b', marginTop: '3rem', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '2rem 1rem' }}>
                    <MessageCircle size={32} style={{ color: '#cbd5e1', marginBottom: '0.5rem' }} />
                    <div style={{ fontWeight: 700, color: '#334155' }}>Inicie a conversa com o vendedor</div>
                    <div style={{ fontSize: '0.82rem', marginTop: '0.25rem' }}>Assim que ele responder, você receberá uma notificação!</div>
                  </div>
                ) : (
                  messages.map((m, i) => {
                    if (m.role === 'system') {
                      return (
                        <div key={i} style={{ textAlign: 'center', margin: '0.35rem auto', maxWidth: '90%' }}>
                          <span style={{ display: 'inline-block', background: '#e2e8f0', color: '#475569', fontSize: '0.73rem', fontWeight: 600, padding: '0.3rem 0.75rem', borderRadius: '999px' }}>
                            {m.text}
                          </span>
                        </div>
                      );
                    }
                    const isClient = m.role === 'client';
                    return (
                      <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: isClient ? 'flex-end' : 'flex-start' }}>
                        <div style={{
                          background: isClient ? '#FF921C' : '#ffffff',
                          color: isClient ? '#ffffff' : '#0f172a',
                          padding: '0.75rem 0.95rem',
                          borderRadius: isClient ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
                          maxWidth: '82%',
                          border: isClient ? 'none' : '1px solid #e2e8f0',
                          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.06)'
                        }}>
                          <div style={{ fontSize: '0.72rem', fontWeight: 700, opacity: isClient ? 0.9 : 0.7, marginBottom: '0.2rem' }}>
                            {isClient ? 'Você' : `${m.sender || 'Vendedor'} · Atendimento`}
                          </div>
                          <div style={{ fontSize: '0.92rem', lineHeight: 1.45, wordBreak: 'break-word' }}>
                            {m.text}
                          </div>
                          {m.attachment && (
                            <div style={{ marginTop: '0.5rem' }}>
                              <img src={m.attachment} alt="Anexo" style={{ maxWidth: '100%', borderRadius: '8px', maxHeight: '220px', display: 'block' }} />
                            </div>
                          )}
                          <div style={{ fontSize: '0.66rem', opacity: isClient ? 0.85 : 0.55, textAlign: 'right', marginTop: '0.25rem' }}>
                            {m.date ? new Date(m.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Rodapé fixo de envio */}
            <div style={{ background: '#ffffff', borderTop: '1px solid #e2e8f0', padding: '0.75rem 1rem calc(0.85rem + env(safe-area-inset-bottom, 0px))', flexShrink: 0 }}>
              <div style={{ maxWidth: '860px', width: '100%', margin: '0 auto' }}>
                {chatAttachment && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#fff7ed', border: '1px solid rgba(255,146,28,0.3)', borderRadius: '10px', padding: '0.4rem 0.75rem', marginBottom: '0.5rem', fontSize: '0.78rem', color: '#9a3412' }}>
                    <span>Imagem anexada pronta para envio</span>
                    <button type="button" onClick={() => setChatAttachment(null)} style={{ background: 'none', border: 'none', color: '#dc2626', fontWeight: 700, cursor: 'pointer' }}>Remover</button>
                  </div>
                )}
                <form onSubmit={handleSendInternalMessage} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <label style={{ width: '42px', height: '42px', borderRadius: '12px', border: '1px solid #e2e8f0', background: chatAttachment ? '#fff7ed' : '#f8fafc', color: chatAttachment ? '#FF921C' : '#64748b', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }} title="Anexar imagem">
                    <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        const reader = new FileReader();
                        reader.onloadend = () => setChatAttachment(reader.result);
                        reader.readAsDataURL(file);
                      }
                    }} />
                    <FileText size={19} />
                  </label>
                  <input
                    type="text"
                    placeholder="Digite sua mensagem para o vendedor..."
                    value={internalChat.msg}
                    onChange={e => setInternalChat({ ...internalChat, msg: e.target.value })}
                    style={{ flex: 1, padding: '0.72rem 1rem', borderRadius: '12px', border: '1px solid #cbd5e1', background: '#f8fafc', fontSize: '0.94rem', outline: 'none' }}
                  />
                  <button type="submit" className="btn-primary" style={{ borderRadius: '12px', padding: '0.72rem 1.2rem', fontWeight: 700, flexShrink: 0 }}>
                    Enviar
                  </button>
                </form>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Pix Payment Modal (QR Code + Copia e Cola direto na tela) */}
      {pixPayment && (
        <div
          className="modal-overlay"
          style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.62)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', zIndex: 1370 }}
        >
          <div className="modal-content glass-panel" style={{ maxWidth: '410px', width: '100%', textAlign: 'center', background: '#ffffff', borderRadius: '18px', padding: '1.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
              <h2 style={{ color: '#0f172a', margin: 0, fontSize: '1.15rem', fontWeight: 800 }}>Pague via PIX</h2>
              <button
                type="button"
                className="close-btn"
                onClick={() => setPixPayment(null)}
                style={{ width: '34px', height: '34px', padding: 0, lineHeight: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', cursor: 'pointer', fontSize: '1.25rem', color: '#475569' }}
              >
                ×
              </button>
            </div>
            <p style={{ color: '#475569', fontSize: '0.86rem', margin: '0 0 1rem', lineHeight: 1.45 }}>
              Escaneie o QR Code com o app do seu banco ou copie o código abaixo para pagar{' '}
              <strong style={{ color: '#0f172a' }}>R$ {pixPayment.total.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>.
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', alignSelf: 'center', background: '#ffffff', padding: '0.9rem', borderRadius: '16px', border: '1px solid #e2e8f0', margin: '0 auto 1rem', width: 'fit-content', boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)' }}>
              <img src={`data:image/png;base64,${pixPayment.qrCodeBase64}`} alt="QR Code PIX" style={{ width: '216px', height: '216px', display: 'block' }} />
            </div>

            <div style={{ marginBottom: '1.15rem', textAlign: 'left' }}>
              <p style={{ color: '#64748b', fontSize: '0.8rem', fontWeight: 600, marginBottom: '0.4rem' }}>PIX Copia e Cola:</p>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input
                  type="text"
                  readOnly
                  value={pixPayment.qrCode}
                  style={{ flex: 1, padding: '0.6rem 0.7rem', fontSize: '0.78rem', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#f8fafc', color: '#0f172a' }}
                />
                <button
                  type="button"
                  className="btn-primary"
                  style={{ padding: '0.6rem 0.95rem', borderRadius: '10px', whiteSpace: 'nowrap', fontWeight: 700 }}
                  onClick={() => {
                    navigator.clipboard?.writeText(pixPayment.qrCode).catch(() => {});
                    alert('Código PIX copiado! Cole no aplicativo do seu banco.');
                  }}
                >
                  Copiar
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'center', gap: '0.65rem', alignItems: 'center', background: '#fff7ed', border: '1px solid rgba(255,146,28,0.28)', borderRadius: '10px', padding: '0.65rem 0.85rem' }}>
              <div style={{ width: '16px', height: '16px', borderTopColor: '#FF921C', borderRightColor: 'transparent', borderBottomColor: 'transparent', borderLeftColor: 'transparent', borderStyle: 'solid', borderWidth: '2.5px', borderRadius: '50%', animation: 'spin 1s linear infinite', flexShrink: 0 }}></div>
              <span style={{ color: '#9a3412', fontSize: '0.8rem', fontWeight: 600 }}>Aguardando confirmação automática...</span>
            </div>
            <style>{`
              @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
            `}</style>

            <div style={{ marginTop: '0.75rem', display: 'flex', justifyContent: 'center' }}>
              <button
                type="button"
                className="btn-secondary"
                style={{ width: '100%', justifyContent: 'center', borderRadius: '10px' }}
                onClick={() => setPixPayment(null)}
              >
                Cancelar Operação
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== Modal: Portal de Serviços (Histórico, Senha, Unidades, Horários Dinâmicos e Avaliação) ===== */}
      {showMyServicesModal && (() => {
        const storeUnits = Array.isArray(activeStoreCompany?.serviceUnits) ? activeStoreCompany.serviceUnits : [];
        const storeServiceTypes = Array.isArray(activeStoreCompany?.serviceTypes) ? activeStoreCompany.serviceTypes : [];
        const configuredSlots = Array.isArray(activeStoreCompany?.serviceTimeSlots) && activeStoreCompany.serviceTimeSlots.length > 0
          ? activeStoreCompany.serviceTimeSlots
          : DEFAULT_STORE_SLOTS;
        const availableSlots = configuredSlots.filter(slot => !bookedSlotsState.bookedSlots.includes(slot));

        return (
        <div className="modal-overlay" style={{ zIndex: 1250 }} onClick={() => setShowMyServicesModal(false)}>
          <div
            className="modal-content glass-panel"
            onClick={e => e.stopPropagation()}
            style={{ maxWidth: '680px', width: '95%', maxHeight: '90vh', padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}
          >
            <div style={{ padding: '1.15rem 1.4rem', borderBottom: '1px solid #e2e8f0', background: '#ffffff', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexShrink: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: '#fff7ed', color: '#ea580c', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Wrench size={19} />
                </div>
                <div>
                  <h2 style={{ margin: 0, fontSize: '1.1rem', color: '#0f172a' }}>Meus Serviços e Agendamentos</h2>
                  <div style={{ fontSize: '0.76rem', color: '#64748b' }}>Acompanhe tudo o que foi feito nos seus atendimentos ou agende um horário</div>
                </div>
              </div>
              <button className="close-btn" onClick={() => setShowMyServicesModal(false)}>×</button>
            </div>

            {/* Abas internas: Meus Serviços vs Agendar Serviço */}
            <div style={{ display: 'flex', gap: '0.5rem', padding: '0.85rem 1.4rem 0.65rem', background: '#f8fafc', borderBottom: '1px solid #e2e8f0', flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => setServicesModalTab('lista')}
                style={{
                  flex: 1, padding: '0.6rem 0.85rem', borderRadius: '10px', fontSize: '0.84rem', fontWeight: 700, cursor: 'pointer',
                  border: servicesModalTab === 'lista' ? '1px solid #0f172a' : '1px solid #cbd5e1',
                  background: servicesModalTab === 'lista' ? '#0f172a' : '#ffffff',
                  color: servicesModalTab === 'lista' ? '#ffffff' : '#334155'
                }}
              >
                Histórico de Serviços ({myServiceOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setServicesModalTab('abrir')}
                style={{
                  flex: 1, padding: '0.6rem 0.85rem', borderRadius: '10px', fontSize: '0.84rem', fontWeight: 700, cursor: 'pointer',
                  border: servicesModalTab === 'abrir' ? '1px solid #f97316' : '1px solid #cbd5e1',
                  background: servicesModalTab === 'abrir' ? '#f97316' : '#ffffff',
                  color: servicesModalTab === 'abrir' ? '#ffffff' : '#334155'
                }}
              >
                + Agendar Serviço
              </button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '1.25rem 1.4rem' }}>
              {servicesModalTab === 'lista' ? (
                myServiceOrders.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '2.25rem 1rem', color: '#64748b' }}>
                    <div style={{ fontWeight: 800, fontSize: '1rem', color: '#0f172a', marginBottom: '0.35rem' }}>
                      Você ainda não possui serviços registrados nesta loja
                    </div>
                    <p style={{ fontSize: '0.84rem', margin: '0 0 1.1rem 0' }}>
                      Agendamentos feitos por aqui ou atendimentos abertos presencialmente na loja aparecem neste histórico com senha e detalhamento completo.
                    </p>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => setServicesModalTab('abrir')}
                      style={{ padding: '0.65rem 1.25rem', borderRadius: '10px' }}
                    >
                      + Agendar Meu Primeiro Serviço
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                    {myServiceOrders.map(os => {
                      const st = os.status || 'Agendada';
                      const stepIndex = st === 'Concluída' ? 3 : st === 'Em Execução' ? 2 : st === 'Cancelada' ? 0 : 1;
                      const schedLabel = os.scheduledDate
                        ? `${os.scheduledDate.split('-').reverse().join('/')}${os.scheduledTime ? ` às ${os.scheduledTime}` : ''}`
                        : (os.scheduledTime || 'A combinar');
                      const statusBg = st === 'Concluída' ? '#dcfce7' : st === 'Em Execução' ? '#fff7ed' : st === 'Cancelada' ? '#fee2e2' : '#fef3c7';
                      const statusColor = st === 'Concluída' ? '#166534' : st === 'Em Execução' ? '#c2410c' : st === 'Cancelada' ? '#b91c1c' : '#92400e';
                      const ratingDraft = osRatingDrafts[os.id] || { stars: 0, comment: '', saving: false };

                      return (
                        <div key={os.id} style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderLeft: `4px solid ${statusColor}`, borderRadius: '14px', padding: '1rem 1.15rem', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: '0.95rem', color: '#0f172a' }}>{os.osNumber || `OS-${String(os.id).slice(-6)}`}</strong>
                              {os.queueTicket && (
                                <span style={{ fontSize: '0.73rem', fontWeight: 900, padding: '2px 9px', borderRadius: '999px', background: '#fff7ed', color: '#c2410c', border: '1px solid #fed7aa' }}>
                                  Senha {os.queueTicket}
                                </span>
                              )}
                              <span style={{ fontSize: '0.68rem', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: '#f1f5f9', color: '#475569' }}>
                                {os.origin || 'Loja'}
                              </span>
                            </div>
                            <span style={{ fontSize: '0.73rem', fontWeight: 800, padding: '3px 9px', borderRadius: '999px', background: statusBg, color: statusColor }}>
                              {st}
                            </span>
                          </div>

                          {/* Barra de progresso visual das etapas */}
                          {st !== 'Cancelada' && (
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.35rem', marginTop: '0.1rem' }}>
                              {['1. Agendado', '2. Em Execução', '3. Concluído'].map((label, idx) => {
                                const reached = stepIndex >= idx + 1;
                                return (
                                  <div key={label} style={{ textAlign: 'center', padding: '0.32rem 0.4rem', borderRadius: '7px', fontSize: '0.7rem', fontWeight: 700, background: reached ? '#fff7ed' : '#f8fafc', color: reached ? '#c2410c' : '#94a3b8', border: `1px solid ${reached ? '#fdba74' : '#e2e8f0'}` }}>
                                    {label}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          <div style={{ fontSize: '0.84rem', color: '#334155', lineHeight: 1.5 }}>
                            <div><strong>Serviço:</strong> {os.serviceName || 'Atendimento Técnico'}</div>
                            {os.unitName && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                                <MapPin size={14} style={{ color: '#64748b' }} /> <strong>Unidade:</strong> {os.unitName}
                              </div>
                            )}
                            {os.productName && os.productName !== 'Atendimento de Serviço' && (
                              <div><strong>Material / Produto:</strong> {os.productName}</div>
                            )}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: '#c2410c', fontWeight: 700 }}>
                              <Calendar size={14} /> Agendamento: {schedLabel}
                            </div>
                            {os.technician && <div><strong>Responsável:</strong> {os.technician}</div>}
                            {os.serviceDetails && (
                              <div style={{ marginTop: '0.35rem', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '0.5rem 0.7rem', fontSize: '0.79rem', color: '#475569' }}>
                                <strong>Sua observação:</strong> {os.serviceDetails}
                              </div>
                            )}
                            {os.serviceReport && (
                              <div style={{ marginTop: '0.4rem', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '0.55rem 0.75rem', fontSize: '0.8rem', color: '#166534' }}>
                                <strong>O que foi feito no seu material:</strong> {os.serviceReport}
                              </div>
                            )}
                          </div>

                          {/* Avaliação do Serviço após Concluído */}
                          {st === 'Concluída' && (
                            Number(os.rating || 0) > 0 ? (
                              <div style={{ background: '#fefce8', border: '1px solid #fde68a', borderRadius: '10px', padding: '0.6rem 0.8rem', fontSize: '0.8rem', color: '#92400e' }}>
                                <strong>Sua avaliação:</strong> {'★'.repeat(Number(os.rating))}{'☆'.repeat(5 - Number(os.rating))} ({os.rating}/5)
                                {os.ratingComment ? <div style={{ marginTop: '0.2rem', color: '#78350f' }}>&ldquo;{os.ratingComment}&rdquo;</div> : null}
                              </div>
                            ) : (
                              <div style={{ background: '#fffaf5', border: '1px solid #fed7aa', borderRadius: '10px', padding: '0.75rem 0.85rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#9a3412' }}>
                                  Serviço finalizado! Como foi o atendimento?
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                                  {[1, 2, 3, 4, 5].map(star => (
                                    <button
                                      key={star}
                                      type="button"
                                      onClick={() => setOsRatingDrafts(prev => ({ ...prev, [os.id]: { ...ratingDraft, stars: star } }))}
                                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0.1rem', color: star <= ratingDraft.stars ? '#f59e0b' : '#cbd5e1', fontSize: '1.35rem', lineHeight: 1 }}
                                      aria-label={`${star} estrela(s)`}
                                    >
                                      ★
                                    </button>
                                  ))}
                                  {ratingDraft.stars > 0 && (
                                    <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#9a3412', marginLeft: '0.35rem' }}>
                                      {ratingDraft.stars}/5
                                    </span>
                                  )}
                                </div>
                                <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                                  <input
                                    type="text"
                                    placeholder="Deixe um comentário opcional sobre o serviço..."
                                    value={ratingDraft.comment || ''}
                                    onChange={e => setOsRatingDrafts(prev => ({ ...prev, [os.id]: { ...ratingDraft, comment: e.target.value } }))}
                                    style={{ flex: '1 1 180px', padding: '0.48rem 0.65rem', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.8rem', background: '#ffffff' }}
                                  />
                                  <button
                                    type="button"
                                    disabled={ratingDraft.saving || !ratingDraft.stars}
                                    onClick={() => handleSubmitServiceRating(os.id)}
                                    style={{ padding: '0.48rem 0.9rem', borderRadius: '8px', border: 'none', background: ratingDraft.stars ? '#f97316' : '#cbd5e1', color: '#ffffff', fontSize: '0.78rem', fontWeight: 700, cursor: ratingDraft.stars ? 'pointer' : 'not-allowed' }}
                                  >
                                    {ratingDraft.saving ? 'Enviando...' : 'Enviar Avaliação'}
                                  </button>
                                </div>
                              </div>
                            )
                          )}

                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.5rem', borderTop: '1px solid #f1f5f9', fontSize: '0.82rem' }}>
                            <span style={{ color: '#475569' }}>
                              {os.paymentMethod || 'Pagamento na Hora'} · <strong>{os.paymentStatus || 'A Receber na Hora'}</strong>
                            </span>
                            {Number(os.totalValue || 0) > 0 && (
                              <strong style={{ fontSize: '0.98rem', color: '#0f172a' }}>
                                R$ {Number(os.totalValue).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </strong>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : (
                <form onSubmit={handleClientOpenServiceOrder} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                  <div style={{ fontSize: '0.82rem', color: '#9a3412', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '10px', padding: '0.7rem 0.9rem', lineHeight: 1.45 }}>
                    Escolha o tipo de serviço, a unidade e um horário livre. Ao confirmar, sua <strong>senha de atendimento</strong> é gerada na hora e o pagamento é feito presencialmente.
                  </div>

                  {/* 1. Qual serviço você precisa? (Tipos cadastrados pela empresa ou catálogo) */}
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>Qual serviço você precisa? *</label>
                    {storeServiceTypes.length > 0 ? (
                      <select
                        required
                        value={clientOsForm.serviceName}
                        onChange={e => setClientOsForm(prev => ({ ...prev, serviceName: e.target.value, selectedProductId: '' }))}
                        style={{ width: '100%', padding: '0.62rem 0.75rem', borderRadius: '9px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '0.86rem' }}
                      >
                        <option value="">Selecione o tipo de serviço...</option>
                        {storeServiceTypes.map((st, idx) => (
                          <option key={st.id || idx} value={st.name}>
                            {st.name}
                            {Number(st.price || 0) > 0 ? ` — R$ ${Number(st.price).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''}
                            {st.duration ? ` (${st.duration})` : ''}
                          </option>
                        ))}
                      </select>
                    ) : catalog.some(it => it.includesService) ? (
                      <select
                        required
                        value={clientOsForm.selectedProductId || clientOsForm.serviceName}
                        onChange={e => {
                          const pid = e.target.value;
                          const prod = catalog.find(it => it.id === pid);
                          if (prod) {
                            setClientOsForm(prev => ({
                              ...prev,
                              selectedProductId: pid,
                              serviceName: prod.serviceName || prod.name,
                            }));
                          } else {
                            setClientOsForm(prev => ({ ...prev, selectedProductId: '', serviceName: pid }));
                          }
                        }}
                        style={{ width: '100%', padding: '0.62rem 0.75rem', borderRadius: '9px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '0.86rem' }}
                      >
                        <option value="">Selecione o serviço desejado...</option>
                        {catalog.filter(it => it.includesService).map(it => (
                          <option key={it.id} value={it.id}>
                            {it.serviceName || it.name} — {it.name} (R$ {(Number(it.price || 0) + Number(it.servicePrice || 0)).toLocaleString('pt-BR', { minimumFractionDigits: 2 })})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        required
                        placeholder="Ex: Instalação, Manutenção, Revisão..."
                        value={clientOsForm.serviceName}
                        onChange={e => setClientOsForm(prev => ({ ...prev, serviceName: e.target.value }))}
                        style={{ width: '100%', padding: '0.6rem 0.8rem', borderRadius: '9px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                      />
                    )}
                  </div>

                  {/* 2. Unidade de Atendimento */}
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>
                      Unidade de atendimento {storeUnits.length > 0 ? '*' : ''}
                    </label>
                    {storeUnits.length > 0 ? (
                      <select
                        required
                        value={clientOsForm.unitName}
                        onChange={e => setClientOsForm(prev => ({ ...prev, unitName: e.target.value, scheduledTime: '' }))}
                        style={{ width: '100%', padding: '0.62rem 0.75rem', borderRadius: '9px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '0.86rem' }}
                      >
                        <option value="">Selecione a unidade da empresa...</option>
                        {storeUnits.map((u, idx) => (
                          <option key={u.id || idx} value={u.name}>
                            {u.name}{u.address ? ` — ${u.address}` : ''}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        placeholder="Unidade principal da loja"
                        value={clientOsForm.unitName}
                        onChange={e => setClientOsForm(prev => ({ ...prev, unitName: e.target.value }))}
                        style={{ width: '100%', padding: '0.6rem 0.8rem', borderRadius: '9px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                      />
                    )}
                  </div>

                  {/* 3. Data + Horários Disponíveis (horários ocupados somem automaticamente) */}
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>Data do atendimento *</label>
                    <input
                      type="date"
                      required
                      min={new Date().toISOString().slice(0, 10)}
                      value={clientOsForm.scheduledDate}
                      onChange={e => setClientOsForm(prev => ({ ...prev, scheduledDate: e.target.value, scheduledTime: '' }))}
                      style={{ width: '100%', padding: '0.6rem 0.75rem', borderRadius: '9px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: 700, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>Horário disponível *</span>
                      {bookedSlotsState.loading && <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600 }}>Verificando agenda...</span>}
                    </label>
                    {availableSlots.length === 0 ? (
                      <div style={{ padding: '0.75rem', borderRadius: '9px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '0.8rem', fontWeight: 600 }}>
                        Todos os horários desta data/unidade já foram ocupados. Selecione outro dia ou outra unidade.
                      </div>
                    ) : (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: '0.45rem', marginTop: '0.25rem' }}>
                        {availableSlots.map(slot => {
                          const picked = clientOsForm.scheduledTime === slot;
                          return (
                            <button
                              key={slot}
                              type="button"
                              onClick={() => setClientOsForm(prev => ({ ...prev, scheduledTime: slot }))}
                              style={{
                                padding: '0.52rem 0.4rem',
                                borderRadius: '9px',
                                border: picked ? '2px solid #f97316' : '1px solid #cbd5e1',
                                background: picked ? '#fff7ed' : '#ffffff',
                                color: picked ? '#c2410c' : '#334155',
                                fontWeight: picked ? 800 : 600,
                                fontSize: '0.84rem',
                                cursor: 'pointer',
                              }}
                            >
                              {slot}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* 4. Observação (opcional) */}
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>Observação (opcional)</label>
                    <textarea
                      rows={3}
                      placeholder="Se quiser, informe algum detalhe ou observação sobre o que precisa ser feito..."
                      value={clientOsForm.serviceDetails}
                      onChange={e => setClientOsForm(prev => ({ ...prev, serviceDetails: e.target.value }))}
                      style={{ width: '100%', padding: '0.6rem 0.8rem', borderRadius: '9px', border: '1px solid #cbd5e1', fontFamily: 'inherit', resize: 'vertical', boxSizing: 'border-box' }}
                    />
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', marginTop: '0.35rem' }}>
                    <button type="button" className="btn-secondary" onClick={() => setServicesModalTab('lista')}>Voltar</button>
                    <button type="submit" className="btn-primary" disabled={isSubmittingClientOs || availableSlots.length === 0}>
                      {isSubmittingClientOs ? 'Gerando senha...' : 'Confirmar Agendamento e Gerar Senha'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
        );
      })()}

      {/* ===== Modal: Suporte e Cancelamentos (Direto para a Loja) ===== */}
      {showSupportModal && (
        <div className="modal-overlay" style={{ zIndex: 1100 }} onClick={() => setShowSupportModal(false)}>
          <div className="modal-content glass-panel" style={{ maxWidth: '580px', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', gap: '0.75rem' }}>
              <div>
                <h2 style={{ fontSize: '1.25rem', color: '#111827', margin: 0, fontWeight: 800 }}>
                  Central de Suporte — {activeStoreCompany?.name || 'Atendimento da Loja'}
                </h2>
                <p style={{ margin: '0.2rem 0 0', fontSize: '0.82rem', color: '#64748b' }}>
                  Dúvidas, cancelamentos, reembolsos e erros vão direto para a equipe desta loja.
                </p>
              </div>
              <button onClick={() => setShowSupportModal(false)} style={{ background: 'none', border: 'none', fontSize: '1.5rem', cursor: 'pointer', color: 'var(--text-secondary)' }}>×</button>
            </div>

            {/* Abas do modal */}
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', borderBottom: '1px solid #e2e8f0', paddingBottom: '0.65rem' }}>
              <button
                type="button"
                onClick={() => setSupportModalTab('abrir')}
                style={{
                  flex: 1, padding: '0.55rem 0.9rem', borderRadius: '9px', border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: '0.84rem',
                  background: supportModalTab === 'abrir' ? 'var(--primary-color)' : '#f1f5f9',
                  color: supportModalTab === 'abrir' ? '#ffffff' : '#475569'
                }}
              >
                Abrir Chamado
              </button>
              <button
                type="button"
                onClick={() => setSupportModalTab('meus')}
                style={{
                  flex: 1, padding: '0.55rem 0.9rem', borderRadius: '9px', border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: '0.84rem',
                  background: supportModalTab === 'meus' ? 'var(--primary-color)' : '#f1f5f9',
                  color: supportModalTab === 'meus' ? '#ffffff' : '#475569'
                }}
              >
                Meus Chamados ({mySupportTickets.length})
              </button>
            </div>

            {supportModalTab === 'abrir' ? (
              <>
                <form onSubmit={async (e) => {
                  e.preventDefault();
                  if (!supportMessage.trim()) return;
                  if (!customerInfo) {
                    alert('Faça login na sua conta para abrir um chamado.');
                    return;
                  }

                  setIsSupportSending(true);
                  try {
                    const protocol = `CH-${Math.floor(100000 + Math.random() * 900000)}`;
                    const nowIso = new Date().toISOString();
                    const linkedDeal = supportOrderId ? deals.find(d => d.id === supportOrderId) : null;
                    const storeCnpj = activeStoreCompany?.cnpj || customerInfo?.cnpj || '';
                    const storeName = activeStoreCompany?.name || 'Loja';

                    const ticketPayload = {
                      protocol,
                      companyCnpj: storeCnpj,
                      companyName: storeName,
                      category: supportCategory,
                      dealId: linkedDeal?.id || '',
                      dealValue: linkedDeal ? Number(linkedDeal.value || 0) : 0,
                      dealSummary: linkedDeal?.products ? linkedDeal.products.map(p => `${p.quantity}x ${p.name}`).join(', ') : '',
                      dealMpPaymentId: linkedDeal?.mpPaymentId || '',
                      customerUid: auth.currentUser?.uid || customerInfo?.uid || '',
                      customerName: customerInfo?.name || 'Cliente',
                      customerEmail: String(auth.currentUser?.email || customerInfo?.email || '').trim().toLowerCase(),
                      customerPhone: customerInfo?.phone || '',
                      message: supportMessage.trim(),
                      attachment: supportAttachment || '',
                      status: 'Aberto',
                      priority: supportCategory === 'Cancelamento / Reembolso' || supportCategory === 'Relatar Falha ou Erro' ? 'Alta' : 'Normal',
                      replies: [],
                      createdAt: nowIso,
                      updatedAt: nowIso,
                    };

                    const docRef = await addDoc(collection(db, 'support_tickets'), ticketPayload);
                    setMySupportTickets((prev) => [{ id: docRef.id, ...ticketPayload, _fromServer: true }, ...prev.filter((t) => t.id !== docRef.id)]);

                    // Em solicitação de cancelamento vinculada a um pedido, NÃO cancela nem estorna automaticamente:
                    // registra no Chat do Pedido para a loja conversar, verificar e responder antes de qualquer aprovação!
                    if (supportCategory === 'Cancelamento / Reembolso' && linkedDeal) {
                      try {
                        const prevMsgs = Array.isArray(linkedDeal.messages) ? linkedDeal.messages : [];
                        await updateDoc(doc(db, 'deals', linkedDeal.id), {
                          cancelRequestStatus: 'Pendente de Análise',
                          cancelRequestedAt: nowIso,
                          cancelRequestProtocol: protocol,
                          chatViewedByAdmin: false,
                          messages: [
                            ...prevMsgs,
                            {
                              role: 'client',
                              sender: customerInfo?.name || 'Cliente',
                              text: `[Solicitação de Cancelamento ${protocol}] ${supportMessage.trim()}`,
                              date: nowIso,
                            },
                          ],
                        });
                      } catch (chatErr) {
                        console.warn('Aviso ao registrar pedido de cancelamento no chat:', chatErr?.message || chatErr);
                      }
                    }

                    // Se for relato de falha/erro, registra automaticamente no Monitor de Falhas da loja
                    if (supportCategory === 'Relatar Falha ou Erro') {
                      reportStoreIncident({
                        module: 'Relato de Cliente',
                        severity: 'Alta',
                        title: `Erro relatado por ${customerInfo?.name || 'Cliente'} (${protocol})`,
                        details: supportMessage.trim(),
                        dealId: linkedDeal?.id || '',
                        ticketId: docRef.id,
                      });
                    }

                    // Notificação imediata no painel / APK da loja
                    try {
                      await addDoc(collection(db, 'admin_notifications'), {
                        type: supportCategory === 'Cancelamento / Reembolso' ? 'cancellation' : 'support',
                        title: `${supportCategory === 'Cancelamento / Reembolso' ? 'Solicitação de Cancelamento (Em Análise)' : 'Novo Chamado'} ${protocol}`,
                        body: `${customerInfo?.name || 'Cliente'}: ${supportMessage.trim().slice(0, 120)}`,
                        companyCnpj: storeCnpj,
                        dealId: linkedDeal?.id || '',
                        ticketId: docRef.id,
                        createdAt: nowIso,
                      });
                    } catch {}

                    // Envia e-mail para a loja somente se o cliente optar por mandar cópia por e-mail
                    if (sendSupportCopyByEmail) {
                      try {
                        await fetch('/api/store/support-notify', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            ticketId: docRef.id,
                            protocol,
                            companyCnpj: storeCnpj,
                            category: supportCategory,
                            dealId: linkedDeal?.id || '',
                            customerName: ticketPayload.customerName,
                            customerEmail: ticketPayload.customerEmail,
                            customerPhone: ticketPayload.customerPhone,
                            message: ticketPayload.message,
                            hasAttachment: Boolean(supportAttachment),
                          }),
                        });
                      } catch (notifyErr) {
                        console.warn('Aviso notificação de suporte:', notifyErr?.message || notifyErr);
                      }
                    }

                    const wasCancelWithDeal = supportCategory === 'Cancelamento / Reembolso' && linkedDeal;
                    setSupportAttachment(null);
                    setSupportMessage('');
                    setSupportOrderId('');
                    if (wasCancelWithDeal) {
                      setShowSupportModal(false);
                      alert(`Solicitação ${protocol} enviada para análise de ${storeName}!\n\nA mensagem também foi aberta no Chat do Pedido para você conversar com a equipe. A loja verificará o pedido e dará uma resposta antes de aprovar qualquer cancelamento ou reembolso.`);
                      setInternalChat({ dealId: linkedDeal.id, msg: '' });
                    } else {
                      alert(`Chamado ${protocol} registrado com sucesso e encaminhado diretamente para ${storeName}!`);
                      setSupportModalTab('meus');
                    }
                  } catch (err) {
                    console.error('Erro ao registrar chamado:', err);
                    reportStoreIncident({
                      module: 'Suporte',
                      severity: 'Alta',
                      title: 'Erro ao registrar chamado de suporte do cliente',
                      details: err?.message || String(err),
                    });
                    alert(`Erro ao registrar chamado: ${err?.message || 'tente novamente em instantes.'}`);
                  }
                  setIsSupportSending(false);
                }}>
                  <div className="form-group" style={{ marginBottom: '1rem' }}>
                    <label style={{ display: 'block', marginBottom: '0.4rem', fontWeight: 700, fontSize: '0.86rem' }}>Qual é o assunto?</label>
                    <select
                      value={supportCategory}
                      onChange={(e) => setSupportCategory(e.target.value)}
                      style={{ width: '100%', padding: '0.68rem 0.85rem', borderRadius: '9px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '0.9rem' }}
                    >
                      <option value="Dúvida sobre Produto ou Entrega">Dúvida sobre Produto ou Entrega</option>
                      <option value="Cancelamento / Reembolso">Solicitar Cancelamento / Reembolso</option>
                      <option value="Relatar Falha ou Erro">Relatar Falha ou Erro no Sistema</option>
                      <option value="Outro">Outro Assunto</option>
                    </select>
                  </div>

                  {deals.filter(isCustomerDeal).length > 0 && (
                    <div className="form-group" style={{ marginBottom: '1rem' }}>
                      <label style={{ display: 'block', marginBottom: '0.4rem', fontWeight: 700, fontSize: '0.86rem' }}>
                        Pedido relacionado {supportCategory === 'Cancelamento / Reembolso' ? '(selecione o pedido)' : '(opcional)'}
                      </label>
                      <select
                        value={supportOrderId}
                        required={supportCategory === 'Cancelamento / Reembolso'}
                        onChange={(e) => setSupportOrderId(e.target.value)}
                        style={{ width: '100%', padding: '0.68rem 0.85rem', borderRadius: '9px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '0.88rem' }}
                      >
                        <option value="">— Nenhum pedido específico —</option>
                        {deals.filter(isCustomerDeal).sort((a, b) => new Date(b.date) - new Date(a.date)).map((d) => (
                          <option key={d.id} value={d.id}>
                            Pedido #{d.id.slice(-6)} · R$ {Number(d.value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} ({d.status === 'Perdido' ? 'Cancelado' : (d.shippingStatus || 'Em andamento')})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {supportCategory === 'Cancelamento / Reembolso' && (
                    <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '0.75rem 0.9rem', marginBottom: '1rem', fontSize: '0.8rem', color: '#92400e', lineHeight: 1.45 }}>
                      <strong>Atenção:</strong> o cancelamento e o reembolso <strong>não são automáticos</strong>. Ao enviar, sua solicitação abrirá conversa no <strong>Chat do Pedido</strong> para a equipe da <strong>{activeStoreCompany?.name || 'loja'}</strong> analisar, conversar com você e confirmar a aprovação.
                    </div>
                  )}

                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem', fontSize: '0.82rem', color: '#334155', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={sendSupportCopyByEmail}
                      onChange={(e) => setSendSupportCopyByEmail(e.target.checked)}
                      style={{ width: '16px', height: '16px' }}
                    />
                    <span>Enviar também uma cópia por e-mail para a loja</span>
                  </label>

                  <div className="form-group" style={{ marginBottom: '1.1rem' }}>
                    <label style={{ display: 'block', marginBottom: '0.4rem', fontWeight: 700, fontSize: '0.86rem' }}>Descreva sua solicitação</label>
                    <textarea
                      required
                      placeholder={supportCategory === 'Cancelamento / Reembolso' ? 'Informe o motivo do cancelamento...' : 'Descreva aqui sua dúvida, problema ou erro encontrado...'}
                      value={supportMessage}
                      onChange={(e) => setSupportMessage(e.target.value)}
                      style={{ width: '100%', minHeight: '110px', padding: '0.75rem', borderRadius: '9px', border: '1px solid #cbd5e1', resize: 'vertical', fontSize: '0.9rem' }}
                    />
                    <div style={{ marginTop: '0.5rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                      <label style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', fontSize: '0.84rem', color: supportAttachment ? 'var(--primary-color)' : 'var(--text-secondary)', fontWeight: 600 }}>
                        <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => {
                          const file = e.target.files[0];
                          if (file) {
                            if (file.size > 1.5 * 1024 * 1024) return alert('O arquivo deve ter no máximo 1,5MB');
                            const reader = new FileReader();
                            reader.onloadend = () => setSupportAttachment(reader.result);
                            reader.readAsDataURL(file);
                          }
                        }} />
                        <span style={{ fontSize: '1.05rem', marginRight: '0.4rem' }}>📎</span>
                        {supportAttachment ? 'Imagem anexada (clique para trocar)' : 'Anexar foto ou comprovante (opcional)'}
                      </label>
                      {supportAttachment && (
                        <button type="button" onClick={() => setSupportAttachment(null)} style={{ background: 'none', border: 'none', color: '#dc2626', fontSize: '0.78rem', cursor: 'pointer', fontWeight: 600 }}>
                          Remover anexo
                        </button>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
                    <button type="button" className="btn-secondary" onClick={() => setShowSupportModal(false)}>
                      Fechar
                    </button>
                    <button type="submit" className="btn-primary" disabled={isSupportSending}>
                      {isSupportSending ? 'Enviando...' : 'Enviar para a Loja'}
                    </button>
                  </div>
                </form>
              </>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                {mySupportTickets.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '2rem 1rem', color: '#64748b', background: '#f8fafc', borderRadius: '12px', border: '1px dashed #cbd5e1' }}>
                    Você ainda não abriu nenhum chamado nesta loja.
                  </div>
                ) : (
                  mySupportTickets.map((tk) => {
                    const stColor = tk.status === 'Resolvido' ? '#166534' : tk.status === 'Em Análise' ? '#92400e' : '#1d4ed8';
                    const stBg = tk.status === 'Resolvido' ? '#dcfce7' : tk.status === 'Em Análise' ? '#fef3c7' : '#dbeafe';
                    const replies = Array.isArray(tk.replies) ? tk.replies : [];
                    return (
                      <div key={tk.id} style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '0.95rem', background: '#ffffff' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.45rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: '0.9rem', color: '#0f172a' }}>{tk.protocol || `#${tk.id.slice(-6)}`}</strong>
                            <span style={{ fontSize: '0.74rem', padding: '2px 8px', borderRadius: '999px', background: '#f1f5f9', color: '#334155', fontWeight: 600 }}>
                              {tk.category}
                            </span>
                            {tk.dealId && (
                              <span style={{ fontSize: '0.74rem', color: '#ea580c', fontWeight: 700 }}>Pedido #{String(tk.dealId).slice(-6)}</span>
                            )}
                          </div>
                          <span style={{ fontSize: '0.74rem', fontWeight: 700, padding: '3px 9px', borderRadius: '999px', background: stBg, color: stColor }}>
                            {tk.status || 'Aberto'}
                          </span>
                        </div>
                        <div style={{ fontSize: '0.84rem', color: '#334155', lineHeight: 1.5, background: '#f8fafc', padding: '0.65rem 0.8rem', borderRadius: '8px', marginBottom: '0.6rem' }}>
                          {tk.message}
                        </div>
                        {replies.length > 0 && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', marginBottom: '0.65rem' }}>
                            {replies.map((rp, i) => (
                              <div key={i} style={{
                                padding: '0.6rem 0.75rem', borderRadius: '8px', fontSize: '0.82rem', lineHeight: 1.45,
                                background: rp.sender === 'loja' ? '#fff7ed' : '#f1f5f9',
                                borderLeft: rp.sender === 'loja' ? '3px solid #f97316' : '3px solid #64748b'
                              }}>
                                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: rp.sender === 'loja' ? '#c2410c' : '#475569', marginBottom: '0.2rem' }}>
                                  {rp.sender === 'loja' ? (rp.authorName || activeStoreCompany?.name || 'Equipe da Loja') : 'Você'} · {rp.createdAt ? new Date(rp.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : ''}
                                </div>
                                <div>{rp.message}</div>
                              </div>
                            ))}
                          </div>
                        )}
                        {tk.status !== 'Resolvido' && (
                          <div style={{ display: 'flex', gap: '0.45rem', marginTop: '0.35rem' }}>
                            <input
                              type="text"
                              placeholder="Adicionar resposta ou complemento..."
                              value={ticketReplyDrafts[tk.id] || ''}
                              onChange={(e) => setTicketReplyDrafts(prev => ({ ...prev, [tk.id]: e.target.value }))}
                              style={{ flex: 1, padding: '0.5rem 0.7rem', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}
                            />
                            <button
                              type="button"
                              disabled={isReplyingTicket === tk.id || !(ticketReplyDrafts[tk.id] || '').trim()}
                              onClick={async () => {
                                const msgText = (ticketReplyDrafts[tk.id] || '').trim();
                                if (!msgText) return;
                                setIsReplyingTicket(tk.id);
                                try {
                                  const nowIso = new Date().toISOString();
                                  const fbUser = auth.currentUser;
                                  let savedViaServer = false;
                                  if (fbUser) {
                                    try {
                                      const idToken = await fbUser.getIdToken();
                                      const resp = await fetch(`/api/store/my-tickets/${encodeURIComponent(tk.id)}/reply`, {
                                        method: 'POST',
                                        headers: {
                                          'Content-Type': 'application/json',
                                          Authorization: `Bearer ${idToken}`,
                                        },
                                        body: JSON.stringify({
                                          message: msgText,
                                          authorName: customerInfo?.name || 'Cliente',
                                        }),
                                      });
                                      const respJson = await resp.json().catch(() => ({}));
                                      if (resp.ok && respJson?.ok && respJson?.ticket) {
                                        savedViaServer = true;
                                        setMySupportTickets((prev) => prev.map((item) => item.id === tk.id ? { ...respJson.ticket, _fromServer: true } : item));
                                      }
                                    } catch {}
                                  }
                                  if (!savedViaServer) {
                                    await updateDoc(doc(db, 'support_tickets', tk.id), {
                                      replies: [...replies, { sender: 'cliente', authorName: customerInfo?.name || 'Cliente', message: msgText, createdAt: nowIso }],
                                      updatedAt: nowIso,
                                    });
                                  }
                                  setTicketReplyDrafts(prev => ({ ...prev, [tk.id]: '' }));
                                } catch (rErr) {
                                  alert('Não foi possível enviar sua resposta: ' + (rErr?.message || 'tente novamente.'));
                                }
                                setIsReplyingTicket('');
                              }}
                              style={{ padding: '0.5rem 0.85rem', borderRadius: '8px', border: 'none', background: 'var(--primary-color)', color: '#fff', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
                            >
                              {isReplyingTicket === tk.id ? '...' : 'Enviar'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Footer (oculto no APK para manter visual limpo de aplicativo) */}
      {!insideApp && (
        <footer style={{
          marginTop: 'auto',
          textAlign: 'center',
          padding: '2rem 1rem',
          fontSize: '0.85rem',
          color: 'var(--text-secondary)',
          borderTop: '1px solid var(--glass-border)'
        }}>
          © 2026 {storeBrandName} · Loja Online Oficial
        </footer>
      )}

      {/* Barra Inferior Fixa da Loja: EXCLUSIVA do aplicativo Android (APK) */}
      {insideApp && (
        <nav className="loja-bottom-nav" aria-label="Navegação do aplicativo da loja">
          <button
            type="button"
            className={`loja-bottom-nav-item ${activeTab !== 'ofertas' && activeTab !== 'conta' && !showMeusPedidosModal && !showMyProfile && !isCartOpen ? 'active' : ''}`}
            onClick={() => {
              setShowMeusPedidosModal(false);
              setShowMyProfile(false);
              setShowViewedHistoryModal(false);
              setIsCartOpen(false);
              setActiveTab('produtos');
              setSelectedCategory('');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <Home size={20} />
            <span>Início</span>
          </button>

          <button
            type="button"
            className={`loja-bottom-nav-item ${activeTab === 'ofertas' && !showMeusPedidosModal && !showMyProfile && !isCartOpen ? 'active' : ''}`}
            onClick={() => {
              setShowMeusPedidosModal(false);
              setShowMyProfile(false);
              setShowViewedHistoryModal(false);
              setIsCartOpen(false);
              setActiveTab('ofertas');
              setSelectedCategory('');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <Tag size={20} />
            <span>Ofertas</span>
          </button>

          <button
            type="button"
            className={`loja-bottom-nav-item ${isCartOpen ? 'active' : ''}`}
            onClick={() => setIsCartOpen(true)}
            style={{ position: 'relative' }}
          >
            <ShoppingCart size={20} />
            <span>Carrinho</span>
            {cart.length > 0 && (
              <span className="loja-bottom-badge-num">{cart.reduce((a, c) => a + c.cartQuantity, 0)}</span>
            )}
          </button>

          <button
            type="button"
            className={`loja-bottom-nav-item ${showMyProfile || showMeusPedidosModal ? 'active' : ''}`}
            onClick={() => {
              setIsCartOpen(false);
              setShowViewedHistoryModal(false);
              setShowMyProfile(true);
            }}
            style={{ position: 'relative' }}
          >
            <Package size={20} />
            <span>Compras</span>
            {unreadDealsCount > 0 && <span className="loja-bottom-nav-dot" />}
          </button>

          <button
            type="button"
            className={`loja-bottom-nav-item ${activeTab === 'conta' && !showMyProfile && !showMeusPedidosModal && !isCartOpen ? 'active' : ''}`}
            onClick={() => {
              setShowMeusPedidosModal(false);
              setShowMyProfile(false);
              setShowViewedHistoryModal(false);
              setIsCartOpen(false);
              setActiveTab('conta');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <User size={20} />
            <span>Conta</span>
          </button>
        </nav>
      )}

      {/* Modal de Status / Confirmação InfinitePay */}
      {infinitePayStatusModal && (
        <div
          className="modal-overlay"
          style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.62)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1450, padding: '1rem' }}
        >
          <div
            className="modal-content glass-panel"
            style={{ width: '100%', maxWidth: '420px', background: '#ffffff', borderRadius: '18px', padding: '1.5rem', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '1rem' }}
          >
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              {infinitePayStatusModal.state === 'paid' ? (
                <div style={{ width: '56px', height: '56px', borderRadius: '50%', background: '#dcfce7', color: '#16a34a', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <CheckCircle2 size={32} />
                </div>
              ) : (
                <div style={{ width: '56px', height: '56px', borderRadius: '50%', background: '#fff7ed', color: '#FF921C', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <CreditCard size={28} />
                </div>
              )}
            </div>

            <div>
              <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
                {infinitePayStatusModal.state === 'paid'
                  ? 'Pagamento Aprovado!'
                  : infinitePayStatusModal.state === 'checking'
                    ? 'Verificando Pagamento...'
                    : 'Finalizar Pagamento'}
              </h2>
              <p style={{ margin: '0.45rem 0 0', fontSize: '0.86rem', color: '#475569', lineHeight: 1.5 }}>
                {infinitePayStatusModal.message}
              </p>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
              {infinitePayStatusModal.state === 'paid' && infinitePayStatusModal.receiptUrl && (
                <a
                  href={infinitePayStatusModal.receiptUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary"
                  style={{ width: '100%', justifyContent: 'center', textDecoration: 'none', padding: '0.75rem', borderRadius: '11px', fontWeight: 700 }}
                >
                  Ver Comprovante
                </a>
              )}

              {infinitePayStatusModal.state === 'paid' && (
                <button
                  type="button"
                  className="btn-primary"
                  style={{ width: '100%', justifyContent: 'center', padding: '0.8rem', borderRadius: '11px', fontWeight: 700 }}
                  onClick={() => {
                    setInfinitePayStatusModal(null);
                    setShowMyProfile(true);
                  }}
                >
                  Acompanhar Meu Pedido
                </button>
              )}

              {infinitePayStatusModal.state === 'pending' && infinitePayStatusModal.checkoutUrl && (
                <a
                  href={infinitePayStatusModal.checkoutUrl}
                  className="btn-primary"
                  style={{ width: '100%', justifyContent: 'center', textDecoration: 'none', padding: '0.8rem', borderRadius: '11px', fontWeight: 700 }}
                >
                  Ir para Pagamento
                </a>
              )}

              {(infinitePayStatusModal.state === 'pending' || infinitePayStatusModal.state === 'error') && infinitePayStatusModal.orderNsu && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ width: '100%', justifyContent: 'center', padding: '0.75rem', borderRadius: '11px', fontWeight: 700 }}
                  onClick={() => verifyInfinitePayOrder({
                    orderNsu: infinitePayStatusModal.orderNsu,
                    slug: infinitePayStatusModal.slug || ''
                  })}
                >
                  Já paguei — Verificar agora
                </button>
              )}

              {infinitePayStatusModal.state !== 'checking' && (
                <button
                  type="button"
                  onClick={() => setInfinitePayStatusModal(null)}
                  style={{ background: 'transparent', border: 'none', color: '#64748b', fontSize: '0.84rem', fontWeight: 600, cursor: 'pointer', padding: '0.4rem' }}
                >
                  Fechar
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Toast flutuante instantâneo quando o vendedor responde */}
      {liveReplyToast && !internalChat && (
        <div
          style={{
            position: 'fixed',
            top: '14px',
            left: '50%',
            transform: 'translateX(-50%)',
            width: 'calc(100% - 24px)',
            maxWidth: '460px',
            background: '#0f172a',
            color: '#ffffff',
            borderRadius: '14px',
            padding: '0.85rem 1rem',
            boxShadow: '0 14px 36px rgba(15, 23, 42, 0.35)',
            zIndex: 1490,
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem'
          }}
        >
          <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: 'rgba(255,146,28,0.2)', color: '#FF921C', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <MessageCircle size={19} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#FF921C' }}>
              Resposta de {liveReplyToast.sender}
            </div>
            <div style={{ fontSize: '0.82rem', color: '#e2e8f0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {liveReplyToast.text}
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleOpenDealChatFromNotif(liveReplyToast.dealId)}
            style={{ background: '#FF921C', color: '#ffffff', border: 'none', borderRadius: '9px', padding: '0.45rem 0.75rem', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer', flexShrink: 0 }}
          >
            Ver Chat
          </button>
        </div>
      )}

      {/* Central de Notificações em Tela Cheia (App e Site) — 100% responsiva e com swipe para dispensar */}
      {showNotificationsModal && (() => {
        const totalVisibleNotifs = visibleSellerReplies.length + (visibleHasNfeNotification ? 1 : 0) + visibleStoreNotifications.length;
        return (
          <div
            style={{ position: 'fixed', inset: 0, width: '100%', maxWidth: '100vw', height: '100dvh', background: '#f8fafc', zIndex: 1380, display: 'flex', flexDirection: 'column', padding: 0, margin: 0, overflow: 'hidden', boxSizing: 'border-box' }}
          >
            {/* Cabeçalho fixo compacto que cabe em qualquer celular */}
            <div style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0', padding: '0.75rem 0.85rem', flexShrink: 0, width: '100%', boxSizing: 'border-box' }}>
              <div style={{ maxWidth: '820px', width: '100%', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', minWidth: 0, flex: 1 }}>
                  <button
                    type="button"
                    onClick={() => setShowNotificationsModal(false)}
                    aria-label="Voltar"
                    style={{ width: '36px', height: '36px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f8fafc', color: '#0f172a', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, cursor: 'pointer', flexShrink: 0 }}
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Notificações</h2>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0 }}>
                  {totalVisibleNotifs > 0 && (
                    <button
                      type="button"
                      onClick={handleClearAllNotifications}
                      style={{ border: '1px solid #e2e8f0', borderRadius: '999px', padding: '0.35rem 0.65rem', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer', background: '#f8fafc', color: '#475569', flexShrink: 0 }}
                    >
                      Limpar
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleToggleNotifications(!notificationsEnabled)}
                    style={{
                      border: 'none',
                      borderRadius: '999px',
                      padding: '0.36rem 0.72rem',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: notificationsEnabled ? '#dcfce7' : '#FF921C',
                      color: notificationsEnabled ? '#166534' : '#ffffff',
                      flexShrink: 0
                    }}
                  >
                    {notificationsEnabled ? 'Ativas' : 'Ativar'}
                  </button>
                </div>
              </div>

              {/* Abas compactas de filtro */}
              <div style={{ maxWidth: '820px', width: '100%', margin: '0.7rem auto 0', display: 'flex', gap: '0.4rem', overflowX: 'auto', paddingBottom: '2px', WebkitOverflowScrolling: 'touch' }}>
                {[
                  { id: 'todas', label: 'Todas' },
                  { id: 'mensagens', label: 'Mensagens', count: unreadSellerReplyDeals.length },
                  { id: 'pedidos', label: 'Pedidos', count: visibleHasNfeNotification ? 1 : 0 },
                  { id: 'promocoes', label: 'Promoções', count: unreadStoreNotifsCount },
                ].map((t) => {
                  const active = notifFilterTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setNotifFilterTab(t.id)}
                      style={{
                        flexShrink: 0,
                        padding: '0.38rem 0.78rem',
                        borderRadius: '999px',
                        border: active ? 'none' : '1px solid #e2e8f0',
                        background: active ? '#FF921C' : '#ffffff',
                        color: active ? '#ffffff' : '#475569',
                        fontSize: '0.76rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.3rem'
                      }}
                    >
                      <span>{t.label}</span>
                      {t.count > 0 && (
                        <span style={{ background: active ? 'rgba(255,255,255,0.28)' : '#ef4444', color: '#ffffff', fontSize: '0.66rem', padding: '1px 5px', borderRadius: '999px' }}>
                          {t.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Conteúdo rolável centralizado */}
            <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch', padding: '0.85rem 0.85rem 2rem', width: '100%', boxSizing: 'border-box' }}>
              <div style={{ maxWidth: '820px', width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '0.75rem', boxSizing: 'border-box' }}>
                {/* Card compacto de status no celular */}
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '0.8rem 0.9rem', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.6rem', boxSizing: 'border-box' }}>
                  <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.84rem', color: '#0f172a' }}>
                      {notificationsEnabled ? 'Alertas no celular ativos' : 'Receba alertas fora do app'}
                    </div>
                    <div style={{ fontSize: '0.73rem', color: '#64748b', marginTop: '2px', lineHeight: 1.35 }}>
                      {notificationsEnabled
                        ? 'Avisos de respostas do vendedor, cupons e ofertas chegam na barra do celular.'
                        : 'Ative para receber respostas do vendedor e promoções na barra de notificações.'}
                    </div>
                  </div>
                  {notificationsEnabled ? (
                    <button
                      type="button"
                      onClick={() => {
                        const testId = `test-${Date.now()}`;
                        if (window.GesteAndroid?.showNotification) {
                          window.GesteAndroid.showNotification(testId, 'GESTE Loja · Teste OK!', 'Suas notificações de mensagens, novidades e ofertas estão funcionando!', 'test');
                        } else if ('Notification' in window && Notification.permission === 'granted') {
                          new Notification('GESTE Loja · Teste OK!', { body: 'Suas notificações estão funcionando!', icon: logo });
                        }
                      }}
                      style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '9px', padding: '0.38rem 0.7rem', fontSize: '0.73rem', fontWeight: 700, color: '#334155', cursor: 'pointer', flexShrink: 0 }}
                    >
                      Testar no celular
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleToggleNotifications(true)}
                      style={{ background: '#FF921C', border: 'none', borderRadius: '9px', padding: '0.4rem 0.78rem', fontSize: '0.74rem', fontWeight: 700, color: '#ffffff', cursor: 'pointer', flexShrink: 0 }}
                    >
                      Ativar agora
                    </button>
                  )}
                </div>

                {totalVisibleNotifs > 0 && (
                  <div style={{ fontSize: '0.71rem', color: '#94a3b8', textAlign: 'center' }}>
                    Deslize um card para o lado ou toque em × para limpar
                  </div>
                )}

                {/* SEÇÃO 1: MENSAGENS DO VENDEDOR */}
                {(notifFilterTab === 'todas' || notifFilterTab === 'mensagens') && (
                  <>
                    {visibleSellerReplies.length > 0 && (
                      <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#64748b', marginTop: '0.15rem' }}>
                        Mensagens do Atendimento ({visibleSellerReplies.length})
                      </div>
                    )}
                    {visibleSellerReplies.map((deal) => {
                      const lastAdminMsg = [...(deal.messages || [])].reverse().find(m => m.role === 'admin');
                      const isUnread = unreadSellerReplyDeals.some(u => u.id === deal.id);
                      const dismissKey = `reply-${deal.id}-${lastAdminMsg?.date || '0'}`;
                      const formattedDate = lastAdminMsg?.date
                        ? new Date(lastAdminMsg.date).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
                        : '';
                      const handleDismissReply = () => {
                        dismissNotification(dismissKey);
                        if (!deal.clientRead) {
                          updateDoc(doc(db, 'deals', deal.id), { clientRead: true }).catch(() => {});
                        }
                      };
                      return (
                        <SwipeDismissCard key={dismissKey} onDismiss={handleDismissReply}>
                          <div
                            style={{
                              background: isUnread ? '#fffaf5' : '#ffffff',
                              border: isUnread ? '1.5px solid rgba(255, 146, 28, 0.5)' : '1px solid #e2e8f0',
                              borderRadius: '14px',
                              padding: '0.85rem 0.9rem',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '0.45rem',
                              boxSizing: 'border-box'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', background: isUnread ? '#FF921C' : '#eff6ff', color: isUnread ? '#ffffff' : '#1d4ed8', padding: '0.18rem 0.55rem', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 700 }}>
                                <MessageCircle size={12} /> {isUnread ? 'Nova Resposta' : 'Atendimento'}
                              </span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
                                <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>{formattedDate}</span>
                                <button
                                  type="button"
                                  onClick={handleDismissReply}
                                  aria-label="Remover notificação"
                                  style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '2px', display: 'flex', alignItems: 'center' }}
                                >
                                  <X size={15} />
                                </button>
                              </div>
                            </div>
                            <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#0f172a', wordBreak: 'break-word' }}>
                              {lastAdminMsg?.sender || deal.salesperson || 'Vendedor'} · Pedido #{deal.id.slice(-6)}
                            </div>
                            <div style={{ fontSize: '0.82rem', color: '#334155', background: '#f8fafc', border: '1px solid #f1f5f9', borderRadius: '10px', padding: '0.55rem 0.7rem', lineHeight: 1.4, wordBreak: 'break-word' }}>
                              "{lastAdminMsg?.text}"
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                className="btn-primary"
                                style={{ padding: '0.42rem 0.85rem', fontSize: '0.78rem', borderRadius: '9px' }}
                                onClick={() => handleOpenDealChatFromNotif(deal.id)}
                              >
                                Abrir Conversa
                              </button>
                            </div>
                          </div>
                        </SwipeDismissCard>
                      );
                    })}
                    {notifFilterTab === 'mensagens' && visibleSellerReplies.length === 0 && (
                      <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '1.8rem 1rem', textAlign: 'center', color: '#64748b' }}>
                        <MessageCircle size={26} style={{ color: '#cbd5e1', marginBottom: '0.4rem' }} />
                        <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#334155' }}>Nenhuma resposta pendente</div>
                        <div style={{ fontSize: '0.76rem', marginTop: '0.2rem' }}>Quando um vendedor responder seu atendimento, aparecerá aqui e no seu celular.</div>
                      </div>
                    )}
                  </>
                )}

                {/* SEÇÃO 2: PEDIDOS & NF-e */}
                {(notifFilterTab === 'todas' || notifFilterTab === 'pedidos') && visibleHasNfeNotification && (
                  <>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#64748b', marginTop: '0.15rem' }}>
                      Pedidos e Notas Fiscais
                    </div>
                    <SwipeDismissCard onDismiss={() => dismissNotification('nfe-alert')}>
                      <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '14px', padding: '0.85rem 0.9rem', display: 'flex', flexDirection: 'column', gap: '0.6rem', boxSizing: 'border-box' }}>
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.5rem' }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem', minWidth: 0, flex: 1 }}>
                            <FileText size={18} color="#059669" style={{ flexShrink: 0, marginTop: '2px' }} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 700, fontSize: '0.86rem', color: '#065f46' }}>Nota Fiscal disponível</div>
                              <div style={{ fontSize: '0.76rem', color: '#047857', lineHeight: 1.35 }}>Você tem uma NF-e emitida pronta para consulta nas suas compras.</div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => dismissNotification('nfe-alert')}
                            aria-label="Remover notificação"
                            style={{ background: 'transparent', border: 'none', color: '#059669', cursor: 'pointer', padding: '2px', flexShrink: 0 }}
                          >
                            <X size={15} />
                          </button>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            onClick={() => { setShowNotificationsModal(false); setShowMyProfile(true); }}
                            style={{ background: '#059669', color: '#fff', border: 'none', borderRadius: '9px', padding: '0.4rem 0.8rem', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                          >
                            Ver Compras
                          </button>
                        </div>
                      </div>
                    </SwipeDismissCard>
                  </>
                )}

                {notifFilterTab === 'pedidos' && !visibleHasNfeNotification && (
                  <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '1.8rem 1rem', textAlign: 'center', color: '#64748b' }}>
                    <Package size={26} style={{ color: '#cbd5e1', marginBottom: '0.4rem' }} />
                    <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#334155' }}>Nenhum alerta de pedido pendente</div>
                  </div>
                )}

                {/* SEÇÃO 3: PROMOÇÕES, PRODUTOS NOVOS E CUPONS */}
                {(notifFilterTab === 'todas' || notifFilterTab === 'promocoes') && (
                  <>
                    {visibleStoreNotifications.length > 0 && (
                      <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#64748b', marginTop: '0.15rem' }}>
                        Novidades e Promoções ({visibleStoreNotifications.length})
                      </div>
                    )}
                    {visibleStoreNotifications.length === 0 && (notifFilterTab === 'promocoes' || (notifFilterTab === 'todas' && visibleSellerReplies.length === 0 && !visibleHasNfeNotification)) ? (
                      <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '1.8rem 1rem', textAlign: 'center', color: '#64748b' }}>
                        <Bell size={26} style={{ color: '#cbd5e1', marginBottom: '0.4rem' }} />
                        <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#334155' }}>Tudo limpo por aqui</div>
                        <div style={{ fontSize: '0.76rem', marginTop: '0.2rem' }}>
                          Novas respostas, produtos, cupons e ofertas aparecerão aqui e no seu celular.
                        </div>
                      </div>
                    ) : (
                      visibleStoreNotifications.map((notif) => {
                        const badgeCfg = notif.type === 'coupon'
                          ? { label: 'Cupom', bg: '#f0fdf4', color: '#15803d', Icon: Ticket }
                          : notif.type === 'offer'
                            ? { label: 'Oferta', bg: '#fef2f2', color: '#dc2626', Icon: Tag }
                            : { label: 'Novidade', bg: '#fff7ed', color: '#c2410c', Icon: Package };
                        const TypeIcon = badgeCfg.Icon;
                        const formattedDate = notif.createdAt
                          ? new Date(notif.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
                          : '';
                        const dismissKey = `store-${notif.id}`;

                        return (
                          <SwipeDismissCard key={dismissKey} onDismiss={() => dismissNotification(dismissKey)}>
                            <div
                              style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '0.85rem 0.9rem', display: 'flex', flexDirection: 'column', gap: '0.45rem', boxSizing: 'border-box' }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', background: badgeCfg.bg, color: badgeCfg.color, padding: '0.18rem 0.55rem', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 700 }}>
                                  <TypeIcon size={12} /> {badgeCfg.label}
                                </span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
                                  <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>{formattedDate}</span>
                                  <button
                                    type="button"
                                    onClick={() => dismissNotification(dismissKey)}
                                    aria-label="Remover notificação"
                                    style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '2px', display: 'flex', alignItems: 'center' }}
                                  >
                                    <X size={15} />
                                  </button>
                                </div>
                              </div>

                              <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#0f172a', wordBreak: 'break-word' }}>{notif.title}</div>
                              <div style={{ fontSize: '0.8rem', color: '#475569', lineHeight: 1.4, wordBreak: 'break-word' }}>{notif.body}</div>

                              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.15rem' }}>
                                {notif.type === 'coupon' ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (notif.couponCode) {
                                        try { navigator.clipboard?.writeText(notif.couponCode); } catch {}
                                      }
                                      setShowNotificationsModal(false);
                                      setActiveTab('cupons');
                                    }}
                                    style={{ background: '#fff7ed', color: '#c2410c', border: '1px solid rgba(255, 146, 28, 0.35)', borderRadius: '8px', padding: '0.35rem 0.7rem', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                                  >
                                    Ver Cupom {notif.couponCode || ''}
                                  </button>
                                ) : notif.type === 'offer' ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setShowNotificationsModal(false);
                                      const found = notif.productId ? catalog.find(p => p.id === notif.productId) : null;
                                      if (found) {
                                        handleViewProduct(found);
                                      } else {
                                        setActiveTab('ofertas');
                                      }
                                    }}
                                    style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '8px', padding: '0.35rem 0.7rem', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                                  >
                                    Ver Oferta
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setShowNotificationsModal(false);
                                      const found = notif.productId ? catalog.find(p => p.id === notif.productId) : null;
                                      if (found) {
                                        handleViewProduct(found);
                                      } else {
                                        setActiveTab('produtos');
                                      }
                                    }}
                                    style={{ background: '#fff7ed', color: '#c2410c', border: '1px solid rgba(255, 146, 28, 0.35)', borderRadius: '8px', padding: '0.35rem 0.7rem', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                                  >
                                    Conferir
                                  </button>
                                )}
                              </div>
                            </div>
                          </SwipeDismissCard>
                        );
                      })
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

    </div>
  );
}

export default App;
