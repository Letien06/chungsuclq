import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { TICKET_PACKAGE_ID, MIN_TICKETS, MAX_TICKETS } from '../data/packages';
import * as api from '../services/api';
import { auth, onAuthStateChanged, signInWithGoogle, signOutUser, getCurrentUserIdToken } from '../services/firebaseAuth';
import confetti from 'canvas-confetti';
import {
  dedupeChungSucCodes,
  isValidChungSucCode,
  normalizeChungSucCode,
  normalizeChungSucCodesText,
  parseChungSucCodes,
} from '../utils/chungSucCode';

const AppContext = createContext();

function formatOrder(order) {
  const bi = Number(order.biTarget ?? order.totalBi ?? order.bi ?? 0);
  const biDone = Number(order.biDone ?? (order.status === 'completed' ? bi : 0));
  const statusText = {
    awaiting_payment: order.paymentStatus === 'pending_review' ? 'Chờ đối soát' : 'Chờ chuyển khoản',
    submitted: 'Đã chuyển các mã sang xử lý',
    queued: 'Đang chờ xử lý',
    awaiting_stock: `Chờ bổ sung lượt (${biDone}/${bi} vé)`,
    processing: `Đang cày (${biDone}/${bi} vé nhảy)`,
    awaiting_provider: `Chờ bổ sung vé (${biDone}/${bi} vé)`,
    provider_processing: `Đang bổ sung vé (${biDone}/${bi} vé)`,
    stopping: `Đang dừng (${biDone}/${bi} vé)`,
    provider_stopping: `Đang dừng (${biDone}/${bi} vé)`,
    stopped: `Đã dừng (${biDone}/${bi} vé)`,
    partial: `Hoàn thành một phần (${biDone}/${bi} vé nhảy)`,
    failed: 'Xử lý dịch vụ thất bại',
    completed: 'Hoàn thành',
  }[order.status] || 'Đang chờ xử lý';
  return {
    ...order,
    id: order.id || order.orderId,
    friendCode: order.chungSucCode || order.friendCode || '',
    packageName: order.packageName || order.packageId || 'Gói dịch vụ',
    amount: Number(order.amount ?? 0),
    bi,
    biDone,
    statusText,
    progress: bi > 0 ? Math.min(100, Math.round(100 * biDone / bi)) : 0,
    createdAtText: order.createdAt ? new Date(order.createdAt).toLocaleString('vi-VN') : '—',
  };
}

// Browser storage can contain stale/truncated data (for example after a
// deploy or an interrupted write). Never let one malformed localStorage
// value crash the whole React tree; fall back to the safe default instead.
const readStoredJson = (key, fallback = null) => {
  try {
    const value = localStorage.getItem(key);
    if (!value) return fallback;
    const parsed = JSON.parse(value);
    return parsed ?? fallback;
  } catch (error) {
    console.warn(`[Storage] Ignoring invalid ${key} value`, error);
    try { localStorage.removeItem(key); } catch { /* storage may be unavailable */ }
    return fallback;
  }
};

export const AppProvider = ({ children }) => {
  // 1. Auth State
  const [user, setUser] = useState(() => {
    const parsed = readStoredJson('cslq_user', null);
    if (!parsed || typeof parsed !== 'object') return null;
    // Remove the old demo grant from browser sessions created before the
    // zero-balance policy. Verified top-ups are not stored in this client
    // object, so the legacy 250,000 value is never authoritative.
    if (Number(parsed?.balance) === 250000 && !parsed?.balanceSource) {
      return { ...parsed, balance: 0 };
    }
    return parsed;
  });

  // 2. Order Form State
  const [selectedPackageId, setSelectedPackageId] = useState('ruong_skin_ss');
  const [quantity, setQuantity] = useState(1);
  const [ticketsPerCode, setTicketsPerCode] = useState(String(MIN_TICKETS));
  const [friendCode, setFriendCode] = useState('');
  const [isBulk, setIsBulk] = useState(false);
  const [bulkCodesText, setBulkCodesText] = useState('');
  const [note, setNote] = useState('');

  // 3. Order History State
  const [orderHistory, setOrderHistory] = useState([]);
  const [checkoutOrder, setCheckoutOrder] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 4. Modal States
  const [activeModal, setActiveModal] = useState(null);
  const [lastCompletedOrder, setLastCompletedOrder] = useState(null);

  // 5. Toast Notifications
  const [toasts, setToasts] = useState([]);

  // 6. Live Ticker state
  const [tickerItems, setTickerItems] = useState([]);

  // 7. Polling refs for active orders
  const pollingRef = useRef(new Map());
  const submittingOrderRef = useRef(false);
  const submissionAttemptRef = useRef(null);
  const balanceRevision = useRef(0);
  const userId = user?.uid;
  const viewingHistory = activeModal === 'history';

  // Keep React user state aligned with Firebase Auth session changes.
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (!firebaseUser) {
        setUser(null);
        setCheckoutOrder(null);
        return;
      }
      setUser((previous) => {
        if (previous?.uid === firebaseUser.uid) return previous;
        const savedProfile = readStoredJson('cslq_user_' + firebaseUser.uid, null);
        const existingBalance = savedProfile && Number(savedProfile.balance) !== 250000
          ? Number(savedProfile.balance || 0)
          : 0;
        return {
          uid: firebaseUser.uid,
          email: firebaseUser.email || '',
          username: (firebaseUser.email || '').split('@')[0],
          displayName: firebaseUser.displayName || 'Gamer LQ',
          avatar: firebaseUser.photoURL || 'https://cdn-icons-png.flaticon.com/512/3408/3408545.png',
          balance: existingBalance,
          isVip: false,
        };
      });
    });
    return () => unsubscribe();
  }, []);

  // Sync to localStorage
  useEffect(() => {
    if (user) {
      localStorage.setItem('cslq_user', JSON.stringify(user));
      if (user.uid) {
        localStorage.setItem('cslq_user_' + user.uid, JSON.stringify(user));
      }
    } else {
      localStorage.removeItem('cslq_user');
    }
  }, [user]);

  useEffect(() => {
    try { localStorage.removeItem('cslq_orders'); } catch { /* Storage may be unavailable. */ }
  }, []);

  const refreshBalance = useCallback(async () => {
    if (!userId) return;
    const revision = ++balanceRevision.current;
    const data = await api.getMyBalance();
    if (revision === balanceRevision.current && Number.isSafeInteger(data.balance) && data.balance >= 0) {
      setUser(previous => previous?.uid === userId
        ? { ...previous, balance: data.balance, balanceSource: 'server' }
        : previous);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return undefined;
    const sync = () => { refreshBalance().catch(() => {}); };
    sync();
    window.addEventListener('focus', sync);
    return () => window.removeEventListener('focus', sync);
  }, [userId, refreshBalance]);

  // Refresh when the customer returns to History, including after closing a QR.
  useEffect(() => {
    let cancelled = false;
    if (!userId) {
      setOrderHistory([]);
      setTickerItems([]);
      return undefined;
    }
    api.listOrders({ limit: 200, mine: 1 })
      .then((data) => {
        if (cancelled) return;
        const realOrders = (data.orders || []).filter(order => order.userId === userId).map(formatOrder);
        setOrderHistory(realOrders);
        setTickerItems(realOrders.filter(order => !['awaiting_payment', 'submitted'].includes(order.status)).slice(0, 10).map((order) => ({
          id: `order-${order.id}`,
          user: `${String(order.customerName || 'Khách').slice(0, 3)}***`,
          packageName: order.packageName,
          code: order.friendCode,
          bi: order.bi,
          status: { completed: 'HOÀN THÀNH', stopped: 'ĐÃ DỪNG', stopping: 'ĐANG DỪNG', provider_stopping: 'ĐANG DỪNG' }[order.status] || 'ĐANG XỬ LÝ',
          price: order.amount,
          time: order.createdAtText,
        })));
      })
      .catch((error) => console.warn('[History] Could not load real orders:', error));
    return () => { cancelled = true; };
  }, [userId, viewingHistory]);

  // Stop order polling when the customer session changes.
  useEffect(() => {
    const activePolls = pollingRef.current;
    return () => {
      activePolls.forEach((intervalId) => clearInterval(intervalId));
      activePolls.clear();
    };
  }, [userId]);

  // Toast Helper
  const addToast = (title, message, type = 'info') => {
    const id = Date.now() + Math.random().toString(36).substring(2, 6);
    setToasts((prev) => [...prev, { id, title, message, type }]);
    setTimeout(() => {
      removeToast(id);
    }, 4000);
  };

  const removeToast = (id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  // Auth Methods
  const loginWithGoogle = async () => {
    try {
      const googleUser = await signInWithGoogle();
      // A new Firebase account must start at zero. Credit is only changed by
      // a verified top-up/order flow; never grant a demo balance on sign-in.
      const savedProfile = readStoredJson('cslq_user_' + googleUser.uid, null);
      const existingBalance = savedProfile && Number(savedProfile.balance) !== 250000
        ? Number(savedProfile.balance || 0)
        : 0;

      const newUser = {
        uid: googleUser.uid,
        email: googleUser.email,
        username: googleUser.email.split('@')[0],
        displayName: googleUser.displayName,
        avatar: googleUser.avatar,
        balance: existingBalance,
        isVip: false,
      };

      setUser(newUser);
      addToast('Đăng nhập thành công', `Chào mừng ${newUser.displayName}!`, 'success');
      closeModal();
    } catch (error) {
      if (error.code === 'auth/popup-closed-by-user') return;
      addToast('Lỗi đăng nhập Google', error.message || 'Không thể đăng nhập Google', 'error');
    }
  };

  const logout = async () => {
    const currentUid = user?.uid;
    try {
      await signOutUser();
    } catch { /* ignore */ }
    if (currentUid) {
      try { localStorage.removeItem('cslq_user_' + currentUid); } catch { /* ignore */ }
    }
    setUser(null);
    setCheckoutOrder(null);
    submissionAttemptRef.current = null;
    closeModal();
    addToast('Đã đăng xuất', 'Hẹn gặp lại bạn!', 'info');
  };

  // Dynamic packages & siteInfo state
  const [packages, setPackages] = useState([]);
  const [orderingPaused, setOrderingPaused] = useState(false);
  const [packageLoadState, setPackageLoadState] = useState('loading');
  const [packageLoadAttempt, setPackageLoadAttempt] = useState(0);
  const catalogueCheckedAt = useRef(0);
  const retryPackages = () => {
    setPackages([]);
    setPackageLoadState('loading');
    setPackageLoadAttempt(attempt => attempt + 1);
  };
  const [siteInfo, setSiteInfo] = useState({
    brandPrimary: 'CHUNGSUC',
    brandAccent: 'LIENQUAN',
    brandDomain: '.XYZ',
    brandSubtitle: 'SỰ KIỆN CHUNG SỨC • UY TÍN • SIÊU TỐC',
    footerTitle: 'CHUNGSUCLIENQUAN.XYZ',
    footerSubtitle: 'Hệ Thống Cày Tự Động Siêu Tốc',
    pageTitle: 'CHUNGSUCLIENQUAN.XYZ - Dịch Vụ Cày Chung Sức Liên Quân Tự Động Siêu Tốc',
    zaloUrl: '',
    supportHotline: '',
  });

  useEffect(() => {
    const fallbackTitle = `${siteInfo?.brandPrimary || 'CHUNGSUC'}${siteInfo?.brandAccent || 'LIENQUAN'}${siteInfo?.brandDomain || '.XYZ'} - Dịch Vụ Cày Chung Sức Liên Quân Tự Động Siêu Tốc`;
    document.title = String(siteInfo?.pageTitle || fallbackTitle).trim();
  }, [siteInfo]);

  const applyCatalogue = useCallback(data => {
    if (!data?.packages || typeof data.packages !== 'object' || Array.isArray(data.packages)) {
      throw new Error('Invalid package catalogue');
    }
    const pkgList = Object.entries(data.packages)
      .filter(([id, pkg]) => id !== '25_bi_le' && id !== 'test_the_lsr' && pkg && pkg.enabled !== false
        && Number(pkg.price) > 0)
      .map(([id, pkg]) => ({ ...pkg, id, bi: Number(pkg.totalBi ?? pkg.bi ?? 0) }));
    setPackages(pkgList);
    setSelectedPackageId(previousId => pkgList.some(pkg => pkg.id === previousId) ? previousId : pkgList[0]?.id);
    setOrderingPaused(data.orderingPaused === true);
    catalogueCheckedAt.current = Date.now();
  }, []);

  // Render the storefront immediately with checkout gated on the live catalogue.
  useEffect(() => {
    const request = new AbortController();
    const slowTimer = setTimeout(() => setPackageLoadState('slow'), 8000);
    const deadline = setTimeout(() => {
      setPackageLoadState('error');
      request.abort();
    }, 70000);
    api.getPublicPackages(request.signal).then(data => {
      if (request.signal.aborted) return;
      applyCatalogue(data);
      setPackageLoadState('ready');
    }).catch(error => {
      if (request.signal.aborted) return;
      console.warn('Could not load active packages:', error);
      setPackageLoadState('error');
    }).finally(() => {
      clearTimeout(slowTimer);
      clearTimeout(deadline);
    });
    return () => {
      request.abort();
      clearTimeout(slowTimer);
      clearTimeout(deadline);
    };
  }, [applyCatalogue, packageLoadAttempt]);

  useEffect(() => {
    if (packageLoadState !== 'ready') return;
    const request = new AbortController();
    let refreshing = false;
    async function refreshCatalogue() {
      if (document.hidden || refreshing || Date.now() - catalogueCheckedAt.current < 5000) return;
      refreshing = true;
      try {
        const result = await api.getPublicPackages(request.signal);
        if (!request.signal.aborted) applyCatalogue(result);
      } catch (error) {
        if (!request.signal.aborted) console.warn('Could not refresh the catalogue:', error);
      } finally {
        refreshing = false;
      }
    }
    window.addEventListener('focus', refreshCatalogue);
    return () => {
      window.removeEventListener('focus', refreshCatalogue);
      request.abort();
    };
  }, [applyCatalogue, packageLoadState]);

  useEffect(() => {
    const request = new AbortController();
    api.getPublicSiteInfo(request.signal).then(data => {
      if (!request.signal.aborted && data?.siteInfo) {
        setSiteInfo(previous => ({ ...previous, ...data.siteInfo }));
      }
    }).catch(error => {
      if (!request.signal.aborted) console.warn('Could not load public site info:', error);
    });
    return () => request.abort();
  }, []);

  // Selected package object
  const currentPackage = packages.find((p) => p.id === selectedPackageId) || packages[0];

  // Bulk codes count (deduplicated so duplicate lines are never double-charged)
  const parsedBulkLines = parseChungSucCodes(bulkCodesText);
  const invalidBulkCodes = parsedBulkLines.filter((code) => !isValidChungSucCode(code));
  const {
    uniqueCodes: parsedBulkCodes,
    duplicateCodes: duplicateBulkCodes,
  } = dedupeChungSucCodes(parsedBulkLines.filter(isValidChungSucCode));

  // Price calculations
  const customTickets = currentPackage?.id === TICKET_PACKAGE_ID;
  const ticketCount = Number(ticketsPerCode);
  const validTicketCount = Number.isSafeInteger(ticketCount) && ticketCount >= MIN_TICKETS && ticketCount <= MAX_TICKETS;
  const effectiveQty = isBulk ? Math.max(1, parsedBulkCodes.length) : customTickets ? 1 : quantity;
  const unitTickets = customTickets ? (validTicketCount ? ticketCount : 0) : currentPackage?.bi ?? 0;
  const unitPrice = customTickets
    ? Math.ceil((currentPackage.price ?? 0) * unitTickets / MIN_TICKETS)
    : currentPackage?.price ?? 0;
  const originalTotalPrice = unitPrice * effectiveQty;
  const totalPrice = unitPrice * effectiveQty;
  const totalBi = unitTickets * effectiveQty;
  const discountAmount = 0;

  // Modals management
  const openModal = (modalName) => setActiveModal(modalName);
  const closeModal = () => setActiveModal(null);

  const openCheckout = (order) => {
    setCheckoutOrder(order);
    setActiveModal('sepay');
  };

  const updateOrder = useCallback((data) => {
    const order = formatOrder(data);
    setOrderHistory(prev => {
      const index = prev.findIndex(item => item.id === order.id);
      return index < 0
        ? [order, ...prev]
        : prev.map(item => item.id === order.id ? { ...item, ...order } : item);
    });
    setCheckoutOrder(prev => prev?.id === order.id ? { ...prev, ...order } : prev);
    return order;
  }, []);

  /**
   * Poll order status from backend
   */
  const startPolling = useCallback((orderId) => {
    // Don't duplicate polling
    if (pollingRef.current.has(orderId)) return;

    const intervalId = setInterval(async () => {
      try {
        const data = await api.getOrderStatus(orderId);

        if (!pollingRef.current.has(orderId)) return;
        updateOrder(data);

        // Later progress for manual fulfillment is refreshed in Order History.
        if (['completed', 'failed', 'partial', 'awaiting_stock', 'awaiting_provider', 'provider_processing', 'provider_stopping', 'stopped'].includes(data.status)) {
          clearInterval(intervalId);
          pollingRef.current.delete(orderId);

          if (data.status === 'completed') {
            addToast('Hoàn thành cày Vé nhảy!', `Đơn #${orderId} đã cày xong! Hãy vào game kiểm tra.`, 'success');
          } else if (data.status === 'failed') {
            addToast('Đơn hàng thất bại', `Đơn #${orderId}: ${data.error || 'Lỗi'}`, 'error');
          }
        }
      } catch (err) {
        console.error(`[Polling] Order ${orderId} error:`, err);
      }
    }, 5000); // Poll every 5 seconds

    pollingRef.current.set(orderId, intervalId);
  }, [updateOrder]);

  // Resume live polling for in-flight orders loaded after a page refresh.
  useEffect(() => {
    if (!userId) return;
    orderHistory
      .filter((order) => ['queued', 'processing'].includes(order.status))
      .slice(0, 10)
      .forEach((order) => startPolling(order.id));
  }, [userId, orderHistory, startPolling]);

  /**
   * Submit Order - calls real Backend API
   */
  const handleOrderSubmit = async () => {
    if (submittingOrderRef.current) return;
    if (orderingPaused) {
      addToast('Tạm dừng nhận đơn', 'Sự kiện Chung Sức đang tạm dừng nhận đơn.', 'warning');
      return;
    }
    if (!currentPackage || (customTickets && !validTicketCount)) {
      addToast('Kiểm tra gói dịch vụ', 'Chọn gói đang bán và nhập số vé hợp lệ.', 'warning');
      return;
    }
    const normalizedFriendCode = normalizeChungSucCode(friendCode);

    // 1. Validation
    if (isBulk) {
      if (parsedBulkCodes.length === 0 && invalidBulkCodes.length === 0) {
        addToast('Lỗi nhập mã', 'Vui lòng nhập ít nhất 1 mã mời (Friend Code)!', 'error');
        return;
      }
      if (invalidBulkCodes.length > 0) {
        addToast('Mã không hợp lệ', `Mỗi mã phải gồm đúng 10 ký tự chữ và số. Kiểm tra: ${invalidBulkCodes.join(', ')}`, 'error');
        return;
      }
    } else {
      if (!normalizedFriendCode) {
        addToast('Thiếu mã mời', 'Vui lòng nhập mã Chung Sức của sự kiện Liên Quân!', 'error');
        return;
      }
      if (!isValidChungSucCode(normalizedFriendCode)) {
        addToast('Mã không hợp lệ', 'Mã phải gồm đúng 10 ký tự chữ và số. Bạn có thể dán nguyên câu chia sẻ, hệ thống sẽ tự tách mã.', 'error');
        return;
      }
    }

    if (!user?.uid) {
      addToast('Yêu cầu đăng nhập', 'Vui lòng đăng nhập Google để đặt dịch vụ.', 'warning');
      openModal('login');
      return;
    }

    if (user.balance < totalPrice) {
      addToast('Số dư không đủ', `Bạn còn thiếu ${(totalPrice - user.balance).toLocaleString('vi-VN')}đ.`, 'warning');
      openModal('topup');
      return;
    }

    const codesList = isBulk ? parsedBulkCodes : [normalizedFriendCode];
    submittingOrderRef.current = true;
    setIsSubmitting(true);

    // Package IDs are shared by the frontend settings and the backend.
    // Keep legacy aliases for old settings documents only.
    const legacyPackageMap = {
      goi_vip: 'goi_san_sss_vip',
      goi_svip: 'goi_san_sss_svip',
      ruong_ss: 'ruong_skin_ss',
      full_ruong: 'full_3_ruong',
    };
    const backendPackageId = legacyPackageMap[currentPackage.id] || currentPackage.id;

    const orderQuantity = isBulk || customTickets ? 1 : quantity;
    const fingerprint = JSON.stringify([user.uid, backendPackageId, codesList, orderQuantity, customTickets ? ticketCount : null]);
    if (submissionAttemptRef.current?.fingerprint !== fingerprint) {
      submissionAttemptRef.current = {
        fingerprint,
        id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
    }
    const submissionId = submissionAttemptRef.current.id;

    const createdOrders = [];
    const succeededCodes = new Set();

    try {
      if (!await getCurrentUserIdToken()) {
        setUser(null);
        addToast('Yêu cầu đăng nhập Google', 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.', 'warning');
        openModal('login');
        return;
      }

      for (const [index, code] of codesList.entries()) {
        const result = await api.createOrder({
          chungSucCode: code,
          packageId: backendPackageId,
          quantity: orderQuantity,
          ...(customTickets && { ticketsPerCode: ticketCount }),
          clientRequestId: `${submissionId}:${index}`,
        });
        const order = updateOrder(result);
        createdOrders.push(order);
        succeededCodes.add(code);
        if (typeof result.balanceAfter === 'number') {
          balanceRevision.current++;
          setUser(prev => prev?.uid === user.uid
            ? { ...prev, balance: result.balanceAfter, balanceSource: 'server' }
            : prev);
        }
        if (['queued', 'processing'].includes(order.status)) startPolling(order.id);
      }
      if (createdOrders.some(order => order.duplicate)) await refreshBalance().catch(() => {});

      const firstOrder = createdOrders[0];
      setLastCompletedOrder({
        ...firstOrder,
        friendCode: createdOrders.length === 1 ? firstOrder.friendCode : `${createdOrders.length} mã mời`,
        bi: createdOrders.reduce((sum, order) => sum + order.bi, 0),
        amount: createdOrders.reduce((sum, order) => sum + order.amount, 0),
      });
      try { confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } }); } catch { /* Optional effect. */ }
      openModal('success');
      addToast('Đã đặt hàng', 'Xem tiến độ trong lịch sử đơn hàng.', 'success');

      submissionAttemptRef.current = null;
      setFriendCode('');
      setBulkCodesText('');
      setNote('');
    } catch (err) {
      if (err.code === 'event_paused') setOrderingPaused(true);
      else if (err.code === 'event_package_unavailable') retryPackages();
      console.error('[Order] Submit error:', err);

      if (isBulk && createdOrders.length > 0) {
        const remainingCodes = codesList.filter((code) => !succeededCodes.has(code));
        setBulkCodesText(remainingCodes.join('\n'));
        submissionAttemptRef.current = null;
        await refreshBalance().catch(() => {});
        addToast(
          `Đã tạo ${createdOrders.length}/${codesList.length} đơn`,
          `Các mã thành công đã được tự gỡ khỏi ô nhập. Lỗi ở mã tiếp theo: ${err.message || 'Không thể kết nối server'}`,
          'warning'
        );
      } else {
        addToast('Lỗi đặt hàng', err.message || 'Không thể kết nối server', 'error');
      }
    } finally {
      submittingOrderRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <AppContext.Provider
      value={{
        user,
        loginWithGoogle,
        logout,
        packages,
        orderingPaused,
        packageLoadState,
        retryPackages,
        siteInfo,
        selectedPackageId,
        setSelectedPackageId,
        currentPackage,
        quantity,
        setQuantity,
        customTickets,
        ticketsPerCode,
        setTicketsPerCode,
        validTicketCount,
        unitTickets,
        friendCode,
        setFriendCode: (value) => setFriendCode(normalizeChungSucCode(value)),
        isBulk,
        setIsBulk,
        bulkCodesText,
        setBulkCodesText: (value) => setBulkCodesText((previous) =>
          normalizeChungSucCodesText(typeof value === 'function' ? value(previous) : value)
        ),
        parsedBulkCodes,
        duplicateBulkCodes,
        invalidBulkCodes,
        note,
        setNote,
        effectiveQty,
        unitPrice,
        originalTotalPrice,
        totalPrice,
        totalBi,
        discountAmount,
        orderHistory,
        checkoutOrder: checkoutOrder?.userId === user?.uid ? checkoutOrder : null,
        openCheckout,
        updateOrder,
        refreshBalance,
        isSubmitting,
        activeModal,
        openModal,
        closeModal,
        lastCompletedOrder,
        toasts,
        addToast,
        removeToast,
        tickerItems,
        handleOrderSubmit
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => useContext(AppContext);
