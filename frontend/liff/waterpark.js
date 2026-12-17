const isFileProtocol = window.location.protocol === 'file:';
const isVercelFrontend = window.location.hostname.endsWith('.vercel.app');
const API_BASE_URL = isFileProtocol
    ? 'http://localhost:4050'
    : isVercelFrontend
        ? 'https://vana-vir-app04.tail0f9b11.ts.net'
        : window.location.origin;
window.API_BASE_URL = API_BASE_URL;

const storedUser = sessionStorage.getItem('currentUser');
const currentUser = storedUser ? JSON.parse(storedUser) : null;
if (!currentUser) {
    window.location.href = 'index.html';
}

const WPState = {
    tier: 'Tier1_Staff',
    maxFree: 4,
    freeRemaining: 0,
    freeUsedByMonth: {},
    isFreeQuotaLocked: false,
    relatives: [],
    regUnlocked: false,

    cart: [],
    relativesCart: [],

    allBookings: [],
    editingBookingId: null,
    editingOldMonthKey: null,
    editingOldFreeCount: 0,
    bookingRules: null
};

function getBangkokTodayPartsJS() {
    const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Bangkok',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    });
    const parts = {};
    for (const p of fmt.formatToParts(new Date())) {
        if (p.type !== 'literal') parts[p.type] = p.value;
    }
    const hour = parseInt(parts.hour, 10);
    const minute = parseInt(parts.minute, 10);
    return {
        dateStr: `${parts.year}-${parts.month}-${parts.day}`,
        totalMinutes: hour * 60 + minute,
        timeStr: `${parts.hour}:${parts.minute}`
    };
}

function addDaysJS(dateStr, days) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function diffDaysJS(fromDateStr, toDateStr) {
    const [y1, m1, d1] = fromDateStr.split('-').map(Number);
    const [y2, m2, d2] = toDateStr.split('-').map(Number);
    return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / (1000 * 60 * 60 * 24));
}

function getEffectiveBookingBounds() {
    const nowBkk = getBangkokTodayPartsJS();
    const rules = WPState.bookingRules || {};
    const serverDateStr = rules.serverDateStr || nowBkk.dateStr;
    const isBeforeNoon = typeof rules.isBeforeNoon === 'boolean' ? rules.isBeforeNoon : nowBkk.totalMinutes < 12 * 60;
    const minVisitDate = rules.minVisitDate || addDaysJS(serverDateStr, isBeforeNoon ? 1 : 2);
    const maxVisitDate = rules.maxVisitDate || addDaysJS(serverDateStr, 30);
    return { serverDateStr, isBeforeNoon, minVisitDate, maxVisitDate };
}

document.addEventListener('DOMContentLoaded', () => {
    if (!currentUser) return;
    document.getElementById('wp-user-name').textContent = currentUser.name;

    const bounds = getEffectiveBookingBounds();
    const defaultDateStr = addDaysJS(bounds.serverDateStr, 3);

    const dateInput = document.getElementById('wp-visit-date');
    if (dateInput) {
        dateInput.min = bounds.minVisitDate;
        dateInput.max = bounds.maxVisitDate;
        dateInput.value = defaultDateStr < bounds.minVisitDate ? bounds.minVisitDate : defaultDateStr;
        dateInput.addEventListener('change', () => {
            checkUrgentDate();
            recalculateQuotaForSelectedDate();
        });
    }

    injectImageModal();
    loadWaterparkDashboard();
    setupEventListeners();
});

function checkUrgentDate() {
    const dateInput = document.getElementById('wp-visit-date');
    if (!dateInput || !dateInput.value) return;

    const bounds = getEffectiveBookingBounds();
    const diffDays = diffDaysJS(bounds.serverDateStr, dateInput.value);

    const noonWarn = document.getElementById('wp-nextday-noon-warning');
    if (noonWarn) {
        if (diffDays === 1 && bounds.isBeforeNoon) noonWarn.classList.remove('hidden');
        else noonWarn.classList.add('hidden');
    }

    const container = document.getElementById('urgent-reason-container');
    if (container) {
        if (diffDays < 3 && diffDays >= 1) {
            container.classList.remove('hidden');
        } else {
            container.classList.add('hidden');
            const reasonInput = document.getElementById('wp-urgent-reason');
            if (reasonInput) reasonInput.value = '';
        }
    }
}

async function apiCall(endpoint, method = 'GET', body = null) {
    const options = { method, headers: {} };
    if (currentUser?.token) {
        options.headers['Authorization'] = `Bearer ${currentUser.token}`;
    }
    if (body) {
        if (body instanceof FormData) {
            options.body = body; 
        } else {
            options.headers['Content-Type'] = 'application/json';
            options.body = JSON.stringify(body);
        }
    }
    const response = await fetch(`${API_BASE_URL}${endpoint}`, options);
    if (response.status === 401) {
        sessionStorage.removeItem('currentUser');
        window.location.href = 'index.html';
        throw new Error('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
    }
    let data;
    try { data = await response.json(); } catch (e) { data = { error: 'ไม่สามารถอ่านข้อมูลจากเซิร์ฟเวอร์ได้' }; }
    if (!response.ok) throw new Error(data.error || 'เกิดข้อผิดพลาดในการเชื่อมต่อ API');
    return data;
}

function formatThaiShortDate(dateStr) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr || '';
    const [y, m, d] = dateStr.split('-').map(Number);
    const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
    return `${d} ${months[m - 1] || ''} ${y + 543}`;
}

function isUnlimitedTier(tier) {
    return tier === 'Tier3_Director' || tier === 'Tier5_VIP';
}

function applyBookingMenuAndHoursRules() {
    const rules = WPState.bookingRules || {};
    const navBooking = document.getElementById('nav-tab-booking');
    const navRelatives = document.getElementById('nav-tab-relatives');
    const navHistory = document.getElementById('nav-tab-history');
    const wpRelativePanel = document.getElementById('wp-relative-panel');

    const bookingEnabled = rules.wpBookingEnabled !== false;
    const relativesMenuEnabled = rules.wpRelativesEnabled !== false;
    const historyEnabled = rules.wpHistoryEnabled !== false;
    const isTier1 = WPState.tier === 'Tier1_Staff';
    const canUseRelativesTab = relativesMenuEnabled && (WPState.regUnlocked === true) && isTier1;

    if (navBooking) navBooking.classList.toggle('hidden', !bookingEnabled);
    if (navRelatives) navRelatives.classList.toggle('hidden', !canUseRelativesTab);
    if (wpRelativePanel) wpRelativePanel.classList.toggle('hidden', !canUseRelativesTab);
    if (navHistory) navHistory.classList.toggle('hidden', !historyEnabled);

    const enabledTabs = [];
    if (bookingEnabled) enabledTabs.push({ tabId: 'tab-booking', btn: navBooking });
    if (canUseRelativesTab) enabledTabs.push({ tabId: 'tab-relatives', btn: navRelatives });
    if (historyEnabled) enabledTabs.push({ tabId: 'tab-history', btn: navHistory });

    const activeTabId = document.querySelector('.tab-content.active')?.id || '';
    const isCurrentTabEnabled = enabledTabs.some(t => t.tabId === activeTabId);
    if (!isCurrentTabEnabled) {
        if (enabledTabs.length > 0 && typeof switchTab === 'function') {
            switchTab(enabledTabs[0].tabId, enabledTabs[0].btn);
        } else if (typeof switchTab === 'function') {
            switchTab('tab-booking', navBooking);
            if (navBooking) navBooking.classList.remove('active');
        }
    }

    const dateInput = document.getElementById('wp-visit-date');
    const bounds = getEffectiveBookingBounds();
    if (dateInput) {
        dateInput.min = bounds.minVisitDate;
        dateInput.max = bounds.maxVisitDate;
        if (!dateInput.value || dateInput.value < bounds.minVisitDate || dateInput.value > bounds.maxVisitDate) {
            const preferred = addDaysJS(bounds.serverDateStr, 3);
            dateInput.value = (preferred >= bounds.minVisitDate && preferred <= bounds.maxVisitDate) ? preferred : bounds.minVisitDate;
        }
    }

    const hintEl = document.getElementById('wp-date-rules-hint');
    if (hintEl) {
        hintEl.textContent = bounds.isBeforeNoon
            ? '📌 จองก่อน 12.00 น. เลือกเข้าพรุ่งนี้ได้ (ต้องให้หัวหน้าอนุมัติก่อน 12.00 น.) • จองล่วงหน้าสูงสุด 30 วัน'
            : `📌 เลยเวลา 12.00 น. แล้ว กรุณาจองล่วงหน้าอย่างน้อย 2 วัน (ตั้งแต่วันที่ ${formatThaiShortDate(bounds.minVisitDate)} เป็นต้นไป) • จองล่วงหน้าสูงสุด 30 วัน`;
    }

    const closedBanner = document.getElementById('wp-booking-closed-banner');
    const closedTitle = document.getElementById('wp-booking-closed-title');
    const closedDesc = document.getElementById('wp-booking-closed-desc');
    const formFields = document.getElementById('wp-booking-form-fields');
    const submitBtn = document.getElementById('wp-btn-submit');

    const openTime = rules.bookingOpenTime || '08:00';
    const closeTime = rules.bookingCloseTime || '17:00';
    const withinHours = !rules.bookingHoursEnabled || rules.isWithinBookingHours !== false;

    if (!bookingEnabled) {
        closedBanner?.classList.remove('hidden');
        if (!historyEnabled && relativesMenuEnabled && isTier1 && WPState.regUnlocked !== true) {
            if (closedTitle) closedTitle.textContent = '🔒 บัญชีของคุณถูกปิดสิทธิ์จัดการรายชื่อญาติ';
            if (closedDesc) closedDesc.textContent = 'กรุณาติดต่อฝ่ายบุคคล (HR) หรือ Admin เพื่อเปิดสิทธิ์ในระบบจัดการผู้ใช้งาน';
        } else if (!historyEnabled && relativesMenuEnabled && !isTier1) {
            if (closedTitle) closedTitle.textContent = 'ℹ️ ขณะนี้เปิดใช้งานเฉพาะเมนูจัดการรายชื่อญาติ (สำหรับพนักงาน Tier 1)';
            if (closedDesc) closedDesc.textContent = 'ระดับสิทธิ์ของคุณไม่ต้องลงทะเบียนรายชื่อญาติล่วงหน้า เมนูจองสิทธิ์เข้าสวนน้ำปิดให้บริการชั่วคราว';
        } else {
            if (closedTitle) closedTitle.textContent = '🚫 เมนูจองสิทธิ์เข้าสวนน้ำปิดให้บริการชั่วคราว';
            if (closedDesc) closedDesc.textContent = 'กรุณาติดต่อฝ่ายบุคคล (HR) หากต้องการสอบถามข้อมูลเพิ่มเติม';
        }
        formFields?.classList.add('hidden', 'opacity-50', 'pointer-events-none');
        if (submitBtn) submitBtn.disabled = true;
    } else if (!withinHours) {
        closedBanner?.classList.remove('hidden');
        if (closedTitle) closedTitle.textContent = `⏰ ระบบเปิดให้จองสิทธิ์ตั้งแต่เวลา ${openTime}–${closeTime} น.`;
        if (closedDesc) closedDesc.textContent = `ขณะนี้เวลา ${rules.serverTimeStr || ''} น. อยู่นอกเวลาทำการ (สามารถดูประวัติการจองได้ตามปกติ)`;
        formFields?.classList.remove('hidden');
        formFields?.classList.add('opacity-50', 'pointer-events-none');
        if (submitBtn) submitBtn.disabled = true;
    } else {
        closedBanner?.classList.add('hidden');
        formFields?.classList.remove('hidden', 'opacity-50', 'pointer-events-none');
        if (submitBtn) submitBtn.disabled = false;
    }

    document.getElementById('wp-tabs-loading')?.classList.add('hidden');
    document.getElementById('tabs-nav')?.classList.remove('hidden');

    checkUrgentDate();
}

function recalculateQuotaForSelectedDate() {
    const dateInput = document.getElementById('wp-visit-date');
    const selectedDateStr = dateInput?.value || getEffectiveBookingBounds().minVisitDate;
    const monthKey = selectedDateStr.slice(0, 7);

    let usedInMonth = (WPState.freeUsedByMonth && WPState.freeUsedByMonth[monthKey]) || 0;
    if (WPState.editingBookingId && WPState.editingOldMonthKey === monthKey) {
        usedInMonth = Math.max(0, usedInMonth - (WPState.editingOldFreeCount || 0));
    }

    if (isUnlimitedTier(WPState.tier)) {
        WPState.freeRemaining = 999999;
        WPState.isFreeQuotaLocked = false;
    } else {
        WPState.freeRemaining = Math.max(0, (WPState.maxFree || 0) - usedInMonth);
        WPState.isFreeQuotaLocked = WPState.freeRemaining <= 0;
    }

    setupUIByTier();
    renderCart();
}

async function loadWaterparkDashboard() {
    try {
        const visitDateVal = document.getElementById('wp-visit-date')?.value || '';
        const q = visitDateVal ? `?visitDate=${encodeURIComponent(visitDateVal)}` : '';
        const data = await apiCall(`/api/waterpark/dashboard/${currentUser.username}${q}`);

        WPState.tier = data.tier;
        WPState.maxFree = data.maxFree;
        WPState.freeUsedByMonth = data.freeUsedByMonth || {};
        WPState.relatives = data.relatives || [];
        WPState.regUnlocked = data.regUnlocked || false;
        WPState.allBookings = data.allBookings || [];
        WPState.bookingRules = data.bookingRules || null;

        applyBookingMenuAndHoursRules();
        recalculateQuotaForSelectedDate();

        renderLatestStatus(data.allBookings);
        renderHistory(data.allBookings);
        if (typeof renderWaterparkTrackerWidget === 'function') renderWaterparkTrackerWidget();

    } catch (error) {
        document.getElementById('wp-tabs-loading')?.classList.add('hidden');
        document.getElementById('tabs-nav')?.classList.remove('hidden');
        showNotification(error.message, 'error');
    }
}

function renderLatestStatus(bookings) {
    const container = document.getElementById('wp-latest-status-container');
    if (!container) return;

    const rules = WPState.bookingRules || {};
    if (rules.wpBookingEnabled === false && rules.wpHistoryEnabled === false) {
        container.innerHTML = '';
        container.classList.add('hidden');
        return;
    }

    const today = new Date();
    today.setHours(0,0,0,0);
    
    const activeBooking = bookings.find(b => {
        const vDate = new Date(b.visitDate);
        vDate.setHours(0,0,0,0);
        return (b.status === 'Pending_Head' || b.status === 'Pending_HR' || b.status === 'Approved') && vDate >= today;
    });

    if (!activeBooking) {
        container.innerHTML = '';
        container.classList.add('hidden');
        return;
    }

    const d = new Date(activeBooking.visitDate).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
    
    let statusHtml = '';
    if (activeBooking.status === 'Pending_Head') {
        statusHtml = activeBooking.isT5Approval
            ? '<span class="px-2.5 py-1 text-[10px] font-bold rounded-lg bg-amber-100 text-amber-800 border border-amber-200 shadow-sm">รอฝ่ายบุคคลอนุมัติ</span>'
            : activeBooking.isExecutiveApproval
                ? '<span class="px-2.5 py-1 text-[10px] font-bold rounded-lg bg-sky-100 text-sky-700 border border-sky-200 shadow-sm">รอฝ่ายบุคคลอนุมัติ</span>'
                : '<span class="px-2.5 py-1 text-[10px] font-bold rounded-lg bg-yellow-100 text-yellow-700 border border-yellow-200 shadow-sm">รอหัวหน้าแผนก</span>';
    }
    else if (activeBooking.status === 'Pending_HR') statusHtml = '<span class="px-2.5 py-1 text-[10px] font-bold rounded-lg bg-orange-100 text-orange-700 border border-orange-200 shadow-sm">รอฝ่ายบุคคลอนุมัติ</span>';
    else if (activeBooking.status === 'Approved') statusHtml = '<span class="px-2.5 py-1 text-[10px] font-bold rounded-lg bg-emerald-100 text-emerald-700 border border-emerald-200 shadow-sm">อนุมัติแล้ว</span>';

    container.innerHTML = `
        <div class="bg-indigo-900/40 border border-indigo-500/30 p-5 rounded-[2rem] shadow-xl relative overflow-hidden backdrop-blur-md">
            <div class="absolute -right-4 -top-4 text-7xl opacity-10">🎟️</div>
            <p class="text-[10px] font-black text-slate-700 uppercase tracking-widest mb-3 flex items-center gap-2"><span class="animate-pulse w-2 h-2 bg-indigo-400 rounded-full inline-block"></span> สถานะคำขอล่าสุด</p>
            <div class="flex justify-between items-center relative z-10">
                <div>
                    <p class="text-sm font-bold text-[#0054a8]">เข้าสวนน้ำวันที่: <span class="text-vana-cyan">${d}</span></p>
                    <p class="text-[10px] text-slate-600 mt-1.5">ผู้ติดตาม: <span class="font-bold text-slate-800 bg-white/10 px-1.5 py-0.5 rounded">${activeBooking.guests.length}</span> คน | รหัส: ${activeBooking.bookingId}</p>
                </div>
                <div>${statusHtml}</div>
            </div>
        </div>
    `;
    container.classList.remove('hidden');
}

function setupUIByTier() {
    const note = document.getElementById('wp-quota-note');
    const btnDiscount = document.getElementById('wp-btn-add-guest-discount');
    const btnFree = document.getElementById('wp-btn-add-guest');
    const toggleBtnText = document.getElementById('wp-toggle-freeform-text');

    if (WPState.isFreeQuotaLocked && !isUnlimitedTier(WPState.tier)) {
        if (note) {
            note.innerHTML = '<span class="text-amber-800">⚠️ ใช้สิทธิ์ฟรีครบตามโควตาแล้ว ระบบกำหนดให้เพิ่มผู้ติดตามโดยใช้ <b>สิทธิ์ 50%</b></span>';
            note.className = 'text-xs font-bold mb-4 px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-800';
        }
    } else {
        if (note) note.className = 'text-xs font-bold mb-4 px-3.5 py-2.5 rounded-xl bg-blue-50/90 border border-blue-200 text-[#0054a8]';
        const canManageRelatives = (!WPState.bookingRules || WPState.bookingRules.wpRelativesEnabled !== false) && (WPState.regUnlocked === true);
        if (WPState.tier === 'Tier1_Staff') {
            if (note) note.textContent = canManageRelatives
                ? 'เลือกญาติเพื่อใช้โควต้าฟรี (เพิ่มรายชื่อได้ที่แท็บจัดการรายชื่อญาติ สูงสุด 8 คน) หรือเพิ่มบุคคลภายนอก (สิทธิ์ 50%)'
                : 'เลือกญาติเพื่อใช้โควต้าฟรี หรือเพิ่มบุคคลภายนอก (สิทธิ์ 50%)';
        } else if (WPState.tier === 'Tier2_Asst' || WPState.tier === 'Tier2_Manager') {
            if (note) note.textContent = 'สามารถกรอกข้อมูลเพื่อใช้โควต้าฟรี หรือกดปุ่มเพิ่ม (สิทธิ์ 50%) หากไม่ต้องการหักโควต้า';
        } else if (isUnlimitedTier(WPState.tier)) {
            if (note) note.textContent = 'สิทธิ์จองฟรีไม่จำกัดจำนวน';
        }
    }

    const canManageRelativesPanel = (!WPState.bookingRules || WPState.bookingRules.wpRelativesEnabled !== false) && (WPState.regUnlocked === true);
    if (WPState.tier === 'Tier1_Staff') {
        if (canManageRelativesPanel) {
            document.getElementById('wp-relative-panel')?.classList.remove('hidden');
            document.getElementById('nav-tab-relatives')?.classList.remove('hidden');
        } else {
            document.getElementById('wp-relative-panel')?.classList.add('hidden');
            document.getElementById('nav-tab-relatives')?.classList.add('hidden');
        }

        document.getElementById('wp-guest-dropdown-section')?.classList.remove('hidden');

        if (toggleBtnText) toggleBtnText.innerHTML = 'เพิ่มบุคคลภายนอก <span class="text-amber-600 font-black">(สิทธิ์ 50%)</span>';
        document.getElementById('wp-freeform-label').innerHTML = 'บุคคลภายนอก (สิทธิ์ 50%) ไม่จำกัดจำนวน ไม่หักโควต้าฟรี';

        const box = document.getElementById('wp-freeform-box');
        if (box) box.className = 'p-5 bg-amber-50 border border-amber-200 rounded-2xl shadow-inner relative';

        if (btnFree) {
            btnFree.className = 'w-full bg-amber-100 border border-amber-300 text-amber-800 hover:bg-amber-200 font-bold py-3 px-4 rounded-xl shadow-sm transition-all text-xs flex justify-center items-center gap-1.5';
            btnFree.dataset.forceDiscount = 'true';
        }
        const textLabel = document.getElementById('wp-btn-add-guest-text');
        if (textLabel) textLabel.textContent = 'เพิ่มเข้ารายการจอง (สิทธิ์ 50%)';

        if (btnDiscount) btnDiscount.classList.add('hidden');
        renderRelativesList();
    } else {
        document.getElementById('wp-relative-panel')?.classList.add('hidden');
        document.getElementById('nav-tab-relatives')?.classList.add('hidden');
        document.getElementById('wp-guest-dropdown-section')?.classList.add('hidden');

        if ((WPState.tier === 'Tier2_Asst' || WPState.tier === 'Tier2_Manager') && !WPState.isFreeQuotaLocked) {
            if (btnDiscount) { btnDiscount.classList.remove('hidden'); btnDiscount.classList.add('flex'); }
        } else {
            if (btnDiscount) { btnDiscount.classList.add('hidden'); btnDiscount.classList.remove('flex'); }
        }

        if (toggleBtnText) {
            toggleBtnText.innerHTML = WPState.isFreeQuotaLocked
                ? 'เพิ่มรายชื่อผู้ติดตาม <span class="text-amber-600 font-black">(สิทธิ์ 50%)</span>'
                : 'เพิ่มรายชื่อผู้ติดตาม';
        }
        document.getElementById('wp-freeform-label').textContent = WPState.isFreeQuotaLocked
            ? 'กรอกข้อมูลผู้ติดตาม (สิทธิ์ 50% เนื่องจากใช้สิทธิ์ฟรีครบแล้ว)'
            : 'กรอกข้อมูลผู้ติดตาม';

        const box = document.getElementById('wp-freeform-box');
        if (box) box.className = WPState.isFreeQuotaLocked
            ? 'p-5 bg-amber-50 border border-amber-200 rounded-2xl shadow-inner relative'
            : 'p-5 bg-white/80 backdrop-blur-xl shadow-lg border border-[#27aae1]/30 rounded-2xl shadow-inner relative';

        if (btnFree) {
            btnFree.className = WPState.isFreeQuotaLocked
                ? 'w-full bg-amber-100 border border-amber-300 text-amber-800 hover:bg-amber-200 font-bold py-3 px-4 rounded-xl shadow-sm transition-all text-xs flex justify-center items-center gap-1.5'
                : 'w-full bg-[#0054a8] hover:bg-blue-600 text-white font-bold py-3 px-4 rounded-xl shadow-sm transition-all text-xs flex justify-center items-center gap-1.5';
            btnFree.dataset.forceDiscount = WPState.isFreeQuotaLocked ? 'true' : 'false';
        }
        const textLabel = document.getElementById('wp-btn-add-guest-text');
        if (textLabel) textLabel.textContent = WPState.isFreeQuotaLocked
            ? 'เพิ่มเข้ารายการจอง (สิทธิ์ 50% - ใช้สิทธิ์ฟรีครบแล้ว)'
            : 'เพิ่มเข้ารายการจอง (ใช้โควต้าฟรี)';
    }

    document.getElementById('wp-guest-freeform-section')?.classList.add('hidden');
    document.getElementById('wp-toggle-freeform-container')?.classList.remove('hidden');
}

function renderRelativesList() {
    const leftList = document.getElementById('wp-relatives-list');
    const countLabel = document.getElementById('wp-rel-count');
    const form = document.getElementById('wp-add-rel-form');
    const lockedMsg = document.getElementById('wp-locked-msg');

    if (leftList) {
        leftList.innerHTML = '';
        const totalCount = WPState.relatives.length + WPState.relativesCart.length;
        if(countLabel) countLabel.textContent = `${totalCount}/8`;

        if (totalCount >= 8) {
            if(form) form.classList.add('hidden');
            if(lockedMsg) lockedMsg.classList.remove('hidden');
        } else {
            if(form) form.classList.remove('hidden');
            if(lockedMsg) lockedMsg.classList.add('hidden');
        }

        if (WPState.relatives.length === 0) {
            leftList.innerHTML = '<p class="text-xs text-slate-700 text-center py-3">ยังไม่ได้ลงทะเบียนญาติ</p>';
        } else {
            WPState.relatives.forEach(rel => {
                leftList.innerHTML += `
                    <div class="flex items-center justify-between p-3 bg-white/80 backdrop-blur-xl shadow-lg border border-[#27aae1]/30 rounded-xl shadow-sm mb-2 last:mb-0 hover:bg-white/60 transition-colors">
                        <div class="flex items-center gap-3">
                            <img src="${getImageUrl(rel.idCardImageUrl)}" class="w-10 h-6 object-cover rounded bg-white/10 border border-[#27aae1]/40 cursor-pointer hover:scale-110 transition-transform" onclick="openImageModal(this.src)" title="คลิกเพื่อขยายรูป">
                            <p class="text-[11px] font-bold text-slate-800">${rel.fullName}</p>
                        </div>
                        <button type="button" class="del-rel-btn text-rose-600 hover:text-slate-800 p-2 bg-rose-50 hover:bg-rose-100 rounded-lg transition-colors border border-transparent hover:border-rose-400" data-id="${rel._id}" title="ลบรายชื่อ">
                            <svg class="w-3.5 h-3.5 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
                        </button>
                    </div>
                `;
            });
        }
    }

    const dropdownSection = document.getElementById('wp-guest-dropdown-section');
    if (!dropdownSection) return;

    let html = `<label class="block text-[10px] font-bold text-slate-600 uppercase tracking-widest mb-3">เลือกจากรายชื่อที่ลงทะเบียนไว้ <span class="${WPState.isFreeQuotaLocked ? 'text-amber-600' : 'text-emerald-600'} normal-case tracking-normal ml-1">(${WPState.isFreeQuotaLocked ? 'ใช้สิทธิ์ฟรีครบแล้ว • ใช้สิทธิ์ 50%' : 'ใช้โควต้าฟรี'})</span></label>`;

    if (WPState.relatives.length === 0) {
        html += `<div class="bg-white/80 backdrop-blur-xl shadow-lg border border-[#27aae1]/30 rounded-xl p-4 text-center"><p class="text-xs text-slate-700 font-medium">ยังไม่มีรายชื่อญาติในระบบ (กรุณาติดต่อ HR)</p></div>`;
    } else {
        const unaddedRelatives = WPState.relatives.filter(rel => !WPState.cart.find(c => c.fullName === rel.fullName));
        
        if (unaddedRelatives.length === 0) {
            html += `<div class="bg-white/80 backdrop-blur-xl shadow-lg border border-[#27aae1]/30 rounded-xl p-4 text-center"><p class="text-[11px] text-slate-700 font-medium">ไม่มีรายชื่อญาติที่สามารถเลือกได้แล้ว</p></div>`;
        } else {
            html += `<div class="space-y-2">`;
            unaddedRelatives.forEach(rel => {
                html += `
                    <div class="flex items-center justify-between p-3 bg-white/80 backdrop-blur-xl shadow-lg border border-[#27aae1]/30 rounded-xl shadow-sm hover:bg-white/60 transition-colors">
                        <div class="flex items-center gap-3">
                            <img src="${getImageUrl(rel.idCardImageUrl)}" class="w-10 h-6 object-cover rounded bg-white/10 border border-[#27aae1]/40 cursor-pointer hover:scale-110 transition-transform" onclick="openImageModal(this.src)" title="คลิกเพื่อขยายรูป">
                            <p class="text-xs font-bold text-[#0054a8]">${rel.fullName}</p>
                        </div>
                        <div class="flex items-center gap-2">
                            <button type="button" class="add-rel-cart-btn text-slate-800 bg-vana-cyan/10 hover:bg-cyan-500/20 border border-cyan-500/30 hover:border-cyan-400 p-2 rounded-lg shadow-sm transition-all transform hover:-translate-y-0.5" data-id="${rel._id}" title="เพิ่มเข้ารายการจอง">
                                <svg class="w-4 h-4 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M12 4v16m8-8H4"></path></svg>
                            </button>
                        </div>
                    </div>
                `;
            });
            html += `</div>`;
        }
    }
    
    if (WPState.isFreeQuotaLocked) {
        html += `<p class="text-[10px] text-amber-700 mt-2 font-bold">* ใช้สิทธิ์ฟรีครบตามโควตาแล้ว สามารถเพิ่มผู้ติดตามโดยใช้ <b>สิทธิ์ 50%</b> ได้</p>`;
    } else {
        html += `<p class="text-[10px] text-slate-600 mt-2">* หากใช้สิทธิ์ฟรีครบตามโควตาของเดือนนั้นแล้ว ระบบจะกำหนดเป็น <b>สิทธิ์ 50%</b> โดยอัตโนมัติ</p>`;
    }
    
    dropdownSection.innerHTML = html;
}

function renderRelativesCart() {
    const list = document.getElementById('wp-pending-rels-list');
    const container = document.getElementById('wp-pending-rels-container');
    const countLabel = document.getElementById('wp-pending-rel-count');
    
    if (!list || !container) return;
    list.innerHTML = '';
    
    if (WPState.relativesCart.length === 0) {
        container.classList.add('hidden');
    } else {
        container.classList.remove('hidden');
        if(countLabel) countLabel.textContent = WPState.relativesCart.length;
        
        WPState.relativesCart.forEach((item, index) => {
            list.innerHTML += `
                <div class="flex items-center justify-between p-2 bg-white/80 backdrop-blur-xl shadow-lg/60 border border-emerald-200 rounded-lg shadow-sm mb-1.5">
                    <div class="flex items-center gap-2">
                        <img src="${item.localUrl}" class="w-8 h-5 object-cover rounded border border-[#27aae1]/30">
                        <div>
                            <p class="text-[10px] font-bold text-emerald-800 leading-tight">${item.fullName}</p>
                            <p class="text-[9px] font-mono text-emerald-600">${item.idCardNumber}</p>
                        </div>
                    </div>
                    <button type="button" class="del-rel-cart-btn text-rose-600 hover:text-rose-600 p-1 bg-white/80 backdrop-blur-xl shadow-lg rounded transition-colors" data-index="${index}">
                        <svg class="w-3.5 h-3.5 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                    </button>
                </div>
            `;
        });
    }
    
    const countTopLabel = document.getElementById('wp-rel-count');
    if(countTopLabel) {
        const totalCount = WPState.relatives.length + WPState.relativesCart.length;
        countTopLabel.textContent = `${totalCount}/8`;
        
        const form = document.getElementById('wp-add-rel-form');
        const lockedMsg = document.getElementById('wp-locked-msg');
        if (totalCount >= 8) {
            if(form) form.classList.add('hidden');
            if(lockedMsg) lockedMsg.classList.remove('hidden');
        } else {
            if(form) form.classList.remove('hidden');
            if(lockedMsg) lockedMsg.classList.add('hidden');
        }
    }
}

function renderCart() {
    const list = document.getElementById('wp-cart-list');
    const countSpan = document.getElementById('wp-cart-count');
    if (countSpan) countSpan.textContent = WPState.cart.length;
    if (!list) return;
    
    list.innerHTML = '';

    let currentFreeUsedInCart = 0; 

    if (WPState.cart.length === 0) {
        list.innerHTML = '<p class="text-center text-xs text-slate-700 py-3">ยังไม่ได้เพิ่มผู้ติดตาม</p>';
    } else {
        let freeSpotsLeftDisplay = WPState.freeRemaining;
        
        WPState.cart.forEach((guest, index) => {
            let badge = '';
            if (guest.forceDiscount) {
                badge = WPState.isFreeQuotaLocked
                    ? '<span class="text-[9px] font-bold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-md border border-amber-200 shadow-sm whitespace-nowrap">สิทธิ์ 50% (ใช้สิทธิ์ครบแล้ว)</span>'
                    : '<span class="text-[9px] font-bold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-md border border-amber-200 shadow-sm whitespace-nowrap">สิทธิ์ 50%</span>';
            } else {
                if (isUnlimitedTier(WPState.tier)) {
                    badge = '<span class="text-[9px] font-bold bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-md border border-emerald-200 shadow-sm whitespace-nowrap">เข้าฟรี</span>';
                } else if (freeSpotsLeftDisplay > 0) {
                    badge = '<span class="text-[9px] font-bold bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-md border border-emerald-200 shadow-sm whitespace-nowrap">ฟรี (โควต้า)</span>';
                    freeSpotsLeftDisplay--;
                    currentFreeUsedInCart++;
                } else {
                    badge = '<span class="text-[9px] font-bold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-md border border-amber-200 shadow-sm whitespace-nowrap">สิทธิ์ 50% (ใช้สิทธิ์ครบแล้ว)</span>';
                }
            }

            const imgPreview = guest.localUrl ? guest.localUrl : getImageUrl(guest.idCardImageUrl);

            list.innerHTML += `
                <div class="flex items-center justify-between p-3 bg-white/80 backdrop-blur-xl shadow-lg border border-[#27aae1]/30 rounded-xl shadow-sm mb-2 last:mb-0 hover:bg-white/60 transition-colors">
                    <div class="flex items-center gap-3 w-full pr-2 overflow-hidden">
                        <img src="${imgPreview}" class="w-10 h-6 object-cover rounded bg-white/10 border border-[#27aae1]/40 shrink-0 cursor-pointer hover:scale-110 transition-transform" onclick="openImageModal(this.src)" title="คลิกดูรูป">
                        <div class="flex flex-col sm:flex-row sm:items-center justify-between w-full min-w-0 gap-2">
                            <div>
                                <p class="text-[11px] font-bold text-slate-800 truncate leading-tight">${guest.fullName}</p>
                                ${guest.idCardNumber ? `<p class="text-[9px] font-mono text-slate-600/70 leading-none mt-1">${guest.idCardNumber}</p>` : ''}
                            </div>
                            ${badge}
                        </div>
                    </div>
                    <button type="button" class="del-cart-btn shrink-0 text-slate-700 hover:text-slate-800 transition-colors p-2 bg-rose-50 hover:bg-rose-100 rounded-lg border border-transparent hover:border-rose-400" data-index="${index}">
                        <svg class="w-4 h-4 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                    </button>
                </div>
            `;
        });
    }

    const remainEl = document.getElementById('wp-free-remain');
    const totalEl = document.getElementById('wp-free-total');
    if (remainEl) {
        if (isUnlimitedTier(WPState.tier)) {
            remainEl.textContent = 'ไม่จำกัด';
            if (totalEl) totalEl.textContent = 'สิทธิ์';
        } else {
            const actualRemain = Math.max(0, WPState.freeRemaining - currentFreeUsedInCart);
            remainEl.textContent = actualRemain;
            if (totalEl) totalEl.textContent = 'สิทธิ์';
        }
    }

    if (WPState.tier === 'Tier1_Staff') renderRelativesList(); 
}

function renderHistory(bookings) {
    const list = document.getElementById('wp-history-list-modal');
    if (!list) return;
    
    list.innerHTML = '';
    
    if (bookings.length === 0) {
        list.innerHTML = '<div class="text-center p-6 bg-white/80 backdrop-blur-xl shadow-lg rounded-[2rem] border border-[#27aae1]/30"><p class="text-slate-700 text-sm font-medium">ยังไม่มีประวัติการจอง</p></div>';
        return;
    }

    bookings.forEach(b => {
        const d = new Date(b.visitDate).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
        
        let statusHtml = '';
        let cancelBtnHtml = '';
        let editBtnHtml = ''; 
        let urgentBadge = b.isUrgent ? `<span class="px-2 py-0.5 text-[9px] font-bold rounded-lg bg-rose-500/20 text-rose-700 border border-rose-200 shadow-sm animate-pulse ml-1">🚨 จองด่วน</span>` : '';
        
        const isCancelable = (b.status === 'Pending_Head' || b.status === 'Pending_HR' || b.status === 'Returned');

        if (b.status === 'Pending_Head') statusHtml = b.isT5Approval ? '<span class="px-2 py-0.5 text-[10px] font-bold rounded-lg bg-amber-100 text-amber-800 border border-amber-200 shadow-sm">รอฝ่ายบุคคลอนุมัติ</span>' : b.isExecutiveApproval ? '<span class="px-2 py-0.5 text-[10px] font-bold rounded-lg bg-sky-100 text-sky-700 border border-sky-200 shadow-sm">รอฝ่ายบุคคลอนุมัติ</span>' : '<span class="px-2 py-0.5 text-[10px] font-bold rounded-lg bg-yellow-100 text-yellow-700 border border-yellow-200 shadow-sm">รอหัวหน้าอนุมัติ</span>';
        else if (b.status === 'Pending_HR') statusHtml = '<span class="px-2 py-0.5 text-[10px] font-bold rounded-lg bg-orange-100 text-orange-700 border border-orange-200 shadow-sm">รอฝ่ายบุคคลอนุมัติ</span>';
        else if (b.status === 'Approved') statusHtml = '<span class="px-2 py-0.5 text-[10px] font-bold rounded-lg bg-emerald-100 text-emerald-700 border border-emerald-200 shadow-sm">อนุมัติเรียบร้อย</span>';
        else if (b.status === 'Rejected') statusHtml = `<span class="px-2 py-0.5 text-[10px] font-bold rounded-lg bg-rose-500/20 text-rose-700 border border-rose-200">ไม่อนุมัติ</span>`;
        else if (b.status === 'Cancelled') statusHtml = `<span class="px-2 py-0.5 text-[10px] font-bold rounded-lg bg-white/10 text-slate-600 border border-[#27aae1]/40">ยกเลิกรายการแล้ว</span>`;
        else if (b.status === 'Returned') statusHtml = `<span class="px-2 py-0.5 text-[10px] font-bold rounded-lg bg-amber-100 text-amber-700 border border-amber-200 animate-pulse">ส่งกลับให้แก้ไข</span>`; 
        
        if (isCancelable) {
            cancelBtnHtml = `<button class="cancel-wp-btn text-rose-600 hover:text-rose-700 underline font-bold text-[10px] mt-2 text-right block w-full" data-id="${b._id}">[ ยกเลิกคำขอ ]</button>`;
        }
        
        if (b.status === 'Returned') {
            editBtnHtml = `<button class="edit-wp-btn text-vana-cyan hover:text-slate-800 underline font-bold text-[11px] mt-2 text-right block w-full bg-vana-cyan/10 py-1.5 rounded-xl border border-vana-cyan/20 transition-colors" data-id="${b._id}">[ คลิกเพื่อแก้ไขคำขอใหม่ ]</button>`;
        }

        let guestsHtml = b.guests.map(g => {
            const bClass = g.ticketType === 'FREE' ? 'bg-emerald-100 text-emerald-700 border-emerald-200' : 'bg-amber-100 text-amber-700 border-amber-200';
            const bText = g.ticketType === 'FREE' ? 'ฟรี' : 'สิทธิ์ 50%';
            return `<div class="flex justify-between items-center text-xs py-2.5 border-b border-[#27aae1]/10 last:border-0">
                        <span class="text-[#0054a8] font-medium truncate pr-2 flex items-center gap-3">
                            <img src="${getImageUrl(g.idCardImageUrl)}" class="w-10 h-6 object-cover rounded border border-[#27aae1]/30 shrink-0 cursor-pointer hover:scale-110 transition-transform" onclick="openImageModal(this.src)" title="คลิกเพื่อขยายรูป">
                            ${g.fullName}
                        </span>
                        <span class="text-[9px] font-bold px-2 py-0.5 rounded-md border ${bClass} shrink-0">${bText}</span>
                    </div>`;
        }).join('');

        if (b.guests.length === 0) guestsHtml = '<p class="text-[11px] text-slate-700 italic">ไม่มีผู้ติดตาม</p>';

        list.innerHTML += `
            <div class="border border-[#27aae1]/30 rounded-3xl p-6 bg-white/80 backdrop-blur-xl shadow-lg shadow-xl hover:bg-white/60 transition-colors backdrop-blur-md ${b.status === 'Cancelled' ? 'opacity-60 grayscale-[50%]' : ''}">
                <div class="flex justify-between items-start mb-4">
                    <div>
                        <span class="text-[10px] font-black text-slate-700 uppercase tracking-widest">วันที่เข้าใช้บริการ</span>
                        <p class="font-bold text-slate-800 text-base mt-1">${d} ${urgentBadge}</p>
                    </div>
                    <div class="text-right">
                        ${statusHtml}
                        ${editBtnHtml}
                        ${cancelBtnHtml}
                    </div>
                </div>
                ${b.isUrgent && b.urgentReason ? `<div class="mt-3 bg-rose-50 border border-rose-200 p-3 rounded-xl mb-4 shadow-inner"><p class="text-[10px] font-bold text-rose-700 flex items-center gap-1.5">🚨 เหตุผลจองด่วน:</p><p class="text-xs text-rose-600 mt-1">${b.urgentReason}</p></div>` : ''}
                ${(b.status === 'Rejected' || b.status === 'Returned') && b.rejectReason ? `<p class="text-[10px] ${b.status === 'Returned' ? 'text-amber-700 bg-amber-50 border-amber-200' : 'text-rose-700 bg-rose-50 border-rose-200'} font-bold mb-4 p-3 rounded-xl border shadow-inner">${b.rejectReason}</p>` : ''}
                <div class="flex gap-2.5 mb-4">
                    <span class="text-[10px] bg-blue-100 text-blue-700 px-3 py-1.5 rounded-lg font-bold border border-blue-500/30">พนักงานเข้า: ${b.isEmployeeEntering ? 'ใช่' : 'ไม่'}</span>
                    <span class="text-[10px] bg-white/10 text-slate-600 px-3 py-1.5 rounded-lg font-bold border border-[#27aae1]/40">ผู้ติดตาม: ${b.guests.length}</span>
                </div>
                <div class="bg-white/10 p-4 rounded-xl border border-[#27aae1]/10 shadow-inner">
                    ${guestsHtml}
                </div>
            </div>
        `;
    });
}

window.loadWaterparkHistory = loadWaterparkDashboard;

if (typeof window.openWpHistoryModal !== 'function') {
    window.openWpHistoryModal = function() {
        if (typeof switchTab === 'function') switchTab('tab-history');
    };
}
if (typeof window.closeWpHistoryModal !== 'function') {
    window.closeWpHistoryModal = function() {
        if (typeof switchTab === 'function') switchTab('tab-booking');
    };
}

function setupEventListeners() {
    
    const toggleFreeformBtn = document.getElementById('wp-toggle-freeform-btn');
    const closeFreeformBtn = document.getElementById('wp-close-freeform-btn');
    const freeformSection = document.getElementById('wp-guest-freeform-section');
    const toggleContainer = document.getElementById('wp-toggle-freeform-container');

    function getPendingFreeformState() {
        const isOpen = Boolean(freeformSection && !freeformSection.classList.contains('hidden'));
        const name = (document.getElementById('wp-guest-name')?.value || '').trim();
        const idCardNo = (document.getElementById('wp-guest-idcard-no')?.value || '').trim();
        const idCardExp = document.getElementById('wp-guest-idcard-expiry')?.value || '';
        const file = document.getElementById('wp-guest-idcard')?.files?.[0] || null;
        const discountBtn = document.getElementById('wp-btn-add-guest-discount');
        const hasBothTicketButtons = Boolean(discountBtn && !discountBtn.classList.contains('hidden'));
        const hasAnyInput = isOpen && Boolean(name || idCardNo || idCardExp || file);
        const isComplete = isOpen && Boolean(name && idCardNo && idCardExp && file);
        return { isOpen, hasAnyInput, isComplete, name, idCardNo, idCardExp, file, hasBothTicketButtons };
    }

    function updatePendingFreeformIndicator() {
        const banner = document.getElementById('wp-freeform-pending-reminder');
        const textEl = document.getElementById('wp-freeform-pending-text');
        const addBtn = document.getElementById('wp-btn-add-guest');
        if (!banner || !textEl) return;
        const state = getPendingFreeformState();
        if (addBtn) {
            addBtn.classList.toggle('ring-2', state.isComplete);
            addBtn.classList.toggle('ring-amber-400', state.isComplete);
        }
        if (!state.hasAnyInput) {
            banner.classList.add('hidden');
            return;
        }
        banner.classList.remove('hidden');
        banner.className = 'mt-6 mb-2 p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold flex items-center gap-2 shadow-sm';
        if (state.isComplete && state.hasBothTicketButtons) {
            textEl.textContent = 'กรอกข้อมูลผู้ติดตามครบแล้ว กรุณากดเลือก "เพิ่มเข้ารายการจอง (ใช้โควต้าฟรี)" หรือ "เพิ่ม (สิทธิ์ 50%)" ด้านบนก่อนกดยืนยันการจอง';
        } else if (state.isComplete) {
            textEl.textContent = 'กรอกข้อมูลผู้ติดตามครบแล้ว กรุณากดปุ่ม "เพิ่มเข้ารายการจอง" ด้านบนก่อนกดยืนยันการจอง (เพื่อให้เพิ่มรายชื่อคนอื่นต่อได้)';
        } else {
            textEl.textContent = 'คุณกรอกข้อมูลผู้ติดตามค้างไว้ยังไม่ครบ กรุณากรอกให้ครบแล้วกด "เพิ่มเข้ารายการจอง" (หรือกด ✕ ปิดกล่องหากไม่ต้องการเพิ่ม)';
        }
    }

    function flashFreeformAttention(el) {
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('ring-4', 'ring-rose-400', 'transition-all');
        setTimeout(() => el.classList.remove('ring-4', 'ring-rose-400'), 2200);
    }

    ['wp-guest-name', 'wp-guest-idcard-no', 'wp-guest-idcard-expiry', 'wp-guest-idcard'].forEach(id => {
        const el = document.getElementById(id);
        el?.addEventListener('input', updatePendingFreeformIndicator);
        el?.addEventListener('change', updatePendingFreeformIndicator);
    });

    toggleFreeformBtn?.addEventListener('click', () => {
        freeformSection.classList.remove('hidden');
        toggleContainer.classList.add('hidden');
        updatePendingFreeformIndicator();
    });

    closeFreeformBtn?.addEventListener('click', () => {
        const nameEl = document.getElementById('wp-guest-name');
        const idNoEl = document.getElementById('wp-guest-idcard-no');
        const expEl = document.getElementById('wp-guest-idcard-expiry');
        const fileEl = document.getElementById('wp-guest-idcard');
        if (nameEl) nameEl.value = '';
        if (idNoEl) idNoEl.value = '';
        if (expEl) expEl.value = '';
        if (fileEl) fileEl.value = '';
        freeformSection.classList.add('hidden');
        toggleContainer.classList.remove('hidden');
        updatePendingFreeformIndicator();
    });

    // นำเข้าตะกร้าญาติ (เตรียมบันทึก) - รองรับทั้งกดปุ่มและการกด Enter ในฟอร์ม
    const handleAddRelToCart = async (e) => {
        e.preventDefault();
        
        const nameInput = document.getElementById('wp-rel-name').value.trim();
        const idCardNoInput = document.getElementById('wp-rel-idcard-no').value.trim();
        const idCardExpInput = document.getElementById('wp-rel-idcard-expiry').value;
        const fileInput = document.getElementById('wp-rel-idcard');
        const file = fileInput.files[0];
        
        if (!nameInput || !idCardNoInput || !file) return showNotification('กรุณากรอกข้อมูลและแนบรูปให้ครบถ้วน', 'error');
        if (!/^\d{13}$/.test(idCardNoInput)) return showNotification('เลขบัตรประชาชนต้องเป็นตัวเลข 13 หลัก', 'error');
        if (file.size > 4 * 1024 * 1024) return showNotification('ขนาดไฟล์รูปภาพต้องไม่เกิน 4 MB', 'error');
        
        const totalCount = WPState.relatives.length + WPState.relativesCart.length;
        if (totalCount >= 8) return showNotification('โควต้าลงทะเบียนญาติครบ 8 คนแล้ว', 'error');

        showNotification('กำลังประมวลผลรูปภาพและประทับลายน้ำ (PDPA)...', 'info');
        let watermarked;
        try {
            watermarked = await addWatermarkToImage(file);
        } catch (imgErr) {
            return showNotification(imgErr.message || 'ไม่สามารถอ่านไฟล์รูปภาพนี้ได้ กรุณาเลือกไฟล์ JPG/PNG', 'error');
        }

        WPState.relativesCart.push({
            fullName: nameInput,
            idCardNumber: idCardNoInput,
            idCardExpiry: idCardExpInput,
            file: watermarked.file,
            localUrl: watermarked.url
        });

        document.getElementById('wp-rel-name').value = '';
        document.getElementById('wp-rel-idcard-no').value = '';
        document.getElementById('wp-rel-idcard-expiry').value = '';
        fileInput.value = '';
        
        renderRelativesCart();
    };
    const relForm = document.getElementById('wp-add-rel-form');
    if (relForm) relForm.addEventListener('submit', handleAddRelToCart);
    else document.getElementById('wp-btn-add-rel')?.addEventListener('click', handleAddRelToCart);

    // กดลบออกจากตะกร้าญาติ
    document.addEventListener('click', (e) => {
        if (e.target.matches('.del-rel-cart-btn') || e.target.closest('.del-rel-cart-btn')) {
            const btn = e.target.closest('.del-rel-cart-btn');
            const index = parseInt(btn.dataset.index);
            URL.revokeObjectURL(WPState.relativesCart[index].localUrl); // Free memory
            WPState.relativesCart.splice(index, 1);
            renderRelativesCart();
        }
    });

    // กดยืนยันอัปโหลดลงทะเบียนญาติทั้งหมด (อัปโหลดขนานสูงสุด 3 รายการพร้อมกัน + แสดงความคืบหน้า)
    document.getElementById('wp-btn-save-all-rels')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (btn.disabled || btn.dataset.isProcessing === 'true') return;
        if (WPState.relativesCart.length === 0) return;

        btn.dataset.isProcessing = 'true';
        const batch = [...WPState.relativesCart];
        const total = batch.length;
        let successCount = 0;
        const failedItems = [];
        let firstError = null;

        setButtonProgress(btn, `กำลังบันทึก 0/${total} รายการ...`);

        try {
            await runWithConcurrency(batch, 3, async (item) => {
                try {
                    if (!item.uploadedImageUrl) {
                        const formData = new FormData();
                        formData.append('image', item.file);
                        const uploadRes = await apiCall('/api/upload', 'POST', formData);
                        item.uploadedImageUrl = uploadRes.imageUrl;
                    }
                    await apiCall('/api/waterpark/relatives', 'POST', {
                        username: currentUser.username,
                        fullName: item.fullName,
                        idCardNumber: item.idCardNumber,
                        idCardExpiry: item.idCardExpiry,
                        idCardImageUrl: item.uploadedImageUrl
                    });
                    if (item.localUrl) URL.revokeObjectURL(item.localUrl);
                    successCount++;
                    setButtonProgress(btn, `กำลังบันทึก ${successCount}/${total} รายการ...`);
                } catch (itemErr) {
                    failedItems.push(item);
                    if (!firstError) firstError = itemErr;
                }
            });

            WPState.relativesCart = failedItems;
            renderRelativesCart();
            if (successCount > 0) loadWaterparkDashboard();

            if (failedItems.length === 0) {
                showNotification(`ลงทะเบียนญาติสำเร็จ ${successCount} รายการ`, 'success');
            } else if (successCount > 0) {
                showNotification(`บันทึกสำเร็จ ${successCount}/${total} รายการ (ค้างอีก ${failedItems.length} รายการ: ${firstError?.message || 'ลองกดบันทึกอีกครั้ง'})`, 'error');
            } else {
                showNotification(firstError?.message || 'บันทึกรายชื่อไม่สำเร็จ กรุณาลองใหม่', 'error');
            }
        } catch (err) {
            renderRelativesCart();
            if (successCount > 0) loadWaterparkDashboard();
            showNotification(err.message, 'error');
        } finally {
            showLoadingButton(btn, false, 'บันทึกรายชื่อทั้งหมดสู่ระบบ');
            btn.dataset.isProcessing = 'false';
        }
    });

    // ระบบจองสิทธิ์
    document.addEventListener('click', async (e) => {
        if (e.target.matches('.add-rel-cart-btn') || e.target.closest('.add-rel-cart-btn')) {
            const btn = e.target.closest('.add-rel-cart-btn');
            const relId = btn.dataset.id;
            const relData = WPState.relatives.find(r => r._id === relId);
            if (relData) {
                if (WPState.cart.find(c => c.fullName === relData.fullName)) return showNotification('เพิ่มรายชื่อนี้ไปแล้ว', 'error');
                WPState.cart.push({ 
                    fullName: relData.fullName, 
                    idCardNumber: relData.idCardNumber, 
                    idCardExpiry: relData.idCardExpiry, 
                    idCardImageUrl: relData.idCardImageUrl, 
                    forceDiscount: false 
                });
                renderCart();
            }
        }
        else if (e.target.matches('.del-rel-btn') || e.target.closest('.del-rel-btn')) {
            const btn = e.target.closest('.del-rel-btn');
            if(confirm('ยืนยันการลบรายชื่อญาตินี้?')) {
                try {
                    await apiCall(`/api/waterpark/relatives/${btn.dataset.id}`, 'DELETE');
                    loadWaterparkDashboard();
                } catch(err) { showNotification(err.message, 'error'); }
            }
        }
        else if (e.target.matches('.del-cart-btn') || e.target.closest('.del-cart-btn')) {
            const btn = e.target.closest('.del-cart-btn');
            WPState.cart.splice(btn.dataset.index, 1);
            renderCart();
        }
        else if (e.target.matches('.cancel-wp-btn')) {
            const cancelBtn = e.target;
            if (cancelBtn.disabled || cancelBtn.dataset.isProcessing === 'true') return;
            const id = cancelBtn.dataset.id;
            if(confirm('คุณแน่ใจหรือไม่ที่จะ "ยกเลิกคำขอ" จองสวนน้ำรายการนี้?')) {
                cancelBtn.dataset.isProcessing = 'true';
                cancelBtn.disabled = true;
                try {
                    await apiCall(`/api/waterpark/cancel/${id}`, 'PUT');
                    showNotification('ยกเลิกคำขอสำเร็จ', 'success');
                    loadWaterparkDashboard();
                } catch(err) {
                    showNotification(err.message, 'error');
                    cancelBtn.dataset.isProcessing = 'false';
                    cancelBtn.disabled = false;
                }
            }
        }
        else if (e.target.matches('.edit-wp-btn') || e.target.closest('.edit-wp-btn')) {
            const btn = e.target.closest('.edit-wp-btn') || e.target;
            const id = btn.dataset.id;
            const booking = WPState.allBookings.find(b => b._id === id);
            
            if(booking) {
                WPState.editingBookingId = id;
                const oldVisitStr = booking.visitDate.split('T')[0];
                WPState.editingOldMonthKey = oldVisitStr.slice(0, 7);
                WPState.editingOldFreeCount = typeof booking.totalFreeGuestsUsed === 'number'
                    ? booking.totalFreeGuestsUsed
                    : (booking.guests || []).filter(g => g.ticketType === 'FREE').length;
                document.getElementById('wp-visit-date').value = oldVisitStr;
                document.getElementById('wp-emp-enter').checked = booking.isEmployeeEntering;
                
                checkUrgentDate(); 
                if (booking.isUrgent && booking.urgentReason) {
                    const reasonInput = document.getElementById('wp-urgent-reason');
                    if(reasonInput) reasonInput.value = booking.urgentReason;
                }

                WPState.cart = booking.guests.map(g => ({
                    fullName: g.fullName,
                    idCardNumber: g.idCardNumber,
                    idCardExpiry: g.idCardExpiry,
                    idCardImageUrl: g.idCardImageUrl,
                    forceDiscount: g.ticketType === '50_DISCOUNT'
                }));

                recalculateQuotaForSelectedDate();
                closeWpHistoryModal();
                window.scrollTo({ top: 0, behavior: 'smooth' }); 
                
                const submitBtn = document.getElementById('wp-btn-submit');
                submitBtn.innerHTML = '<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path></svg> บันทึกการแก้ไขคำขอ';
                submitBtn.classList.remove('bg-cyan-600', 'hover:bg-cyan-700', 'shadow-cyan-200');
                submitBtn.classList.add('bg-amber-500', 'hover:bg-amber-600', 'shadow-amber-200');
                
                showNotification('ดึงข้อมูลคำขอมาที่ฟอร์มแล้ว กรุณาแก้ไขและกดยืนยันใหม่', 'success');
            }
        }
    });

    async function handleAddFreeformGuest(isDiscount) {
        const btnId = isDiscount ? 'wp-btn-add-guest-discount' : 'wp-btn-add-guest';
        const btn = document.getElementById(btnId);
        
        const nameInput = document.getElementById('wp-guest-name').value.trim();
        const idCardNoInput = document.getElementById('wp-guest-idcard-no').value.trim();
        const idCardExpInput = document.getElementById('wp-guest-idcard-expiry').value;
        const fileInput = document.getElementById('wp-guest-idcard');
        const file = fileInput.files[0];
        
        if (!nameInput || !idCardNoInput || !idCardExpInput || !file) { showNotification('กรุณากรอกข้อมูลและแนบรูปให้ครบถ้วน', 'error'); return false; }
        if (!/^\d{13}$/.test(idCardNoInput)) { showNotification('เลขบัตรต้องเป็นตัวเลข 13 หลัก', 'error'); return false; }
        if (WPState.cart.find(c => c.fullName === nameInput)) { showNotification('เพิ่มรายชื่อนี้ไปแล้ว', 'error'); return false; }
        if (file.size > 4 * 1024 * 1024) { showNotification('ขนาดไฟล์รูปภาพต้องไม่เกิน 4 MB', 'error'); return false; }

        let forceDisc = isDiscount;
        if (btnId === 'wp-btn-add-guest' && btn.dataset.forceDiscount === 'true') forceDisc = true;

        showNotification('กำลังประมวลผลรูปภาพและประทับลายน้ำ (PDPA)...', 'info');
        let watermarked;
        try {
            watermarked = await addWatermarkToImage(file);
        } catch (imgErr) {
            showNotification(imgErr.message || 'ไม่สามารถอ่านไฟล์รูปภาพนี้ได้ กรุณาเลือกไฟล์ JPG/PNG', 'error');
            return false;
        }

        WPState.cart.push({ 
            fullName: nameInput, 
            idCardNumber: idCardNoInput, 
            idCardExpiry: idCardExpInput, 
            file: watermarked.file, // เก็บไฟล์เพื่อรออัปโหลดรวดเดียว
            localUrl: watermarked.url,
            forceDiscount: forceDisc 
        });
        
        document.getElementById('wp-guest-name').value = '';
        document.getElementById('wp-guest-idcard-no').value = '';
        document.getElementById('wp-guest-idcard-expiry').value = '';
        fileInput.value = '';
        
        freeformSection.classList.add('hidden');
        toggleContainer.classList.remove('hidden');

        renderCart();
        updatePendingFreeformIndicator();
        return true;
    }

    document.getElementById('wp-btn-add-guest')?.addEventListener('click', () => handleAddFreeformGuest(false));
    document.getElementById('wp-btn-add-guest-discount')?.addEventListener('click', () => handleAddFreeformGuest(true));

    // ยืนยันการจองสิทธิ์ (อัปโหลดรูปรวดเดียว)
    document.getElementById('wp-btn-submit')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (btn.disabled || btn.dataset.isProcessing === 'true') return;
        
        const visitDate = document.getElementById('wp-visit-date').value;
        const isEmployeeEntering = document.getElementById('wp-emp-enter').checked;
        const urgentReason = document.getElementById('wp-urgent-reason')?.value || ''; 

        if (!visitDate) return showNotification('กรุณาเลือกวันที่เข้าใช้บริการ', 'error');

        const rules = WPState.bookingRules || {};
        if (rules.wpBookingEnabled === false) {
            return showNotification('เมนูจองสิทธิ์เข้าสวนน้ำปิดให้บริการชั่วคราว', 'error');
        }
        if (rules.bookingHoursEnabled !== false && rules.isWithinBookingHours === false) {
            return showNotification(`ระบบเปิดให้จองสิทธิ์ได้ตั้งแต่เวลา ${rules.bookingOpenTime || '08:00'}–${rules.bookingCloseTime || '17:00'} น. เท่านั้น`, 'error');
        }
        const bounds = getEffectiveBookingBounds();
        const diffDays = diffDaysJS(bounds.serverDateStr, visitDate);
        if (diffDays <= 0) {
            return showNotification('ไม่สามารถจองวันที่ผ่านมาแล้วหรือวันเดียวกันได้ กรุณาจองล่วงหน้าอย่างน้อย 1 วัน', 'error');
        }
        if (!bounds.isBeforeNoon && diffDays < 2) {
            return showNotification(`เลยเวลา 12.00 น. แล้ว ไม่สามารถจองใช้สิทธิ์สำหรับวันถัดไปได้ กรุณาจองล่วงหน้าอย่างน้อย 2 วัน (ตั้งแต่วันที่ ${formatThaiShortDate(bounds.minVisitDate)} เป็นต้นไป)`, 'error');
        }
        if (diffDays > 30) {
            return showNotification('สามารถจองล่วงหน้าได้ไม่เกิน 30 วัน นับจากวันที่ทำรายการจอง', 'error');
        }
        if (diffDays < 3 && urgentReason.trim() === '') {
            return showNotification('กรุณาระบุเหตุผลการจองด่วน (กล่องสีแดงด้านบน) ก่อนยืนยัน', 'error');
        }

        // ตรวจสอบกรณีกรอกข้อมูลผู้ติดตามค้างไว้แต่ลืมกด "เพิ่มเข้ารายการจอง" (ห้ามกดผ่าน เผื่อผู้ใช้ต้องการเพิ่มคนอื่นต่อ)
        const pendingFreeform = getPendingFreeformState();
        if (pendingFreeform.hasAnyInput) {
            if (!pendingFreeform.isComplete) {
                flashFreeformAttention(document.getElementById('wp-freeform-box'));
                return showNotification('คุณกรอกข้อมูลผู้ติดตามค้างไว้ยังไม่ครบ กรุณากรอกให้ครบแล้วกด "เพิ่มเข้ารายการจอง" (หรือกด ✕ ปิดกล่องหากไม่ต้องการเพิ่ม)', 'error');
            }
            flashFreeformAttention(document.getElementById('wp-btn-add-guest'));
            if (pendingFreeform.hasBothTicketButtons) {
                return showNotification('พบข้อมูลผู้ติดตามที่ยังไม่ได้เพิ่มเข้ารายการจอง กรุณากดเลือกว่าจะใช้ "โควต้าฟรี" หรือ "สิทธิ์ 50%" ก่อนยืนยันการจอง', 'error');
            }
            return showNotification('พบข้อมูลผู้ติดตามที่ยังไม่ได้กด "เพิ่มเข้ารายการจอง" กรุณากดปุ่ม "เพิ่มเข้ารายการจอง" ด้านบนก่อนยืนยันการจอง (หรือกด ✕ ปิดกล่องหากไม่ต้องการเพิ่ม)', 'error');
        }

        if (!isEmployeeEntering && WPState.cart.length === 0) {
            return showNotification('กรุณาเพิ่มพนักงาน หรือ ผู้ติดตาม อย่างน้อย 1 คน', 'error');
        }

        btn.dataset.isProcessing = 'true';
        showLoadingButton(btn, true);

        try {
            // อัปโหลดรูปเฉพาะอันที่เพิ่มเข้ามาใหม่แบบขนานสูงสุด 3 รูปพร้อมกัน + แสดงความคืบหน้า
            const guestsToUpload = WPState.cart.filter(g => g.file);
            if (guestsToUpload.length > 0) {
                let uploadedCount = 0;
                setButtonProgress(btn, `กำลังอัปโหลดรูป 0/${guestsToUpload.length}...`);
                await runWithConcurrency(guestsToUpload, 3, async (guest) => {
                    const formData = new FormData();
                    formData.append('image', guest.file);
                    const uploadRes = await apiCall('/api/upload', 'POST', formData);
                    guest.idCardImageUrl = uploadRes.imageUrl;
                    if (guest.localUrl) URL.revokeObjectURL(guest.localUrl);
                    delete guest.file;
                    delete guest.localUrl;
                    uploadedCount++;
                    setButtonProgress(btn, `กำลังอัปโหลดรูป ${uploadedCount}/${guestsToUpload.length}...`);
                });
            }
            setButtonProgress(btn, WPState.editingBookingId ? 'กำลังบันทึกการแก้ไข...' : 'กำลังยืนยันการจองสิทธิ์...');

            if (WPState.editingBookingId) {
                await apiCall(`/api/waterpark/book/${WPState.editingBookingId}`, 'PUT', { username: currentUser.username, visitDate, isEmployeeEntering, guests: WPState.cart, urgentReason });
                showNotification('แก้ไขคำขอเข้าสวนน้ำสำเร็จ รอการอนุมัติ');
                WPState.editingBookingId = null;
                WPState.editingOldMonthKey = null;
                WPState.editingOldFreeCount = 0;
                const submitBtn = document.getElementById('wp-btn-submit');
                submitBtn.innerHTML = '<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg> ยืนยันการจองสิทธิ์';
                submitBtn.classList.add('bg-cyan-600', 'hover:bg-cyan-700', 'shadow-cyan-200');
                submitBtn.classList.remove('bg-amber-500', 'hover:bg-amber-600', 'shadow-amber-200');
            } else {
                await apiCall('/api/waterpark/book', 'POST', { username: currentUser.username, visitDate, isEmployeeEntering, guests: WPState.cart, urgentReason });
                showNotification('จองสิทธิ์เข้าสวนน้ำสำเร็จ รอการอนุมัติ');
            }
            
            const resetBounds = getEffectiveBookingBounds();
            const prefDate = addDaysJS(resetBounds.serverDateStr, 3);
            document.getElementById('wp-visit-date').value = prefDate >= resetBounds.minVisitDate ? prefDate : resetBounds.minVisitDate;
            const uContainer = document.getElementById('urgent-reason-container');
            if(uContainer) uContainer.classList.add('hidden');
            const uInput = document.getElementById('wp-urgent-reason');
            if (uInput) uInput.value = '';

            WPState.cart = [];
            renderCart();
            loadWaterparkDashboard();
        } catch(err) { 
            showNotification(err.message, 'error'); 
        } finally {
            const resetLabel = WPState.editingBookingId
                ? '<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path></svg> บันทึกการแก้ไขคำขอ'
                : '<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg> ยืนยันการจองสิทธิ์';
            showLoadingButton(btn, false, resetLabel);
            btn.dataset.isProcessing = 'false';
        }
    });
}

function injectImageModal() {
    if (document.getElementById('image-zoom-modal')) return;
    const modalHTML = `
    <div id="image-zoom-modal" class="hidden fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[9999] flex items-center justify-center transition-opacity opacity-0 cursor-pointer" onclick="closeImageModal()">
        <div class="relative mx-4 flex flex-col items-center" onclick="event.stopPropagation()">
            <div class="relative">
                <button class="absolute -top-3 -right-3 bg-white text-slate-800 rounded-full border border-slate-200 border border-slate-200 p-1.5 shadow-lg hover:bg-rose-100 transition-colors z-10 border border-slate-600" onclick="closeImageModal()">
                    <svg class="w-4 h-4 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                </button>
                <img id="image-zoom-target" src="" class="max-w-[280px] sm:max-w-[350px] max-h-[40vh] object-contain rounded-xl shadow-2xl scale-95 transition-transform duration-300 bg-white/10">
            </div>
        </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', modalHTML);
}

window.openImageModal = function(src) {
    const modal = document.getElementById('image-zoom-modal');
    const target = document.getElementById('image-zoom-target');
    if(!modal || !target) return;
    target.src = src;
    modal.classList.remove('hidden');
    void modal.offsetWidth;
    modal.classList.remove('opacity-0');
    target.classList.remove('scale-95');
    target.classList.add('scale-100');
}

window.closeImageModal = function() {
    const modal = document.getElementById('image-zoom-modal');
    const target = document.getElementById('image-zoom-target');
    if(!modal) return;
    modal.classList.add('opacity-0');
    target.classList.remove('scale-100');
    target.classList.add('scale-95');
    setTimeout(() => {
        modal.classList.add('hidden');
        target.src = '';
    }, 300);
}

function showNotification(msg, type='success') { 
    const el = document.getElementById('notification');
    if(!el) { alert(msg); return; }
    document.getElementById('notification-message').innerHTML = msg.replace(/\n/g, '<br>');
    el.classList.remove('bg-slate-800', 'bg-red-500', 'bg-emerald-500', 'bg-sky-600', 'hidden');
    if (type === 'error') el.classList.add('bg-red-500');
    else if (type === 'info') el.classList.add('bg-sky-600');
    else el.classList.add('bg-emerald-500');
    setTimeout(() => el.classList.add('hidden'), 5000);
}

function showLoadingButton(button, isLoading, originalHTML = '') { 
    if (!button) return;
    if (isLoading) { 
        if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML; 
        button.disabled = true; 
        button.innerHTML = `<div class="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin mx-auto"></div>`; 
    } else { 
        button.disabled = false; 
        button.innerHTML = originalHTML || button.dataset.originalHtml || 'Submit'; 
        button.dataset.originalHtml = ''; 
    }
}

function setButtonProgress(button, text) {
    if (!button) return;
    if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
    button.disabled = true;
    button.innerHTML = `<span class="inline-flex items-center justify-center gap-2"><span class="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin inline-block"></span><span>${text}</span></span>`;
}

async function runWithConcurrency(items, limit, workerFn) {
    let nextIdx = 0;
    const concurrency = Math.max(1, Math.min(limit, items.length));
    const workers = Array.from({ length: concurrency }, async () => {
        while (nextIdx < items.length) {
            const currentIdx = nextIdx++;
            await workerFn(items[currentIdx], currentIdx);
        }
    });
    await Promise.all(workers);
}

function getImageUrl(url) {
    if(!url) return '';
    if(url.startsWith('http') || url.startsWith('data:')) return url;
    return `${API_BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

// ================= WATERMARK PDPA + AUTO RESIZE =================
async function addWatermarkToImage(file) {
    return new Promise((resolve, reject) => {
        const MAX_DIM = 1280;
        const img = new Image();
        const sourceUrl = URL.createObjectURL(file);

        const cleanupSource = () => {
            try { URL.revokeObjectURL(sourceUrl); } catch (_) {}
        };

        img.onerror = () => {
            cleanupSource();
            reject(new Error('รูปแบบรูปภาพไม่รองรับ (แนะนำ JPG หรือ PNG)'));
        };

        img.onload = () => {
            try {
                let targetW = img.width;
                let targetH = img.height;
                if (targetW > MAX_DIM || targetH > MAX_DIM) {
                    const scale = Math.min(MAX_DIM / targetW, MAX_DIM / targetH);
                    targetW = Math.round(targetW * scale);
                    targetH = Math.round(targetH * scale);
                }

                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                canvas.width = targetW;
                canvas.height = targetH;
                ctx.drawImage(img, 0, 0, targetW, targetH);
                cleanupSource();

                const minDim = Math.min(canvas.width, canvas.height);
                const fontSize = Math.max(18, Math.floor(minDim * 0.055));
                ctx.font = `bold ${fontSize}px Sarabun, sans-serif`;
                ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
                ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.1));

                ctx.translate(canvas.width / 2, canvas.height / 2);
                ctx.rotate(-Math.PI / 4);

                const text = 'ใช้สำหรับแนบขอสวัสดิการ Vana Nava เท่านั้น';
                ctx.strokeText(text, 0, 0);
                ctx.fillText(text, 0, 0);

                ctx.strokeText(text, 0, canvas.height / 2);
                ctx.fillText(text, 0, canvas.height / 2);

                ctx.strokeText(text, 0, -canvas.height / 2);
                ctx.fillText(text, 0, -canvas.height / 2);

                canvas.toBlob((blob) => {
                    if (!blob) return reject(new Error('ไม่สามารถประมวลผลรูปภาพได้'));
                    const jpgName = (file.name || 'idcard.jpg').replace(/\.[^.]+$/, '') + '.jpg';
                    const newFile = new File([blob], jpgName, { type: 'image/jpeg', lastModified: Date.now() });
                    resolve({ file: newFile, url: URL.createObjectURL(blob) });
                }, 'image/jpeg', 0.80);
            } catch (err) {
                cleanupSource();
                reject(err);
            }
        };

        img.src = sourceUrl;
    });
}
// ================================================================
// ==========================================
// 📈 TRACKER WIDGET (LIFF)
// ==========================================
function renderWaterparkTrackerWidget() {
    const trackingWidget = document.getElementById('wp-tracking-widget');
    if (!trackingWidget) return;

    const rules = WPState.bookingRules || {};
    if (rules.wpBookingEnabled === false && rules.wpHistoryEnabled === false) {
        trackingWidget.innerHTML = '';
        trackingWidget.classList.add('hidden');
        return;
    }

    if (!WPState.allBookings || WPState.allBookings.length === 0) {
        trackingWidget.innerHTML = '';
        trackingWidget.classList.add('hidden');
        return;
    }

    // Filter active bookings (Pending_Head, Pending_HR, Approved for today or future in Bangkok timezone)
    const todayStr = getBangkokTodayPartsJS().dateStr;
    let activeBookings = WPState.allBookings.filter(b => {
        if (b.status !== 'Pending_Head' && b.status !== 'Pending_HR' && b.status !== 'Approved') return false;
        const bDateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(b.visitDate));
        return bDateStr >= todayStr;
    });

    // Only show the most recent 1-2 active bookings to save space
    activeBookings = activeBookings.slice(0, 2);

    if (activeBookings.length === 0) {
        trackingWidget.innerHTML = '';
        trackingWidget.classList.add('hidden');
        return;
    }

    let html = '';
    activeBookings.forEach(booking => {
        const visitDateObj = new Date(booking.visitDate);
        const visitDateStr = visitDateObj.toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
        
        let progressPercent = '0%';
        let step2Active = false;
        let step3Active = false;

        if (booking.status === 'Pending_Head') {
            progressPercent = '0%';
        } else if (booking.status === 'Pending_HR') {
            progressPercent = '33.33%';
            step2Active = true;
        } else if (booking.status === 'Approved') {
            progressPercent = '66.66%';
            step2Active = true;
            step3Active = true;
        }
        
        const cyanBg = 'background-color: #27aae1; color: white; border-color: #27aae1;';
        const grayBg = 'background-color: white; color: #94a3b8; border-color: #cbd5e1;';
        const cyanText = 'color: #27aae1;';
        const grayText = 'color: #94a3b8;';

        html += `
        <div class="bg-white/90 backdrop-blur-md border border-[#27aae1]/30 p-5 rounded-3xl shadow-lg relative overflow-hidden mb-4">
            <div class="absolute bottom-0 left-0 right-0 h-16 opacity-20 pointer-events-none" style="background: radial-gradient(circle at 50% 100%, #27aae1 0%, transparent 70%);"></div>
            
            <div class="mb-8 relative z-10">
                <h3 class="text-[#0054a8] font-bold text-lg flex items-center gap-2">🎟️ คำขอเข้าสวนน้ำ Vana Nava</h3>
                <p class="text-slate-500 text-xs mt-1 ml-7">วันที่เข้า: <span class="font-bold text-slate-700">${visitDateStr}</span></p>
            </div>
            
            <div class="relative w-full mx-auto mt-12 mb-2 px-2">
                
                <div class="absolute top-3 left-3 right-3 h-1.5 bg-slate-200 rounded-full z-0"></div>
                <div class="absolute top-3 left-3 h-1.5 bg-[#27aae1] rounded-full z-0 transition-all duration-1000" style="width: ${progressPercent};"></div>
                
                <!-- Swimmer Animation -->
                <div class="absolute top-[-22px] z-20 drop-shadow-md transition-all duration-1000" style="left: calc(${progressPercent} + 0px); margin-left: -12px;">
                    <span class="text-3xl">🏊‍♂️</span>
                </div>

                <div class="flex justify-between relative z-10">
                    <div class="flex flex-col items-center" style="width: 55px;">
                        <div class="w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm shadow-md border-2" style="${cyanBg}">1</div>
                        <div class="mt-2 text-[10px] font-bold text-center whitespace-nowrap" style="${cyanText}">ส่งคำขอ</div>
                    </div>
                    <div class="flex flex-col items-center" style="width: 55px;">
                        <div class="w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm shadow-md border-2 transition-all duration-700 delay-300" style="${step2Active ? cyanBg : grayBg}">2</div>
                        <div class="mt-2 text-[10px] font-bold text-center whitespace-nowrap transition-all duration-700 delay-300" style="${step2Active ? cyanText : grayText}">หน.อนุมัติ</div>
                    </div>
                    <div class="flex flex-col items-center" style="width: 55px;">
                        <div class="w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm shadow-md border-2 transition-all duration-700 delay-500" style="${step3Active ? cyanBg : grayBg}">3</div>
                        <div class="mt-2 text-[10px] font-bold text-center whitespace-nowrap transition-all duration-700 delay-500" style="${step3Active ? cyanText : grayText}">HR</div>
                    </div>
                    <div class="flex flex-col items-center" style="width: 55px;">
                        <div class="w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm shadow-md border-2" style="${grayBg}">4</div>
                        <div class="mt-2 text-[10px] font-bold text-center whitespace-nowrap" style="${grayText}">เข้าสวนน้ำ</div>
                    </div>
                </div>
            </div>
        </div>`;
    });
    
    if(html) {
        trackingWidget.innerHTML = `<h2 class="text-lg font-black text-[#0054a8] mb-4 flex items-center gap-2"><span class="w-1.5 h-6 bg-vana-pink rounded-full"></span> ติดตามสถานะล่าสุด</h2><div>${html}</div>`;
        trackingWidget.classList.remove('hidden');
    }
}
