// ============================================================================
// 🌟 ADMIN MODULE: CORE & INIT
// ============================================================================
const isFileProtocol = window.location.protocol === 'file:';
const isVercelFrontend = window.location.hostname.endsWith('.vercel.app');
const API_BASE_URL = isFileProtocol
    ? 'http://localhost:4050'
    : isVercelFrontend
        ? 'https://vana-vir-app04.tail0f9b11.ts.net'
        : window.location.origin;
window.API_BASE_URL = API_BASE_URL;

function getImageUrl(url) {
    if (!url) return 'https://placehold.co/128x128/e2e8f0/64748b?text=No+Image';
    if (url.startsWith('http') || url.startsWith('data:')) return url;
    return `${API_BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

const AppState = {
    currentUser: null, 
    masterStock: [], 
    allRequestsData: [], 
    allUsersData: [], 
    allAdminLogData: [],
    currentPendingRequests: [], 
    pagination: { history: 1, logs: 1, users: 1, rowsPerPage: 10 },
    pollingInterval: null, 
    currentEditUser: null, 
    stockFilterMode: 'ALL', 
    stockSearchTerm: '',
    activeStockCategory: null, 
    currentDailyReportData: null,
    selectedHeadDepartments: new Set(),
    selectedExecDepartments: new Set()
};

// ============================================================================
// 🎯 UTILITIES & HELPERS
// ============================================================================
function handleTabClick(tabName) {
    document.querySelectorAll('.admin-tab-content').forEach(content => content.classList.add('hidden'));
    document.querySelectorAll('.admin-tab').forEach(tab => { 
        tab.classList.remove('bg-indigo-50', 'border-indigo-500', 'text-indigo-600'); 
        tab.classList.add('border-transparent', 'text-slate-500'); 
    });
    
    document.getElementById(`content-${tabName}`)?.classList.remove('hidden');
    
    const btn = document.getElementById(`tab-${tabName}`); 
    if(btn) { 
        btn.classList.add('bg-indigo-50', 'border-indigo-500', 'text-indigo-600'); 
        btn.classList.remove('border-transparent', 'text-slate-500'); 
    }
    
    const stockSubmenu = document.getElementById('stock-category-submenu');
    if (stockSubmenu) { 
        if (tabName === 'stock') stockSubmenu.classList.remove('hidden'); 
        else stockSubmenu.classList.add('hidden'); 
    }
    
    if (tabName === 'wp-reports' && document.getElementById('wp-report-month-input')?.value) {
        fetchMonthlyWaterparkReport();
    } else if (tabName === 'settings') {
        loadSystemSettings();
        loadDatabaseBackups();
    }
}

function showNotification(msg, type='success') { 
    const el = document.getElementById('notification'); 
    if(!el) { alert(msg); return; }
    document.getElementById('notification-message').innerHTML = msg.replace(/\n/g, '<br>');
    el.classList.remove('bg-red-500', 'bg-emerald-500', 'hidden'); 
    el.classList.add(type === 'error' ? 'bg-red-500' : 'bg-emerald-500');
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

function onAdminActionSuccess(message) { 
    showNotification(message, 'success'); 
    clearUserForm(); 
    closeModalAnimation(document.getElementById('user-management-modal'));
    resetActionButtons(); 
    refreshData(); 
}

function onActionFailure(error) { 
    showNotification(error.message, 'error'); 
    resetActionButtons(); 
}

function resetActionButtons() {
    const saveUserBtn = document.getElementById('save-user-btn'); 
    if(saveUserBtn) { 
        showLoadingButton(saveUserBtn, false, 'บันทึก'); 
        saveUserBtn.dataset.isProcessing = 'false'; 
    }
    document.querySelectorAll('button[data-is-processing="true"]').forEach(btn => { 
        showLoadingButton(btn, false); 
        btn.dataset.isProcessing = 'false'; 
    });
}

function openModalAnimation(modal) { 
    if (!modal) return; 
    modal.classList.remove('hidden'); 
    setTimeout(() => { 
        modal.classList.remove('opacity-0'); 
        const c = modal.querySelector('.modal-container'); 
        if (c) c.classList.remove('scale-95'); 
    }, 10); 
}

function closeModalAnimation(modal) { 
    if (!modal) return; 
    modal.classList.add('opacity-0'); 
    const c = modal.querySelector('.modal-container'); 
    if (c) c.classList.add('scale-95'); 
    setTimeout(() => modal.classList.add('hidden'), 300); 
}

function showPromptModal(title, callback, onCancel, defaultValue = '') { 
    const modal = document.getElementById('prompt-modal'); 
    if(!modal) return; 
    document.getElementById('prompt-modal-title').textContent = title; 
    const input = document.getElementById('prompt-modal-input'); 
    input.value = defaultValue || ''; 
    const submitBtn = document.getElementById('prompt-modal-submit-btn'); 
    submitBtn.disabled = false;
    submitBtn.onclick = () => { 
        if(input.value.trim()) { 
            if (submitBtn.disabled) return; 
            submitBtn.disabled = true; 
            closeModalAnimation(modal); 
            callback(input.value.trim()); 
        } 
    }; 
    document.getElementById('prompt-modal-cancel-btn').onclick = () => { 
        closeModalAnimation(modal); 
        if(onCancel) onCancel(); 
    }; 
    openModalAnimation(modal); 
    setTimeout(() => input.focus(), 100); 
}

function showConfirmModal(message, callback, onCancel) { 
    const modal = document.getElementById('confirm-modal'); 
    if(!modal) return; 
    document.getElementById('confirm-modal-message').textContent = message; 
    const okBtn = document.getElementById('confirm-modal-ok-btn'); 
    okBtn.disabled = false;
    okBtn.onclick = () => { 
        if(okBtn.disabled) return; 
        okBtn.disabled = true; 
        closeModalAnimation(modal); 
        callback(); 
    }; 
    document.getElementById('confirm-modal-cancel-btn').onclick = () => { 
        closeModalAnimation(modal); 
        if(onCancel) onCancel(); 
    }; 
    openModalAnimation(modal); 
}

// ============================================================================
// 🚀 INITIALIZATION
// ============================================================================
document.addEventListener('DOMContentLoaded', () => {
    checkAdminSession(); 
    injectSuperStockModal(); 
    injectResignModal(); 
    injectImageModal();  
    injectUnifiedUserProfileModal(); 
    setupAdminEventListeners(); 
});

function getAuthToken() {
    return AppState.currentUser?.token || (() => {
        try { return JSON.parse(sessionStorage.getItem('currentUser') || 'null')?.token || ''; } catch (_) { return ''; }
    })();
}

function getAuthHeaders() {
    const token = getAuthToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
}

async function downloadAuthenticatedCsv(endpoint, fallbackFilename = 'export.csv') {
    try {
        const response = await fetch(`${API_BASE_URL}${endpoint}`, {
            method: 'GET',
            headers: getAuthHeaders()
        });
        if (response.status === 401) {
            sessionStorage.removeItem('currentUser');
            window.location.href = 'index.html';
            return;
        }
        if (!response.ok) {
            let errMsg = 'ดาวน์โหลดไฟล์ไม่สำเร็จ';
            try {
                const errJson = await response.json();
                if (errJson?.error) errMsg = errJson.error;
            } catch (_) {}
            throw new Error(errMsg);
        }
        const blob = await response.blob();
        let filename = fallbackFilename;
        const disposition = response.headers.get('Content-Disposition') || '';
        const utf8Match = disposition.match(/filename\*=UTF-8''([^;\n]+)/i);
        const plainMatch = disposition.match(/filename="?([^";\n]+)"?/i);
        if (utf8Match && utf8Match[1]) filename = decodeURIComponent(utf8Match[1]);
        else if (plainMatch && plainMatch[1]) filename = plainMatch[1];

        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
        showNotification(err.message || 'ดาวน์โหลดไฟล์ไม่สำเร็จ', 'error');
    }
}

async function apiCall(endpoint, method = 'GET', body = null) {
    const options = { method, headers: getAuthHeaders() };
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

function checkAdminSession() {
    const storedUser = sessionStorage.getItem('currentUser');
    if (!storedUser) { window.location.href = 'index.html'; return; }
    const user = JSON.parse(storedUser);
    
    if (user.role !== 'admin' && !user.isHeadApprover && !user.isHrApprover && !user.isExecutiveApprover && !user.isT5Approver) { window.location.href = 'index.html'; return; }
    
    AppState.currentUser = user; 
    document.getElementById('admin-user-name').textContent = user.name;

    if (user.role !== 'admin') {
        ['approvals','password-resets','stock','stock-reports','users','settings','history','logs'].forEach(id => document.getElementById(`tab-${id}`)?.classList.add('hidden'));
        document.getElementById('tab-wp-approvals').classList.remove('hidden'); 
        document.getElementById('tab-wp-reports').classList.add('hidden');
        handleTabClick('wp-approvals');
    } else {
        document.getElementById('tab-wp-approvals').classList.remove('hidden'); 
        document.getElementById('tab-wp-reports').classList.remove('hidden');
        handleTabClick('approvals');
    }

    loadAdminData(); 
    startPollingForUpdates();
    
    const today = new Date(); 
    const todayMonthStr = today.toISOString().split('-').slice(0, 2).join('-');
    if (user.role === 'admin' && document.getElementById('wp-report-month-input')) {
        document.getElementById('wp-report-month-input').value = todayMonthStr;
        fetchMonthlyWaterparkReport();
    }
}

async function loadAdminData() {
    try {
        // โหลดการตั้งค่าเมนู/เวลาทันทีแบบขนาน (ไม่ต้องรอโหลดข้อมูลชุดใหญ่)
        if (AppState.currentUser.role === 'admin') {
            hydrateSystemSettingsFromCache();
            loadSystemSettings();

            const [users, pendingReqs, logs, passwordResets, allReqs, stockData] = await Promise.all([
                apiCall('/api/users'),
                apiCall('/api/admin/pending-approvals'), 
                apiCall('/api/logs'), 
                apiCall('/api/admin/password-resets'), 
                apiCall('/api/requests/all'), 
                apiCall('/api/stock')
            ]);
            
            onUsersReceived(users);
            // 💡 แก้ไข: ต้องโหลดข้อมูล Stock เข้าเครื่องก่อนสร้างการ์ด Approvals ไม่งั้นยอดจะเป็น 0
            onStockReceived(stockData); 
            displayPendingApprovals(pendingReqs); 
            
            onAdminLogReceived(logs); 
            displayPendingPasswordResets(passwordResets);
            
            AppState.allRequestsData = allReqs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
            renderAllHistoryTable(); 
            initImportRequestsUI();
            
            await loadStockReport();
        }
        loadWaterparkApprovals();
    } catch (error) { 
        console.error("Admin Load Error:", error); 
    }
}

function refreshData() { loadAdminData(); }

function startPollingForUpdates() {
    if (AppState.pollingInterval) clearInterval(AppState.pollingInterval); 
    AppState.pollingInterval = setInterval(async () => {
        try {
            if (AppState.currentUser.role === 'admin') {
                const newRequests = await apiCall('/api/admin/pending-approvals');
                const newRequestIds = newRequests.map(req => req.requestId); 
                const currentRequestIds = AppState.currentPendingRequests.map(req => req.requestId);
                if (newRequestIds.length !== currentRequestIds.length || newRequestIds.some(id => !currentRequestIds.includes(id))) {
                    showNotification("มีรายการรออนุมัติใหม่!", 'success'); 
                    // 💡 แก้ไข: ดึงสต๊อกล่าสุดมาก่อนสร้าง Card คำขอใหม่ เพื่อไม่ให้ยอดเป็น 0
                    const stockData = await apiCall('/api/stock');
                    onStockReceived(stockData);
                    displayPendingApprovals(newRequests); 
                }
            }
            loadWaterparkApprovals();
        } catch(e) {}
    }, 15000); 
}

// ============================================================================
// 🌊 WATERPARK APPROVALS
// ============================================================================
function createWaterparkTimeline(status) {
    let progress = 0;
    if (status === 'Pending_Head') progress = 15; 
    else if (status === 'Pending_HR') progress = 50; 
    else if (status === 'Approved') progress = 100; 
    else if (status === 'Rejected' || status === 'Cancelled' || status === 'Returned') progress = 100;
    
    const isRejected = status === 'Rejected' || status === 'Cancelled' || status === 'Returned';
    const barColor = isRejected ? (status === 'Returned' ? 'bg-amber-400' : 'bg-red-400') : 'bg-emerald-400';
    
    return `
    <div class="relative w-full mt-3 mb-5 px-3">
        <div class="absolute top-1/2 left-6 right-6 h-1 bg-slate-200 -translate-y-1/2 rounded-full z-0"></div>
        <div class="absolute top-1/2 left-6 h-1 ${barColor} -translate-y-1/2 rounded-full z-0 transition-all duration-1000 ease-out" style="width: calc(${progress}% - 12px);"></div>
        
        <div class="flex justify-between relative z-10">
            <div class="flex flex-col items-center">
                <div class="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center font-bold text-[10px] shadow-sm ring-2 ring-white z-10">OK</div>
                <span class="text-[8px] font-bold text-slate-500 mt-1 absolute -bottom-4 whitespace-nowrap">ส่งคำขอ</span>
            </div>
            <div class="flex flex-col items-center relative">
                <div class="w-5 h-5 rounded-full ${status === 'Pending_Head' ? 'bg-yellow-400 text-white animate-pulse shadow-md shadow-yellow-200' : (progress >= 50 ? 'bg-emerald-500 text-white shadow-sm' : 'bg-slate-200 text-slate-400')} flex items-center justify-center font-bold text-[10px] ring-2 ring-white z-10 transition-colors">
                    ${status === 'Pending_Head' ? '...' : (progress >= 50 ? 'OK' : '2')}
                </div>
                <span class="text-[8px] font-bold ${status === 'Pending_Head' ? 'text-yellow-600' : 'text-slate-500'} mt-1 absolute -bottom-4 whitespace-nowrap">หัวหน้า</span>
            </div>
            <div class="flex flex-col items-center relative">
                <div class="w-5 h-5 rounded-full ${status === 'Pending_HR' ? 'bg-orange-400 text-white animate-pulse shadow-md shadow-orange-200' : (progress === 100 && !isRejected ? 'bg-emerald-500 text-white shadow-sm' : 'bg-slate-200 text-slate-400')} flex items-center justify-center font-bold text-[10px] ring-2 ring-white z-10 transition-colors">
                    ${status === 'Pending_HR' ? '...' : (progress === 100 && !isRejected ? 'OK' : '3')}
                </div>
                <span class="text-[8px] font-bold ${status === 'Pending_HR' ? 'text-orange-600' : 'text-slate-500'} mt-1 absolute -bottom-4 whitespace-nowrap">บุคคล</span>
            </div>
            <div class="flex flex-col items-center relative">
                <div class="w-5 h-5 rounded-full ${progress === 100 ? (isRejected ? (status === 'Returned' ? 'bg-amber-500 text-white shadow-sm' : 'bg-red-500 text-white shadow-sm') : 'bg-emerald-500 text-white shadow-sm') : 'bg-slate-200 text-slate-400'} flex items-center justify-center font-bold text-[10px] ring-2 ring-white z-10 transition-colors">
                    ${progress === 100 ? (isRejected ? (status === 'Returned' ? 'Return' : 'X') : 'OK') : '4'}
                </div>
                <span class="text-[8px] font-bold ${progress === 100 ? (isRejected ? (status === 'Returned' ? 'text-amber-600' : 'text-red-600') : 'text-emerald-600') : 'text-slate-500'} mt-1 absolute -bottom-4 whitespace-nowrap">${status === 'Returned' ? 'แก้ไขใหม่' : 'เสร็จสิ้น'}</span>
            </div>
        </div>
    </div>
    `;
}

async function loadWaterparkApprovals() {
    try {
        // 💡 ส่ง department และ isHeadApprover ไปให้ Backend คัดกรอง
        const data = await apiCall(`/api/waterpark/approvals/pending?username=${AppState.currentUser.username}&role=${AppState.currentUser.role}&department=${encodeURIComponent(AppState.currentUser.department)}&isHeadApprover=${AppState.currentUser.isHeadApprover}`);
        const container = document.getElementById('wp-pending-approvals-list'); 
        if (!container) return; 
        
        container.innerHTML = '';
        if (data.length === 0) {
            container.innerHTML = '<div class="text-center p-8 bg-white rounded-2xl border border-slate-200"><p class="text-slate-500 font-medium text-lg">ไม่มีคำขอเข้าสวนน้ำรออนุมัติ</p></div>';
            return;
        }

        let html = `
        <div class="overflow-x-auto bg-white rounded-2xl border border-slate-200 shadow-sm">
            <table class="min-w-full divide-y divide-slate-200">
                <thead class="bg-slate-50">
                    <tr>
                        <th class="px-3 py-3 text-center text-xs font-bold text-slate-500 uppercase w-10">ดู</th>
                        <th class="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase">วันที่เข้าใช้ / รหัส</th>
                        <th class="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase">ผู้ขอสิทธิ์</th>
                        <th class="px-4 py-3 text-center text-xs font-bold text-slate-500 uppercase">สิทธิ์ / ผู้ติดตาม</th>
                        <th class="px-4 py-3 text-center text-xs font-bold text-slate-500 uppercase">สถานะ</th>
                        <th class="px-4 py-3 text-center text-xs font-bold text-slate-500 uppercase">จัดการ</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
        `;

        data.forEach(req => {
            const d = new Date(req.visitDate).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
            const reqDate = new Date(req.createdAt).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
            const freeCount = req.guests.filter(g => g.ticketType === 'FREE').length; 
            const discountCount = req.guests.filter(g => g.ticketType === '50_DISCOUNT').length;
            
            const today = new Date(); today.setHours(0,0,0,0); 
            const visitDateObj = new Date(req.visitDate); visitDateObj.setHours(0,0,0,0); 
            const isEditable = visitDateObj > today && AppState.currentUser.isHrApprover === true && !req.isT5Approval && req.status === 'Pending_HR';
            
            const hasExpired = req.guests.some(g => g.isExpired);
            const urgentBadge = req.isUrgent ? `<span class="px-2 py-0.5 text-[9px] font-bold rounded-lg bg-red-100 text-red-700 border border-red-200 shadow-sm animate-pulse whitespace-nowrap ml-2">[ด่วนพิเศษ]</span>` : '';

            // 💡 ลอจิกการมองเห็นปุ่มอนุมัติ (แยก T5 / HR ขั้น 2 / Director ขั้น 1 / หัวหน้า ขั้น 1)
            let canApprove = false;
            if (req.isT5Approval) {
                if (req.status === 'Pending_Head' && AppState.currentUser.isT5Approver && req.username !== AppState.currentUser.username) {
                    canApprove = true;
                }
            } else if (req.status === 'Pending_HR') {
                // ขั้นที่ 2: หัวหน้าหรือ Director อนุมัติแล้ว -> เฉพาะผู้อนุมัติฝ่ายบุคคล (HR) เท่านั้นที่อนุมัติจบได้
                if (AppState.currentUser.isHrApprover === true && req.username !== AppState.currentUser.username) canApprove = true;
            } else if (req.isExecutiveApproval && req.status === 'Pending_Head') {
                // ขั้นที่ 1 สำหรับ Manager ที่มี Director: เฉพาะ Director ที่ดูแลแผนกนี้เท่านั้น
                const isAssignedExec = req.headApprover && req.headApprover.split(',').includes(AppState.currentUser.username);
                const execManagedDepts = AppState.currentUser.isExecutiveApprover
                    ? [AppState.currentUser.department, ...(Array.isArray(AppState.currentUser.execDepartments) ? AppState.currentUser.execDepartments : [])]
                        .map(d => String(d || '').trim())
                        .filter(Boolean)
                    : [];
                const isDeptExec = AppState.currentUser.isExecutiveApprover && execManagedDepts.includes(String(req.department || '').trim()) && req.username !== AppState.currentUser.username;
                if ((isAssignedExec || isDeptExec) && AppState.currentUser.isExecutiveApprover && req.username !== AppState.currentUser.username) {
                    canApprove = true;
                }
            } else if (req.status === 'Pending_Head') {
                // ขั้นที่ 1 สำหรับ Staff / Asst: รอหัวหน้าแผนกอนุมัติก่อน (HR/Admin ทั่วไปยังกดอนุมัติไม่ได้)
                const isAssignedHead = req.headApprover && req.headApprover.split(',').includes(AppState.currentUser.username);
                const headManagedDepts = AppState.currentUser.isHeadApprover
                    ? [AppState.currentUser.department, ...(Array.isArray(AppState.currentUser.headDepartments) ? AppState.currentUser.headDepartments : [])]
                        .map(d => String(d || '').trim())
                        .filter(Boolean)
                    : [];
                const isDeptHead = AppState.currentUser.isHeadApprover && headManagedDepts.includes(String(req.department || '').trim()) && req.username !== AppState.currentUser.username;
                if (isAssignedHead || isDeptHead) canApprove = true;
            }

            let statusBadge = '<span class="px-2 py-1 text-[10px] font-bold rounded-lg bg-orange-100 text-orange-800 border border-orange-200 whitespace-nowrap">รอฝ่ายบุคคลอนุมัติ</span>';
            if (req.status === 'Pending_Head') {
                if (req.isT5Approval) {
                    statusBadge = '<span class="px-2 py-1 text-[10px] font-bold rounded-lg bg-amber-100 text-amber-800 border border-amber-200 whitespace-nowrap">รอฝ่ายบุคคลอนุมัติ</span>';
                } else if (req.isExecutiveApproval) {
                    statusBadge = '<span class="px-2 py-1 text-[10px] font-bold rounded-lg bg-sky-100 text-sky-700 border border-sky-200 whitespace-nowrap">รอฝ่ายบุคคลอนุมัติ</span>';
                } else {
                    statusBadge = '<span class="px-2 py-1 text-[10px] font-bold rounded-lg bg-yellow-100 text-yellow-800 border border-yellow-200 whitespace-nowrap">รอหัวหน้า</span>';
                }
            }
            let actionButtons = '';

            if (canApprove) {
                let approveBtn = hasExpired
                    ? `<button disabled class="bg-slate-300 text-white text-[10px] font-bold py-1.5 px-2.5 rounded-lg shadow-sm cursor-not-allowed" title="มีบัตรหมดอายุ">ไม่อนุมัติ (บัตรหมดอายุ)</button>`
                    : `<button class="wp-approve-btn bg-cyan-600 hover:bg-cyan-700 text-white text-[10px] font-bold py-1.5 px-2.5 rounded-lg shadow-sm transition-all" data-id="${req._id}">อนุมัติ</button>`;
                let returnBtn = `<button class="wp-return-btn w-full mt-1.5 bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-bold py-1.5 px-2.5 rounded-lg shadow-sm transition-all" data-id="${req._id}">ให้แก้ไขใหม่</button>`;

                actionButtons = `
                    <div class="flex flex-col gap-1.5">
                        <div class="flex justify-center gap-1.5">
                            <button class="wp-reject-btn bg-white hover:bg-rose-50 text-slate-600 hover:text-red-600 border border-slate-200 hover:border-red-200 text-[10px] font-bold py-1.5 px-2.5 rounded-lg transition-colors" data-id="${req._id}">ปฏิเสธ</button>
                            ${approveBtn}
                        </div>
                        <div class="flex justify-center">${returnBtn}</div>
                    </div>
                `;
            } else if (req.isT5Approval || req.isExecutiveApproval || req.status === 'Pending_HR') {
                actionButtons = `<span class="inline-block px-2.5 py-1 text-[10px] font-bold rounded-lg bg-slate-100 text-slate-500 border border-slate-200 whitespace-nowrap">รอฝ่ายบุคคลอนุมัติ</span>`;
            } else if (req.status === 'Pending_Head') {
                actionButtons = `<span class="inline-block px-2.5 py-1 text-[10px] font-bold rounded-lg bg-slate-100 text-slate-500 border border-slate-200 whitespace-nowrap">รอหัวหน้าอนุมัติ</span>`;
            } else {
                actionButtons = `<span class="text-[10px] text-slate-400">รอตามสเต็ป</span>`;
            }

            const accordionId = `admin-wp-accordion-${req._id}`; 
            const iconId = `admin-wp-icon-${req._id}`;
            
            let guestsHtml = req.guests.map((g, gIndex) => {
                const delBtn = isEditable ? `<button type="button" class="admin-remove-guest-btn text-rose-500 hover:bg-rose-100 p-1 rounded transition-colors" data-id="${req._id}" data-index="${gIndex}" title="ลบรายชื่อนี้">ลบ</button>` : '';
                const expiredBadge = g.isExpired ? `<span class="text-[9px] font-bold px-1.5 py-0.5 rounded border bg-red-100 text-red-700 border-red-200 animate-pulse ml-1 shadow-sm">บัตรหมดอายุ</span>` : '';
                return `
                    <div class="flex items-center justify-between bg-white px-2 py-1.5 rounded border border-slate-100 shadow-sm mb-1 last:mb-0">
                        <span class="text-[11px] text-slate-700 font-bold flex items-center gap-2">
                            <img src="${getImageUrl(g.idCardImageUrl)}" class="w-6 h-4 object-cover rounded shadow-sm border border-slate-200 cursor-pointer hover:opacity-80 transition-opacity" onclick="openImageModal(this.src)">
                            ${g.fullName} ${expiredBadge}
                        </span>
                        <div class="flex items-center gap-2">
                            <span class="text-[9px] font-bold px-1.5 py-0.5 rounded border ${g.ticketType === 'FREE' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}">${g.ticketType === 'FREE' ? 'ฟรี' : 'สิทธิ์ 50%'}</span>
                            ${delBtn}
                        </div>
                    </div>
                `;
            }).join('');
            
            if (req.guests.length === 0) guestsHtml = '<p class="text-[10px] text-slate-400 italic text-center py-1">ไม่มีผู้ติดตาม</p>';

            const cancelBookingBtn = isEditable ? `<button class="admin-cancel-booking-btn w-full mt-3 bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 hover:border-rose-200 text-[10px] font-bold py-1.5 rounded-lg transition-colors shadow-sm" data-id="${req._id}">ยกเลิกรายการจองนี้ทั้งหมด</button>` : '';
            const printAuditBtn = `<button onclick="printApprovalAudit('${req._id}')" class="w-full mt-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 text-[10px] font-bold py-1.5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-1">พิมพ์ประวัติอนุมัติ (PDF)</button>`;
            const urgentReasonBox = (req.isUrgent && req.urgentReason) ? `<div class="mt-3 bg-red-50 border border-red-200 p-2.5 rounded-lg"><p class="text-[10px] font-bold text-red-800 flex items-center gap-1">เหตุผลจองด่วน:</p><p class="text-[11px] text-red-700 mt-1 font-medium">${req.urgentReason}</p></div>` : '';

            const affImgThumb = (req.bookingType === 'AFFILIATE' && req.affiliateIdCardImageUrl && req.affiliateIdCardImageUrl !== 'DELETED')
                ? ` <img src="${getImageUrl(req.affiliateIdCardImageUrl)}" class="inline-block w-6 h-4 object-cover rounded border border-indigo-200 cursor-pointer hover:opacity-80 ml-1 align-middle" onclick="openImageModal(this.src)" title="คลิกดูรูปบัตรพนักงานเครือ">`
                : '';
            const requesterText = req.bookingType === 'AFFILIATE'
                ? `<span class="text-indigo-600">${req.affiliateName}</span>${affImgThumb} <br><span class="text-[9px] text-indigo-500 bg-indigo-50 px-1 rounded border border-indigo-100 mt-0.5 inline-block">[เครือ] ${req.affiliateCompany}</span>${req.affiliateIdCard ? ` <span class="text-[9px] text-slate-500 font-mono">(${req.affiliateIdCard})</span>` : ''}`
                : `<a href="#" class="clickable-username font-bold text-indigo-600 hover:underline" data-username="${req.username}">${req.username}</a>`;

            html += `
                <tr class="hover:bg-slate-50 transition-colors">
                    <td class="px-3 py-3 text-center">
                        <button onclick="document.getElementById('${accordionId}').classList.toggle('hidden'); document.getElementById('${iconId}').classList.toggle('-rotate-90');" class="p-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-200 transition-all">
                            <svg id="${iconId}" class="w-3.5 h-3.5 transition-transform duration-300 transform -rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M19 9l-7 7-7-7"></path></svg>
                        </button>
                    </td>
                    <td class="px-4 py-3">
                        <p class="font-bold text-cyan-600 text-sm whitespace-nowrap flex items-center">${d} ${urgentBadge}</p>
                        <p class="text-[9px] text-slate-400 mt-0.5">${req.bookingId}</p>
                    </td>
                    <td class="px-4 py-3">
                        <p class="font-bold text-slate-800 text-xs">${requesterText}</p>
                        <p class="text-[9px] text-slate-500 mt-0.5">ส่งคำขอ: ${reqDate}</p>
                    </td>
                    <td class="px-4 py-3 text-center whitespace-nowrap">
                        <div class="flex flex-col items-center gap-1">
                            <span class="text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">${req.guests.length} ผู้ติดตาม</span>
                            ${req.isEmployeeEntering ? '<span class="text-[9px] font-bold text-emerald-600">พนักงานเข้าด้วย</span>' : ''}
                        </div>
                    </td>
                    <td class="px-4 py-3 text-center">${statusBadge}</td>
                    <td class="px-4 py-3 text-center">${actionButtons}</td>
                </tr>
                <tr id="${accordionId}" class="hidden bg-slate-50/80 shadow-inner">
                    <td colspan="6" class="px-4 py-3 border-b border-slate-200">
                        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-4xl mx-auto">
                            <div class="bg-white p-3 rounded-xl border border-slate-200 shadow-sm flex flex-col justify-between">
                                <div>
                                    <p class="text-[10px] font-black text-indigo-500 uppercase tracking-wider mb-2">สถานะการอนุมัติ</p>
                                    ${createWaterparkTimeline(req.status)}
                                    ${urgentReasonBox}
                                </div>
                                <div>${cancelBookingBtn}${printAuditBtn}</div>
                            </div>
                            <div class="bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
                                <p class="text-[10px] font-black text-indigo-500 uppercase tracking-wider mb-2 flex justify-between">
                                    <span>รายชื่อผู้ติดตาม</span>
                                    <span class="normal-case font-bold text-[9px] text-slate-500">ฟรี: ${freeCount} / ลด: ${discountCount}</span>
                                </p>
                                <div class="max-h-36 overflow-y-auto pr-1">${guestsHtml}</div>
                            </div>
                        </div>
                    </td>
                </tr>
            `;
        });
        html += `</tbody></table></div>`;
        container.innerHTML = html;
    } catch (err) { console.error(err); }
}


async function fetchMonthlyWaterparkReport() {
    const monthInput = document.getElementById('wp-report-month-input');
    const monthVal = monthInput.value;
    const gridContainer = document.getElementById('wp-monthly-grid-container');
    const wrapper = document.getElementById('wp-daily-report-wrapper');
    
    if(!monthVal) return;
    
    gridContainer.classList.remove('hidden');
    wrapper.classList.add('hidden');
    gridContainer.innerHTML = '<div class="col-span-full p-8 text-center text-slate-500 font-bold">กำลังโหลดข้อมูลเดือนนี้...</div>';

    try {
        const res = await apiCall(`/api/waterpark/reports/by-month?month=${monthVal}`);
        
        if (res.length === 0) {
            gridContainer.innerHTML = '<div class="col-span-full p-12 text-center text-slate-400"><svg class="w-12 h-12 mx-auto mb-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg><p class="font-medium text-sm">ไม่มีข้อมูลการจองในเดือนนี้</p></div>';
            return;
        }

        let html = '';
        const monthsTh = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

        res.forEach(daySum => {
            const dateObj = new Date(daySum.date);
            const totalPeople = daySum.totalEmployeesEntering + daySum.totalGuests;

            html += `
                <div class="bg-white border border-slate-200 rounded-2xl p-5 hover:shadow-md hover:border-cyan-400 transition-all cursor-pointer group flex flex-col justify-between" onclick="openDailyWaterparkReport('${daySum.date}')">
                    <div class="flex justify-between items-start mb-3">
                        <div class="bg-cyan-50 text-cyan-700 font-bold px-3 py-1 rounded-lg text-sm border border-cyan-100">
                            ${dateObj.getDate()} ${monthsTh[dateObj.getMonth()]}
                        </div>
                        <div class="text-right">
                            <span class="text-2xl font-bold text-slate-800">${totalPeople}</span>
                            <span class="text-xs text-slate-500 font-medium ml-1">คน</span>
                        </div>
                    </div>
                    <div class="space-y-1 mt-auto">
                        <div class="flex justify-between text-xs font-medium text-slate-500">
                            <span>พนักงาน:</span>
                            <span class="text-slate-700 font-bold">${daySum.totalEmployeesEntering}</span>
                        </div>
                        <div class="flex justify-between text-xs font-medium text-slate-500">
                            <span>ผู้ติดตาม:</span>
                            <span class="text-slate-700 font-bold">${daySum.totalGuests}</span>
                        </div>
                    </div>
                    <div class="mt-4 text-center text-[11px] font-bold text-cyan-600 opacity-0 group-hover:opacity-100 transition-opacity">
                        คลิกดูตารางรายละเอียด &rarr;
                    </div>
                </div>
            `;
        });
        
        gridContainer.innerHTML = html;
        
    } catch(e) {
        gridContainer.innerHTML = `<div class="col-span-full p-8 text-center text-rose-500 font-bold">เกิดข้อผิดพลาด: ${e.message}</div>`;
    }
}

window.openDailyWaterparkReport = function(dateStr) {
    document.getElementById('wp-monthly-grid-container').classList.add('hidden');
    document.getElementById('wp-daily-report-wrapper').classList.remove('hidden');
    window.currentDailyReportDate = dateStr;
    fetchDailyWaterparkReport(dateStr);
};

async function fetchDailyWaterparkReport(overrideDate) {
    const container = document.getElementById('wp-daily-report-container');
    const printBtn = document.getElementById('wp-print-report-btn'); 
    const dateVal = typeof overrideDate === 'string' ? overrideDate : window.currentDailyReportDate;
    
    if(!dateVal) return showNotification('กรุณาเลือกวันที่', 'error');

    container.innerHTML = '<div class="p-12 text-center text-slate-400"><div class="w-8 h-8 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>กำลังโหลดข้อมูล...</div>';

    try {
        const res = await apiCall(`/api/waterpark/reports/by-date?date=${dateVal}`); 
        AppState.currentDailyReportData = res.data;
        
        if (res.data.length === 0) {
            container.innerHTML = `
                <div class="p-12 text-center text-slate-400">
                    <p class="font-medium text-sm">ไม่มีผู้ได้รับอนุมัติเข้าสวนน้ำ ในวันที่เลือก</p>
                </div>
            `; 
            printBtn.classList.add('hidden'); 
            return;
        }
        printBtn.classList.remove('hidden');

        const grouped = res.data.reduce((acc, curr) => { 
            if(!acc[curr.department]) acc[curr.department] = []; 
            acc[curr.department].push(curr); 
            return acc; 
        }, {});
        
        const sortedDepts = Object.keys(grouped).sort();
        const today = new Date(); today.setHours(0,0,0,0); 
        const targetDate = new Date(dateVal); targetDate.setHours(0,0,0,0); 
        const isEditable = targetDate > today && AppState.currentUser.role === 'admin';

        let html = `
            <div class="overflow-x-auto">
                <table class="min-w-full divide-y divide-slate-200">
                    <thead class="bg-slate-100">
                        <tr>
                            <th class="px-4 py-3 text-center text-xs font-bold text-slate-500 uppercase w-16">ลำดับ</th>
                            <th class="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase w-48">ชื่อพนักงานที่เบิก</th>
                            <th class="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase">รายชื่อผู้ใช้สิทธิ์</th>
                            <th class="px-4 py-3 text-center text-xs font-bold text-slate-500 uppercase w-32">ประเภทสิทธิ์</th>
                            <th class="px-4 py-3 text-center text-xs font-bold text-slate-500 uppercase w-40">เลขบัตร ปชช.</th>
                            ${isEditable ? `<th class="px-4 py-3 text-center text-xs font-bold text-slate-500 uppercase w-20">จัดการ</th>` : ''}
                        </tr>
                    </thead>
                    <tbody class="bg-white divide-y divide-slate-100">
        `;
        
        let globalIndex = 1;

        sortedDepts.forEach(dept => {
            html += `<tr class="bg-indigo-50/50"><td colspan="${isEditable ? 6 : 5}" class="px-4 py-2 text-sm font-black text-indigo-800 border-b border-indigo-100">แผนก: ${dept}</td></tr>`;
            grouped[dept].forEach(booking => {
                const totalRows = (booking.isEmployeeEntering ? 1 : 0) + booking.guests.length; 
                let isFirstRow = true;
                const cancelBtn = isEditable ? `<button class="admin-cancel-booking-btn text-rose-500 hover:bg-rose-50 p-1.5 rounded-lg border border-transparent hover:border-rose-200 transition-colors text-[10px] font-bold w-full" data-id="${booking._id}">ยกเลิกทั้งคิว</button>` : '';
                const empLabel = booking.bookingType === 'AFFILIATE' ? `<span class="text-[9px] text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded font-bold border border-indigo-100">(พนักงานเครือ)</span>` : `<span class="text-[10px] text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded font-bold border border-emerald-100">(พนักงาน)</span>`;

                if (booking.isEmployeeEntering) {
                    html += `
                        <tr class="hover:bg-slate-50 transition-colors">
                            ${isFirstRow ? `<td rowspan="${totalRows}" class="px-4 py-3 text-center text-base font-black text-slate-400 align-top">${globalIndex++}</td>` : ''}
                            ${isFirstRow ? `<td rowspan="${totalRows}" class="px-4 py-3 text-sm font-bold text-slate-700 align-top border-r border-slate-100"><a href="#" class="clickable-username hover:underline text-indigo-600" data-username="${booking.username}">${booking.employeeName}</a></td>` : ''}
                            <td class="px-4 py-2 text-sm font-medium text-slate-700 flex items-center gap-2">${booking.affiliateIdCardImageUrl && booking.affiliateIdCardImageUrl !== 'DELETED' ? `<img src="${getImageUrl(booking.affiliateIdCardImageUrl)}" class="w-7 h-5 object-cover rounded border border-slate-200 cursor-pointer hover:opacity-80 shrink-0" onclick="openImageModal(this.src)" title="คลิกดูรูปบัตรพนักงานเครือ">` : ''}${booking.employeeName} ${empLabel}</td>
                            <td class="px-4 py-2 text-center"><span class="text-[10px] font-bold bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full border border-emerald-200">เข้าฟรี</span></td>
                            <td class="px-4 py-2 text-center text-xs ${booking.affiliateIdCard ? 'font-mono text-slate-600' : 'text-slate-400'}">${booking.affiliateIdCard || '-'}</td>
                            ${isEditable ? `<td class="px-2 py-2 text-center border-l border-slate-100">${isFirstRow ? cancelBtn : '-'}</td>` : ''}
                        </tr>
                    `;
                    isFirstRow = false;
                }

                booking.guests.forEach((guest, gIndex) => {
                    const badgeClass = guest.type === 'ฟรี' ? 'bg-emerald-100 text-emerald-700 border-emerald-200' : 'bg-amber-100 text-amber-700 border-amber-200';
                    const idCardHtml = guest.idCard ? `<span class="text-xs font-mono text-slate-600">${guest.idCard}</span>` : `<span class="text-[10px] text-slate-400 italic">ไม่ระบุ</span>`;
                    const removeGuestBtn = isEditable ? `<button class="admin-remove-guest-btn text-rose-500 hover:bg-rose-50 p-1.5 rounded-lg border border-transparent hover:border-rose-200 transition-colors text-[10px] font-bold w-full" data-id="${booking._id}" data-index="${gIndex}">ลบรายชื่อ</button>` : '';

                    html += `
                        <tr class="hover:bg-slate-50 transition-colors">
                            ${isFirstRow ? `<td rowspan="${totalRows}" class="px-4 py-3 text-center text-base font-black text-slate-400 align-top">${globalIndex++}</td>` : ''}
                            ${isFirstRow ? `<td rowspan="${totalRows}" class="px-4 py-3 text-sm font-bold text-slate-700 align-top border-r border-slate-100"><a href="#" class="clickable-username hover:underline text-indigo-600" data-username="${booking.username}">${booking.employeeName}</a></td>` : ''}
                            <td class="px-4 py-2 text-sm font-medium text-slate-700">${guest.name}</td>
                            <td class="px-4 py-2 text-center"><span class="text-[10px] font-bold px-2 py-0.5 rounded-full border ${badgeClass}">${guest.type}</span></td>
                            <td class="px-4 py-2 text-center">${idCardHtml}</td>
                            ${isEditable ? `<td class="px-2 py-2 text-center border-l border-slate-100">${isFirstRow ? cancelBtn : removeGuestBtn}</td>` : ''}
                        </tr>
                    `;
                    isFirstRow = false;
                });
            });
        });
        html += `</tbody></table></div>`; 
        container.innerHTML = html;
    } catch (err) { 
        showNotification(err.message, 'error'); 
    }
}

function handlePrintWaterparkReport() {
    if (!AppState.currentDailyReportData || AppState.currentDailyReportData.length === 0) return showNotification('ไม่มีข้อมูลให้พิมพ์', 'error');
    
    const dateVal = window.currentDailyReportDate;
    if(!dateVal) return showNotification('กรุณาระบุวันที่ก่อนพิมพ์', 'error'); 
    const targetDate = new Date(dateVal); 
    const dateStr = targetDate.toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' });

    const grouped = AppState.currentDailyReportData.reduce((acc, curr) => { 
        if(!acc[curr.department]) acc[curr.department] = []; 
        acc[curr.department].push(curr); 
        return acc; 
    }, {});
    const sortedDepts = Object.keys(grouped).sort();

    let printHtml = `
    <!DOCTYPE html>
    <html lang="th">
    <head>
        <meta charset="UTF-8">
        <title>รายงานเข้าสวนน้ำ - ${dateStr}</title>
        <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet">
        <style>
            body { font-family: 'Sarabun', sans-serif; color: #333; margin: 0; padding: 20px; font-size: 13px; } 
            .header-container { text-align: center; margin-bottom: 20px; } 
            h1 { font-size: 20px; margin: 0 0 5px 0; } 
            p.date { font-size: 16px; margin: 0 0 20px 0; color: #555; } 
            table { width: 100%; border-collapse: collapse; margin-bottom: 30px; } 
            th, td { border: 1px solid #999; padding: 10px 8px; text-align: left; vertical-align: middle; } 
            th { background-color: #f1f5f9; font-weight: bold; text-align: center; font-size: 14px; } 
            .dept-row { background-color: #e2e8f0; font-weight: bold; font-size: 14px; } 
            .text-center { text-align: center; } 
            .blank-line { display: inline-block; width: 100%; border-bottom: 1px dotted #ccc; height: 1em; } 
            .badge-free { color: #059669; font-weight: bold; } 
            .badge-half { color: #d97706; font-weight: bold; } 
            @media print { 
                @page { size: A4 landscape; margin: 10mm; } 
                body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } 
                .print-btn-container { display: none; } 
            }
        </style>
    </head>
    <body>
        <div class="print-btn-container" style="text-align: right; margin-bottom: 20px;">
            <button onclick="window.print()" style="background: #1e293b; color: white; padding: 10px 20px; border: none; border-radius: 8px; cursor: pointer; font-family: 'Sarabun'; font-size: 14px;">พิมพ์เอกสาร (Print)</button>
        </div>
        <div class="header-container">
            <h1>เอกสารลงนามผู้รับสิทธิ์สวัสดิการเข้าสวนน้ำ (สำหรับแผนก Admissions)</h1>
            <p class="date">ประจำวันที่เข้าใช้บริการ: <b>${dateStr}</b></p>
        </div>
        <table>
            <thead>
                <tr>
                    <th width="5%">ลำดับ</th>
                    <th width="15%">ชื่อพนักงาน</th>
                    <th width="20%">ชื่อผู้ใช้สิทธิ์</th>
                    <th width="10%">ประเภทสิทธิ์</th>
                    <th width="15%">เลขบัตรประชาชน</th>
                    <th width="15%">ลายเซ็นผู้ใช้สิทธิ์</th>
                    <th width="20%">รับทราบโดย (Admissions)</th>
                </tr>
            </thead>
            <tbody>
    `;

    let globalIndex = 1;
    sortedDepts.forEach(dept => {
        printHtml += `<tr><td colspan="7" class="dept-row">แผนก: ${dept}</td></tr>`;
        grouped[dept].forEach(booking => {
            const totalRows = (booking.isEmployeeEntering ? 1 : 0) + booking.guests.length; 
            let isFirstRow = true;
            
            if (booking.isEmployeeEntering) {
                const empLabel = booking.bookingType === 'AFFILIATE' ? '(พนักงานเครือ)' : '(พนักงาน)';
                printHtml += `
                    <tr>
                        ${isFirstRow ? `<td rowspan="${totalRows}" class="text-center font-bold">${globalIndex++}</td><td rowspan="${totalRows}">${booking.employeeName}</td>` : ''}
                        <td>${booking.employeeName} ${empLabel}</td>
                        <td class="text-center" style="color: #2563eb; font-weight: bold;">เข้าฟรี</td>
                        <td class="text-center">${booking.affiliateIdCard || '-'}</td>
                        <td><span class="blank-line"></span></td>
                        <td><span class="blank-line"></span></td>
                    </tr>
                `;
                isFirstRow = false;
            }
            booking.guests.forEach(guest => {
                const badgeClass = guest.type === 'ฟรี' ? 'badge-free' : 'badge-half'; 
                const idCardDisplay = guest.idCard ? guest.idCard : '<span class="blank-line"></span>';
                printHtml += `
                    <tr>
                        ${isFirstRow ? `<td rowspan="${totalRows}" class="text-center font-bold">${globalIndex++}</td><td rowspan="${totalRows}">${booking.employeeName}</td>` : ''}
                        <td>${guest.name}</td>
                        <td class="text-center ${badgeClass}">${guest.type}</td>
                        <td class="text-center">${idCardDisplay}</td>
                        <td><span class="blank-line"></span></td>
                        <td><span class="blank-line"></span></td>
                    </tr>
                `;
                isFirstRow = false;
            });
        });
    });

    printHtml += `
            </tbody>
        </table>
        <p style="text-align:right; font-size:12px; color:#666;">พิมพ์โดย: ${AppState.currentUser.name} | เวลา: ${new Date().toLocaleString('th-TH')}</p>
        <script>window.onload = function() { setTimeout(() => { window.print(); }, 800); }<\/script>
    </body>
    </html>
    `;
    
    const printWindow = window.open('', '_blank'); 
    printWindow.document.write(printHtml); 
    printWindow.document.close();
}

window.printApprovalAudit = async function(bookingDbId) {
    try {
        const booking = await apiCall(`/api/waterpark/audit/${bookingDbId}`);
        const visitDateStr = new Date(booking.visitDate).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' });
        
        let guestsHtml = '';
        booking.guests.forEach((g, idx) => {
            const ticketType = g.ticketType === 'FREE' ? 'เข้าฟรี' : 'สิทธิ์ 50%';
            guestsHtml += `<tr><td style="text-align:center;">${idx + 1}</td><td>${g.fullName}</td><td style="text-align:center;">${g.idCardNumber || '-'}</td><td style="text-align:center;">${ticketType}</td></tr>`;
        });
        if (booking.guests.length === 0) { guestsHtml = '<tr><td colspan="4" style="text-align:center;">ไม่มีผู้ติดตาม</td></tr>'; }

        let headApproverName = ''; let headApproveDate = ''; let hrApproverName = ''; let hrApproveDate = '';
        const actorNameMap = booking.actorNameMap || {};
        const resolveActorDisplayName = (actorUsername) => {
            if (!actorUsername) return '';
            if (actorNameMap[actorUsername]) return actorNameMap[actorUsername];
            const userObj = AppState.allUsersData?.find(u => u.username === actorUsername);
            return userObj ? userObj.name : actorUsername;
        };

        // 💡 ปรับให้รองรับทั้งระบบใหม่ (มี approvalHistory) และระบบเก่า (ไม่มีประวัติ)
        if (booking.approvalHistory && booking.approvalHistory.length > 0) {
            const headLog = booking.approvalHistory.find(h => h.action === 'HEAD_APPROVED');
            if (headLog) {
                headApproverName = resolveActorDisplayName(headLog.actor);
                headApproveDate = new Date(headLog.timestamp).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
            }
            const hrLog = booking.approvalHistory.find(h => h.action === 'HR_APPROVED');
            if (hrLog) {
                hrApproverName = resolveActorDisplayName(hrLog.actor);
                hrApproveDate = new Date(hrLog.timestamp).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
            }
        } else {
            // ระบบสำรอง (Fallback) สำหรับใบจองรุ่นเก่าที่ไม่มี History 
            if (booking.status === 'Approved' || booking.status === 'Pending_HR') {
                headApproverName = 'หัวหน้าแผนก (ระบบ)';
                headApproveDate = new Date(booking.updatedAt || booking.createdAt).toLocaleDateString('th-TH');
            }
            if (booking.status === 'Approved') {
                hrApproverName = 'ฝ่ายบุคคล (ระบบ)';
                hrApproveDate = new Date(booking.updatedAt || booking.createdAt).toLocaleDateString('th-TH');
            }
        }

        let headSignBox = headApproverName ? `<div class="stamp-box"><p class="stamp-text text-green">อนุมัติผ่านระบบ</p><p class="stamp-name">${headApproverName}</p><p class="stamp-date">(${headApproveDate})</p></div>` : `<div class="empty-box">(ยังไม่ได้รับการอนุมัติ)</div>`;
        let hrSignBox = hrApproverName ? `<div class="stamp-box"><p class="stamp-text text-green">อนุมัติผ่านระบบ</p><p class="stamp-name">${hrApproverName}</p><p class="stamp-date">(${hrApproveDate})</p></div>` : `<div class="empty-box">(ยังไม่ได้รับการอนุมัติ)</div>`;

        let requesterFullName = booking.requesterFullName || booking.username;
        if (!booking.requesterFullName) {
            if (booking.bookingType === 'AFFILIATE') { requesterFullName = `${booking.affiliateName} (เครือ ${booking.affiliateCompany})`; } 
            else { requesterFullName = resolveActorDisplayName(booking.username); }
        }

        const printHtml = `
        <!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"><title>ใบอนุมัติเข้าสวนน้ำ - ${booking.bookingId}</title>
        <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet">
        <style>
            body { font-family: 'Sarabun', sans-serif; color: #333; margin: 0; padding: 40px; font-size: 14px; }
            .header { text-align: center; margin-bottom: 30px; border-bottom: 2px solid #1e40af; padding-bottom: 15px; }
            h1 { font-size: 24px; margin: 0 0 5px 0; color: #1e40af; }
            .info-box { background-color: #f8fafc; border: 1px solid #e2e8f0; padding: 20px; border-radius: 8px; margin-bottom: 30px; }
            .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 15px; font-size: 15px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 40px; } th, td { border: 1px solid #cbd5e1; padding: 12px; text-align: left; } th { background-color: #f1f5f9; font-weight: bold; }
            .signatures { display: flex; justify-content: space-around; margin-top: 40px; text-align: center; } .sign-column { width: 40%; }
            .stamp-box { border: 2px dashed #10b981; padding: 15px; border-radius: 8px; display: inline-block; min-width: 200px; background-color: #f0fdf4; }
            .stamp-text { font-size: 18px; font-weight: bold; color: #10b981; margin: 0 0 10px 0; font-style: italic; transform: rotate(-5deg); }
            .stamp-name { font-size: 16px; font-weight: bold; color: #1e40af; margin: 0 0 5px 0; } .stamp-date { font-size: 13px; color: #64748b; margin: 0; }
            .empty-box { border: 1px dotted #ccc; padding: 30px 15px; border-radius: 8px; color: #999; }
            @media print { @page { size: A4 portrait; margin: 15mm; } .no-print { display: none; } }
        </style></head>
        <body>
            <div class="no-print" style="text-align: right; margin-bottom: 20px;"><button onclick="window.print()" style="background: #1e40af; color: white; padding: 10px 20px; border: none; border-radius: 6px; cursor: pointer; font-family: 'Sarabun'; font-size: 14px; font-weight: bold;">พิมพ์เอกสาร</button></div>
            <div class="header"><h1>เอกสารอนุมัติสวัสดิการเข้าสวนน้ำ</h1><p>รหัสอ้างอิง: <b>${booking.bookingId}</b></p></div>
            <div class="info-box"><div class="info-grid"><div><b>พนักงานผู้ขอสิทธิ์:</b> ${requesterFullName}</div><div><b>วันที่เข้าใช้บริการ:</b> ${visitDateStr}</div><div><b>สถานะปัจจุบัน:</b> ${booking.status}</div><div><b>พนักงานเข้าด้วย:</b> ${booking.isEmployeeEntering ? 'ใช่ (เข้าฟรี)' : 'ไม่เข้า'}</div></div></div>
            <h3 style="margin-bottom: 10px; border-left: 4px solid #1e40af; padding-left: 10px;">รายชื่อผู้ติดตาม (${booking.guests.length} คน)</h3>
            <table><thead><tr><th width="10%" style="text-align:center;">ลำดับ</th><th width="40%">ชื่อ-สกุล</th><th width="30%" style="text-align:center;">เลขบัตรประชาชน</th><th width="20%" style="text-align:center;">สิทธิ์ที่ได้รับ</th></tr></thead><tbody>${guestsHtml}</tbody></table>
            <div class="signatures"><div class="sign-column"><p style="font-weight: bold; margin-bottom: 15px;">ผู้อนุมัติ (หัวหน้าแผนก)</p>${headSignBox}</div><div class="sign-column"><p style="font-weight: bold; margin-bottom: 15px;">ผู้อนุมัติ (ฝ่ายบุคคล)</p>${hrSignBox}</div></div>
            <p style="text-align:right; font-size:12px; color:#666; margin-top: 50px;">พิมพ์เมื่อ: ${new Date().toLocaleString('th-TH')}</p>
            <script>window.onload = function() { setTimeout(() => { window.print(); }, 500); }<\/script>
        </body></html>`;
        const printWindow = window.open('', '_blank'); printWindow.document.write(printHtml); printWindow.document.close();
    } catch (err) { showNotification('เกิดข้อผิดพลาดในการโหลดประวัติ: ' + err.message, 'error'); }
}

// ============================================================================
// 👕 UNIFORM APPROVALS
// ============================================================================
function displayPendingApprovals(requests) {
    const list = document.getElementById('pending-approvals-list'); 
    if(!list) return; 
    
    list.innerHTML = ''; 
    AppState.currentPendingRequests = requests;
    
    if (!requests || requests.length === 0) {
        return list.innerHTML = '<div class="text-center p-8 bg-white rounded-2xl border border-slate-200"><p class="text-slate-500 font-medium text-lg">ไม่มีรายการรออนุมัติ</p></div>';
    }
    
    requests.forEach(req => {
        const { requestId: id, createdAt: time, requesterName: name, department: dept, itemType: type, size, quantity: qty, reason, status } = req;
        const card = document.createElement('div'); 
        card.className = 'border rounded-xl p-5 bg-white approval-card shadow-sm border border-slate-200 mb-4 hover:shadow-md transition-shadow';
        let content;
        
        if (status === 'Pending Return') {
            const stockItem = AppState.masterStock.find(stock => stock.itemType === type && stock.size === size);
            content = `
            <div class="flex justify-between items-start mb-3 border-b border-slate-100 pb-3">
                <div>
                    <p class="font-black text-slate-800 text-lg">ขอคืน: ${type} (ไซส์ ${size}) x ${qty}</p>
                    <p class="text-xs text-slate-500 mt-1">ผู้ขอคืน: <a href="#" class="clickable-username font-bold text-indigo-600 hover:text-indigo-800 hover:underline" data-username="${name}">${name}</a> (${dept})</p>
                    <p class="text-[11px] text-slate-600 mt-1.5 bg-slate-50 p-2 rounded-lg"><strong>เหตุผล:</strong> ${reason}</p>
                </div>
                <div class="text-[10px] font-bold text-slate-400 whitespace-nowrap bg-slate-50 px-2 py-1 rounded-lg border border-slate-100">${new Date(time).toLocaleString()}</div>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
                <div class="bg-slate-50 p-3 rounded-lg border border-slate-100">
                    <p class="font-bold text-[11px] text-indigo-700 mb-2 uppercase">1. ประเมินของที่รับคืน</p>
                    <div class="flex flex-col space-y-2">
                        <label class="inline-flex items-center text-sm font-medium text-slate-700"><input type="radio" name="return-condition-${id}" value="Used" class="form-radio h-4 w-4 text-indigo-600"><span class="ml-2">คืนเป็นของมือสอง (ใช้ต่อได้)</span></label>
                        <label class="inline-flex items-center text-sm font-medium text-slate-700"><input type="radio" name="return-condition-${id}" value="Damaged" class="form-radio h-4 w-4 text-red-600"><span class="ml-2">คืนเป็นของชำรุด (ทิ้ง/ซ่อม)</span></label>
                    </div>
                    <div id="damage-reason-div-${id}" class="hidden mt-3"><input type="text" id="damage-reason-${id}" placeholder="ระบุเหตุผลที่ชำรุด..." class="w-full text-xs px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"></div>
                </div>
                <div class="bg-slate-50 p-3 rounded-lg border border-slate-100">
                    <p class="font-bold text-[11px] text-indigo-700 mb-2 uppercase">2. เลือกการเบิกจ่ายทดแทน</p>
                    <div class="flex flex-col space-y-2">
                        <label class="inline-flex items-center text-sm font-medium text-slate-700"><input type="radio" name="disburse-type-${id}" value="New" class="form-radio h-4 w-4 text-emerald-600"><span class="ml-2">เบิกของใหม่ให้ <span class="text-[10px] text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded font-bold">เหลือ ${stockItem ? stockItem.newStock : 0}</span></span></label>
                        <label class="inline-flex items-center text-sm font-medium text-slate-700"><input type="radio" name="disburse-type-${id}" value="None" class="form-radio h-4 w-4 text-slate-500"><span class="ml-2">ไม่เบิกจ่าย (รับคืนอย่างเดียว)</span></label>
                    </div>
                </div>
            </div>
            <div class="flex justify-end items-center gap-3 mt-4 border-t border-slate-100 pt-3">
                <button data-id="${id}" class="reject-return-btn bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold py-2 px-4 rounded-lg transition-colors">ปฏิเสธการคืน</button>
                <button data-id="${id}" class="process-return-btn bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold py-2 px-4 rounded-lg shadow-sm transition-all">ยืนยันรับคืน</button>
            </div>
            `;
        } else {
            const stockItem = AppState.masterStock.find(stock => stock.itemType === type && stock.size === size);
            const newStockQty = stockItem ? stockItem.newStock : 0; 
            const usedStockQty = stockItem ? stockItem.usedStock : 0;
            
            card.dataset.newStock = newStockQty; 
            card.dataset.usedStock = usedStockQty;
            
            content = `
            <div class="flex justify-between items-start border-b border-slate-100 pb-3">
                <div>
                    <p class="font-black text-slate-800 text-lg">ขอเบิก: ${type} (ไซส์ ${size})</p>
                    <p class="text-xs text-slate-500 mt-1">ผู้ขอเบิก: <a href="#" class="clickable-username font-bold text-indigo-600 hover:text-indigo-800 hover:underline" data-username="${name}">${name}</a> (${dept})</p>
                    <p class="text-[11px] text-slate-600 mt-2 bg-slate-50 p-2 rounded-lg border border-slate-100"><strong>เหตุผล:</strong> ${reason}</p>
                </div>
                <div class="text-[10px] font-bold text-slate-400 whitespace-nowrap bg-slate-50 px-2 py-1 rounded-lg border border-slate-100">${new Date(time).toLocaleString()}</div>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-5 gap-4 mt-3">
                <div class="md:col-span-2">
                    <label class="block text-[10px] font-bold text-slate-500 uppercase mb-1">เลือกประเภทสต็อก</label>
                    <div class="flex flex-col space-y-1 bg-slate-50 p-2 rounded-lg border border-slate-100">
                        <label class="inline-flex items-center text-xs font-medium text-slate-700"><input type="radio" name="approve-stock-type-${id}" value="New" checked class="form-radio h-3 w-3 text-indigo-600"><span class="ml-2">ของใหม่ (เหลือ ${newStockQty})</span></label>
                        <label class="inline-flex items-center text-xs font-medium text-slate-700"><input type="radio" name="approve-stock-type-${id}" value="Used" class="form-radio h-3 w-3 text-blue-600"><span class="ml-2">มือสอง (เหลือ ${usedStockQty})</span></label>
                    </div>
                </div>
                <div class="md:col-span-1">
                    <label class="block text-[10px] font-bold text-slate-500 uppercase mb-1">จำนวน</label>
                    <input type="number" value="${qty}" min="1" max="${qty}" class="approval-quantity-input w-full py-2 px-3 border border-slate-200 rounded-lg text-sm font-bold text-center focus:ring-2 focus:ring-indigo-500 outline-none">
                </div>
                <div class="md:col-span-2">
                    <label class="block text-[10px] font-bold text-slate-500 uppercase mb-1">หมายเหตุ</label>
                    <input type="text" placeholder="ระบุเหตุผล (ถ้ามี)..." class="approval-reason-input w-full py-2 px-3 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none">
                </div>
            </div>
            <div class="flex justify-end items-center gap-3 mt-4 border-t border-slate-100 pt-3">
                <button data-id="${id}" class="reject-btn bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-red-600 text-xs font-bold py-2 px-4 rounded-lg transition-colors border border-slate-200 hover:border-red-200">ปฏิเสธ</button>
                <button data-id="${id}" class="approve-btn bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold py-2 px-4 rounded-lg shadow-sm transition-all">อนุมัติคำขอ</button>
            </div>
            `;
        }
        card.innerHTML = content; 
        list.appendChild(card);
    });
}

async function handleApproveRequest(btn) {
    if (btn.disabled || btn.dataset.isProcessing === 'true') return;
    btn.dataset.isProcessing = 'true'; 
    btn.disabled = true; 
    
    const id = btn.dataset.id; 
    const card = btn.closest('.approval-card');
    const quantityInput = card.querySelector('.approval-quantity-input'); 
    const reasonInput = card.querySelector('.approval-reason-input');
    
    let stockType = 'New'; 
    card.querySelectorAll(`input[name="approve-stock-type-${id}"]`).forEach(radio => { if (radio.checked) stockType = radio.value; });
    
    const approvedQuantity = parseInt(quantityInput.value); 
    const originalQuantity = parseInt(quantityInput.max); 
    const reason = reasonInput.value.trim();
    const newStock = parseInt(card.dataset.newStock) || 0; 
    const usedStock = parseInt(card.dataset.usedStock) || 0;

    if (isNaN(approvedQuantity) || approvedQuantity <= 0 || approvedQuantity > originalQuantity) { 
        btn.dataset.isProcessing = 'false'; btn.disabled = false; 
        return showNotification(`จำนวนที่อนุมัติต้องอยู่ระหว่าง 1 ถึง ${originalQuantity}`, 'error'); 
    }
    if (stockType === 'Used' && approvedQuantity > usedStock) { 
        btn.dataset.isProcessing = 'false'; btn.disabled = false; 
        return showNotification(`สต็อกมือสองไม่เพียงพอ (เหลือ ${usedStock} ชิ้น)`, 'error'); 
    }
    if (stockType === 'New' && approvedQuantity > newStock) { 
        btn.dataset.isProcessing = 'false'; btn.disabled = false; 
        return showNotification(`สต็อกของใหม่ไม่เพียงพอ (เหลือ ${newStock} ชิ้น)`, 'error'); 
    }
    
    showLoadingButton(btn, true);
    try { 
        await apiCall('/api/admin/approve', 'POST', { requestId: id, approvedQuantity, reason, stockType, adminUser: AppState.currentUser.username }); 
        onAdminActionSuccess(`อนุมัติรายการสำเร็จ (ตัดสต็อก${stockType === 'Used' ? 'มือสอง' : 'ใหม่'})`); 
    } catch(err) { 
        onActionFailure(err); 
        showLoadingButton(btn, false, 'อนุมัติคำขอ'); 
        btn.dataset.isProcessing = 'false'; 
        btn.disabled = false; 
    }
}

async function handleRejectRequest(btn) {
    if (btn.disabled || btn.dataset.isProcessing === 'true') return;
    btn.dataset.isProcessing = 'true';
    showPromptModal("กรุณาระบุเหตุผลที่ปฏิเสธ:", async (reason) => {
        showLoadingButton(btn, true);
        try { 
            await apiCall('/api/admin/reject', 'POST', { requestId: btn.dataset.id, reason, adminUser: AppState.currentUser.username }); 
            onAdminActionSuccess('ปฏิเสธรายการสำเร็จ'); 
        } catch(err) { 
            onActionFailure(err); 
            showLoadingButton(btn, false, 'ปฏิเสธ'); 
            btn.dataset.isProcessing = 'false'; 
        }
    }, () => { btn.dataset.isProcessing = 'false'; });
}

async function handleProcessReturn(btn) {
    if (btn.disabled || btn.dataset.isProcessing === 'true') return;
    btn.dataset.isProcessing = 'true'; 
    btn.disabled = true;

    const id = btn.dataset.id; 
    const returnConditionEl = document.querySelector(`input[name="return-condition-${id}"]:checked`); 
    const disbursementTypeEl = document.querySelector(`input[name="disburse-type-${id}"]:checked`);
    
    if (!returnConditionEl || !disbursementTypeEl) { 
        btn.dataset.isProcessing = 'false'; btn.disabled = false; 
        return showNotification('กรุณาเลือกตัวเลือกให้ครบถ้วน', 'error'); 
    }
    
    let damageReason = '';
    if (returnConditionEl.value === 'Damaged') { 
        damageReason = document.getElementById(`damage-reason-${id}`).value.trim(); 
        if (!damageReason) { 
            btn.dataset.isProcessing = 'false'; btn.disabled = false; 
            return showNotification('กรุณากรอกเหตุผลที่ชำรุด', 'error'); 
        } 
    }
    
    showLoadingButton(btn, true);
    try {
        if (disbursementTypeEl.value === 'None') {
            await apiCall('/api/admin/return-only', 'POST', { requestId: id, returnCondition: returnConditionEl.value, damageReason, adminUser: AppState.currentUser.username });
        } else {
            await apiCall('/api/admin/return-disburse', 'POST', { requestId: id, returnCondition: returnConditionEl.value, disbursementType: disbursementTypeEl.value, damageReason, adminUser: AppState.currentUser.username });
        }
        onAdminActionSuccess('ดำเนินการรับคืนสำเร็จ');
    } catch(err) { 
        onActionFailure(err); 
        showLoadingButton(btn, false, 'ยืนยันรับคืน'); 
        btn.dataset.isProcessing = 'false'; 
        btn.disabled = false; 
    }
}

function displayPendingPasswordResets(resets) {
    const list = document.getElementById('pending-password-resets-list'); 
    if(!list) return; 
    
    list.innerHTML = '';
    if(resets.length === 0) {
        return list.innerHTML = '<div class="text-center p-8 bg-white rounded-2xl border border-slate-200"><p class="text-slate-500 font-medium text-lg">ไม่มีคำขอรีเซ็ตรหัสผ่านในขณะนี้</p></div>'; 
    }
    
    resets.forEach(req => {
        list.innerHTML += `
        <div class="p-5 bg-white border border-slate-200 shadow-sm rounded-xl mb-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hover:shadow-md transition-shadow">
            <div>
                <p class="font-black text-slate-800 text-lg">รหัสพนักงาน: <span class="text-orange-600">${req.username}</span></p>
                <p class="text-[11px] font-medium text-slate-500 mt-1">เวลาส่งคำขอ: ${new Date(req.createdAt).toLocaleString()}</p>
            </div>
            <button class="approve-reset-btn w-full sm:w-auto bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold py-2.5 px-5 rounded-xl shadow-sm transition-all" data-id="${req._id}" data-user="${req.username}">ตั้งรหัสใหม่</button>
        </div>`;
    });
}

// ============================================================================
// STOCK MANAGEMENT (ADMIN)
// ============================================================================
function updateCategoryDatalist() {
    const datalist = document.getElementById('existing-categories'); 
    if (!datalist) return;
    const uniqueCategories = [...new Set(AppState.masterStock.map(item => item.category).filter(Boolean))]; 
    datalist.innerHTML = ''; 
    uniqueCategories.forEach(cat => { datalist.appendChild(new Option(cat, cat)); });
}

function initStockSearchUI() {
    const container = document.getElementById('stock-summary-container');
    if (container && !document.getElementById('stock-search-wrapper')) {
        const searchWrapper = document.createElement('div'); 
        searchWrapper.id = 'stock-search-wrapper'; 
        searchWrapper.className = 'mb-6 flex flex-col sm:flex-row gap-4 items-center relative z-10';
        searchWrapper.innerHTML = `
            <div class="relative w-full flex-1">
                <div class="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none"><span class="text-xl opacity-60"></span></div>
                <input type="text" id="stock-search-input" placeholder="ค้นหาชื่อพัสดุ, ไซส์ หรือ หมวดหมู่..." class="w-full pl-4 pr-4 py-3.5 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none shadow-sm transition-all text-slate-700 font-bold text-sm bg-white hover:border-indigo-300">
            </div>
            <button id="compact-add-stock-btn" class="w-full sm:w-auto shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white px-6 py-3.5 rounded-xl font-bold shadow-md shadow-indigo-200 transition-all flex items-center justify-center gap-2 text-sm border border-indigo-600">
                เพิ่มพัสดุใหม่
            </button>
        `;
        container.parentNode.insertBefore(searchWrapper, container);

        document.getElementById('stock-search-input').addEventListener('input', (e) => { AppState.stockSearchTerm = e.target.value.toLowerCase(); applyStockFilters(); });
        document.getElementById('compact-add-stock-btn').addEventListener('click', (e) => { e.preventDefault(); openSuperStockModal(false); });
    }
}

function applyStockFilters() {
    let filtered = AppState.masterStock;
    if (AppState.stockFilterMode === 'LOW') filtered = filtered.filter(item => item.isActive !== false && item.newStock <= (item.lowStockThreshold || 5));
    if (AppState.stockSearchTerm) { 
        const term = AppState.stockSearchTerm; 
        filtered = filtered.filter(item => item.itemType.toLowerCase().includes(term) || item.size.toLowerCase().includes(term) || (item.category && item.category.toLowerCase().includes(term))); 
    }
    displayStockSummary(filtered);
}

function handleStockFilter(clickedButton) {
    document.querySelectorAll('.stock-filter-btn').forEach(btn => { 
        btn.classList.remove('bg-indigo-600', 'text-white', 'shadow-md', 'shadow-indigo-200'); 
        btn.classList.add('bg-white', 'text-slate-600', 'hover:bg-slate-50'); 
    });
    clickedButton.classList.add('bg-indigo-600', 'text-white', 'shadow-md', 'shadow-indigo-200'); 
    clickedButton.classList.remove('bg-white', 'text-slate-600', 'hover:bg-slate-50');
    
    AppState.stockFilterMode = clickedButton.id === 'stock-filter-low' ? 'LOW' : 'ALL'; 
    applyStockFilters();
}

function onStockReceived(newStockData) { 
    AppState.masterStock = newStockData; 
    updateCategoryDatalist(); 
    initStockSearchUI(); 
    applyStockFilters(); 
    updateLowStockAlerts(); 
}

function displayStockSummary(stockData) {
    const container = document.getElementById('stock-summary-container'); 
    if(!container) return; 
    
    container.innerHTML = '';
    if (!stockData || stockData.length === 0) { 
        container.innerHTML = '<div class="text-center p-12 bg-white rounded-2xl border border-slate-200"><p class="text-slate-500 font-medium text-lg">ไม่พบพัสดุที่ค้นหาในระบบ</p></div>'; 
        if(document.getElementById('stock-category-submenu')) document.getElementById('stock-category-submenu').innerHTML = ''; 
        return; 
    }

    const groupedByCategory = stockData.reduce((acc, item) => { 
        const cat = item.category || 'หมวดหมู่ทั่วไป'; 
        if (!acc[cat]) acc[cat] = []; 
        acc[cat].push(item); 
        return acc; 
    }, {});
    
    const categories = Object.keys(groupedByCategory);

    if (!AppState.activeStockCategory || !categories.includes(AppState.activeStockCategory)) {
        AppState.activeStockCategory = categories[0];
    }

    let submenu = document.getElementById('stock-category-submenu');
    if (!submenu) {
        submenu = document.createElement('div'); 
        submenu.id = 'stock-category-submenu'; 
        submenu.className = 'flex flex-col space-y-1 pl-4 mt-1 mb-2 border-l-2 border-indigo-100 ml-6 hidden transition-all duration-300';
        const tabStock = document.getElementById('tab-stock'); 
        if (tabStock) tabStock.parentNode.insertBefore(submenu, tabStock.nextSibling);
    }
    
    submenu.innerHTML = '';
    categories.forEach(cat => {
        const isActive = cat === AppState.activeStockCategory; 
        const itemsInCat = groupedByCategory[cat];
        const hasAlert = itemsInCat.some(i => i.newStock <= (i.lowStockThreshold || 5)); 
        const alertDot = hasAlert ? '<span class="w-2 h-2 rounded-full bg-red-500 animate-pulse shadow-sm"></span>' : '';
        
        const btn = document.createElement('button');
        btn.className = `text-left px-4 py-2.5 text-xs font-bold transition-all rounded-lg flex items-center justify-between ${isActive ? 'bg-indigo-100 text-indigo-700 shadow-sm' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'}`;
        btn.innerHTML = `<span class="truncate pr-2">${cat} <span class="text-[10px] opacity-60 ml-1">(${itemsInCat.length})</span></span> ${alertDot}`;
        btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); AppState.activeStockCategory = cat; applyStockFilters(); }; 
        submenu.appendChild(btn);
    });

    const tabStock = document.getElementById('tab-stock');
    if (tabStock && tabStock.classList.contains('text-indigo-600')) submenu.classList.remove('hidden'); 
    else submenu.classList.add('hidden');

    const contentArea = document.createElement('div'); 
    contentArea.className = 'w-full bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden min-w-0';
    
    const activeItems = groupedByCategory[AppState.activeStockCategory];
    let totalN = 0, totalU = 0, totalD = 0, totalDispensed = 0; 
    activeItems.forEach(i => { totalN += i.newStock; totalU += i.usedStock; totalD += i.damagedStock; totalDispensed += (i.dispensedStock || 0); });

    contentArea.innerHTML = `
        <div class="p-6 border-b border-slate-200 bg-slate-50 flex flex-col xl:flex-row gap-4 items-start xl:items-center justify-between">
            <div class="flex items-center gap-4">
                <div class="w-14 h-14 rounded-xl border border-slate-200 shadow-sm bg-white flex items-center justify-center text-2xl text-indigo-500">Box</div>
                <div>
                    <h2 class="text-2xl font-black text-slate-800">${AppState.activeStockCategory}</h2>
                    <p class="text-xs text-slate-500 mt-1.5 font-medium">รวมพัสดุในหมวดหมู่นี้: <span class="text-indigo-600 font-bold bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">${activeItems.length} รายการ</span></p>
                </div>
            </div>
            <div class="flex gap-2 sm:gap-6 text-center bg-white p-4 rounded-xl border border-slate-200 shadow-sm w-full xl:w-auto justify-center flex-wrap">
                <div class="flex flex-col px-2 sm:px-4 border-r border-slate-100"><span class="text-[11px] text-slate-400 font-bold uppercase mb-2">ใหม่รวม</span><span class="text-3xl font-black text-emerald-600 leading-none">${totalN}</span></div>
                <div class="flex flex-col px-2 sm:px-4 border-r border-slate-100"><span class="text-[11px] text-slate-400 font-bold uppercase mb-2">มือสองรวม</span><span class="text-3xl font-black text-blue-600 leading-none">${totalU}</span></div>
                <div class="flex flex-col px-2 sm:px-4 border-r border-slate-100"><span class="text-[11px] text-slate-400 font-bold uppercase mb-2">ชำรุดรวม</span><span class="text-3xl font-black text-rose-600 leading-none">${totalD}</span></div>
                <div class="flex flex-col px-2 sm:px-4"><span class="text-[11px] text-slate-400 font-bold uppercase mb-2">เบิกไปรวม</span><span class="text-3xl font-black text-indigo-600 leading-none">${totalDispensed}</span></div>
            </div>
        </div>
    `;

    const itemsContainer = document.createElement('div'); 
    itemsContainer.className = 'p-6 bg-slate-50/50 space-y-6';
    
    const groupedByItemType = activeItems.reduce((acc, item) => { 
        const type = item.itemType || 'ไม่ระบุชื่อรายการ'; 
        if (!acc[type]) acc[type] = []; 
        acc[type].push(item); 
        return acc; 
    }, {});

    for (const typeName in groupedByItemType) {
        const itemsOfType = groupedByItemType[typeName];
        const typeId = 'type-' + typeName.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9\-]/g, '') + Math.floor(Math.random()*1000);
        const img = itemsOfType[0]?.imageUrl ? getImageUrl(itemsOfType[0].imageUrl) : 'https://placehold.co/80x80/e2e8f0/64748b?text=No+Img';
        
        const hasOutStock = itemsOfType.some(i => i.newStock === 0); 
        const hasLowStock = itemsOfType.some(i => i.newStock > 0 && i.newStock <= (i.lowStockThreshold || 5));

        let typeTotalN = 0, typeTotalU = 0, typeTotalD = 0, typeTotalDispensed = 0; 
        itemsOfType.forEach(i => { typeTotalN += i.newStock; typeTotalU += i.usedStock; typeTotalD += i.damagedStock; typeTotalDispensed += (i.dispensedStock || 0); });

        const typeWrapper = document.createElement('div'); 
        typeWrapper.className = `bg-white rounded-xl shadow-sm overflow-hidden border ${(hasLowStock || hasOutStock) ? 'border-red-300 ring-1 ring-red-100' : 'border-slate-200'}`;

        let alertBadge = '';
        if (hasOutStock) alertBadge = '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-red-600 text-white animate-pulse border border-red-700">สต๊อกหมด</span>'; 
        else if (hasLowStock) alertBadge = '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-red-100 text-red-700 animate-pulse border border-red-200">สต๊อกต่ำ</span>';
        
        const typeHeader = document.createElement('div'); 
        typeHeader.className = 'flex items-center justify-between cursor-pointer p-4 hover:bg-slate-50 transition-colors select-none border-b border-slate-100';
        typeHeader.innerHTML = `
            <div class="flex items-center gap-4">
                <img src="${img}" class="w-12 h-12 rounded-lg object-cover border border-slate-200 shadow-sm bg-white">
                <div>
                    <div class="flex items-center gap-2"><h4 class="text-base font-bold text-slate-800">${typeName}</h4>${alertBadge}</div>
                    <span class="px-2 py-0.5 bg-slate-100 text-slate-600 rounded-md text-[10px] font-bold mt-1 inline-block">${itemsOfType.length} ขนาดไซส์</span>
                </div>
            </div>
            <div class="flex items-center gap-4">
                <div class="hidden sm:flex gap-4 text-center mr-4">
                    <div class="flex flex-col px-3"><span class="text-[10px] text-slate-400 font-bold uppercase mb-1">ใหม่</span><span class="text-xl font-black text-emerald-600">${typeTotalN}</span></div>
                    <div class="flex flex-col px-3 border-l border-slate-200"><span class="text-[10px] text-slate-400 font-bold uppercase mb-1">มือสอง</span><span class="text-xl font-black text-blue-600">${typeTotalU}</span></div>
                    <div class="flex flex-col px-3 border-l border-slate-200"><span class="text-[10px] text-slate-400 font-bold uppercase mb-1">ชำรุด</span><span class="text-xl font-black text-rose-600">${typeTotalD}</span></div>
                    <div class="flex flex-col px-3 border-l border-slate-200"><span class="text-[10px] text-slate-400 font-bold uppercase mb-1">เบิกไป</span><span class="text-xl font-black text-indigo-600">${typeTotalDispensed}</span></div>
                </div>
                <div class="text-slate-400 p-2 rounded-full hover:bg-slate-100 transition-colors">
                    <svg class="w-6 h-6 transform transition-transform duration-300 rotate-180" id="icon-${typeId}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M19 9l-7 7-7-7"></path></svg>
                </div>
            </div>
        `;

        const typeTableContainer = document.createElement('div'); 
        typeTableContainer.className = 'overflow-x-auto transition-all duration-300 origin-top'; 
        typeTableContainer.id = `table-${typeId}`;
        
        typeHeader.addEventListener('click', () => { 
            const isHidden = typeTableContainer.classList.contains('hidden'); 
            if (isHidden) { 
                typeTableContainer.classList.remove('hidden'); 
                document.getElementById(`icon-${typeId}`).classList.add('rotate-180'); 
            } else { 
                typeTableContainer.classList.add('hidden'); 
                document.getElementById(`icon-${typeId}`).classList.remove('rotate-180'); 
            } 
        });

        let tableHtml = `
            <table class="min-w-full divide-y divide-slate-100">
                <thead class="bg-slate-50/80">
                    <tr>
                        <th class="px-6 py-4 text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider w-1/4">ไซส์ / ขนาด</th>
                        <th class="px-4 py-4 text-center text-[11px] font-bold text-slate-500 uppercase tracking-wider">คงเหลือ (ใหม่ / มือสอง / ชำรุด)</th>
                        <th class="px-4 py-4 text-center text-[11px] font-bold text-slate-500 uppercase tracking-wider">สถิติระบบ</th>
                        <th class="px-6 py-4 text-right text-[11px] font-bold text-slate-500 uppercase tracking-wider">จัดการสต๊อก</th>
                    </tr>
                </thead>
                <tbody class="bg-white divide-y divide-slate-50">
        `;
        
        itemsOfType.forEach(item => {
            const isOut = item.newStock === 0; 
            const isLow = item.newStock > 0 && item.newStock <= (item.lowStockThreshold || 5);
            const dispensed = item.dispensedStock || 0; 
            const totalSystem = item.newStock + item.usedStock + item.damagedStock + dispensed;
            const isActive = item.isActive !== false;
            
            let rowAlertBadge = '';
            if (!isActive) rowAlertBadge = '<span class="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-300 text-slate-700 border border-slate-400">ระงับการเบิก</span>';
            else if (isOut) rowAlertBadge = '<span class="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-red-600 text-white border border-red-700">หมด</span>';
            else if (isLow) rowAlertBadge = '<span class="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-red-100 text-red-700 border border-red-200">ใกล้หมด</span>';
            
            let actionButtonsHTML = '';
            if (isActive) {
                actionButtonsHTML = `
                    <button title="รับเข้าสต๊อก" class="receive-stock-btn p-2 text-emerald-600 bg-emerald-50 hover:bg-emerald-100 hover:text-emerald-700 border border-emerald-100 rounded-md transition-colors" data-type="${item.itemType}" data-size="${item.size}">
                        รับเข้า
                    </button>
                    <button title="ปรับยอด" class="adjust-stock-btn p-2 text-amber-600 bg-amber-50 hover:bg-amber-100 hover:text-amber-700 border border-amber-100 rounded-md transition-colors" data-type="${item.itemType}" data-size="${item.size}">
                        ปรับยอด
                    </button>
                    <button title="อัปเดตรูป/แจ้งเตือน" class="edit-stock-btn p-2 text-indigo-600 bg-indigo-50 hover:bg-indigo-100 hover:text-indigo-700 border border-indigo-100 rounded-md transition-colors" data-type="${item.itemType}" data-size="${item.size}">
                        แก้ไข
                    </button>
                    <button title="ประวัติ" class="history-stock-btn p-2 text-slate-500 bg-slate-50 hover:bg-slate-200 hover:text-slate-800 border border-slate-200 rounded-md transition-colors" data-type="${item.itemType}" data-size="${item.size}">
                        ประวัติ
                    </button>
                    <button title="ระงับการเบิกจ่ายพัสดุนี้" class="toggle-status-btn p-2 text-rose-600 bg-rose-50 hover:bg-rose-100 hover:text-rose-700 border border-rose-100 rounded-md transition-colors" data-type="${item.itemType}" data-size="${item.size}" data-status="false">
                        ปิดใช้
                    </button>
                `;
            } else {
                actionButtonsHTML = `
                    <button title="ประวัติ" class="history-stock-btn p-2 text-slate-500 bg-slate-50 hover:bg-slate-200 hover:text-slate-800 border border-slate-200 rounded-md transition-colors" data-type="${item.itemType}" data-size="${item.size}">
                        ประวัติ
                    </button>
                    <button title="เปิดการเบิกจ่ายอีกครั้ง" class="toggle-status-btn p-2 text-slate-600 bg-white hover:bg-emerald-50 hover:text-emerald-700 border border-slate-300 rounded-md transition-colors shadow-sm" data-type="${item.itemType}" data-size="${item.size}" data-status="true">
                        เปิดใช้
                    </button>
                `;
            }
            
            tableHtml += `
                <tr class="hover:bg-slate-50 transition-colors">
                    <td class="px-6 py-4 whitespace-nowrap"><span class="font-bold ${isActive ? 'text-slate-800' : 'text-slate-500'} text-[15px]">ไซส์ ${item.size}</span>${rowAlertBadge}</td>
                    <td class="px-4 py-4">
                        <div class="flex justify-center gap-2">
                            <div class="flex items-center gap-1 bg-emerald-50 px-3 py-1.5 rounded text-emerald-700 border border-emerald-100 min-w-[3.5rem] justify-center" title="ของใหม่"><span class="text-base font-black">${item.newStock}</span></div>
                            <div class="flex items-center gap-1 bg-blue-50 px-3 py-1.5 rounded text-blue-700 border border-blue-100 min-w-[3.5rem] justify-center" title="มือสอง"><span class="text-base font-black">${item.usedStock}</span></div>
                            <div class="flex items-center gap-1 bg-rose-50 px-3 py-1.5 rounded text-rose-700 border border-rose-100 min-w-[3.5rem] justify-center" title="ชำรุด"><span class="text-base font-black">${item.damagedStock}</span></div>
                        </div>
                    </td>
                    <td class="px-4 py-4 text-center">
                        <div class="flex flex-col items-center gap-1.5">
                            <div class="text-[10px] font-semibold text-slate-500 bg-slate-100 px-2.5 py-1 rounded border border-slate-200 w-full max-w-[120px] flex justify-between items-center"><span>เบิกไป:</span> <span class="text-sm font-black text-indigo-600">${dispensed}</span></div>
                            <div class="text-[10px] font-semibold text-slate-500 bg-slate-100 px-2.5 py-1 rounded border border-slate-200 w-full max-w-[120px] flex justify-between items-center"><span>รวมทั้งหมด:</span> <span class="text-sm font-black text-slate-800">${totalSystem}</span></div>
                        </div>
                    </td>
                    <td class="px-6 py-4 text-right whitespace-nowrap">
                        <div class="flex items-center justify-end gap-1.5">${actionButtonsHTML}</div>
                    </td>
                </tr>
            `;
        });
        tableHtml += `</tbody></table>`; 
        typeTableContainer.innerHTML = tableHtml; 
        typeWrapper.appendChild(typeHeader); 
        typeWrapper.appendChild(typeTableContainer); 
        itemsContainer.appendChild(typeWrapper);
    }
    contentArea.appendChild(itemsContainer); 
    container.appendChild(contentArea);
}

function updateLowStockAlerts() {
    const lowStock = AppState.masterStock.filter(item => item.isActive !== false && item.newStock <= (item.lowStockThreshold || 5));
    const alertList = document.getElementById('low-stock-alert-list'); 
    const alertBanner = document.getElementById('low-stock-alert-banner');
    
    if (alertList && alertBanner) {
        if (lowStock.length > 0) {
            alertList.innerHTML = lowStock.map(item => `<li>${item.itemType} (${item.size}) - ${item.newStock === 0 ? '<span class="font-bold text-red-700">หมดแล้ว!</span>' : `เหลือ ${item.newStock} ชิ้น`}</li>`).join('');
            alertBanner.classList.remove('hidden'); 
            document.getElementById('stock-alert-badge')?.classList.remove('hidden');
        } else {
            alertBanner.classList.add('hidden'); 
            document.getElementById('stock-alert-badge')?.classList.add('hidden');
        }
    }
}

function injectSuperStockModal() {
    if (document.getElementById('super-stock-modal')) return;
    const modalHTML = `
    <div id="super-stock-modal" class="hidden fixed inset-0 bg-slate-900 bg-opacity-60 backdrop-blur-sm overflow-y-auto h-full w-full z-[80] flex items-center justify-center transition-opacity opacity-0">
        <div class="relative mx-auto p-0 border border-slate-100 w-full max-w-2xl shadow-2xl rounded-2xl bg-white modal-container scale-95 transition-all overflow-hidden flex flex-col max-h-[95vh]">
            <div class="p-5 border-b border-slate-100 flex justify-between items-center bg-indigo-600">
                <h3 class="text-lg font-black text-white flex items-center gap-2" id="super-stock-modal-title">จัดการข้อมูลพัสดุ</h3>
                <button id="close-super-stock-modal" class="text-indigo-200 hover:text-white transition-colors bg-transparent border-0">ปิด</button>
            </div>
            <div class="p-6 overflow-y-auto bg-slate-50 flex-grow" id="super-stock-modal-body">
                <div class="space-y-4">
                    <input type="hidden" id="super-stock-original-type"><input type="hidden" id="super-stock-original-size">
                    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div class="col-span-1 md:col-span-2 flex flex-col items-center justify-center p-4 border-2 border-dashed border-slate-300 rounded-xl bg-white">
                            <img id="super-stock-image-preview" src="https://placehold.co/128x128/e2e8f0/64748b?text=Image" class="w-32 h-32 object-cover rounded-lg shadow-sm mb-3 border border-slate-200">
                            <label class="cursor-pointer bg-indigo-50 text-indigo-700 hover:bg-indigo-100 px-4 py-2 rounded-lg text-xs font-bold transition-colors border border-indigo-200">อัปโหลดรูปภาพใหม่<input type="file" id="super-stock-image-upload" class="hidden" accept="image/*"></label>
                            <input type="hidden" id="super-stock-image-url">
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-slate-500 uppercase mb-1">ชื่อรายการพัสดุ <span class="text-red-500">*</span></label>
                            <input type="text" id="super-stock-type" class="w-full py-2.5 px-3 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none font-bold text-slate-800 bg-white">
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-slate-500 uppercase mb-1">ไซส์ / ขนาด <span class="text-red-500">*</span></label>
                            <input type="text" id="super-stock-size" list="standard-sizes" autocomplete="off" placeholder="เลือกหรือพิมพ์ขนาด..." class="w-full py-2.5 px-3 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none font-bold text-slate-800 bg-white">
                            <datalist id="standard-sizes"><option value="Free Size"></option><option value="SS"></option><option value="S"></option><option value="M"></option><option value="L"></option><option value="XL"></option><option value="2XL"></option><option value="3XL"></option><option value="4XL"></option><option value="5XL"></option></datalist>
                        </div>
                        <div class="col-span-1 md:col-span-2">
                            <label class="block text-xs font-bold text-slate-500 uppercase mb-1">หมวดหมู่ <span class="text-red-500">*</span></label>
                            <input type="text" id="super-stock-category" list="existing-categories" autocomplete="off" placeholder="เลือกจากระบบ หรือ พิมพ์หมวดหมู่ใหม่..." class="w-full py-2.5 px-3 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none font-bold text-slate-800 bg-white">
                            <datalist id="existing-categories"></datalist>
                        </div>
                        <div class="bg-white p-3 rounded-xl border border-slate-200 col-span-1 md:col-span-2 grid grid-cols-3 gap-3 shadow-sm">
                            <div><label class="block text-[10px] font-bold text-emerald-600 uppercase mb-1 text-center">ของใหม่</label><input type="number" id="super-stock-new-qty" min="0" value="0" class="w-full py-2 px-3 border border-emerald-200 bg-emerald-50 rounded-lg text-lg font-black text-emerald-700 text-center focus:ring-2 focus:ring-emerald-500 outline-none"></div>
                            <div><label class="block text-[10px] font-bold text-blue-600 uppercase mb-1 text-center">มือสอง</label><input type="number" id="super-stock-used-qty" min="0" value="0" class="w-full py-2 px-3 border border-blue-200 bg-blue-50 rounded-lg text-lg font-black text-blue-700 text-center focus:ring-2 focus:ring-blue-500 outline-none"></div>
                            <div><label class="block text-[10px] font-bold text-rose-600 uppercase mb-1 text-center">ชำรุด</label><input type="number" id="super-stock-damaged-qty" min="0" value="0" class="w-full py-2 px-3 border border-rose-200 bg-rose-50 rounded-lg text-lg font-black text-rose-700 text-center focus:ring-2 focus:ring-rose-500 outline-none"></div>
                        </div>
                        <div class="col-span-1 md:col-span-2">
                            <label class="block text-xs font-bold text-amber-600 uppercase mb-1">แจ้งเตือนเมื่อสต๊อกต่ำกว่า (ชิ้น)</label>
                            <input type="number" id="super-stock-threshold-qty" min="0" value="5" class="w-full py-2 px-3 border border-amber-200 bg-amber-50 rounded-lg text-sm font-bold text-center focus:ring-2 focus:ring-amber-500 outline-none">
                        </div>
                    </div>
                </div>
            </div>
            <div class="p-4 border-t border-slate-100 bg-white flex justify-end gap-3 rounded-b-2xl shadow-inner">
                <button id="cancel-super-stock" class="px-5 py-2.5 rounded-xl text-sm font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors">ยกเลิก</button>
                <button id="save-super-stock" class="px-6 py-2.5 rounded-xl text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md shadow-indigo-200 transition-all flex items-center gap-2">บันทึกข้อมูล</button>
            </div>
        </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', modalHTML);

    const closeModal = () => closeModalAnimation(document.getElementById('super-stock-modal'));
    document.getElementById('close-super-stock-modal').addEventListener('click', closeModal); 
    document.getElementById('cancel-super-stock').addEventListener('click', closeModal);
    document.getElementById('super-stock-modal').addEventListener('click', (e) => { if(e.target.id === 'super-stock-modal') closeModal(); });

    document.getElementById('super-stock-image-upload').addEventListener('change', async (e) => {
        const file = e.target.files[0]; 
        if (!file) return;
        document.getElementById('super-stock-image-preview').src = URL.createObjectURL(file); 
        const formData = new FormData(); 
        formData.append('image', file);
        try {
            const result = await apiCall('/api/upload', 'POST', formData);
            if(result.imageUrl) { 
                document.getElementById('super-stock-image-url').value = result.imageUrl; 
                showNotification('อัปโหลดรูปภาพสำเร็จ', 'success'); 
            }
        } catch(err) { showNotification(err.message || 'อัปโหลดรูปไม่สำเร็จ', 'error'); }
    });

    document.getElementById('save-super-stock').addEventListener('click', async (e) => {
        const btn = e.target; 
        if (btn.disabled || btn.dataset.isProcessing === 'true') return; 
        btn.dataset.isProcessing = 'true'; 
        btn.disabled = true;

        const data = {
            itemType: document.getElementById('super-stock-type').value.trim(), 
            size: document.getElementById('super-stock-size').value.trim(),
            originalItemType: document.getElementById('super-stock-original-type').value || null, 
            originalSize: document.getElementById('super-stock-original-size').value || null,
            category: document.getElementById('super-stock-category').value.trim(), 
            newStock: parseInt(document.getElementById('super-stock-new-qty').value) || 0,
            usedStock: parseInt(document.getElementById('super-stock-used-qty').value) || 0, 
            damagedStock: parseInt(document.getElementById('super-stock-damaged-qty').value) || 0,
            lowStockThreshold: parseInt(document.getElementById('super-stock-threshold-qty').value) || 5, 
            imageUrl: document.getElementById('super-stock-image-url').value,
            adminUser: AppState.currentUser.username
        };
        
        if (!data.itemType || !data.size || !data.category) { 
            btn.dataset.isProcessing = 'false'; btn.disabled = false; 
            return showNotification('กรุณากรอกข้อมูลหลักให้ครบ', 'error'); 
        }
        
        showLoadingButton(btn, true);
        try { 
            await apiCall('/api/stock', 'POST', data); 
            onAdminActionSuccess('บันทึกพัสดุสำเร็จ'); 
            closeModal(); 
            btn.dataset.isProcessing = 'false'; btn.disabled = false; 
        } catch(err) { 
            onActionFailure(err); 
            showLoadingButton(btn, false, 'บันทึกข้อมูล'); 
            btn.dataset.isProcessing = 'false'; btn.disabled = false; 
        }
    });
}

function openSuperStockModal(isEdit = false, item = null) {
    const modal = document.getElementById('super-stock-modal'); 
    if (!modal) return; 
    
    updateCategoryDatalist(); 
    const inputsToLock = [ 'super-stock-type', 'super-stock-size', 'super-stock-category', 'super-stock-new-qty', 'super-stock-used-qty', 'super-stock-damaged-qty' ];
    
    if (isEdit && item) {
        document.getElementById('super-stock-modal-title').innerHTML = 'อัปเดตรูปภาพและแจ้งเตือน';
        document.getElementById('super-stock-original-type').value = item.itemType; 
        document.getElementById('super-stock-original-size').value = item.size;
        document.getElementById('super-stock-type').value = item.itemType; 
        document.getElementById('super-stock-size').value = item.size;
        document.getElementById('super-stock-category').value = item.category || ''; 
        document.getElementById('super-stock-image-url').value = item.imageUrl || '';
        document.getElementById('super-stock-image-preview').src = item.imageUrl ? getImageUrl(item.imageUrl) : 'https://placehold.co/128x128/e2e8f0/64748b?text=Image';
        document.getElementById('super-stock-new-qty').value = item.newStock || 0; 
        document.getElementById('super-stock-used-qty').value = item.usedStock || 0;
        document.getElementById('super-stock-damaged-qty').value = item.damagedStock || 0; 
        document.getElementById('super-stock-threshold-qty').value = item.lowStockThreshold || 5;
        
        inputsToLock.forEach(id => { 
            const el = document.getElementById(id); 
            if (el) { el.disabled = true; el.classList.add('bg-slate-100', 'text-slate-500', 'cursor-not-allowed'); } 
        });
        
        let note = document.getElementById('edit-mode-note');
        if(!note) { 
            note = document.createElement('div'); note.id = 'edit-mode-note'; 
            note.className = 'col-span-1 md:col-span-2 bg-blue-50 text-blue-700 border border-blue-200 p-3 rounded-lg text-sm font-bold text-center mb-2'; 
            note.innerHTML = 'โหมดแก้ไข: อนุญาตให้อัปเดตเฉพาะรูปภาพและแจ้งเตือนเท่านั้น'; 
            const formGrid = document.getElementById('super-stock-modal-body').querySelector('.grid'); 
            if (formGrid) formGrid.prepend(note); 
        }
        if(note) note.style.display = 'block';
    } else {
        document.getElementById('super-stock-modal-title').innerHTML = 'เพิ่มพัสดุใหม่';
        document.getElementById('super-stock-original-type').value = ''; 
        document.getElementById('super-stock-original-size').value = '';
        document.getElementById('super-stock-type').value = ''; 
        document.getElementById('super-stock-size').value = '';
        document.getElementById('super-stock-category').value = ''; 
        document.getElementById('super-stock-image-url').value = '';
        document.getElementById('super-stock-image-preview').src = 'https://placehold.co/128x128/e2e8f0/64748b?text=Image';
        document.getElementById('super-stock-new-qty').value = 0; 
        document.getElementById('super-stock-used-qty').value = 0;
        document.getElementById('super-stock-damaged-qty').value = 0; 
        document.getElementById('super-stock-threshold-qty').value = 5;
        
        inputsToLock.forEach(id => { 
            const el = document.getElementById(id); 
            if (el) { el.disabled = false; el.classList.remove('bg-slate-100', 'text-slate-500', 'cursor-not-allowed'); } 
        });
        
        const note = document.getElementById('edit-mode-note'); 
        if (note) note.style.display = 'none';
    }
    openModalAnimation(modal);
}

// ============================================================================
// 👥 USER MANAGEMENT & CSV IMPORTS
// ============================================================================
async function handleImportUsersCSV() {
    const btn = document.getElementById('import-users-btn'); 
    if (btn.disabled || btn.dataset.isProcessing === 'true') return;
    btn.dataset.isProcessing = 'true'; btn.disabled = true; 
    
    const fileInput = document.getElementById('csv-file-input'); 
    const file = fileInput.files[0];
    if (!file) { 
        btn.dataset.isProcessing = 'false'; btn.disabled = false; 
        return showNotification('กรุณาเลือกไฟล์ CSV ก่อน', 'error'); 
    }

    const formData = new FormData(); 
    formData.append('csvfile', file);
    showLoadingButton(btn, true);
    try {
        const response = await fetch(`${API_BASE_URL}/api/users/import`, { method: 'POST', headers: getAuthHeaders(), body: formData });
        const text = await response.text(); 
        let result;
        try {
            result = JSON.parse(text);
        } catch(parseErr) {
            throw new Error('เซิร์ฟเวอร์ขัดข้อง (ไฟล์อาจมีปัญหา หรือ API ผิดพลาด)');
        }
        if (result.success) {
            showNotification(`นำเข้าข้อมูลสำเร็จ ${result.count} รายการ`, 'success');
            refreshData();
        } else {
            throw new Error(result.error || 'เกิดข้อผิดพลาดในการนำเข้า');
        }
    } catch(e) { showNotification(e.message, 'error'); } 
    finally { showLoadingButton(btn, false, 'นำเข้าข้อมูล (Import)'); fileInput.value = ''; btn.dataset.isProcessing = 'false'; btn.disabled = false; }
}

async function handleImportRequestsCSV() {
    const btn = document.getElementById('import-requests-btn'); 
    if (btn.disabled || btn.dataset.isProcessing === 'true') return;
    btn.dataset.isProcessing = 'true'; btn.disabled = true;
    
    const fileInput = document.getElementById('csv-requests-input'); 
    const file = fileInput?.files[0];
    if (!file) { 
        btn.dataset.isProcessing = 'false'; btn.disabled = false; 
        return showNotification('กรุณาเลือกไฟล์ CSV ก่อน', 'error'); 
    }

    const formData = new FormData(); 
    formData.append('csvfile', file); 
    formData.append('adminUser', AppState.currentUser.username);
    
    showLoadingButton(btn, true);
    try {
        const response = await fetch(`${API_BASE_URL}/api/requests/import`, { method: 'POST', headers: getAuthHeaders(), body: formData });
        const text = await response.text(); 
        let result;
        try {
            result = JSON.parse(text);
        } catch (e) {
            console.error("Server Error:", text);
            throw new Error('เซิร์ฟเวอร์ขัดข้อง (ไฟล์อาจมีปัญหา หรือ API ผิดพลาด)');
        }
        if (result.success) {
            showNotification(`นำเข้าข้อมูลสำเร็จ ${result.count} รายการ`, 'success');
            if (typeof loadAdminData === 'function') loadAdminData();
            else if (typeof refreshData === 'function') refreshData();
        } else {
            throw new Error(result.error || 'เกิดข้อผิดพลาดในการนำเข้า');
        }
    } catch(e) { showNotification(e.message, 'error'); } 
    finally { showLoadingButton(btn, false, 'นำเข้าข้อมูล'); if(fileInput) fileInput.value = ''; btn.dataset.isProcessing = 'false'; btn.disabled = false; }
}

function initImportRequestsUI() {
    const input = document.getElementById('csv-requests-input');
    if (input && input.dataset.listenerAttached !== 'true') {
        input.dataset.listenerAttached = 'true';
        input.addEventListener('change', handleImportRequestsCSV);
    }
}

function onUsersReceived(users) { 
    AppState.allUsersData = users; 
    if (AppState.currentUser) {
        const me = users.find(u => u.username === AppState.currentUser.username);
        if (me) {
            AppState.currentUser.department = me.department;
            AppState.currentUser.isHeadApprover = me.isHeadApprover === true;
            AppState.currentUser.headDepartments = Array.isArray(me.headDepartments) ? me.headDepartments : [];
            AppState.currentUser.isHrApprover = me.isHrApprover === true;
            AppState.currentUser.isExecutiveApprover = me.isExecutiveApprover === true;
            AppState.currentUser.execDepartments = Array.isArray(me.execDepartments) ? me.execDepartments : [];
            AppState.currentUser.isT5Approver = me.isT5Approver === true;
            try { sessionStorage.setItem('currentUser', JSON.stringify(AppState.currentUser)); } catch (_) {}
        }
    }
    const deptSelect = document.getElementById('user-dept-filter');
    if (deptSelect) {
        const uniqueDepts = [...new Set(users.map(u => u.department || 'ไม่ระบุ').filter(Boolean))]; 
        const currentSelection = deptSelect.value;
        deptSelect.innerHTML = '<option value="ALL">ดูทุกแผนก</option>'; 
        uniqueDepts.sort().forEach(dept => { deptSelect.add(new Option(dept, dept)); });
        if (uniqueDepts.includes(currentSelection)) deptSelect.value = currentSelection;
    }
    renderUsersTable(); 
}

function renderUsersTable() {
    const searchTerm = document.getElementById('user-search-input')?.value.toLowerCase() || ''; 
    const deptFilter = document.getElementById('user-dept-filter')?.value || 'ALL';
    
    let filteredData = AppState.allUsersData.filter(user => { 
        const matchSearch = (user.username || '').toLowerCase().includes(searchTerm) || (user.name || '').toLowerCase().includes(searchTerm); 
        const userDept = user.department || 'ไม่ระบุ'; 
        const matchDept = deptFilter === 'ALL' || userDept === deptFilter; 
        return matchSearch && matchDept; 
    });

    const totalPages = Math.ceil(filteredData.length / AppState.pagination.rowsPerPage); 
    if (AppState.pagination.users > totalPages) AppState.pagination.users = Math.max(1, totalPages);
    const pageData = filteredData.slice((AppState.pagination.users - 1) * AppState.pagination.rowsPerPage, AppState.pagination.users * AppState.pagination.rowsPerPage);
    
    const container = document.getElementById('users-list-table'); 
    if(!container) return;

    const headerDiv = container.previousElementSibling?.previousElementSibling;
    if (headerDiv && !document.getElementById('btn-unlock-all')) {
        const actionsContainer = document.getElementById('import-users-btn')?.parentElement || headerDiv.querySelector('.flex');
        if (actionsContainer) {
            const bulkHtml = `
            <div class="inline-flex flex-wrap bg-slate-100 p-1 rounded-lg border border-slate-200 shadow-inner gap-1 shrink-0" title="เปิด-ปิดสิทธิ์จัดการรายชื่อญาติรายบุคคล (ทำงานร่วมกับเมนูจัดการรายชื่อญาติ)">
                <button id="btn-unlock-all" type="button" class="px-3 py-1.5 text-[11px] font-bold text-emerald-700 hover:bg-white hover:shadow-sm rounded-md transition-all whitespace-nowrap flex items-center justify-center gap-1">เปิดสิทธิ์แก้ญาติ</button>
                <button id="btn-lock-all" type="button" class="px-3 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-white hover:shadow-sm rounded-md transition-all whitespace-nowrap flex items-center justify-center gap-1">ปิดสิทธิ์แก้ญาติ</button>
            </div>`;
            actionsContainer.insertAdjacentHTML('afterbegin', bulkHtml);
            document.getElementById('btn-unlock-all').addEventListener('click', () => handleBulkWaterparkReg(true));
            document.getElementById('btn-lock-all').addEventListener('click', () => handleBulkWaterparkReg(false));
        }
    }
    
    container.innerHTML = `
    <table class="min-w-full divide-y divide-gray-200">
        <thead class="bg-slate-50">
            <tr>
                <th class="px-3 py-3 text-left">Username</th>
                <th class="px-3 py-3 text-left">ชื่อ-สกุล</th>
                <th class="px-3 py-3 text-left">แผนก</th>
                <th class="px-3 py-3 text-center">ระดับสวนน้ำ</th>
                <th class="px-3 py-3 text-center">สิทธิ์แก้ญาติ</th>
                <th class="px-3 py-3 text-center">สิทธิ์อนุมัติ</th>
                <th class="px-3 py-3 text-center">ระบบเบิกชุด</th>
                <th class="px-3 py-3 text-center">สถานะ</th>
                <th class="px-3 py-3 text-center">Actions</th>
            </tr>
        </thead>
        <tbody class="bg-white divide-y divide-slate-100"></tbody>
    </table>`;
    
    const tbody = container.querySelector('tbody');
    
    if (pageData.length === 0) { 
        tbody.innerHTML = `<tr><td colspan="9" class="p-6 text-center text-slate-500 font-medium">ไม่พบผู้ใช้งานในหมวดหมู่นี้</td></tr>`; 
    } else {
        pageData.forEach(user => {
            const stClass = user.status === 'active' ? 'bg-emerald-50 text-emerald-600 border border-emerald-200' : 'bg-rose-50 text-red-600 border border-red-200'; 
            const stText = user.status === 'active' ? 'เปิดใช้งาน' : 'ปิดใช้งาน';
            const roleBadge = user.role === 'admin' ? '<span class="bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border border-indigo-200">Admin</span>' : '<span class="bg-slate-100 text-slate-600 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border border-slate-200">User</span>';
            
            let tierText = 'T1 (Staff)'; let tierColor = 'bg-slate-100 text-slate-700';
            if (user.positionLevel === 'Tier2_Asst') { tierText = 'T2 (Asst)'; tierColor = 'bg-cyan-100 text-cyan-700'; }
            else if (user.positionLevel === 'Tier2_Manager') { tierText = 'T3 (Mgr)'; tierColor = 'bg-blue-100 text-blue-700'; }
            else if (user.positionLevel === 'Tier3_Director') { tierText = 'T4 (Dir)'; tierColor = 'bg-purple-100 text-purple-700'; }
            else if (user.positionLevel === 'Tier5_VIP') { tierText = 'T5 (พิเศษ)'; tierColor = 'bg-amber-100 text-amber-800'; }
            const tierBadgeHtml = (user.positionLevel === 'Tier2_Manager' && user.useT5Approval === true)
                ? `<div class="flex flex-col items-center gap-1"><span class="px-2 py-1 rounded text-[10px] font-bold whitespace-nowrap ${tierColor}">${tierText}</span><span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap" title="คำขอของ Manager คนนี้ส่งให้ผู้อนุมัติระดับ T5 (พิเศษ) อนุมัติ">อนุมัติโดย T5</span></div>`
                : `<span class="px-2 py-1 rounded text-[10px] font-bold whitespace-nowrap ${tierColor}">${tierText}</span>`;
            
            const approverBadges = [];
            if (user.isHeadApprover) {
                const primaryDept = String(user.department || '').trim();
                const extraDepts = (Array.isArray(user.headDepartments) ? user.headDepartments : [])
                    .map(d => String(d || '').trim())
                    .filter(d => d && d !== primaryDept);
                const escapeSafe = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
                if (extraDepts.length > 0) {
                    const allManaged = primaryDept ? [primaryDept, ...extraDepts] : extraDepts;
                    approverBadges.push(`<span class="bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded text-[10px] font-bold border border-yellow-300 whitespace-nowrap" title="แผนกที่ดูแล: ${escapeSafe(allManaged.join(', '))}">หัวหน้าแผนก (+${extraDepts.length} แผนก)</span>`);
                    approverBadges.push(`<span class="text-[9px] text-amber-700 font-semibold max-w-[150px] truncate" title="แผนกเพิ่มเติม: ${escapeSafe(extraDepts.join(', '))}">+ ${escapeSafe(extraDepts.join(', '))}</span>`);
                } else {
                    approverBadges.push('<span class="bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded text-[10px] font-bold border border-yellow-300 whitespace-nowrap">หัวหน้าแผนก</span>');
                }
            }
            if (user.isHrApprover) approverBadges.push('<span class="bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded text-[10px] font-bold border border-emerald-300">ฝ่ายบุคคล (HR)</span>');
            if (user.isExecutiveApprover) {
                const primaryDept = String(user.department || '').trim();
                const extraExecDepts = (Array.isArray(user.execDepartments) ? user.execDepartments : [])
                    .map(d => String(d || '').trim())
                    .filter(d => d && d !== primaryDept);
                const escapeSafe = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
                if (extraExecDepts.length > 0) {
                    const allExecDepts = primaryDept ? [primaryDept, ...extraExecDepts] : extraExecDepts;
                    approverBadges.push(`<span class="bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded text-[10px] font-bold border border-indigo-200 whitespace-nowrap" title="แผนกที่ดูแล (Director): ${escapeSafe(allExecDepts.join(', '))}">อนุมัติ T3 (+${extraExecDepts.length} แผนก)</span>`);
                    approverBadges.push(`<span class="text-[9px] text-indigo-700 font-semibold max-w-[150px] truncate" title="แผนกเพิ่มเติม: ${escapeSafe(extraExecDepts.join(', '))}">+ ${escapeSafe(extraExecDepts.join(', '))}</span>`);
                } else {
                    approverBadges.push('<span class="bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded text-[10px] font-bold border border-indigo-200 whitespace-nowrap">อนุมัติ T3 (Mgr)</span>');
                }
            }
            if (user.isT5Approver) approverBadges.push('<span class="bg-amber-100 text-amber-800 px-2 py-0.5 rounded text-[10px] font-bold border border-amber-300 whitespace-nowrap">อนุมัติ T4/T5 (พิเศษ)</span>');
            const headBadge = approverBadges.length > 0 ? `<div class="flex flex-col items-center gap-1">${approverBadges.join('')}</div>` : `<span class="text-slate-400 text-[10px]">-</span>`;
            const regUnlockedBadge = user.waterparkRegUnlocked ? '<span class="bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded text-[10px] font-bold border border-emerald-200">เปิด</span>' : '<span class="bg-slate-100 text-slate-400 px-2 py-0.5 rounded text-[10px] font-bold border border-slate-200">ปิด</span>';
            const emailHtml = user.email ? `<p class="text-[10px] text-slate-500 mt-0.5">Email: ${user.email}</p>` : `<p class="text-[10px] text-slate-400 mt-0.5 italic">ไม่มีอีเมล</p>`;
            const lineBindHtml = user.lineUserId
                ? `<div class="flex items-center gap-1.5 mt-1"><span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">LINE ผูกแล้ว</span><button type="button" class="unbind-line-btn text-[9px] font-bold text-rose-600 hover:text-white bg-rose-50 hover:bg-rose-600 border border-rose-200 px-1.5 py-0.5 rounded transition-colors whitespace-nowrap" data-username="${user.username}" title="ปลดการผูกบัญชี LINE">ปลด LINE</button></div>`
                : '';

            tbody.innerHTML += `
            <tr class="hover:bg-slate-50 transition-colors">
                <td class="p-3 text-sm font-bold text-indigo-600"><a href="#" class="clickable-username hover:underline" data-username="${user.username}">${user.username}</a></td>
                <td class="p-3"><p class="text-sm font-medium text-slate-700">${user.name}</p>${emailHtml}${lineBindHtml}</td>
                <td class="p-3 text-xs font-bold text-slate-500">${user.department || '-'}</td>
                <td class="p-3 text-center">${tierBadgeHtml}</td>
                <td class="p-3 text-center">${regUnlockedBadge}</td>
                <td class="p-3 text-center">${headBadge}</td>
                <td class="p-3 text-center">${roleBadge}</td>
                <td class="p-3 text-center whitespace-nowrap"><span class="inline-block whitespace-nowrap px-2.5 py-1 font-bold text-[10px] rounded-lg ${stClass}">${stText}</span></td>
                <td class="p-3 text-center whitespace-nowrap">
                    <div class="flex items-center justify-center gap-1.5">
                        <button class="edit-user-btn p-1.5 text-slate-500 hover:text-indigo-600 bg-slate-50 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 rounded-md transition-colors" data-username="${user.username}" title="แก้ไขผู้ใช้งาน">แก้ไข</button>
                        <button class="reset-password-btn p-1.5 text-slate-500 hover:text-amber-600 bg-slate-50 hover:bg-amber-50 border border-slate-200 hover:border-amber-200 rounded-md transition-colors" data-username="${user.username}" title="รีเซ็ตรหัสผ่าน">รีเซ็ตรหัส</button>
                        <button class="resign-user-btn p-1.5 text-slate-500 hover:text-orange-600 bg-slate-50 hover:bg-orange-50 border border-slate-200 hover:border-orange-200 rounded-md transition-colors" data-username="${user.username}" title="ทำรายการลาออก">ลาออก</button>
                        <button class="delete-user-btn p-1.5 text-slate-500 hover:text-red-600 bg-slate-50 hover:bg-red-50 border border-slate-200 hover:border-red-200 rounded-md transition-colors" data-username="${user.username}" title="ลบผู้ใช้งาน">ลบ</button>
                    </div>
                </td>
            </tr>`;
        });
    }
    if(document.getElementById('user-page-info')) document.getElementById('user-page-info').textContent = `หน้า ${AppState.pagination.users} จาก ${totalPages || 1}`;
    if(document.getElementById('prev-user-page-btn')) document.getElementById('prev-user-page-btn').disabled = AppState.pagination.users <= 1;
    if(document.getElementById('next-user-page-btn')) document.getElementById('next-user-page-btn').disabled = AppState.pagination.users >= totalPages;
}

function handleBulkWaterparkReg(isUnlock) {
    const actionText = isUnlock ? 'เปิดสิทธิ์จัดการรายชื่อญาติ' : 'ปิดสิทธิ์จัดการรายชื่อญาติ';
    showConfirmModal(`ยืนยันการ${actionText} สำหรับพนักงาน "ทุกคน" ใช่หรือไม่?`, async () => {
        const btn = isUnlock ? document.getElementById('btn-unlock-all') : document.getElementById('btn-lock-all');
        const originalText = btn ? btn.innerHTML : '';
        if (btn) {
            btn.innerHTML = '<div class="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin mx-auto"></div>';
            btn.disabled = true;
        }
        try {
            const res = await apiCall('/api/users/bulk-waterpark-reg', 'POST', {
                isUnlock,
                adminUser: AppState.currentUser.username
            });
            AppState.allUsersData.forEach(u => { u.waterparkRegUnlocked = !!isUnlock; });
            renderUsersTable();
            showNotification(`ดำเนินการ${actionText}สำเร็จ (อัปเดต ${res.modifiedCount || 0} บัญชี)`, 'success');
            refreshData();
        } catch (e) {
            showNotification('เกิดข้อผิดพลาด: ' + e.message, 'error');
        } finally {
            if (btn) {
                btn.innerHTML = originalText;
                btn.disabled = false;
            }
        }
    });
}

function handleUserSearch() { AppState.pagination.users = 1; renderUsersTable(); }
function changeUserPage(dir) { AppState.pagination.users += dir; renderUsersTable(); }

function getAllKnownDepartments() {
    const deptSet = new Set();
    (AppState.allUsersData || []).forEach(u => {
        if (u.department && String(u.department).trim() && String(u.department).trim() !== '-') {
            deptSet.add(String(u.department).trim());
        }
        if (Array.isArray(u.headDepartments)) {
            u.headDepartments.forEach(d => {
                if (d && String(d).trim() && String(d).trim() !== '-') deptSet.add(String(d).trim());
            });
        }
        if (Array.isArray(u.execDepartments)) {
            u.execDepartments.forEach(d => {
                if (d && String(d).trim() && String(d).trim() !== '-') deptSet.add(String(d).trim());
            });
        }
    });
    if (AppState.selectedHeadDepartments instanceof Set) {
        AppState.selectedHeadDepartments.forEach(d => {
            if (d && String(d).trim()) deptSet.add(String(d).trim());
        });
    }
    if (AppState.selectedExecDepartments instanceof Set) {
        AppState.selectedExecDepartments.forEach(d => {
            if (d && String(d).trim()) deptSet.add(String(d).trim());
        });
    }
    return [...deptSet].sort((a, b) => a.localeCompare(b, 'th'));
}

function renderHeadDepartmentsSelector() {
    const section = document.getElementById('head-departments-section');
    const isHeadEl = document.getElementById('user-form-is-head');
    if (!section || !isHeadEl) return;

    if (!isHeadEl.checked) {
        section.classList.add('hidden');
        return;
    }

    section.classList.remove('hidden');
    if (!(AppState.selectedHeadDepartments instanceof Set)) {
        AppState.selectedHeadDepartments = new Set();
    }

    const primaryDept = document.getElementById('user-form-department')?.value.trim() || '';
    if (primaryDept) AppState.selectedHeadDepartments.delete(primaryDept);

    const primaryDisplay = document.getElementById('head-primary-dept-display');
    if (primaryDisplay) {
        primaryDisplay.textContent = primaryDept || 'ยังไม่ได้ระบุแผนกหลัก';
    }

    const countBadge = document.getElementById('head-departments-count-badge');
    const totalCount = (primaryDept && primaryDept !== '-' ? 1 : 0) + AppState.selectedHeadDepartments.size;
    if (countBadge) {
        countBadge.textContent = `${totalCount} แผนก`;
    }

    const searchTerm = (document.getElementById('head-dept-search-input')?.value || '').trim().toLowerCase();
    const listEl = document.getElementById('head-departments-checkbox-list');
    if (!listEl) return;

    const candidateDepts = getAllKnownDepartments().filter(d => d !== primaryDept && (!searchTerm || d.toLowerCase().includes(searchTerm)));
    listEl.innerHTML = '';

    if (candidateDepts.length === 0) {
        const emptyMsg = document.createElement('p');
        emptyMsg.className = 'text-[11px] text-slate-400 italic text-center py-2';
        emptyMsg.textContent = searchTerm ? 'ไม่พบแผนกที่ค้นหา (สามารถพิมพ์เพิ่มด้านล่างได้)' : 'ยังไม่มีแผนกอื่นในระบบ (สามารถพิมพ์เพิ่มด้านล่างได้)';
        listEl.appendChild(emptyMsg);
        return;
    }

    candidateDepts.forEach(dept => {
        const isChecked = AppState.selectedHeadDepartments.has(dept);
        const label = document.createElement('label');
        label.className = `flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer text-xs transition-colors ${isChecked ? 'bg-amber-100/80 text-amber-900 font-bold' : 'hover:bg-slate-50 text-slate-700 font-medium'}`;

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'w-3.5 h-3.5 rounded text-amber-500 focus:ring-amber-400 border-slate-300';
        checkbox.value = dept;
        checkbox.checked = isChecked;
        checkbox.addEventListener('change', () => {
            if (checkbox.checked) AppState.selectedHeadDepartments.add(dept);
            else AppState.selectedHeadDepartments.delete(dept);
            label.className = `flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer text-xs transition-colors ${checkbox.checked ? 'bg-amber-100/80 text-amber-900 font-bold' : 'hover:bg-slate-50 text-slate-700 font-medium'}`;
            const curPrimary = document.getElementById('user-form-department')?.value.trim() || '';
            const badgeEl = document.getElementById('head-departments-count-badge');
            if (badgeEl) {
                const cnt = (curPrimary && curPrimary !== '-' ? 1 : 0) + AppState.selectedHeadDepartments.size;
                badgeEl.textContent = `${cnt} แผนก`;
            }
        });

        const textSpan = document.createElement('span');
        textSpan.className = 'truncate';
        textSpan.textContent = dept;

        label.appendChild(checkbox);
        label.appendChild(textSpan);
        listEl.appendChild(label);
    });
}

function handleAddCustomHeadDepartment() {
    const input = document.getElementById('head-custom-dept-input');
    if (!input) return;
    const val = input.value.trim();
    if (!val) return;
    const primaryDept = document.getElementById('user-form-department')?.value.trim() || '';
    if (val === primaryDept) {
        showNotification('แผนกนี้เป็นแผนกหลักของพนักงานอยู่แล้ว (รวมให้อัตโนมัติ)', 'error');
        return;
    }
    if (!(AppState.selectedHeadDepartments instanceof Set)) {
        AppState.selectedHeadDepartments = new Set();
    }
    AppState.selectedHeadDepartments.add(val);
    input.value = '';
    const searchInput = document.getElementById('head-dept-search-input');
    if (searchInput) searchInput.value = '';
    renderHeadDepartmentsSelector();
}

function renderExecDepartmentsSelector() {
    const section = document.getElementById('exec-departments-section');
    const isExecEl = document.getElementById('user-form-is-exec-approver');
    if (!section || !isExecEl) return;

    if (!isExecEl.checked) {
        section.classList.add('hidden');
        return;
    }

    section.classList.remove('hidden');
    if (!(AppState.selectedExecDepartments instanceof Set)) {
        AppState.selectedExecDepartments = new Set();
    }

    const primaryDept = document.getElementById('user-form-department')?.value.trim() || '';
    if (primaryDept) AppState.selectedExecDepartments.delete(primaryDept);

    const primaryDisplay = document.getElementById('exec-primary-dept-display');
    if (primaryDisplay) {
        primaryDisplay.textContent = primaryDept || 'ยังไม่ได้ระบุแผนกหลัก';
    }

    const countBadge = document.getElementById('exec-departments-count-badge');
    const totalCount = (primaryDept && primaryDept !== '-' ? 1 : 0) + AppState.selectedExecDepartments.size;
    if (countBadge) {
        countBadge.textContent = `${totalCount} แผนก`;
    }

    const searchTerm = (document.getElementById('exec-dept-search-input')?.value || '').trim().toLowerCase();
    const listEl = document.getElementById('exec-departments-checkbox-list');
    if (!listEl) return;

    const candidateDepts = getAllKnownDepartments().filter(d => d !== primaryDept && (!searchTerm || d.toLowerCase().includes(searchTerm)));
    listEl.innerHTML = '';

    if (candidateDepts.length === 0) {
        const emptyMsg = document.createElement('p');
        emptyMsg.className = 'text-[11px] text-slate-400 italic text-center py-2';
        emptyMsg.textContent = searchTerm ? 'ไม่พบแผนกที่ค้นหา (สามารถพิมพ์เพิ่มด้านล่างได้)' : 'ยังไม่มีแผนกอื่นในระบบ (สามารถพิมพ์เพิ่มด้านล่างได้)';
        listEl.appendChild(emptyMsg);
        return;
    }

    candidateDepts.forEach(dept => {
        const isChecked = AppState.selectedExecDepartments.has(dept);
        const label = document.createElement('label');
        label.className = `flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer text-xs transition-colors ${isChecked ? 'bg-indigo-100/80 text-indigo-900 font-bold' : 'hover:bg-slate-50 text-slate-700 font-medium'}`;

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'w-3.5 h-3.5 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300';
        checkbox.value = dept;
        checkbox.checked = isChecked;
        checkbox.addEventListener('change', () => {
            if (checkbox.checked) AppState.selectedExecDepartments.add(dept);
            else AppState.selectedExecDepartments.delete(dept);
            label.className = `flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer text-xs transition-colors ${checkbox.checked ? 'bg-indigo-100/80 text-indigo-900 font-bold' : 'hover:bg-slate-50 text-slate-700 font-medium'}`;
            const curPrimary = document.getElementById('user-form-department')?.value.trim() || '';
            const badgeEl = document.getElementById('exec-departments-count-badge');
            if (badgeEl) {
                const cnt = (curPrimary && curPrimary !== '-' ? 1 : 0) + AppState.selectedExecDepartments.size;
                badgeEl.textContent = `${cnt} แผนก`;
            }
        });

        const textSpan = document.createElement('span');
        textSpan.className = 'truncate';
        textSpan.textContent = dept;

        label.appendChild(checkbox);
        label.appendChild(textSpan);
        listEl.appendChild(label);
    });
}

function handleAddCustomExecDepartment() {
    const input = document.getElementById('exec-custom-dept-input');
    if (!input) return;
    const val = input.value.trim();
    if (!val) return;
    const primaryDept = document.getElementById('user-form-department')?.value.trim() || '';
    if (val === primaryDept) {
        showNotification('แผนกนี้เป็นแผนกหลักของพนักงานอยู่แล้ว (รวมให้อัตโนมัติ)', 'error');
        return;
    }
    if (!(AppState.selectedExecDepartments instanceof Set)) {
        AppState.selectedExecDepartments = new Set();
    }
    AppState.selectedExecDepartments.add(val);
    input.value = '';
    const searchInput = document.getElementById('exec-dept-search-input');
    if (searchInput) searchInput.value = '';
    renderExecDepartmentsSelector();
}

async function handleSaveUser(e) {
    if(e) e.preventDefault(); 
    const btn = document.getElementById('save-user-btn');
    if (btn.disabled || btn.dataset.isProcessing === 'true') return; 
    btn.dataset.isProcessing = 'true'; 
    btn.disabled = true;

    const primaryDept = document.getElementById('user-form-department').value.trim();
    const isHeadChecked = document.getElementById('user-form-is-head') ? document.getElementById('user-form-is-head').checked : false;
    const selectedExtraDepts = isHeadChecked && AppState.selectedHeadDepartments instanceof Set
        ? [...AppState.selectedHeadDepartments].map(d => String(d || '').trim()).filter(d => d && d !== primaryDept)
        : [];
    const isExecChecked = document.getElementById('user-form-is-exec-approver') ? document.getElementById('user-form-is-exec-approver').checked : false;
    const selectedExtraExecDepts = isExecChecked && AppState.selectedExecDepartments instanceof Set
        ? [...AppState.selectedExecDepartments].map(d => String(d || '').trim()).filter(d => d && d !== primaryDept)
        : [];

    const userData = { 
        name: document.getElementById('user-form-name').value.trim(), 
        department: primaryDept, 
        username: document.getElementById('user-form-username').value.trim(), 
        email: document.getElementById('user-form-email')?.value.trim() || '',
        password: document.getElementById('user-form-password').value.trim(), 
        role: document.getElementById('user-form-role').value, 
        status: document.getElementById('user-form-status').value, 
        positionLevel: document.getElementById('user-form-position').value,
        useT5Approval: document.getElementById('user-form-position').value === 'Tier2_Manager' && Boolean(document.getElementById('user-form-use-t5-approval')?.checked),
        isHeadApprover: isHeadChecked,
        headDepartments: selectedExtraDepts,
        isHrApprover: document.getElementById('user-form-is-hr-approver') ? document.getElementById('user-form-is-hr-approver').checked : false,
        isExecutiveApprover: isExecChecked,
        execDepartments: selectedExtraExecDepts,
        isT5Approver: document.getElementById('user-form-is-t5-approver') ? document.getElementById('user-form-is-t5-approver').checked : false,
        waterparkRegUnlocked: document.getElementById('user-form-reg-unlocked') ? document.getElementById('user-form-reg-unlocked').checked : false
    };
    
    if (!AppState.currentEditUser && !userData.password) {
        userData.password = '000000';
    }
    if (!userData.name || !userData.username) { 
        btn.dataset.isProcessing = 'false'; btn.disabled = false; 
        return showNotification('กรุณากรอกข้อมูลให้ครบถ้วน', 'error'); 
    }
    if (userData.password && userData.password.length < 6) {
        btn.dataset.isProcessing = 'false'; btn.disabled = false;
        return showNotification('รหัสผ่านต้องมี 6 ตัวอักษรขึ้นไป', 'error');
    }
    
    showLoadingButton(btn, true);
    try { 
        await apiCall('/api/users', 'POST', { userData, adminUser: AppState.currentUser.username, originalUsername: AppState.currentEditUser }); 
        onAdminActionSuccess('บันทึกผู้ใช้สำเร็จ'); 
    } catch(err) { 
        onActionFailure(err); 
        showLoadingButton(btn, false, 'บันทึก'); 
        btn.dataset.isProcessing = 'false'; 
        btn.disabled = false;
    }
}

function updateUserFormLineSection(user) {
    const box = document.getElementById('user-form-line-box');
    const badge = document.getElementById('user-form-line-status-badge');
    const hint = document.getElementById('user-form-line-hint');
    const btn = document.getElementById('user-form-unbind-line-btn');
    if (!box || !badge || !hint || !btn) return;

    if (!user) {
        box.classList.add('hidden');
        btn.classList.add('hidden');
        btn.dataset.username = '';
        return;
    }

    box.classList.remove('hidden');
    const isBound = Boolean(user.lineUserId && String(user.lineUserId).trim());
    if (isBound) {
        badge.className = 'inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700';
        badge.textContent = '🟢 ผูกบัญชี LINE แล้ว';
        hint.textContent = 'หากพนักงานเปลี่ยนเครื่องหรือบัญชี LINE กดปุ่มเพื่อปลดการผูกเดิม';
        btn.classList.remove('hidden');
        btn.dataset.username = user.username;
    } else {
        badge.className = 'inline-flex items-center gap-1.5 text-xs font-bold text-slate-500';
        badge.textContent = '⚪ ยังไม่ผูกบัญชี LINE';
        hint.textContent = 'เมื่อพนักงานเข้าผ่าน LINE LIFF ระบบจะผูกให้อัตโนมัติ';
        btn.classList.add('hidden');
        btn.dataset.username = '';
    }
}

function handleUnbindUserLine(username, triggerBtn = null) {
    if (!username) return;
    if (triggerBtn && (triggerBtn.disabled || triggerBtn.dataset.isProcessing === 'true')) return;
    if (triggerBtn) triggerBtn.dataset.isProcessing = 'true';

    showConfirmModal(
        `ยืนยันการปลดการผูกบัญชี LINE ของ "${username}" ใช่หรือไม่?\n(พนักงานจะต้องล็อกอินผูก LINE ใหม่เมื่อเปิดผ่าน LIFF ครั้งถัดไป)`,
        async () => {
            const origText = triggerBtn ? triggerBtn.innerHTML : '';
            if (triggerBtn) {
                triggerBtn.disabled = true;
                triggerBtn.innerHTML = 'กำลังปลด...';
            }
            try {
                await apiCall(`/api/users/${encodeURIComponent(username)}/unbind-line`, 'POST', {
                    adminUser: AppState.currentUser.username
                });
                const localUser = (AppState.allUsersData || []).find(u => u.username === username);
                if (localUser) localUser.lineUserId = '';
                renderUsersTable();
                if (AppState.currentEditUser === username) {
                    updateUserFormLineSection(localUser || { username, lineUserId: '' });
                }
                showNotification(`ปลดการผูกบัญชี LINE ของ ${username} สำเร็จ`, 'success');
            } catch (err) {
                showNotification(err.message || 'ปลดการผูก LINE ไม่สำเร็จ', 'error');
            } finally {
                if (triggerBtn) {
                    triggerBtn.disabled = false;
                    triggerBtn.innerHTML = origText;
                    triggerBtn.dataset.isProcessing = 'false';
                }
            }
        },
        () => {
            if (triggerBtn) triggerBtn.dataset.isProcessing = 'false';
        }
    );
}

function updateManagerT5OptionVisibility() {
    const posEl = document.getElementById('user-form-position');
    const wrapper = document.getElementById('user-form-use-t5-wrapper');
    const toggle = document.getElementById('user-form-use-t5-approval');
    if (!posEl || !wrapper) return;
    const isManager = posEl.value === 'Tier2_Manager';
    wrapper.classList.toggle('hidden', !isManager);
    if (!isManager && toggle) toggle.checked = false;
}

function populateUserForm(username) {
    const user = AppState.allUsersData.find(u => u.username === username);
    if (user) {
        document.getElementById('user-form-name').value = user.name || ''; 
        document.getElementById('user-form-department').value = user.department || '';
        document.getElementById('user-form-username').value = user.username || ''; 
        if(document.getElementById('user-form-email')) document.getElementById('user-form-email').value = user.email || ''; 
        const pwdEl = document.getElementById('user-form-password');
        if (pwdEl) {
            pwdEl.value = '';
            pwdEl.placeholder = 'เว้นว่างไว้หากไม่ต้องการเปลี่ยนรหัสผ่าน';
            pwdEl.required = false;
        }
        document.getElementById('user-form-role').value = user.role || 'user'; 
        document.getElementById('user-form-status').value = user.status || 'active'; 
        document.getElementById('user-form-position').value = user.positionLevel || 'Tier1_Staff';
        if (document.getElementById('user-form-use-t5-approval')) {
            document.getElementById('user-form-use-t5-approval').checked = (user.positionLevel === 'Tier2_Manager' && user.useT5Approval === true);
        }
        updateManagerT5OptionVisibility();
        if(document.getElementById('user-form-is-head')) document.getElementById('user-form-is-head').checked = user.isHeadApprover === true;
        if(document.getElementById('user-form-is-hr-approver')) document.getElementById('user-form-is-hr-approver').checked = user.isHrApprover === true;
        if(document.getElementById('user-form-is-exec-approver')) document.getElementById('user-form-is-exec-approver').checked = user.isExecutiveApprover === true;
        if(document.getElementById('user-form-is-t5-approver')) document.getElementById('user-form-is-t5-approver').checked = user.isT5Approver === true;
        if(document.getElementById('user-form-reg-unlocked')) document.getElementById('user-form-reg-unlocked').checked = user.waterparkRegUnlocked === true;

        const primaryDept = String(user.department || '').trim();
        AppState.selectedHeadDepartments = new Set(
            (Array.isArray(user.headDepartments) ? user.headDepartments : [])
                .map(d => String(d || '').trim())
                .filter(d => d && d !== primaryDept)
        );
        if (document.getElementById('head-dept-search-input')) document.getElementById('head-dept-search-input').value = '';
        if (document.getElementById('head-custom-dept-input')) document.getElementById('head-custom-dept-input').value = '';
        renderHeadDepartmentsSelector();
        AppState.selectedExecDepartments = new Set(
            (Array.isArray(user.execDepartments) ? user.execDepartments : [])
                .map(d => String(d || '').trim())
                .filter(d => d && d !== primaryDept)
        );
        if (document.getElementById('exec-dept-search-input')) document.getElementById('exec-dept-search-input').value = '';
        if (document.getElementById('exec-custom-dept-input')) document.getElementById('exec-custom-dept-input').value = '';
        renderExecDepartmentsSelector();
        
        // อนุญาตให้แก้ไข Username ได้แล้ว
        document.getElementById('user-form-username').disabled = false;
        AppState.currentEditUser = user.username;
        updateUserFormLineSection(user);
        
        const modalTitle = document.getElementById('user-modal-title');
        if (modalTitle) modalTitle.innerHTML = '<span class="text-xl">✏️</span> แก้ไขผู้ใช้งาน: <span class="text-indigo-200 ml-1">' + user.username + '</span>';
        
        openModalAnimation(document.getElementById('user-management-modal'));
    }
}

function clearUserForm() { 
    const form = document.getElementById('user-management-form'); 
    if (form && typeof form.reset === 'function') form.reset(); 
    AppState.currentEditUser = null;
    
    if(document.getElementById('user-form-username')) document.getElementById('user-form-username').disabled = false;
    const pwdEl = document.getElementById('user-form-password');
    if (pwdEl) {
        pwdEl.value = '000000';
        pwdEl.placeholder = 'ค่าเริ่มต้น 000000 (6 ตัวอักษรขึ้นไป - บังคับเปลี่ยนครั้งแรก)';
        pwdEl.required = true;
    }
    if(document.getElementById('user-form-is-head')) document.getElementById('user-form-is-head').checked = false;
    if(document.getElementById('user-form-is-hr-approver')) document.getElementById('user-form-is-hr-approver').checked = false;
    if(document.getElementById('user-form-is-exec-approver')) document.getElementById('user-form-is-exec-approver').checked = false;
    if(document.getElementById('user-form-is-t5-approver')) document.getElementById('user-form-is-t5-approver').checked = false;
    if(document.getElementById('user-form-use-t5-approval')) document.getElementById('user-form-use-t5-approval').checked = false;
    updateManagerT5OptionVisibility();
    if(document.getElementById('user-form-reg-unlocked')) document.getElementById('user-form-reg-unlocked').checked = false;
    AppState.selectedHeadDepartments = new Set();
    if (document.getElementById('head-dept-search-input')) document.getElementById('head-dept-search-input').value = '';
    if (document.getElementById('head-custom-dept-input')) document.getElementById('head-custom-dept-input').value = '';
    renderHeadDepartmentsSelector();
    AppState.selectedExecDepartments = new Set();
    if (document.getElementById('exec-dept-search-input')) document.getElementById('exec-dept-search-input').value = '';
    if (document.getElementById('exec-custom-dept-input')) document.getElementById('exec-custom-dept-input').value = '';
    renderExecDepartmentsSelector();
    updateUserFormLineSection(null);
    
    const modalTitle = document.getElementById('user-modal-title');
    if (modalTitle) modalTitle.innerHTML = '<span class="text-xl">👤</span> เพิ่มผู้ใช้งานใหม่';
}

function closeUserModal() {
    closeModalAnimation(document.getElementById('user-management-modal'));
    clearUserForm();
}

// ============================================================================
// 💡 UNIFIED USER PROFILE MODAL (รวมทุกประวัติเหมือน Profile)
// ============================================================================
function injectUnifiedUserProfileModal() {
    if (document.getElementById('unified-user-modal')) return;
    const modalHTML = `
    <div id="unified-user-modal" class="hidden fixed inset-0 bg-slate-900/60 backdrop-blur-sm overflow-y-auto h-full w-full z-[100] flex items-center justify-center opacity-0 transition-opacity">
        <div class="relative mx-auto w-full max-w-6xl shadow-2xl rounded-3xl bg-white modal-container scale-95 transition-all overflow-hidden flex flex-col md:flex-row max-h-[90vh]">
            
            <!-- โหลดดิ้งสปินเนอร์ -->
            <div id="profile-modal-loading" class="absolute inset-0 bg-white z-50 flex flex-col items-center justify-center">
                <div class="w-10 h-10 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin mb-4"></div>
                <p class="text-slate-500 font-bold">กำลังดึงข้อมูลประวัติ...</p>
            </div>

            <!-- คอลัมน์ซ้าย: ข้อมูลพนักงาน -->
            <div class="w-full md:w-80 bg-gradient-to-br from-indigo-700 to-slate-900 text-white p-8 flex flex-col shrink-0 relative overflow-hidden">
                <button id="close-unified-user-modal-btn" class="absolute top-4 right-4 text-white/50 hover:text-white md:hidden transition-colors">
                    <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                </button>
                <div class="absolute -right-10 -top-10 w-40 h-40 bg-white/10 rounded-full blur-2xl pointer-events-none"></div>
                
                <div class="text-center mb-8 relative z-10 mt-4 md:mt-0">
                    <div class="w-24 h-24 bg-white/10 border-2 border-white/20 rounded-full flex items-center justify-center text-4xl font-black mx-auto mb-4 text-indigo-200 shadow-inner">
                        <span id="prof-initial">U</span>
                    </div>
                    <h3 class="text-2xl font-black tracking-tight" id="prof-name">-</h3>
                    <p class="text-indigo-200 font-mono text-sm mt-1" id="prof-username">-</p>
                </div>

                <div class="space-y-4 relative z-10 flex-1">
                    <div class="bg-white/5 border border-white/10 rounded-xl p-4">
                        <p class="text-[10px] text-indigo-300 font-bold uppercase tracking-wider mb-1">แผนก</p>
                        <p class="font-medium" id="prof-dept">-</p>
                    </div>
                    <div class="bg-white/5 border border-white/10 rounded-xl p-4">
                        <p class="text-[10px] text-indigo-300 font-bold uppercase tracking-wider mb-1">อีเมล</p>
                        <p class="font-medium text-sm truncate" id="prof-email">-</p>
                    </div>
                    
                    <div class="grid grid-cols-3 gap-2 mt-6">
                        <div class="bg-indigo-600/50 rounded-lg p-3 text-center border border-indigo-500/30">
                            <p class="text-2xl font-black text-white" id="stat-uniform">0</p>
                            <p class="text-[9px] text-indigo-200 mt-1 uppercase font-bold">ชุดที่เบิก</p>
                        </div>
                        <div class="bg-cyan-600/50 rounded-lg p-3 text-center border border-cyan-500/30">
                            <p class="text-2xl font-black text-white" id="stat-wp">0</p>
                            <p class="text-[9px] text-cyan-200 mt-1 uppercase font-bold">โควต้าสวนน้ำ</p>
                        </div>
                        <div class="bg-emerald-600/50 rounded-lg p-3 text-center border border-emerald-500/30">
                            <p class="text-2xl font-black text-white" id="stat-rel">0</p>
                            <p class="text-[9px] text-emerald-200 mt-1 uppercase font-bold">รายชื่อญาติ</p>
                        </div>
                    </div>
                </div>
            </div>

            <!-- คอลัมน์ขวา: ประวัติ (แท็บ) -->
            <div class="flex-1 flex flex-col bg-slate-50 min-w-0 relative">
                <button id="close-unified-user-modal-btn-desktop" class="absolute top-5 right-5 text-slate-400 hover:bg-rose-50 hover:text-rose-500 p-2 rounded-xl transition-colors hidden md:block z-10">
                    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                </button>
                
                <div class="px-6 pt-6 border-b border-slate-200 bg-white shrink-0 pr-16">
                    <h3 class="text-xl font-bold text-slate-800 mb-4">ข้อมูลประวัติ</h3>
                    <div class="flex gap-2 overflow-x-auto" id="unified-modal-tabs">
                        <button class="unified-tab-btn active px-5 py-2.5 text-sm font-bold text-indigo-600 border-b-2 border-indigo-600 transition-colors whitespace-nowrap" data-tab="uniform">ประวัติเบิกชุดยูนิฟอร์ม</button>
                        <button class="unified-tab-btn px-5 py-2.5 text-sm font-bold text-slate-500 border-b-2 border-transparent hover:text-slate-800 transition-colors whitespace-nowrap" data-tab="waterpark">ประวัติเข้าสวนน้ำ</button>
                        <button class="unified-tab-btn px-5 py-2.5 text-sm font-bold text-slate-500 border-b-2 border-transparent hover:text-slate-800 transition-colors whitespace-nowrap" data-tab="relatives">รายชื่อญาติในระบบ</button>
                    </div>
                </div>
                
                <div class="p-6 overflow-y-auto flex-grow relative" id="profile-modal-grid">
                    <!-- จะถูกเติมด้วย Javascript -->
                    <div id="profile-tab-uniform"></div>
                    <div id="profile-tab-waterpark" class="hidden"></div>
                    <div id="profile-tab-relatives" class="hidden"></div>
                </div>
            </div>
        </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', modalHTML);

    const modal = document.getElementById('unified-user-modal');
    document.getElementById('close-unified-user-modal-btn').addEventListener('click', () => closeModalAnimation(modal));
    document.getElementById('close-unified-user-modal-btn-desktop').addEventListener('click', () => closeModalAnimation(modal));
    modal.addEventListener('click', (e) => { 
        if (e.target.id === 'unified-user-modal') closeModalAnimation(modal); 
    });

    document.getElementById('unified-modal-tabs').addEventListener('click', (e) => { 
        if (e.target.classList.contains('unified-tab-btn')) {
            const tabName = e.target.dataset.tab;
            
            // เปลี่ยนสไตล์แท็บ
            document.querySelectorAll('.unified-tab-btn').forEach(btn => {
                if (btn.dataset.tab === tabName) { 
                    btn.classList.add('text-indigo-600', 'border-indigo-600'); 
                    btn.classList.remove('text-slate-500', 'border-transparent'); 
                } else { 
                    btn.classList.remove('text-indigo-600', 'border-indigo-600'); 
                    btn.classList.add('text-slate-500', 'border-transparent'); 
                }
            });

            // ซ่อน/แสดง เนื้อหา
            document.getElementById('profile-tab-uniform').classList.add('hidden');
            document.getElementById('profile-tab-waterpark').classList.add('hidden');
            document.getElementById('profile-tab-relatives').classList.add('hidden');
            
            document.getElementById(`profile-tab-${tabName}`).classList.remove('hidden');
        }
    });
}

async function openUnifiedUserProfileModal(usernameOrName, defaultTab = 'uniform') {
    const modal = document.getElementById('unified-user-modal'); 
    if (!modal) return;
    
    const userObj = AppState.allUsersData.find(u => u.username === usernameOrName || u.name === usernameOrName) || { username: usernameOrName, name: usernameOrName, department: '-', email: '' };
    const username = userObj.username || usernameOrName;
    modal.dataset.username = username;
    
    document.getElementById('profile-modal-loading').classList.remove('hidden');
    document.getElementById('profile-modal-grid').classList.add('hidden');
    openModalAnimation(modal); 
    
    try {
        // ดึงข้อมูล 3 อย่างพร้อมกัน
        const [uniformReqs, wpData, relatives] = await Promise.all([
            apiCall(`/api/requests/me?username=${username}`),
            apiCall(`/api/waterpark/dashboard/${username}`),
            apiCall(`/api/waterpark/admin/relatives/${username}`)
        ]);

        // 1. จัดการข้อมูล Profile Card ด้านซ้าย
        document.getElementById('prof-name').textContent = userObj.name;
        document.getElementById('prof-username').textContent = username;
        document.getElementById('prof-dept').textContent = userObj.department || '-';
        document.getElementById('prof-email').textContent = userObj.email || 'ไม่มีข้อมูลอีเมล';
        document.getElementById('prof-initial').textContent = userObj.name.charAt(0).toUpperCase();

        const approvedUniforms = uniformReqs.reduce((acc, req) => req.status === 'Approved' ? acc + req.quantity : acc, 0);
        document.getElementById('stat-uniform').textContent = approvedUniforms;
        document.getElementById('stat-wp').textContent = (wpData.tier === 'Tier3_Director' || wpData.tier === 'Tier5_VIP') ? '∞' : wpData.freeRemaining;
        document.getElementById('stat-rel').textContent = relatives.length;

        // 2. จัดการ HTML ฝั่งขวา - Uniform
        let uniHtml = `<div class="overflow-hidden border border-slate-200 rounded-xl shadow-sm bg-white"><table class="min-w-full divide-y divide-slate-100"><thead class="bg-slate-50"><tr><th class="px-4 py-3 text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider">เวลา</th><th class="px-4 py-3 text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider">รายการพัสดุ</th><th class="px-4 py-3 text-center text-[11px] font-bold text-slate-500 uppercase tracking-wider">จำนวน</th><th class="px-4 py-3 text-center text-[11px] font-bold text-slate-500 uppercase tracking-wider">สถานะ</th></tr></thead><tbody class="divide-y divide-slate-50">`;
        if (uniformReqs.length === 0) { 
            uniHtml += `<tr><td colspan="4" class="px-4 py-8 text-center text-sm text-slate-500">ไม่มีประวัติการเบิกในระบบ</td></tr>`; 
        } else {
            uniformReqs.forEach(req => {
                const safeStatus = (req.status || 'unknown').replace(' ', '-').toLowerCase();
                const statusMap = {'pending':'bg-yellow-100 text-yellow-800','approved':'bg-emerald-100 text-emerald-800','rejected':'bg-red-100 text-red-800','returned':'bg-indigo-100 text-indigo-800','pending-return':'bg-orange-100 text-orange-800'};
                const statusClass = statusMap[safeStatus] || 'bg-slate-100 text-slate-800';
                uniHtml += `<tr class="hover:bg-slate-50 transition-colors"><td class="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">${new Date(req.createdAt).toLocaleString()}</td><td class="px-4 py-3 text-sm font-bold text-slate-800">${req.itemType} <span class="text-xs font-normal text-slate-500 ml-1">(ไซส์ ${req.size})</span></td><td class="px-4 py-3 text-center font-black text-indigo-600">${req.quantity}</td><td class="px-4 py-3 text-center"><span class="px-2.5 py-1 rounded-md text-[10px] font-bold whitespace-nowrap ${statusClass}">${req.status}</span></td></tr>`;
            });
        }
        uniHtml += `</tbody></table></div>`;
        document.getElementById('profile-tab-uniform').innerHTML = uniHtml;

        // 3. จัดการ HTML ฝั่งขวา - Waterpark
        const bookings = wpData.allBookings || [];
        let wpHtml = '';
        if (bookings.length === 0) {
            wpHtml = `<div class="text-center p-8 bg-white rounded-xl border border-slate-200"><p class="text-slate-500 font-medium">ไม่พบประวัติการจองสวนน้ำ</p></div>`;
        } else {
            wpHtml = '<div class="space-y-4">';
            bookings.forEach(b => {
                const visitDate = new Date(b.visitDate).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' }); 
                const reqDate = new Date(b.createdAt).toLocaleDateString('th-TH');
                
                let statusHtml = '';
                if (b.status === 'Pending_Head') statusHtml = (b.isT5Approval || b.isExecutiveApproval) ? '<span class="px-2 py-1 text-[10px] font-bold rounded-lg bg-orange-100 text-orange-800 border border-orange-200">รอฝ่ายบุคคลอนุมัติ</span>' : '<span class="px-2 py-1 text-[10px] font-bold rounded-lg bg-yellow-100 text-yellow-800 border border-yellow-200">รอหัวหน้าอนุมัติ</span>';
                else if (b.status === 'Pending_HR') statusHtml = '<span class="px-2 py-1 text-[10px] font-bold rounded-lg bg-orange-100 text-orange-800 border border-orange-200">รอฝ่ายบุคคลอนุมัติ</span>';
                else if (b.status === 'Approved') statusHtml = '<span class="px-2 py-1 text-[10px] font-bold rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-200">อนุมัติแล้ว</span>';
                else if (b.status === 'Rejected') statusHtml = `<span class="px-2 py-1 text-[10px] font-bold rounded-lg bg-rose-100 text-rose-800 border border-rose-200">ไม่อนุมัติ</span>`;
                else if (b.status === 'Cancelled') statusHtml = `<span class="px-2 py-1 text-[10px] font-bold rounded-lg bg-slate-100 text-slate-500 border border-slate-200">ยกเลิกแล้ว</span>`;
                else if (b.status === 'Returned') statusHtml = `<span class="px-2 py-1 text-[10px] font-bold rounded-lg bg-amber-100 text-amber-800 border border-amber-200">ตีกลับให้แก้ไข</span>`; 

                let guestsHtml = b.guests.map(g => {
                    const ticketType = g.ticketType === 'FREE' ? '<span class="text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">ฟรี</span>' : '<span class="text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">สิทธิ์ 50%</span>';
                    return `<li class="text-xs text-slate-700 py-2 border-b border-slate-100 last:border-0 flex justify-between items-center"><span class="font-medium">${g.fullName} <span class="text-slate-400 font-mono ml-1 text-[10px]">${g.idCardNumber || ''}</span></span>${ticketType}</li>`;
                }).join('');
                if(b.guests.length === 0) guestsHtml = '<li class="text-xs text-slate-400 italic py-2 text-center">ไม่มีผู้ติดตาม</li>';

                const printBtn = `<button onclick="printApprovalAudit('${b._id}')" class="text-indigo-600 hover:text-indigo-800 hover:underline font-bold text-xs">🖨️ พิมพ์ใบอนุมัติ</button>`;

                wpHtml += `
                <div class="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm transition-shadow hover:shadow-md">
                    <div class="flex justify-between items-start mb-3">
                        <div>
                            <p class="text-[10px] text-slate-400 font-bold uppercase tracking-wider mb-1">วันที่เข้าใช้งาน</p>
                            <p class="text-lg font-black text-cyan-700 leading-none">${visitDate}</p>
                            <p class="text-[10px] text-slate-500 mt-1.5">รหัสจอง: ${b.bookingId} &middot; ส่งเมื่อ: ${reqDate}</p>
                        </div>
                        <div class="text-right flex flex-col items-end gap-2">
                            ${statusHtml}
                            ${printBtn}
                        </div>
                    </div>
                    <div class="bg-slate-50 p-3.5 rounded-xl border border-slate-100 mt-3">
                        <div class="flex justify-between items-center mb-2 border-b border-slate-200 pb-2">
                            <p class="text-[11px] font-bold text-slate-600">รายชื่อผู้ติดตาม (${b.guests.length} คน)</p>
                            <span class="text-[10px] ${b.isEmployeeEntering ? 'text-emerald-600 bg-emerald-50' : 'text-slate-500 bg-slate-100'} px-2 py-1 rounded-md font-bold">พนักงานเข้า: ${b.isEmployeeEntering ? 'ใช่' : 'ไม่'}</span>
                        </div>
                        <ul class="max-h-40 overflow-y-auto pr-2 space-y-0.5">${guestsHtml}</ul>
                    </div>
                </div>`;
            });
            wpHtml += '</div>';
        }
        document.getElementById('profile-tab-waterpark').innerHTML = wpHtml;

        // 4. จัดการ HTML ฝั่งขวา - Relatives
        let relHtml = '';
        if (relatives.length === 0) {
            relHtml = `<div class="text-center p-8 bg-white rounded-xl border border-slate-200"><p class="text-slate-500 font-medium">ยังไม่ได้ลงทะเบียนรายชื่อญาติ</p></div>`;
        } else {
            relHtml = '<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">';
            relatives.forEach(rel => {
                const regDate = new Date(rel.createdAt).toLocaleDateString('th-TH'); 
                const expDate = rel.idCardExpiry ? new Date(rel.idCardExpiry).toLocaleDateString('th-TH') : 'ไม่ระบุ';
                
                let isExpired = false; 
                if (rel.idCardExpiry) { 
                    const today = new Date(); today.setHours(0,0,0,0); 
                    if (new Date(rel.idCardExpiry) < today) isExpired = true; 
                }

                const statusBadge = rel.isActive ? '<span class="text-emerald-600 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded font-bold text-[10px]">ใช้งานอยู่</span>' : '<span class="text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded font-bold text-[10px]">ลบออกแล้ว</span>';
                const expBadge = isExpired ? '<span class="text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded font-bold text-[10px] mt-1 inline-block animate-pulse">บัตรหมดอายุ</span>' : '';
                const imgHtml = (rel.idCardImageUrl === 'DELETED' || !rel.idCardImageUrl) ? `<div class="w-full h-24 bg-slate-100 border border-slate-200 rounded-lg flex items-center justify-center text-xs text-slate-400 font-bold mb-3">รูปถูกลบ</div>` : `<img src="${getImageUrl(rel.idCardImageUrl)}" class="w-full h-24 object-cover rounded-lg shadow-sm border border-slate-200 cursor-pointer hover:opacity-80 transition-opacity mb-3" onclick="openImageModal(this.src)">`;

                relHtml += `
                <div class="p-4 border border-slate-200 rounded-2xl bg-white shadow-sm hover:shadow-md transition-shadow ${!rel.isActive ? 'opacity-60' : ''}">
                    ${imgHtml}
                    <div class="flex justify-between items-start">
                        <p class="font-bold text-sm text-slate-800 leading-tight">${rel.fullName}<br><span class="font-mono text-[10px] text-slate-400 font-normal mt-0.5 block">${rel.idCardNumber || 'ไม่ระบุ'}</span></p>
                        ${statusBadge}
                    </div>
                    <div class="mt-3 text-[10px] text-slate-500 bg-slate-50 p-2 rounded-lg border border-slate-100 space-y-1">
                        <p>ลงทะเบียน: <span class="font-bold text-slate-700">${regDate}</span></p>
                        <p>บัตรหมดอายุ: <span class="font-bold text-slate-700">${expDate}</span></p>
                    </div>
                    ${expBadge}
                </div>`;
            });
            relHtml += '</div>';
        }
        document.getElementById('profile-tab-relatives').innerHTML = relHtml;

        // Hide loading and show contents
        document.getElementById('profile-modal-loading').classList.add('hidden');
        document.getElementById('profile-modal-grid').classList.remove('hidden');

        // คลิกแท็บเริ่มต้น
        document.querySelector(`.unified-tab-btn[data-tab="${defaultTab}"]`)?.click();

    } catch(e) { 
        document.getElementById('profile-modal-loading').innerHTML = `<p class="text-red-500 font-bold">เกิดข้อผิดพลาด: ${e.message}</p>`; 
    }
}

// ============================================================================
// 🚪 RESIGN MODAL
// ============================================================================
function injectResignModal() {
    if (document.getElementById('resign-user-modal')) return;
    const modalHTML = `
    <div id="resign-user-modal" class="hidden fixed inset-0 bg-slate-900 bg-opacity-60 backdrop-blur-sm overflow-y-auto h-full w-full z-[85] flex items-center justify-center transition-opacity opacity-0">
        <div class="relative mx-auto p-0 border border-slate-100 w-full max-w-4xl shadow-2xl rounded-2xl bg-white modal-container scale-95 transition-all overflow-hidden flex flex-col max-h-[95vh]">
            <div class="p-5 border-b border-slate-100 flex justify-between items-center bg-orange-500">
                <h3 class="text-lg font-black text-white flex items-center gap-2">ทำรายการพนักงานลาออก</h3>
                <button id="close-resign-modal-btn" class="text-orange-100 hover:text-white transition-colors">ปิด</button>
            </div>
            <div class="p-6 overflow-y-auto bg-slate-50 flex-grow">
                <div class="mb-4">
                    <h4 class="text-xl font-bold text-slate-800">รหัสพนักงาน: <span id="resign-username-display" class="text-orange-600"></span></h4>
                    <p class="text-sm text-slate-500 mt-1">ระบุจำนวนคืนแต่ละสภาพให้ตรงกับยอดที่เบิกไป ก่อนทำการปิดบัญชี</p>
                </div>
                <input type="hidden" id="resign-target-username">
                <div class="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                    <div class="overflow-x-auto max-h-[50vh]">
                        <table class="min-w-full divide-y divide-slate-200">
                            <thead class="bg-slate-100 sticky top-0 z-10 shadow-sm">
                                <tr>
                                    <th class="px-4 py-3 text-left text-xs font-bold text-slate-600 uppercase">รายการพัสดุ (ไซส์)</th>
                                    <th class="px-4 py-3 text-center text-xs font-bold text-slate-600 uppercase w-24">เบิกไป</th>
                                    <th class="px-4 py-3 text-center text-xs font-bold text-slate-600 uppercase">ระบุยอดคืนแต่ละสภาพ</th>
                                </tr>
                            </thead>
                            <tbody id="resign-items-tbody" class="bg-white divide-y divide-slate-100"></tbody>
                        </table>
                    </div>
                </div>
                <div id="resign-no-items-msg" class="hidden mt-4 bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-center">
                    <p class="text-emerald-700 font-bold">พนักงานคนนี้ไม่มีพัสดุค้างในระบบ สามารถกดยืนยันปิดบัญชีได้ทันที</p>
                </div>
            </div>
            <div class="p-4 border-t border-slate-100 bg-white flex justify-between items-center rounded-b-2xl">
                <span class="text-xs font-bold text-slate-500">* เมื่อกดยืนยัน บัญชีจะถูกปิดใช้งาน (Inactive) ทันที</span>
                <div class="flex gap-3">
                    <button id="cancel-resign-btn" class="px-5 py-2.5 rounded-xl text-sm font-bold text-slate-600 bg-slate-100 hover:bg-slate-200">ยกเลิก</button>
                    <button id="confirm-resign-btn" class="px-6 py-2.5 rounded-xl text-sm font-bold text-white bg-orange-500 hover:bg-orange-600 shadow-md shadow-orange-200 flex items-center gap-2">ยืนยันการลาออก</button>
                </div>
            </div>
        </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', modalHTML);

    const modal = document.getElementById('resign-user-modal');
    document.getElementById('close-resign-modal-btn').addEventListener('click', () => closeModalAnimation(modal));
    document.getElementById('cancel-resign-btn').addEventListener('click', () => closeModalAnimation(modal));
    modal.addEventListener('click', (e) => {
        if (e.target.id === 'resign-user-modal') closeModalAnimation(modal);
    });
    
    document.getElementById('confirm-resign-btn').addEventListener('click', async (e) => {
        const btn = e.target;
        if (btn.disabled || btn.dataset.isProcessing === 'true') return;

        const username = document.getElementById('resign-target-username').value;
        const resolutions = [];
        let isValid = true;
        
        document.querySelectorAll('.resign-item-row').forEach(row => {
            const reqId = row.dataset.id;
            const totalQty = parseInt(row.dataset.qty);
            const usedQty = parseInt(row.querySelector('.res-qty-used').value) || 0;
            const damagedQty = parseInt(row.querySelector('.res-qty-damaged').value) || 0;
            const lostQty = parseInt(row.querySelector('.res-qty-lost').value) || 0;
            
            if (usedQty + damagedQty + lostQty !== totalQty) { 
                isValid = false; 
                row.classList.add('bg-red-50'); 
            } else { 
                row.classList.remove('bg-red-50'); 
                resolutions.push({ requestId: reqId, usedQty, damagedQty, lostQty, totalQty }); 
            }
        });

        if (!isValid) return showNotification('กรุณาระบุยอดรวมคืนแต่ละแถวให้ตรงกับจำนวนที่เบิกไป (ไฮไลต์สีแดง)', 'error');

        btn.dataset.isProcessing = 'true'; 
        btn.disabled = true;
        showLoadingButton(btn, true);

        try {
            await apiCall(`/api/users/${username}/resign`, 'POST', { adminUser: AppState.currentUser.username, resolutions });
            onAdminActionSuccess(`ปิดบัญชีและจัดการพัสดุสำเร็จ`);
            closeModalAnimation(modal);
        } catch(err) { 
            onActionFailure(err); 
            showLoadingButton(btn, false, 'ยืนยันการลาออก'); 
            btn.dataset.isProcessing = 'false'; 
            btn.disabled = false; 
        }
    });
}

function openResignModal(username, holdings) {
    const modal = document.getElementById('resign-user-modal');
    if (!modal) return;
    
    document.getElementById('resign-username-display').textContent = username;
    document.getElementById('resign-target-username').value = username;
    
    const tbody = document.getElementById('resign-items-tbody');
    tbody.innerHTML = '';
    
    if (holdings.length === 0) {
        document.getElementById('resign-no-items-msg').classList.remove('hidden');
        tbody.closest('.bg-white.border').classList.add('hidden'); 
    } else {
        document.getElementById('resign-no-items-msg').classList.add('hidden');
        tbody.closest('.bg-white.border').classList.remove('hidden'); 
        
        holdings.forEach((req, index) => {
            const tr = document.createElement('tr');
            tr.className = 'resign-item-row hover:bg-slate-50 transition-colors';
            tr.dataset.id = req.requestId;
            tr.dataset.qty = req.quantity; 
            
            tr.innerHTML = `
                <td class="px-4 py-3 whitespace-nowrap">
                    <p class="font-bold text-slate-800 text-sm">${req.itemType}</p>
                    <p class="text-[11px] text-slate-500 font-medium">ไซส์: <span class="font-bold text-slate-700">${req.size}</span> | รหัส: ${req.requestId}</p>
                </td>
                <td class="px-4 py-3 text-center border-l border-slate-100">
                    <span class="text-base font-black text-indigo-600 bg-indigo-50 px-3 py-1 rounded-lg">${req.quantity}</span>
                </td>
                <td class="px-4 py-3 border-l border-slate-100">
                    <div class="flex items-center gap-2 justify-center">
                        <div class="flex flex-col items-center">
                            <span class="text-[10px] font-bold text-blue-600 mb-1">มือสอง</span>
                            <input type="number" min="0" max="${req.quantity}" value="${req.quantity}" class="res-qty-used w-16 py-1 px-1 text-center font-bold text-sm border border-blue-200 rounded focus:ring-1 focus:ring-blue-50 bg-blue-50 outline-none">
                        </div>
                        <span class="text-slate-300 font-bold mt-4">+</span>
                        <div class="flex flex-col items-center">
                            <span class="text-[10px] font-bold text-rose-600 mb-1">ชำรุด</span>
                            <input type="number" min="0" max="${req.quantity}" value="0" class="res-qty-damaged w-16 py-1 px-1 text-center font-bold text-sm border border-rose-200 rounded focus:ring-1 focus:ring-rose-500 bg-rose-50 outline-none">
                        </div>
                        <span class="text-slate-300 font-bold mt-4">+</span>
                        <div class="flex flex-col items-center">
                            <span class="text-[10px] font-bold text-slate-500 mb-1">สูญหาย</span>
                            <input type="number" min="0" max="${req.quantity}" value="0" class="res-qty-lost w-16 py-1 px-1 text-center font-bold text-sm border border-slate-200 rounded focus:ring-1 focus:ring-slate-500 bg-slate-50 outline-none">
                        </div>
                        <span class="text-slate-400 font-bold mt-4">=</span>
                        <div class="flex flex-col items-center">
                            <span class="text-[10px] font-bold text-indigo-600 mb-1">รวม</span>
                            <span class="res-qty-total text-base font-black text-indigo-600 mt-1">${req.quantity}</span>
                        </div>
                    </div>
                </td>
            `;
            tbody.appendChild(tr);

            const inputs = tr.querySelectorAll('input[type="number"]');
            const totalSpan = tr.querySelector('.res-qty-total');
            inputs.forEach(input => {
                input.addEventListener('input', () => {
                    const u = parseInt(tr.querySelector('.res-qty-used').value) || 0;
                    const d = parseInt(tr.querySelector('.res-qty-damaged').value) || 0;
                    const l = parseInt(tr.querySelector('.res-qty-lost').value) || 0;
                    const total = u + d + l;
                    totalSpan.textContent = total;
                    if (total === req.quantity) { 
                        totalSpan.classList.replace('text-red-500', 'text-indigo-600'); 
                        tr.classList.remove('bg-red-50'); 
                    } else { 
                        totalSpan.classList.replace('text-indigo-600', 'text-red-500'); 
                    }
                });
            });
        });
    }
    openModalAnimation(modal);
}

// ============================================================================
// 📸 Image Zoom Modal Functions
// ============================================================================
function injectImageModal() {
    if (document.getElementById('image-zoom-modal')) return;
    const modalHTML = `
    <div id="image-zoom-modal" class="hidden fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[9999] flex items-center justify-center transition-opacity opacity-0 cursor-pointer" onclick="closeImageModal()">
        <div class="relative mx-4 flex flex-col items-center" onclick="event.stopPropagation()">
            <div class="relative">
                <button class="absolute -top-3 -right-3 bg-slate-800 text-white rounded-full p-1.5 shadow-lg hover:bg-rose-500 transition-colors z-10 border border-slate-600" onclick="closeImageModal()">ปิด</button>
                <img id="image-zoom-target" src="" class="max-w-[280px] sm:max-w-[350px] max-h-[40vh] object-contain rounded-xl shadow-2xl scale-95 transition-transform duration-300 bg-slate-100">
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

// ============================================================================
// 📜 HISTORY & LOGS
// ============================================================================
function onAdminLogReceived(logs) { 
    AppState.allAdminLogData = logs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)); 
    renderAdminLogTable(); 
}

function renderAllHistoryTable() {
    const searchTerm = document.getElementById('admin-history-search')?.value.toLowerCase() || '';
    const filteredData = AppState.allRequestsData.filter(req => 
        (req.requesterName && req.requesterName.toLowerCase().includes(searchTerm)) || 
        (req.itemType && req.itemType.toLowerCase().includes(searchTerm)) || 
        (req.status && req.status.toLowerCase().includes(searchTerm))
    );
    
    const totalPages = Math.ceil(filteredData.length / AppState.pagination.rowsPerPage); 
    if (AppState.pagination.history > totalPages) AppState.pagination.history = Math.max(1, totalPages);
    
    const pageData = filteredData.slice((AppState.pagination.history - 1) * AppState.pagination.rowsPerPage, AppState.pagination.history * AppState.pagination.rowsPerPage);
    const tableBody = document.getElementById('all-requests-table'); 
    if(!tableBody) return; 
    
    tableBody.innerHTML = '';
    
    if(document.getElementById('page-info')) document.getElementById('page-info').textContent = `หน้า ${AppState.pagination.history} จาก ${totalPages || 1}`;
    if(document.getElementById('prev-page-btn')) document.getElementById('prev-page-btn').disabled = AppState.pagination.history <= 1;
    if(document.getElementById('next-page-btn')) document.getElementById('next-page-btn').disabled = AppState.pagination.history >= totalPages;

    if (pageData.length === 0) {
        tableBody.innerHTML = `<tr><td colspan="5" class="text-center p-4 text-slate-500">ไม่พบข้อมูล</td></tr>`;
        return;
    }

    pageData.forEach(req => {
        const safeStatus = (req.status || 'unknown').replace(' ', '-').toLowerCase();
        const statusMap = {
            'pending':'bg-yellow-100 text-yellow-800',
            'approved':'bg-emerald-100 text-emerald-800',
            'rejected':'bg-red-100 text-red-800',
            'returned':'bg-indigo-100 text-indigo-800',
            'pending-return':'bg-orange-100 text-orange-800'
        };
        const statusClass = statusMap[safeStatus] || 'bg-slate-100 text-slate-800';
        
        tableBody.innerHTML += `
            <tr class="hover:bg-slate-50 transition-colors">
                <td class="p-3 text-[11px] text-slate-500 whitespace-nowrap">${new Date(req.createdAt).toLocaleString()}</td>
                <td class="p-3 text-xs font-bold text-slate-700">
                    <a href="#" class="clickable-username hover:underline" data-requester-name="${req.requesterName}">${req.requesterName}</a>
                </td>
                <td class="p-3 text-xs font-medium text-slate-800">${req.itemType} <span class="text-slate-500">(ไซส์ ${req.size}) x <span class="font-bold text-indigo-600">${req.quantity}</span></span></td>
                <td class="p-3"><span class="px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${statusClass}">${req.status}</span></td>
                <td class="p-3 text-[11px] text-slate-600 max-w-[200px] truncate" title="เหตุผล: ${req.reason || '-'}\nหมายเหตุ: ${req.notes || '-'}">
                    <span class="font-bold text-indigo-500">${req.reason || 'เบิกพัสดุ'}</span><br/>
                    <span class="text-slate-500">${req.notes || '-'}</span>
                </td>
            </tr>`;
    });
    
    if(document.getElementById('page-info')) document.getElementById('page-info').textContent = `หน้า ${AppState.pagination.history} จาก ${totalPages || 1}`;
    if(document.getElementById('prev-page-btn')) document.getElementById('prev-page-btn').disabled = AppState.pagination.history <= 1;
    if(document.getElementById('next-page-btn')) document.getElementById('next-page-btn').disabled = AppState.pagination.history >= totalPages;
}

function renderAdminLogTable() {
    const searchTerm = document.getElementById('admin-log-search')?.value.toLowerCase() || '';
    const filteredData = AppState.allAdminLogData.filter(log => 
        (log.adminName && log.adminName.toLowerCase().includes(searchTerm)) || 
        (log.action && log.action.toLowerCase().includes(searchTerm)) || 
        (log.details && log.details.toLowerCase().includes(searchTerm))
    );
    
    const totalPages = Math.ceil(filteredData.length / AppState.pagination.rowsPerPage); 
    if (AppState.pagination.logs > totalPages) AppState.pagination.logs = Math.max(1, totalPages);
    
    const pageData = filteredData.slice((AppState.pagination.logs - 1) * AppState.pagination.rowsPerPage, AppState.pagination.logs * AppState.pagination.rowsPerPage);
    const tbody = document.getElementById('admin-log-table'); 
    if(!tbody) return; 
    
    tbody.innerHTML = '';
    
    if(document.getElementById('log-page-info')) document.getElementById('log-page-info').textContent = `หน้า ${AppState.pagination.logs} จาก ${totalPages || 1}`;
    if(document.getElementById('prev-log-page-btn')) document.getElementById('prev-log-page-btn').disabled = AppState.pagination.logs <= 1;
    if(document.getElementById('next-log-page-btn')) document.getElementById('next-log-page-btn').disabled = AppState.pagination.logs >= totalPages;

    if (pageData.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" class="text-center p-4 text-slate-500">ไม่พบข้อมูล</td></tr>`;
        return;
    }

    pageData.forEach(log => { 
        tbody.innerHTML += `
            <tr>
                <td class="p-3 text-xs text-slate-500">${new Date(log.createdAt).toLocaleString()}</td>
                <td class="p-3 text-sm font-bold text-indigo-600">${log.adminName}</td>
                <td class="p-3 text-sm font-medium text-slate-700">${log.action}</td>
                <td class="p-3 text-xs text-slate-500">${log.details}</td>
            </tr>`; 
    });
    
    if(document.getElementById('log-page-info')) document.getElementById('log-page-info').textContent = `หน้า ${AppState.pagination.logs} จาก ${totalPages || 1}`;
    if(document.getElementById('prev-log-page-btn')) document.getElementById('prev-log-page-btn').disabled = AppState.pagination.logs <= 1;
    if(document.getElementById('next-log-page-btn')) document.getElementById('next-log-page-btn').disabled = AppState.pagination.logs >= totalPages;
}

function handleHistorySearch() { AppState.pagination.history = 1; renderAllHistoryTable(); }
function changeHistoryPage(dir) { AppState.pagination.history += dir; renderAllHistoryTable(); }
function handleLogSearch() { AppState.pagination.logs = 1; renderAdminLogTable(); } 
function changeLogPage(dir) { AppState.pagination.logs += dir; renderAdminLogTable(); } 

// ============================================================================
// 🎯 EVENT LISTENERS (Centralized)
// ============================================================================
function setupAdminEventListeners() {
    document.getElementById('logout-btn')?.addEventListener('click', () => { sessionStorage.removeItem('currentUser'); window.location.href = 'index.html'; });
    
    document.getElementById('stock-history-modal-close-btn')?.addEventListener('click', () => closeModalAnimation(document.getElementById('stock-history-modal')));
    document.getElementById('stock-history-modal')?.addEventListener('click', (e) => { if (e.target.id === 'stock-history-modal') closeModalAnimation(document.getElementById('stock-history-modal')); });
    
    document.getElementById('close-adjust-modal-btn')?.addEventListener('click', () => closeModalAnimation(document.getElementById('advanced-adjust-modal')));
    document.getElementById('advanced-adjust-modal')?.addEventListener('click', (e) => { if (e.target.id === 'advanced-adjust-modal') closeModalAnimation(document.getElementById('advanced-adjust-modal')); });

    document.getElementById('save-user-btn')?.addEventListener('click', handleSaveUser);
    document.getElementById('clear-user-form-btn')?.addEventListener('click', clearUserForm);
    document.getElementById('csv-file-input')?.addEventListener('change', handleImportUsersCSV);
    
    document.getElementById('user-search-input')?.addEventListener('keyup', handleUserSearch);
    document.getElementById('user-dept-filter')?.addEventListener('change', handleUserSearch); 
    
    document.getElementById('prev-user-page-btn')?.addEventListener('click', () => changeUserPage(-1));
    document.getElementById('next-user-page-btn')?.addEventListener('click', () => changeUserPage(1));
        document.getElementById('btn-open-user-modal')?.addEventListener('click', () => { clearUserForm(); openModalAnimation(document.getElementById('user-management-modal')); });
    document.getElementById('close-user-modal-btn')?.addEventListener('click', closeUserModal);
    document.getElementById('user-management-modal')?.addEventListener('click', (e) => { if (e.target.id === 'user-management-modal') closeUserModal(); });
    document.getElementById('user-form-unbind-line-btn')?.addEventListener('click', (e) => {
        const btn = e.currentTarget;
        if (btn.dataset.username) handleUnbindUserLine(btn.dataset.username, btn);
    });
    document.getElementById('user-form-is-head')?.addEventListener('change', renderHeadDepartmentsSelector);
    document.getElementById('user-form-is-exec-approver')?.addEventListener('change', renderExecDepartmentsSelector);
    document.getElementById('user-form-position')?.addEventListener('change', updateManagerT5OptionVisibility);
    document.getElementById('user-form-department')?.addEventListener('input', () => {
        renderHeadDepartmentsSelector();
        renderExecDepartmentsSelector();
    });
    document.getElementById('head-dept-search-input')?.addEventListener('input', renderHeadDepartmentsSelector);
    document.getElementById('head-add-custom-dept-btn')?.addEventListener('click', handleAddCustomHeadDepartment);
    document.getElementById('head-custom-dept-input')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleAddCustomHeadDepartment();
        }
    });
    document.getElementById('exec-dept-search-input')?.addEventListener('input', renderExecDepartmentsSelector);
    document.getElementById('exec-add-custom-dept-btn')?.addEventListener('click', handleAddCustomExecDepartment);
    document.getElementById('exec-custom-dept-input')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleAddCustomExecDepartment();
        }
    });

    
    document.getElementById('admin-history-search')?.addEventListener('keyup', handleHistorySearch);
    document.getElementById('prev-page-btn')?.addEventListener('click', () => changeHistoryPage(-1));
    document.getElementById('next-page-btn')?.addEventListener('click', () => changeHistoryPage(1));
    
    document.getElementById('admin-log-search')?.addEventListener('keyup', handleLogSearch);
    document.getElementById('prev-log-page-btn')?.addEventListener('click', () => changeLogPage(-1));
    document.getElementById('next-log-page-btn')?.addEventListener('click', () => changeLogPage(1));
    
    document.getElementById('export-history-btn')?.addEventListener('click', () => {
        downloadAuthenticatedCsv('/api/export/history', `History_Export_${Date.now()}.csv`);
    });
    document.getElementById('export-stock-history-btn')?.addEventListener('click', (e) => {
        const type = e.target.dataset.type; const size = e.target.dataset.size;
        if (type && size) {
            downloadAuthenticatedCsv(
                `/api/export/stock-history?itemType=${encodeURIComponent(type)}&size=${encodeURIComponent(size)}`,
                `Stock_History_${type}_${size}_${Date.now()}.csv`
            );
        }
    });

    const printBtn = document.getElementById('wp-print-report-btn') || document.getElementById('print-wp-report-btn');
    if (printBtn) { 
        printBtn.innerHTML = `พิมพ์ใบลงนาม (PDF)`; 
    }

    document.getElementById('wp-report-month-input')?.addEventListener('change', fetchMonthlyWaterparkReport);
    document.getElementById('wp-back-to-month-btn')?.addEventListener('click', () => { 
        document.getElementById('wp-daily-report-wrapper').classList.add('hidden'); 
        document.getElementById('wp-monthly-grid-container').classList.remove('hidden'); 
    });
    document.getElementById('wp-print-report-btn')?.addEventListener('click', handlePrintWaterparkReport);

    document.getElementById('btn-open-affiliate-modal')?.addEventListener('click', () => {
        window.affiliateCart = []; 
        document.getElementById('aff-cart-list').innerHTML = '<p class="text-center text-xs text-slate-400 py-2">ยังไม่ได้เพิ่มผู้ติดตาม</p>';
        document.getElementById('aff-cart-count').textContent = '0'; 
        document.getElementById('aff-company').value = '';
        document.getElementById('aff-name').value = '';
        if (document.getElementById('aff-idcard')) document.getElementById('aff-idcard').value = '';
        if (document.getElementById('aff-idcard-img')) document.getElementById('aff-idcard-img').value = '';
        document.getElementById('aff-date').value = '';
        openModalAnimation(document.getElementById('affiliate-modal'));
    });

    document.getElementById('close-affiliate-modal-btn')?.addEventListener('click', () => closeModalAnimation(document.getElementById('affiliate-modal')));

    document.getElementById('aff-add-guest-btn')?.addEventListener('click', async (e) => {
        const btn = e.target; 
        if (btn.dataset.isProcessing === 'true') return;
        
        const name = document.getElementById('aff-guest-name').value.trim(); 
        const idCard = document.getElementById('aff-guest-id').value.trim();
        const expiry = document.getElementById('aff-guest-expiry').value; 
        const fileInput = document.getElementById('aff-guest-img');
        
        if (!name || !idCard || !expiry || !fileInput.files[0]) return showNotification('กรุณากรอกข้อมูลญาติให้ครบทุกช่อง', 'error');
        
        btn.dataset.isProcessing = 'true'; 
        const originalHtml = btn.innerHTML; 
        btn.innerHTML = 'กำลังอัปโหลดรูป...';
        
        try {
            const formData = new FormData(); formData.append('image', fileInput.files[0]);
            const uploadRes = await apiCall('/api/upload', 'POST', formData);
            
            window.affiliateCart = window.affiliateCart || []; 
            window.affiliateCart.push({ fullName: name, idCardNumber: idCard, idCardExpiry: expiry, idCardImageUrl: uploadRes.imageUrl });
            
            document.getElementById('aff-guest-name').value = ''; 
            document.getElementById('aff-guest-id').value = ''; 
            document.getElementById('aff-guest-expiry').value = ''; 
            fileInput.value = '';
            
            document.getElementById('aff-cart-count').textContent = window.affiliateCart.length;
            
            window.renderAffiliateCartList();
            
        } catch (err) { showNotification(err.message, 'error'); } 
        finally { btn.innerHTML = originalHtml; btn.dataset.isProcessing = 'false'; }
    });

    document.getElementById('aff-submit-btn')?.addEventListener('click', async (e) => {
        const btn = e.target; 
        if (btn.dataset.isProcessing === 'true') return;
        
        const company = document.getElementById('aff-company').value.trim();
        const name = document.getElementById('aff-name').value.trim();
        const idCard = (document.getElementById('aff-idcard')?.value || '').trim();
        const empImgInput = document.getElementById('aff-idcard-img');
        const empImgFile = empImgInput?.files?.[0];
        const date = document.getElementById('aff-date').value;

        if (!company || !name || !idCard || !date || !empImgFile) return showNotification('กรุณากรอกข้อมูล เลขบัตรประชาชน และแนบรูปบัตรพนักงานให้ครบ', 'error');
        if (!/^\d{13}$/.test(idCard)) return showNotification('เลขบัตรประชาชนพนักงานในเครือต้องเป็นตัวเลข 13 หลัก', 'error');
        if (empImgFile.size > 4 * 1024 * 1024) return showNotification('ขนาดไฟล์รูปภาพพนักงานต้องไม่เกิน 4 MB', 'error');

        btn.dataset.isProcessing = 'true';
        showLoadingButton(btn, true);

        try {
            const empFormData = new FormData();
            empFormData.append('image', empImgFile);
            const empUploadRes = await apiCall('/api/upload', 'POST', empFormData);

            await apiCall('/api/waterpark/admin/affiliate-book', 'POST', { affiliateCompany: company, affiliateName: name, affiliateIdCard: idCard, affiliateIdCardImageUrl: empUploadRes.imageUrl, visitDate: date, guests: window.affiliateCart || [], adminUser: AppState.currentUser.username });
            showNotification('บันทึกคิวพนักงานเครือและอนุมัติสำเร็จ!', 'success'); 
            closeModalAnimation(document.getElementById('affiliate-modal'));
            loadWaterparkApprovals(); 
            if(window.currentDailyReportDate && !document.getElementById('wp-daily-report-wrapper').classList.contains('hidden')) fetchDailyWaterparkReport(window.currentDailyReportDate); else if(document.getElementById('wp-report-month-input')?.value) fetchMonthlyWaterparkReport(); 
        } catch (err) { showNotification(err.message, 'error'); } 
        finally { showLoadingButton(btn, false, 'บันทึก & อนุมัติทันที'); btn.dataset.isProcessing = 'false'; }
    });

    document.body.addEventListener('click', async (e) => {
        if (!AppState.currentUser) return;
        
        const tabTarget = e.target.closest('.admin-tab'); 
        if (tabTarget) handleTabClick(tabTarget.id.replace('tab-', ''));
        
        const filterTarget = e.target.closest('.stock-filter-btn'); 
        if (filterTarget) handleStockFilter(filterTarget);
        
        // 💡 ตรวจจับการคลิกที่ชื่อ หรือปุ่มดูประวัติต่างๆ เพื่อเปิด Unified Modal
        const profileBtn = e.target.closest('.clickable-username') || 
                           e.target.closest('.clickable-wp-username') || 
                           e.target.closest('.clickable-uniform-username') || 
                           e.target.closest('.view-history-btn') || 
                           e.target.closest('.view-wp-history-btn') || 
                           e.target.closest('.view-relatives-btn');
        
        if (profileBtn) {
            e.preventDefault();
            
            const username = profileBtn.dataset.username || profileBtn.dataset.requesterName;
            let defaultTab = 'uniform'; 
            
            if (profileBtn.classList.contains('view-relatives-btn')) {
                defaultTab = 'relatives';
            }
            else if (profileBtn.classList.contains('clickable-wp-username') || profileBtn.classList.contains('view-wp-history-btn') || profileBtn.closest('#wp-pending-approvals-list')) {
                defaultTab = 'waterpark';
            }
            
            if (username) {
                openUnifiedUserProfileModal(username, defaultTab);
            }
        }
        
        // 🌊 Waterpark Approvals
        else if (e.target.matches('.wp-approve-btn') || e.target.closest('.wp-approve-btn')) {
            const btn = e.target.closest('.wp-approve-btn') || e.target; 
            if (btn.dataset.isProcessing === 'true') return;
            btn.dataset.isProcessing = 'true'; 
            showLoadingButton(btn, true);
            
            try { 
                await apiCall('/api/waterpark/approvals/action', 'POST', { 
                    bookingId: btn.dataset.id, 
                    action: 'APPROVE', 
                    adminUser: AppState.currentUser.username, 
                    role: AppState.currentUser.role,
                    department: AppState.currentUser.department,
                    isHeadApprover: AppState.currentUser.isHeadApprover
                }); 
                showNotification('อนุมัติสำเร็จ', 'success'); 
                loadWaterparkApprovals(); 
            } 
            catch(err) {
                showNotification(err.message, 'error');
                showLoadingButton(btn, false, 'อนุมัติ');
            }
            
            btn.dataset.isProcessing = 'false';
        }
        else if (e.target.matches('.wp-reject-btn') || e.target.closest('.wp-reject-btn')) {
            const btn = e.target.closest('.wp-reject-btn') || e.target; 
            if (btn.dataset.isProcessing === 'true') return;
            btn.dataset.isProcessing = 'true';
            
            showPromptModal("เหตุผลที่ปฏิเสธคำขอเข้าสวนน้ำ:", async (reason) => {
                showLoadingButton(btn, true);
                try { 
                    await apiCall('/api/waterpark/approvals/action', 'POST', { 
                        bookingId: btn.dataset.id, 
                        action: 'REJECT', 
                        reason, 
                        adminUser: AppState.currentUser.username, 
                        role: AppState.currentUser.role,
                        department: AppState.currentUser.department,
                        isHeadApprover: AppState.currentUser.isHeadApprover
                    }); 
                    showNotification('ปฏิเสธสำเร็จ', 'success'); 
                    loadWaterparkApprovals(); 
                } 
                catch(err) {
                    showNotification(err.message, 'error');
                    showLoadingButton(btn, false, 'ปฏิเสธ');
                }
                btn.dataset.isProcessing = 'false';
            }, () => { btn.dataset.isProcessing = 'false'; });
        }
        else if (e.target.matches('.wp-return-btn') || e.target.closest('.wp-return-btn')) {
            const btn = e.target.closest('.wp-return-btn'); 
            if (btn.dataset.isProcessing === 'true') return;
            btn.dataset.isProcessing = 'true';
            
            showPromptModal("ระบุข้อความแจ้งพนักงานเพื่อให้แก้ไขคำขอ (เช่น บัตรญาติหมดอายุ):", async (reason) => {
                showLoadingButton(btn, true);
                try { 
                    await apiCall('/api/waterpark/approvals/return', 'POST', { bookingId: btn.dataset.id, reason: reason || 'ข้อมูลไม่ถูกต้อง', adminUser: AppState.currentUser.username }); 
                    showNotification('ส่งคำขอคืนให้พนักงานแก้ไขเรียบร้อย', 'success'); 
                    loadWaterparkApprovals(); 
                } 
                catch(err) {
                    showNotification(err.message, 'error');
                    showLoadingButton(btn, false, 'ให้แก้ไขใหม่');
                }
                btn.dataset.isProcessing = 'false';
            }, () => { btn.dataset.isProcessing = 'false'; });
        }
        
        // 🌊 Admin: ลบคนเดียว หรือ ยกเลิกคิว 
        else if (e.target.matches('.admin-cancel-booking-btn') || e.target.closest('.admin-cancel-booking-btn')) {
            const btn = e.target.closest('.admin-cancel-booking-btn') || e.target;
            showConfirmModal('ยืนยันที่จะ "ยกเลิก" รายการจองนี้ใช่หรือไม่?\nโควต้าจะถูกคืนให้พนักงาน', async () => {
                const originalHtml = btn.innerHTML; 
                btn.innerHTML = 'กำลังประมวลผล...'; 
                btn.disabled = true;
                try { 
                    await apiCall(`/api/waterpark/admin/cancel/${btn.dataset.id}`, 'PUT', { adminUser: AppState.currentUser.username }); 
                    showNotification('ยกเลิกรายการจองสำเร็จ', 'success'); 
                    loadWaterparkApprovals(); 
                    if(window.currentDailyReportDate && !document.getElementById('wp-daily-report-wrapper').classList.contains('hidden')) fetchDailyWaterparkReport(window.currentDailyReportDate); else if(document.getElementById('wp-report-month-input')?.value) fetchMonthlyWaterparkReport(); 
                } 
                catch(err) { showNotification(err.message, 'error'); btn.innerHTML = originalHtml; btn.disabled = false; }
            });
        }
        else if (e.target.matches('.admin-remove-guest-btn') || e.target.closest('.admin-remove-guest-btn')) {
            const btn = e.target.closest('.admin-remove-guest-btn') || e.target;
            showConfirmModal('ยืนยันที่จะ "ลบรายชื่อนี้" ออกจากการจองใช่หรือไม่?', async () => {
                const originalHtml = btn.innerHTML; 
                btn.innerHTML = '...'; 
                btn.disabled = true;
                try { 
                    await apiCall(`/api/waterpark/admin/remove-guest/${btn.dataset.id}`, 'PUT', { guestIndex: btn.dataset.index, adminUser: AppState.currentUser.username }); 
                    showNotification('ลบรายชื่อสำเร็จ', 'success'); 
                    loadWaterparkApprovals(); 
                    if(window.currentDailyReportDate && !document.getElementById('wp-daily-report-wrapper').classList.contains('hidden')) fetchDailyWaterparkReport(window.currentDailyReportDate); else if(document.getElementById('wp-report-month-input')?.value) fetchMonthlyWaterparkReport(); 
                } 
                catch(err) { showNotification(err.message, 'error'); btn.innerHTML = originalHtml; btn.disabled = false; }
            });
        }
        
        // 🔑 Users & Approvals (Uniform)
        else if (e.target.matches('.approve-reset-btn')) {
            const btn = e.target; 
            if (btn.dataset.isProcessing === 'true') return;
            btn.dataset.isProcessing = 'true'; 
            
            const id = btn.dataset.id; 
            const user = btn.dataset.user;
            showPromptModal(`ตั้งรหัสผ่านชั่วคราวให้ ${user} (6 ตัวอักษรขึ้นไป):`, async (pwd) => {
                if(pwd.length < 6) { btn.dataset.isProcessing = 'false'; return showNotification("รหัสผ่านต้องมี 6 ตัวอักษรขึ้นไป", "error"); }
                showLoadingButton(btn, true);
                try { 
                    await apiCall('/api/admin/approve-reset', 'POST', { resetId: id, username: user, newPassword: pwd, adminUser: AppState.currentUser.username }); 
                    onAdminActionSuccess(`อนุมัติรีเซ็ตรหัสผ่านสำเร็จ`); 
                } 
                catch(err) { onActionFailure(err); showLoadingButton(btn, false, 'อนุมัติ / ตั้งรหัสใหม่'); btn.dataset.isProcessing = 'false'; }
            }, () => { btn.dataset.isProcessing = 'false'; }, '000000');
        }
        else if (e.target.matches('.approve-btn') || e.target.closest('.approve-btn')) handleApproveRequest(e.target.closest('.approve-btn') || e.target);
        else if (e.target.matches('.reject-btn') || e.target.closest('.reject-btn')) handleRejectRequest(e.target.closest('.reject-btn') || e.target);
        else if (e.target.matches('.process-return-btn') || e.target.closest('.process-return-btn')) handleProcessReturn(e.target.closest('.process-return-btn') || e.target);
        else if (e.target.matches('.reject-return-btn') || e.target.closest('.reject-return-btn')) {
            const btn = e.target.closest('.reject-return-btn') || e.target; 
            if (btn.dataset.isProcessing === 'true') return;
            btn.dataset.isProcessing = 'true';
            
            showPromptModal("เหตุผลที่ปฏิเสธการคืน:", async (reason) => {
                showLoadingButton(btn, true);
                try { 
                    await apiCall('/api/admin/reject', 'POST', { requestId: btn.dataset.id, reason, adminUser: AppState.currentUser.username }); 
                    onAdminActionSuccess('ปฏิเสธการคืนสำเร็จ'); 
                } 
                catch(err) { onActionFailure(err); showLoadingButton(btn, false, 'ปฏิเสธ'); btn.dataset.isProcessing = 'false'; }
            }, () => { btn.dataset.isProcessing = 'false'; });
        }
        
        // 📦 Stock Management
        else if (e.target.matches('.edit-stock-btn') || e.target.closest('.edit-stock-btn')) {
            const btn = e.target.closest('.edit-stock-btn') || e.target;
            const item = AppState.masterStock.find(s => s.itemType === btn.dataset.type && s.size === btn.dataset.size);
            if (item) openSuperStockModal(true, item);
        }
        else if (e.target.matches('.receive-stock-btn') || e.target.closest('.receive-stock-btn')) {
            const btn = e.target.closest('.receive-stock-btn') || e.target; 
            if (btn.dataset.isProcessing === 'true') return;
            btn.dataset.isProcessing = 'true'; 
            const type = btn.dataset.type; 
            const size = btn.dataset.size;
            
            showPromptModal(`รับของเข้า: ${type} (${size})\nระบุจำนวน (ชิ้น):`, async (qty) => {
                const num = parseInt(qty); 
                if (isNaN(num) || num <= 0) { btn.dataset.isProcessing = 'false'; return showNotification('ระบุตัวเลขให้ถูกต้อง', 'error'); }
                
                showLoadingButton(btn, true);
                try { 
                    await apiCall('/api/stock/transaction', 'POST', { itemType: type, size, transactionType: 'IN', quantity: num, reason: 'รับเข้าใหม่', adminUser: AppState.currentUser.username }); 
                    onAdminActionSuccess(`รับเข้าสำเร็จ`); 
                } 
                catch(err) { onActionFailure(err); showLoadingButton(btn, false, 'รับเข้า'); btn.dataset.isProcessing = 'false'; }
            }, () => { btn.dataset.isProcessing = 'false'; });
        }
        else if (e.target.matches('.adjust-stock-btn') || e.target.closest('.adjust-stock-btn')) {
            const btn = e.target.closest('.adjust-stock-btn') || e.target;
            const item = AppState.masterStock.find(s => s.itemType === btn.dataset.type && s.size === btn.dataset.size);
            if(!item) return;
            
            document.getElementById('adjust-target-id').value = `${item.itemType}|${item.size}`;
            document.getElementById('adjust-item-name').textContent = item.itemType; 
            document.getElementById('adjust-item-size').textContent = `ไซส์: ${item.size}`;
            
            const cond = document.getElementById('adjust-stock-condition');
            if (cond) { 
                cond.options[0].text = `ของใหม่ (คงเหลือ: ${item.newStock})`; 
                cond.options[1].text = `มือสอง (คงเหลือ: ${item.usedStock})`; 
                cond.options[2].text = `ชำรุด (คงเหลือ: ${item.damagedStock})`; 
            }
            openModalAnimation(document.getElementById('advanced-adjust-modal'));
        }
        else if (e.target.matches('.toggle-status-btn') || e.target.closest('.toggle-status-btn')) {
            const btn = e.target.closest('.toggle-status-btn') || e.target; 
            if (btn.dataset.isProcessing === 'true') return;
            
            btn.dataset.isProcessing = 'true'; 
            const type = btn.dataset.type; 
            const size = btn.dataset.size; 
            const newStatus = btn.dataset.status === 'true';
            
            const actionName = newStatus ? 'เปิดใช้งาน' : 'ระงับการเบิกจ่าย'; 
            const actionMsg = newStatus ? `พนักงานจะสามารถมองเห็นและเบิกพัสดุนี้ได้ตามปกติ` : `พนักงานจะไม่สามารถเบิกพัสดุนี้ได้อีก แต่ประวัติเดิมจะยังคงอยู่`;
            
            showConfirmModal(`ยืนยันการ${actionName}\n"${type} (ไซส์ ${size})" หรือไม่?\n\n${actionMsg}`, async () => {
                showLoadingButton(btn, true);
                try { 
                    await apiCall('/api/stock/toggle-status', 'PUT', { itemType: type, size: size, isActive: newStatus, adminUser: AppState.currentUser.username }); 
                    onAdminActionSuccess(`ดำเนินการ${actionName}สำเร็จ`); 
                } 
                catch(err) { onActionFailure(err); showLoadingButton(btn, false, ''); btn.dataset.isProcessing = 'false'; }
            }, () => { btn.dataset.isProcessing = 'false'; });
        }
        else if (e.target.closest('#confirm-advanced-adjust-btn')) {
            const btn = document.getElementById('confirm-advanced-adjust-btn'); 
            if (btn.disabled || btn.dataset.isProcessing === 'true') return;
            btn.dataset.isProcessing = 'true'; 
            btn.disabled = true;
            
            const target = document.getElementById('adjust-target-id').value.split('|'); 
            const qty = parseInt(document.getElementById('adjust-qty-input').value);
            
            if (isNaN(qty) || qty < 0) { 
                btn.dataset.isProcessing = 'false'; btn.disabled = false; 
                return showNotification('กรุณากรอกตัวเลข', 'error'); 
            }
            
            showLoadingButton(btn, true);
            try {
                await apiCall('/api/stock/advanced-adjust', 'POST', { 
                    itemType: target[0], size: target[1], condition: document.getElementById('adjust-stock-condition').value, mode: document.getElementById('adjust-mode').value, qty, 
                    reason: `[${document.getElementById('adjust-reason-category').value}] ${document.getElementById('adjust-reason-note').value}`, adminUser: AppState.currentUser.username 
                });
                onAdminActionSuccess(`ปรับปรุงสต๊อกสำเร็จ`); 
                closeModalAnimation(document.getElementById('advanced-adjust-modal'));
            } catch(err) { 
                onActionFailure(err); 
                showLoadingButton(btn, false, 'บันทึก'); 
                btn.dataset.isProcessing = 'false'; 
            }
        }
        else if (e.target.matches('.history-stock-btn') || e.target.closest('.history-stock-btn')) {
            const btn = e.target.closest('.history-stock-btn') || e.target;
            const type = btn.dataset.type; const size = btn.dataset.size;
            
            document.getElementById('export-stock-history-btn').dataset.type = type; 
            document.getElementById('export-stock-history-btn').dataset.size = size;
            document.getElementById('stock-history-modal-title').textContent = `ความเคลื่อนไหวสต๊อก: ${type} (${size})`;
            
            openModalAnimation(document.getElementById('stock-history-modal')); 
            document.getElementById('stock-history-modal-content').innerHTML = '<div class="text-center p-4">กำลังโหลด...</div>';
            
            try {
                const history = await apiCall(`/api/stock/history?itemType=${encodeURIComponent(type)}&size=${encodeURIComponent(size)}`);
                let html = `
                    <div class="flex gap-2 mb-4 overflow-x-auto pb-2 border-b border-slate-200">
                        <button class="sh-tab-btn active px-4 py-2 text-sm font-bold text-indigo-600 border-b-2 border-indigo-600 whitespace-nowrap" data-filter="all">ทั้งหมด</button>
                        <button class="sh-tab-btn px-4 py-2 text-sm font-bold text-slate-500 border-b-2 border-transparent hover:text-slate-700 whitespace-nowrap" data-filter="in">รับเข้า</button>
                        <button class="sh-tab-btn px-4 py-2 text-sm font-bold text-slate-500 border-b-2 border-transparent hover:text-slate-700 whitespace-nowrap" data-filter="out">เบิกจ่าย</button>
                        <button class="sh-tab-btn px-4 py-2 text-sm font-bold text-slate-500 border-b-2 border-transparent hover:text-slate-700 whitespace-nowrap" data-filter="return">รับคืน</button>
                        <button class="sh-tab-btn px-4 py-2 text-sm font-bold text-slate-500 border-b-2 border-transparent hover:text-slate-700 whitespace-nowrap" data-filter="adjust">ปรับยอด</button>
                    </div>
                    <div class="overflow-hidden border border-slate-200 rounded-xl shadow-sm">
                        <table class="min-w-full divide-y divide-slate-200">
                            <thead class="bg-slate-100">
                                <tr>
                                    <th class="px-4 py-3 text-left text-xs font-bold text-slate-600 uppercase">เวลา</th>
                                    <th class="px-4 py-3 text-center text-xs font-bold text-slate-600 uppercase">ประเภท</th>
                                    <th class="px-4 py-3 text-center text-xs font-bold text-slate-600 uppercase">จำนวน</th>
                                    <th class="px-4 py-3 text-left text-xs font-bold text-slate-600 uppercase">เหตุผล</th>
                                    <th class="px-4 py-3 text-left text-xs font-bold text-slate-600 uppercase">แอดมิน</th>
                                </tr>
                            </thead>
                            <tbody class="bg-white divide-y divide-slate-100">`;
                
                if(history.length === 0) { 
                    html += '<tr id="sh-empty-row"><td colspan="5"><div class="text-center p-8 bg-white"><p class="text-slate-500 font-medium">ไม่มีประวัติความเคลื่อนไหว</p></div></td></tr>'; 
                } else {
                    html += '<tr id="sh-empty-row" class="hidden"><td colspan="5"><div class="text-center p-8 bg-white"><p class="text-slate-500 font-medium">ไม่มีข้อมูลในหมวดหมู่นี้</p></div></td></tr>';
                    history.forEach(log => {
                        let badgeColor = ''; let filterGroup = 'all ';
                        if (log.transactionType === 'IN') { badgeColor = 'bg-emerald-100 text-emerald-700 border-emerald-200'; filterGroup += 'in '; } 
                        else if (log.transactionType.startsWith('OUT')) { badgeColor = 'bg-rose-100 text-red-700 border-red-200'; filterGroup += 'out '; } 
                        else if (log.transactionType.startsWith('RETURN')) { badgeColor = 'bg-indigo-100 text-indigo-700 border-indigo-200'; filterGroup += 'return '; } 
                        else { badgeColor = 'bg-amber-100 text-amber-700 border-amber-200'; filterGroup += 'adjust '; }
                        
                        let qtyColor = log.quantity > 0 ? 'text-emerald-600 bg-emerald-50' : log.quantity < 0 ? 'text-rose-600 bg-rose-50' : 'text-amber-600 bg-amber-50';
                        
                        html += `
                            <tr class="sh-row" data-groups="${filterGroup}">
                                <td class="p-3 text-xs text-slate-500 whitespace-nowrap">${new Date(log.createdAt).toLocaleString()}</td>
                                <td class="p-3 text-center"><span class="px-2.5 py-1 rounded-md text-[10px] font-bold border ${badgeColor}">${log.transactionType}</span></td>
                                <td class="p-3 text-center"><span class="px-3 py-1 rounded-lg text-sm font-black ${qtyColor}">${log.quantity > 0 ? '+'+log.quantity : log.quantity}</span></td>
                                <td class="p-3 text-xs text-slate-700 font-medium">${log.reason || '-'}</td>
                                <td class="p-3 text-xs font-semibold text-indigo-600">${log.adminUser}</td>
                            </tr>`;
                    });
                }
                html += '</tbody></table></div>'; 
                document.getElementById('stock-history-modal-content').innerHTML = html;
                
                const tabs = document.querySelectorAll('.sh-tab-btn'); 
                const rows = document.querySelectorAll('.sh-row'); 
                const emptyRow = document.getElementById('sh-empty-row');
                
                tabs.forEach(tab => { 
                    tab.addEventListener('click', (ev) => { 
                        tabs.forEach(t => { 
                            t.classList.remove('text-indigo-600', 'border-indigo-600'); 
                            t.classList.add('text-slate-500', 'border-transparent'); 
                        }); 
                        ev.target.classList.remove('text-slate-500', 'border-transparent'); 
                        ev.target.classList.add('text-indigo-600', 'border-indigo-600'); 
                        
                        const filter = ev.target.dataset.filter; 
                        let visibleCount = 0; 
                        rows.forEach(row => { 
                            if (row.dataset.groups.includes(filter + ' ')) { 
                                row.style.display = ''; visibleCount++; 
                            } else { 
                                row.style.display = 'none'; 
                            } 
                        }); 
                        
                        if (emptyRow) emptyRow.classList.toggle('hidden', visibleCount > 0); 
                    }); 
                });
            } catch(e) { document.getElementById('stock-history-modal-content').innerHTML = '<p class="text-red-500 text-center">เกิดข้อผิดพลาด</p>'; }
        }
        
        // 👥 User Management Actions
        else if (e.target.matches('.unbind-line-btn') || e.target.closest('.unbind-line-btn')) {
            const btn = e.target.closest('.unbind-line-btn');
            handleUnbindUserLine(btn.dataset.username, btn);
        }
        else if (e.target.matches('.edit-user-btn') || e.target.closest('.edit-user-btn')) populateUserForm(e.target.closest('.edit-user-btn').dataset.username);
        else if (e.target.matches('.reset-password-btn') || e.target.closest('.reset-password-btn')) {
            const btn = e.target.closest('.reset-password-btn'); 
            if (btn.dataset.isProcessing === 'true') return;
            btn.dataset.isProcessing = 'true'; 
            
            showPromptModal(`ตั้งรหัสผ่านชั่วคราวให้ ${btn.dataset.username} (6 ตัวอักษรขึ้นไป):`, async (pwd) => {
                if(pwd.length < 6) { btn.dataset.isProcessing = 'false'; return showNotification("รหัสผ่านต้องมี 6 ตัวอักษรขึ้นไป", "error"); }
                showLoadingButton(btn, true);
                try { 
                    await apiCall('/api/auth/change-password', 'POST', { username: btn.dataset.username, newPassword: pwd, forceChange: true, adminUser: AppState.currentUser.username }); 
                    onAdminActionSuccess(`รีเซ็ตรหัสผ่านสำเร็จ`); 
                } 
                catch(err) { onActionFailure(err); showLoadingButton(btn, false, 'รีเซ็ตรหัสผ่าน'); btn.dataset.isProcessing = 'false'; }
            }, () => { btn.dataset.isProcessing = 'false'; }, '000000');
        }
        else if (e.target.matches('.resign-user-btn') || e.target.closest('.resign-user-btn')) {
            const btn = e.target.closest('.resign-user-btn'); 
            if (btn.dataset.isProcessing === 'true') return;
            btn.dataset.isProcessing = 'true'; 
            const username = btn.dataset.username;
            if (username === AppState.currentUser.username) { btn.dataset.isProcessing = 'false'; return showNotification('ไม่สามารถทำรายการให้ตัวเองได้', 'error'); }
            showLoadingButton(btn, true);
            try { 
                const requests = await apiCall(`/api/requests/me?username=${username}`); 
                const holdings = requests.filter(r => r.status === 'Approved' && r.quantity > 0); 
                showLoadingButton(btn, false, 'ลาออก');
                btn.dataset.isProcessing = 'false';
                openResignModal(username, holdings); 
            } 
            catch(err) { onActionFailure(err); showLoadingButton(btn, false, 'ทำรายการลาออก'); btn.dataset.isProcessing = 'false'; }
        }
        else if (e.target.matches('.delete-user-btn') || e.target.closest('.delete-user-btn')) {
            const btn = e.target.closest('.delete-user-btn'); 
            if (btn.dataset.isProcessing === 'true') return;
            btn.dataset.isProcessing = 'true'; 
            if (btn.dataset.username === AppState.currentUser.username) { btn.dataset.isProcessing = 'false'; return showNotification('ไม่สามารถลบตัวเองได้', 'error'); }
            
            showConfirmModal(`ยืนยันลบผู้ใช้ ${btn.dataset.username}?`, async () => {
                showLoadingButton(btn, true);
                try { 
                    await apiCall(`/api/users/${btn.dataset.username}`, 'DELETE', { adminUser: AppState.currentUser.username }); 
                    onAdminActionSuccess('ลบสำเร็จ'); 
                } 
                catch(err) { onActionFailure(err); showLoadingButton(btn, false, 'ลบผู้ใช้งาน'); btn.dataset.isProcessing = 'false'; }
            }, () => { btn.dataset.isProcessing = 'false'; });
        }
    });

    document.addEventListener('change', (e) => {
        if (e.target.matches('input[name^="return-condition-"]')) {
            const id = e.target.name.replace('return-condition-', '');
            const reasonDiv = document.getElementById(`damage-reason-div-${id}`);
            if (e.target.value === 'Damaged') reasonDiv.classList.remove('hidden'); 
            else reasonDiv.classList.add('hidden');
        }
    });
}



// ==========================================
// 🚀 DIRECTOR PROXY BOOKING
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    const proxyModal = document.getElementById('director-proxy-modal');
    const openProxyBtn = document.getElementById('btn-open-director-proxy-modal');
    const closeProxyBtn = document.getElementById('close-director-proxy-modal-btn');
    const cancelProxyBtn = document.getElementById('cancel-director-proxy-btn');
    const proxyForm = document.getElementById('director-proxy-form');
    const proxyDirectorSelect = document.getElementById('proxy-director-select');
    const proxyAddGuestBtn = document.getElementById('proxy-add-guest-btn');
    const proxyGuestsContainer = document.getElementById('proxy-guests-container');

    if (!proxyModal || !openProxyBtn) return;

    let proxyGuests = [];

    async function loadDirectors() {
        try {
            proxyDirectorSelect.innerHTML = '<option value="" disabled selected>กำลังโหลดรายชื่อ...</option>';
            const directors = await apiCall('/api/waterpark/admin/directors');
            
            if (directors.length === 0) {
                proxyDirectorSelect.innerHTML = '<option value="" disabled selected>ไม่มีรายชื่อ Director (Tier3)</option>';
                return;
            }

            let html = '<option value="" disabled selected>-- เลือกผู้บริหาร --</option>';
            directors.forEach(d => {
                html += `<option value="${d.username}">${d.name} (${d.department || 'N/A'})</option>`;
            });
            proxyDirectorSelect.innerHTML = html;
        } catch (err) {
            console.error("Failed to load directors", err);
            proxyDirectorSelect.innerHTML = '<option value="" disabled selected>เกิดข้อผิดพลาดในการโหลด</option>';
        }
    }

    function renderProxyGuests() {
        proxyGuestsContainer.innerHTML = '';
        if (proxyGuests.length === 0) {
            proxyGuestsContainer.innerHTML = '<p class="text-sm text-slate-400 text-center py-2 border border-dashed border-slate-200 rounded-lg">ยังไม่มีผู้ติดตาม</p>';
            return;
        }
        
        proxyGuests.forEach((guest, index) => {
            const div = document.createElement('div');
            div.className = 'bg-white p-4 rounded-xl border border-slate-200 shadow-sm animate-fade-in-up space-y-3 relative';
            div.innerHTML = `
                <button type="button" class="absolute top-2 right-2 text-rose-500 hover:text-rose-700 p-1.5 bg-rose-50 rounded-lg" onclick="window.removeProxyGuest(${index})" title="ลบผู้ติดตาม">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
                </button>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-3 pr-8">
                    <div>
                        <label class="block text-xs font-bold text-slate-500 mb-1">ชื่อ-นามสกุล</label>
                        <input type="text" placeholder="ชื่อ-นามสกุล" value="${guest.fullName || ''}" class="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-cyan-500 focus:outline-none" onchange="window.updateProxyGuest(${index}, 'fullName', this.value)" required>
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-slate-500 mb-1">ประเภทตั๋ว</label>
                        <select class="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-cyan-500 focus:outline-none" onchange="window.updateProxyGuest(${index}, 'ticketType', this.value)">
                            <option value="FREE" ${guest.ticketType === 'FREE' ? 'selected' : ''}>FREE</option>
                            <option value="50_DISCOUNT" ${guest.ticketType === '50_DISCOUNT' ? 'selected' : ''}>50% DISCOUNT</option>
                        </select>
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-slate-500 mb-1">เลขบัตรประจำตัวประชาชน</label>
                        <input type="text" placeholder="เลขบัตรฯ 13 หลัก" value="${guest.idCardNumber || ''}" class="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-cyan-500 focus:outline-none" onchange="window.updateProxyGuest(${index}, 'idCardNumber', this.value)" required>
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-slate-500 mb-1">วันหมดอายุบัตร</label>
                        <input type="date" value="${guest.idCardExpiry || ''}" class="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-cyan-500 focus:outline-none" onchange="window.updateProxyGuest(${index}, 'idCardExpiry', this.value)" required>
                    </div>
                    <div class="md:col-span-2">
                        <label class="block text-xs font-bold text-slate-500 mb-1">แนบรูปถ่ายบัตรประชาชน</label>
                        <input type="file" accept="image/*" class="w-full text-sm text-slate-500 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-cyan-50 file:text-cyan-700 hover:file:bg-cyan-100" onchange="window.handleProxyGuestImage(event, ${index})" ${guest.file || guest.idCardImageUrl ? '' : 'required'}>
                        ${guest.file ? `<p class="text-[11px] font-bold text-emerald-600 mt-1.5">✅ แนบไฟล์แล้ว: ${guest.file.name}</p>` : ''}
                        ${guest.localUrl ? `<img src="${guest.localUrl}" class="h-20 mt-2 rounded object-cover border border-slate-200">` : ''}
                    </div>
                </div>
            `;
            proxyGuestsContainer.appendChild(div);
        });
    }

    window.updateProxyGuest = (index, field, value) => {
        proxyGuests[index][field] = value;
    };

    window.handleProxyGuestImage = (e, index) => {
        const file = e.target.files[0];
        if (file) {
            proxyGuests[index].file = file;
            proxyGuests[index].localUrl = URL.createObjectURL(file);
            renderProxyGuests();
        }
    };

    window.removeProxyGuest = (index) => {
        proxyGuests.splice(index, 1);
        renderProxyGuests();
    };

    proxyAddGuestBtn.addEventListener('click', () => {
        proxyGuests.push({ fullName: '', ticketType: 'FREE', idCardNumber: '', idCardExpiry: '', idCardImageUrl: '' });
        renderProxyGuests();
    });

    openProxyBtn.addEventListener('click', () => {
        proxyForm.reset();
        proxyGuests = [];
        renderProxyGuests();
        
        const today = new Date();
        const year = today.getFullYear();
        const month = String(today.getMonth() + 1).padStart(2, '0');
        const day = String(today.getDate()).padStart(2, '0');
        document.getElementById('proxy-visit-date').min = `${year}-${month}-${day}`;
        
        loadDirectors();
        openModalAnimation(proxyModal);
    });

    const closeProxy = () => closeModalAnimation(proxyModal);
    closeProxyBtn.addEventListener('click', closeProxy);
    cancelProxyBtn.addEventListener('click', closeProxy);

    proxyForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        
        const targetUsername = proxyDirectorSelect.value;
        const visitDate = document.getElementById('proxy-visit-date').value;
        
        if (!targetUsername) {
            showNotification('กรุณาเลือกผู้บริหาร', 'error');
            return;
        }

        const submitBtn = proxyModal.querySelector('button[type="submit"][form="director-proxy-form"]') || proxyForm.querySelector('button[type="submit"]');
        const originalText = submitBtn ? submitBtn.innerText : 'ยืนยันการจอง';
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<span class="animate-spin inline-block mr-2">⏳</span> กำลังอัปโหลดรูปภาพและบันทึก...';
        }

        try {
            // Upload images for all guests first
            for (let guest of proxyGuests) {
                if (guest.file) {
                    const formData = new FormData();
                    formData.append('image', guest.file);
                    
                    const uploadHeaders = {};
                    if (AppState.currentUser?.token) uploadHeaders['Authorization'] = `Bearer ${AppState.currentUser.token}`;
                    const uploadRes = await fetch((window.API_BASE_URL || '') + '/api/upload', { 
                        method: 'POST', 
                        headers: uploadHeaders,
                        body: formData 
                    }).then(r => r.json());
                    
                    if (uploadRes.error) throw new Error(uploadRes.error);
                    
                    guest.idCardImageUrl = uploadRes.imageUrl;
                    delete guest.file;
                    delete guest.localUrl;
                }
            }

            await apiCall('/api/waterpark/admin/proxy-book', 'POST', {
                targetUsername,
                visitDate,
                guests: proxyGuests,
                adminUser: AppState.currentUser.username
            });
            
            showNotification('ทำรายการจองแทนผู้บริหารสำเร็จ (สถานะ: Pending_HR)');
            closeProxy();
            
            setTimeout(() => {
                document.getElementById('tab-wp-approvals')?.click();
                loadWaterparkApprovals();
            }, 300);

        } catch (err) {
            showNotification(err.message, 'error');
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerText = originalText;
            }
        }
    });

    // ==========================================
    // BULK ASSIGN SYSTEM
    // ==========================================
    let bulkAllUsers = [];
    let bulkCurrentStock = [];
    let bulkSelectedUsernames = new Set();

    window.renderAffiliateCartList = function() {
        const list = document.getElementById('aff-cart-list');
        const countEl = document.getElementById('aff-cart-count');
        const cart = window.affiliateCart || [];
        if (countEl) countEl.textContent = cart.length;
        if (!list) return;
        if (cart.length === 0) {
            list.innerHTML = '<p class="text-center text-xs text-slate-400 py-2">ยังไม่ได้เพิ่มผู้ติดตาม</p>';
            return;
        }
        list.innerHTML = cart.map((g, i) => `
            <div class="flex justify-between items-center p-2 bg-slate-50 border border-slate-100 rounded-lg">
                <span class="text-xs font-bold text-slate-700">${g.fullName} <span class="text-[9px] bg-amber-100 text-amber-700 px-1 rounded ml-1">สิทธิ์ 50%</span></span>
                <button type="button" class="text-red-500 hover:bg-red-100 px-2 py-0.5 rounded text-[10px] font-bold" onclick="window.removeAffiliateGuest(${i})">ลบ</button>
            </div>
        `).join('');
    };

    window.removeAffiliateGuest = function(index) {
        if (!Array.isArray(window.affiliateCart)) return;
        window.affiliateCart.splice(index, 1);
        window.renderAffiliateCartList();
    };

    window.openBulkAssignModal = async function() {
        bulkSelectedUsernames = new Set();
        document.getElementById('bulk-assign-modal').classList.remove('hidden');
        await loadBulkAssignData();
        switchBulkTab('paste');
    };

    window.closeBulkAssignModal = function() {
        document.getElementById('bulk-assign-modal').classList.add('hidden');
        document.getElementById('bulk-usernames-textarea').value = '';
        document.getElementById('bulk-user-search').value = '';
        document.getElementById('bulk-item-type').value = '';
        document.getElementById('bulk-item-size').value = '';
        document.getElementById('bulk-item-size').disabled = true;
        document.getElementById('bulk-quantity').value = '1';
        document.querySelector('input[name="bulk-condition"][value="New"]').checked = true;
        updateBulkSelectedCount();
    };

    window.switchBulkTab = function(tab) {
        if (tab === 'paste') {
            document.getElementById('bulk-mode-paste').classList.remove('hidden');
            document.getElementById('bulk-mode-check').classList.add('hidden');
            document.getElementById('bulk-tab-paste').classList.replace('text-slate-500', 'text-indigo-600');
            document.getElementById('bulk-tab-paste').classList.add('bg-white', 'shadow-sm');
            document.getElementById('bulk-tab-check').classList.replace('text-indigo-600', 'text-slate-500');
            document.getElementById('bulk-tab-check').classList.remove('bg-white', 'shadow-sm');
        } else {
            document.getElementById('bulk-mode-paste').classList.add('hidden');
            document.getElementById('bulk-mode-check').classList.remove('hidden');
            document.getElementById('bulk-tab-check').classList.replace('text-slate-500', 'text-indigo-600');
            document.getElementById('bulk-tab-check').classList.add('bg-white', 'shadow-sm');
            document.getElementById('bulk-tab-paste').classList.replace('text-indigo-600', 'text-slate-500');
            document.getElementById('bulk-tab-paste').classList.remove('bg-white', 'shadow-sm');
            renderBulkUsers();
        }
    };

    async function loadBulkAssignData() {
        try {
            // Load Users & Stock with verified Admin Bearer Token
            const [usersData, rawStock] = await Promise.all([
                apiCall('/api/users'),
                apiCall('/api/stock')
            ]);
            bulkAllUsers = usersData;
            renderBulkUsers();

            bulkCurrentStock = rawStock.filter(s => s.isActive !== false);
            const typeSelect = document.getElementById('bulk-item-type');
            const types = [...new Set(bulkCurrentStock.map(s => s.itemType))];
            typeSelect.innerHTML = '<option value="">-- เลือกประเภทพัสดุ --</option>' + 
                types.map(t => `<option value="${t}">${t}</option>`).join('');
        } catch (err) {
            console.error("Failed to load bulk data:", err);
            showNotification("ไม่สามารถดึงข้อมูลพื้นฐานได้", "error");
        }
    }

    window.updateBulkSizes = function() {
        const type = document.getElementById('bulk-item-type').value;
        const sizeSelect = document.getElementById('bulk-item-size');
        if (!type) {
            sizeSelect.innerHTML = '<option value="">-- เลือกประเภทพัสดุก่อน --</option>';
            sizeSelect.disabled = true;
            return;
        }

        const sizes = bulkCurrentStock.filter(s => s.itemType === type).map(s => s.size);
        sizeSelect.innerHTML = sizes.map(s => `<option value="${s}">${s}</option>`).join('');
        sizeSelect.disabled = false;
    };

    window.renderBulkUsers = function() {
        const query = document.getElementById('bulk-user-search').value.toLowerCase();
        const listDiv = document.getElementById('bulk-user-list');
        listDiv.innerHTML = '';
        
        const filtered = bulkAllUsers.filter(u => 
            u.username.toLowerCase().includes(query) || 
            u.name.toLowerCase().includes(query)
        );

        filtered.forEach(u => {
            const isChecked = bulkSelectedUsernames.has(u.username);
            const label = document.createElement('label');
            label.className = "flex items-center gap-3 p-2 hover:bg-indigo-50 rounded-lg cursor-pointer transition-colors border border-transparent hover:border-indigo-100 bulk-user-label";
            label.innerHTML = `
                <input type="checkbox" value="${u.username}" ${isChecked ? 'checked' : ''} class="bulk-user-cb w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500" onchange="onBulkCheckboxToggle(this)">
                <div>
                    <p class="text-sm font-bold text-slate-700">${u.name}</p>
                    <p class="text-xs text-slate-500">${u.username} • ${u.department}</p>
                </div>
            `;
            listDiv.appendChild(label);
        });
        updateBulkSelectedCount();
    };

    window.onBulkCheckboxToggle = function(cb) {
        if (!cb) return;
        if (cb.checked) bulkSelectedUsernames.add(cb.value);
        else bulkSelectedUsernames.delete(cb.value);
        updateBulkSelectedCount();
    };

    window.filterBulkUsers = function() {
        renderBulkUsers();
    };

    window.toggleBulkSelectAll = function() {
        const cbs = document.querySelectorAll('.bulk-user-cb');
        if (cbs.length === 0) return;
        const allChecked = Array.from(cbs).every(cb => cb.checked);
        cbs.forEach(cb => {
            cb.checked = !allChecked;
            if (!allChecked) bulkSelectedUsernames.add(cb.value);
            else bulkSelectedUsernames.delete(cb.value);
        });
        updateBulkSelectedCount();
    };

    window.updateBulkSelectedCount = function() {
        document.getElementById('bulk-selected-count').innerText = bulkSelectedUsernames.size;
    };

    window.submitBulkAssign = async function() {
        const btn = document.getElementById('bulk-submit-btn');
        let usernames = [];

        // Determine which tab is active
        const isPasteMode = !document.getElementById('bulk-mode-paste').classList.contains('hidden');
        if (isPasteMode) {
            const text = document.getElementById('bulk-usernames-textarea').value;
            usernames = text.split(/[,\n]/).map(u => u.trim()).filter(u => u);
        } else {
            usernames = Array.from(bulkSelectedUsernames);
        }

        if (usernames.length === 0) return showNotification("กรุณาระบุรายชื่อพนักงาน", "error");

        const itemType = document.getElementById('bulk-item-type').value;
        const size = document.getElementById('bulk-item-size').value;
        const condition = document.querySelector('input[name="bulk-condition"]:checked').value;
        const qty = parseInt(document.getElementById('bulk-quantity').value);

        if (!itemType || !size || !qty || qty <= 0) {
            return showNotification("กรุณาระบุข้อมูลพัสดุให้ถูกต้อง", "error");
        }

        if (!confirm(`ยืนยันแจกจ่ายพัสดุให้พนักงานทั้งหมด ${usernames.length} คน?`)) return;

        btn.innerHTML = `<svg class="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>กำลังประมวลผล...`;
        btn.disabled = true;

        try {
            const headers = { 'Content-Type': 'application/json' };
            if (AppState.currentUser?.token) headers['Authorization'] = `Bearer ${AppState.currentUser.token}`;
            const res = await fetch(`${API_BASE_URL}/api/requests/bulk-assign`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    usernames, itemType, size, condition, quantityPerUser: qty,
                    adminUser: AppState.currentUser?.username || document.getElementById('admin-user-name')?.innerText || 'Admin'
                })
            });
            const data = await res.json();
            
            if (!res.ok) {
                showNotification(data.error, 'error');
            } else {
                let msg = `แจกจ่ายสำเร็จ ${data.importedCount} คน`;
                if (data.missingUsers && data.missingUsers.length > 0) {
                    msg += `\n(ไม่พบผู้ใช้ ${data.missingUsers.length} คน: ${data.missingUsers.slice(0,3).join(', ')}...)`;
                    alert(msg);
                } else {
                    showNotification(msg, 'success');
                }
                closeBulkAssignModal();
                if (typeof loadAdminData === 'function') {
                    loadAdminData();
                } else if (typeof window.loadAdminData === 'function') {
                    window.loadAdminData();
                }
            }
        } catch (err) {
            showNotification(err.message, 'error');
        } finally {
            btn.innerHTML = `แจกจ่าย และ ตัดสต๊อก`;
            btn.disabled = false;
        }
    };
});

// ============================================================================
// 📊 STOCK REPORTS
// ============================================================================
let currentStockReportData = [];

async function loadStockReport() {
    try {
        const report = await apiCall('/api/reports/stock');
        currentStockReportData = report;
        renderStockReport();
    } catch (e) {
        console.error('Error loading stock report:', e);
        document.getElementById('stock-report-table-body').innerHTML = `<tr><td colspan="4" class="text-center py-10 text-red-500">โหลดข้อมูลรายงานล้มเหลว</td></tr>`;
    }
}

function renderStockReport() {
    const tbody = document.getElementById('stock-report-table-body');
    if (!tbody) return;

    if (currentStockReportData.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" class="text-center py-10 text-slate-400">ไม่มีข้อมูลคลังพัสดุ</td></tr>`;
        return;
    }

    let html = '';
    currentStockReportData.forEach(cat => {
        // Category Header Row
        html += `<tr class="bg-indigo-50/50 border-y border-indigo-100">
            <td colspan="4" class="px-4 py-3 font-black text-indigo-700 text-sm">📦 หมวดหมู่: ${cat.category}</td>
        </tr>`;

        cat.items.forEach(item => {
            let isFirstItemRow = true;
            item.sizes.forEach(sizeInfo => {
                html += `<tr class="hover:bg-slate-50 transition-colors">
                    <td class="p-4 border-b border-slate-100">
                        <div class="flex items-center gap-3">
                            <div class="w-10 text-right"><span class="font-bold text-slate-700 text-sm">${sizeInfo.size}</span></div>
                            <div class="text-sm ${isFirstItemRow ? 'font-bold text-slate-800' : 'text-slate-500'}">${isFirstItemRow ? item.itemType : ''}</div>
                        </div>
                    </td>
                    <td class="p-4 border-b border-slate-100 text-center font-bold text-emerald-600">${sizeInfo.totalIn}</td>
                    <td class="p-4 border-b border-slate-100 text-center font-bold text-rose-500">${sizeInfo.totalOut}</td>
                    <td class="p-4 border-b border-slate-100 text-center font-black text-slate-800 text-lg">${sizeInfo.balance}</td>
                </tr>`;
                isFirstItemRow = false;
            });
        });
    });

    tbody.innerHTML = html;
}

function exportStockReportCSV() {
    if (currentStockReportData.length === 0) return showNotification('ไม่มีข้อมูลสำหรับส่งออก', 'error');
    
    let csvContent = '\uFEFF'; // BOM for Excel Thai support
    csvContent += 'หมวดหมู่,พัสดุ,ไซส์,รับเข้า (ของใหม่),ใช้ไป (ของใหม่),คงเหลือ\n';

    currentStockReportData.forEach(cat => {
        cat.items.forEach(item => {
            item.sizes.forEach(sizeInfo => {
                const safeCat = `"${cat.category.replace(/"/g, '""')}"`;
                const safeItem = `"${item.itemType.replace(/"/g, '""')}"`;
                const safeSize = `"${sizeInfo.size.replace(/"/g, '""')}"`;
                csvContent += `${safeCat},${safeItem},${safeSize},${sizeInfo.totalIn},${sizeInfo.totalOut},${sizeInfo.balance}\n`;
            });
        });
    });

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    const bkkDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
    link.setAttribute('download', `StockReport_${bkkDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let settingsState = {
    hydrated: false,
    isDirty: false,
    inFlightPromise: null
};

function updateSettingToggleBadges() {
    const ids = [
        'setting-uniform-enabled',
        'setting-wp-booking-enabled',
        'setting-wp-relatives-enabled',
        'setting-wp-history-enabled',
        'setting-booking-hours-enabled'
    ];
    ids.forEach(id => {
        const input = document.getElementById(id);
        const badge = document.querySelector(`[data-setting-badge="${id}"]`);
        if (!input || !badge) return;
        if (input.checked) {
            badge.textContent = 'เปิด';
            badge.className = 'px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-200';
        } else {
            badge.textContent = 'ปิด';
            badge.className = 'px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200';
        }
    });
}

function setSettingsSyncStatus(mode, text) {
    const el = document.getElementById('settings-sync-status');
    if (!el) return;
    if (mode === 'loading') {
        el.className = 'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-bold text-indigo-700 shrink-0';
        el.innerHTML = `<span class="w-3 h-3 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin"></span><span>${text || 'กำลังโหลดค่าตั้งค่าล่าสุด...'}</span>`;
    } else if (mode === 'dirty') {
        el.className = 'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-700 shrink-0';
        el.innerHTML = `<span>✏️</span><span>${text || 'มีการแก้ไข (ยังไม่ได้บันทึก)'}</span>`;
    } else if (mode === 'error') {
        el.className = 'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 shrink-0';
        el.innerHTML = `<span>⚠️</span><span>${text || 'โหลดข้อมูลไม่สำเร็จ'}</span>`;
    } else {
        el.className = 'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-700 shrink-0';
        el.innerHTML = `<span>✅</span><span>${text || 'ซิงก์ข้อมูลล่าสุดแล้ว'}</span>`;
    }
}

function setSettingsInteractive(enabled) {
    const grid = document.getElementById('settings-cards-grid');
    const saveBtn = document.getElementById('save-settings-btn');
    if (grid) {
        grid.classList.toggle('opacity-50', !enabled);
        grid.classList.toggle('pointer-events-none', !enabled);
    }
    if (saveBtn) saveBtn.disabled = !enabled;
}

function applySystemSettingsToUI(s) {
    if (!s) return;
    if (document.getElementById('setting-uniform-enabled')) document.getElementById('setting-uniform-enabled').checked = s.uniformMenuEnabled === true;
    if (document.getElementById('setting-wp-booking-enabled')) document.getElementById('setting-wp-booking-enabled').checked = s.wpBookingEnabled !== false;
    if (document.getElementById('setting-wp-relatives-enabled')) document.getElementById('setting-wp-relatives-enabled').checked = s.wpRelativesEnabled !== false;
    if (document.getElementById('setting-wp-history-enabled')) document.getElementById('setting-wp-history-enabled').checked = s.wpHistoryEnabled !== false;
    if (document.getElementById('setting-booking-hours-enabled')) document.getElementById('setting-booking-hours-enabled').checked = s.bookingHoursEnabled !== false;
    if (document.getElementById('setting-booking-open-time')) document.getElementById('setting-booking-open-time').value = s.bookingOpenTime || '08:00';
    if (document.getElementById('setting-booking-close-time')) document.getElementById('setting-booking-close-time').value = s.bookingCloseTime || '17:00';
    updateSettingToggleBadges();
    settingsState.hydrated = true;
    setSettingsInteractive(true);
}

function hydrateSystemSettingsFromCache() {
    if (settingsState.hydrated) return;
    try {
        const cached = sessionStorage.getItem('cachedSystemSettings');
        if (cached) {
            applySystemSettingsToUI(JSON.parse(cached));
            setSettingsSyncStatus('loading', 'กำลังตรวจสอบค่าล่าสุด...');
        }
    } catch (_) {}
}

// โหลดการตั้งค่าทันทีโดยไม่ติดคิวโหลดตารางอื่น และไม่ทับค่าที่ Admin กำลังแก้ไข
async function loadSystemSettings(forceOverwrite = false) {
    hydrateSystemSettingsFromCache();

    if (settingsState.inFlightPromise) {
        return settingsState.inFlightPromise;
    }

    if (!settingsState.hydrated) {
        setSettingsInteractive(false);
        setSettingsSyncStatus('loading', 'กำลังโหลดค่าตั้งค่าล่าสุด...');
    } else if (!settingsState.isDirty) {
        setSettingsSyncStatus('loading', 'กำลังอัปเดตค่าล่าสุด...');
    }

    settingsState.inFlightPromise = (async () => {
        try {
            const s = await apiCall('/api/settings');
            try { sessionStorage.setItem('cachedSystemSettings', JSON.stringify(s)); } catch (_) {}
            if (forceOverwrite || !settingsState.isDirty) {
                applySystemSettingsToUI(s);
                settingsState.isDirty = false;
                const timeText = s.serverTime?.timeStr ? ` (${s.serverTime.timeStr} น.)` : '';
                setSettingsSyncStatus('ready', `โหลดค่าล่าสุดแล้ว${timeText}`);
            }
        } catch (e) {
            console.warn('Error loading system settings:', e);
            if (!settingsState.hydrated) {
                setSettingsInteractive(true);
                updateSettingToggleBadges();
            }
            setSettingsSyncStatus('error', 'โหลดค่าตั้งค่าไม่สำเร็จ');
        } finally {
            settingsState.inFlightPromise = null;
        }
    })();

    return settingsState.inFlightPromise;
}

function bindStockReportAndSettingsButtons() {
    const exportBtn = document.getElementById('export-stock-report-btn');
    if (exportBtn && exportBtn.dataset.listenerAttached !== 'true') {
        exportBtn.dataset.listenerAttached = 'true';
        exportBtn.addEventListener('click', exportStockReportCSV);
    }

    document.querySelectorAll('.setting-control').forEach(ctrl => {
        if (ctrl.dataset.listenerAttached === 'true') return;
        ctrl.dataset.listenerAttached = 'true';
        ctrl.addEventListener('change', () => {
            settingsState.isDirty = true;
            updateSettingToggleBadges();
            setSettingsSyncStatus('dirty', 'มีการแก้ไข (กรุณากดบันทึก)');
        });
    });

    const saveSettingsBtn = document.getElementById('save-settings-btn');
    if (saveSettingsBtn && saveSettingsBtn.dataset.listenerAttached === 'true') return;
    if (saveSettingsBtn) {
        saveSettingsBtn.dataset.listenerAttached = 'true';
        saveSettingsBtn.addEventListener('click', async () => {
            if (saveSettingsBtn.dataset.isProcessing === 'true') return;
            saveSettingsBtn.dataset.isProcessing = 'true';
            const orig = saveSettingsBtn.innerHTML;
            saveSettingsBtn.innerHTML = 'กำลังบันทึก...';
            try {
                const payload = {
                    adminUser: AppState.currentUser.username,
                    uniformMenuEnabled: document.getElementById('setting-uniform-enabled')?.checked === true,
                    wpBookingEnabled: document.getElementById('setting-wp-booking-enabled')?.checked !== false,
                    wpRelativesEnabled: document.getElementById('setting-wp-relatives-enabled')?.checked !== false,
                    wpHistoryEnabled: document.getElementById('setting-wp-history-enabled')?.checked !== false,
                    bookingHoursEnabled: document.getElementById('setting-booking-hours-enabled')?.checked !== false,
                    bookingOpenTime: document.getElementById('setting-booking-open-time')?.value || '08:00',
                    bookingCloseTime: document.getElementById('setting-booking-close-time')?.value || '17:00'
                };
                await apiCall('/api/settings', 'POST', payload);
                try { sessionStorage.setItem('cachedSystemSettings', JSON.stringify(payload)); } catch (_) {}
                settingsState.isDirty = false;
                updateSettingToggleBadges();
                const nowBkk = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date());
                setSettingsSyncStatus('ready', `บันทึกแล้ว (${nowBkk} น.)`);
                showNotification('บันทึกการตั้งค่าเมนูและเวลาสำเร็จ', 'success');
            } catch (err) {
                showNotification(err.message, 'error');
            } finally {
                saveSettingsBtn.innerHTML = orig;
                saveSettingsBtn.dataset.isProcessing = 'false';
            }
        });
    }

    const runBackupBtn = document.getElementById('run-db-backup-btn');
    if (runBackupBtn && runBackupBtn.dataset.listenerAttached !== 'true') {
        runBackupBtn.dataset.listenerAttached = 'true';
        runBackupBtn.addEventListener('click', handleRunDatabaseBackup);
    }

    const refreshBackupBtn = document.getElementById('refresh-db-backups-btn');
    if (refreshBackupBtn && refreshBackupBtn.dataset.listenerAttached !== 'true') {
        refreshBackupBtn.dataset.listenerAttached = 'true';
        refreshBackupBtn.addEventListener('click', loadDatabaseBackups);
    }
}

function formatBackupBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function escapeBackupHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

async function loadDatabaseBackups() {
    if (!AppState.currentUser || AppState.currentUser.role !== 'admin') return;
    const listEl = document.getElementById('db-backups-list');
    const metaEl = document.getElementById('db-backup-meta');
    if (!listEl) return;

    try {
        const data = await apiCall('/api/admin/backups');
        if (metaEl) {
            const statusBadge = data.enabled
                ? `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-700 mr-1.5">เปิดอัตโนมัติ</span>`
                : `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 mr-1.5">ปิดอัตโนมัติ</span>`;
            const scheduleHint = data.cronSchedule === '0 2 * * *' ? 'ทุกวัน เวลา 02:00 น.' : `Cron: ${escapeBackupHtml(data.cronSchedule)}`;
            metaEl.innerHTML = `${statusBadge} กำหนดเวลา: <b>${scheduleHint}</b> (เวลาไทย) • เก็บย้อนหลัง <b>${Number(data.retentionDays) || 30} วัน</b> • ทั้งหมด <b>${(data.backups || []).length} ไฟล์</b>`;
        }

        const backups = Array.isArray(data.backups) ? data.backups : [];
        if (backups.length === 0) {
            listEl.innerHTML = '<div class="text-center py-6 bg-slate-50 rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">ยังไม่มีไฟล์สำรองข้อมูล — กดปุ่ม <b>"สำรองข้อมูลทันที"</b> เพื่อสร้างไฟล์สำรองแรกได้เลยครับ</div>';
            return;
        }

        const rows = backups.slice(0, 15).map(b => {
            const safeName = escapeBackupHtml(b.filename);
            const dateText = new Date(b.createdAt).toLocaleString('th-TH', {
                timeZone: 'Asia/Bangkok',
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            });
            const tag = b.filename.includes('_daily.')
                ? '<span class="px-2 py-0.5 text-[10px] font-bold rounded-md bg-sky-50 text-sky-700 border border-sky-200">อัตโนมัติรายวัน</span>'
                : b.filename.includes('_pre-restore.')
                    ? '<span class="px-2 py-0.5 text-[10px] font-bold rounded-md bg-amber-50 text-amber-700 border border-amber-200">ก่อนกู้คืน</span>'
                    : '<span class="px-2 py-0.5 text-[10px] font-bold rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">สำรองเอง</span>';

            return `
                <tr class="hover:bg-slate-50 transition-colors">
                    <td class="px-3 py-2.5 text-xs font-mono text-slate-700 break-all">${safeName}</td>
                    <td class="px-3 py-2.5 text-xs text-slate-600 whitespace-nowrap">${tag}</td>
                    <td class="px-3 py-2.5 text-xs text-slate-600 whitespace-nowrap">${dateText} น.</td>
                    <td class="px-3 py-2.5 text-xs font-bold text-slate-700 text-right whitespace-nowrap">${formatBackupBytes(b.sizeBytes)}</td>
                    <td class="px-3 py-2.5 text-right whitespace-nowrap">
                        <button type="button" class="db-backup-download-btn px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold rounded-lg text-xs transition-colors" data-filename="${safeName}">
                            ⬇️ ดาวน์โหลด
                        </button>
                    </td>
                </tr>
            `;
        }).join('');

        listEl.innerHTML = `
            <div class="overflow-x-auto rounded-xl border border-slate-200">
                <table class="min-w-full divide-y divide-slate-200">
                    <thead class="bg-slate-50">
                        <tr>
                            <th class="px-3 py-2.5 text-left text-[11px] font-bold text-slate-500 uppercase">ชื่อไฟล์สำรอง</th>
                            <th class="px-3 py-2.5 text-left text-[11px] font-bold text-slate-500 uppercase">ประเภท</th>
                            <th class="px-3 py-2.5 text-left text-[11px] font-bold text-slate-500 uppercase">วัน-เวลา (ไทย)</th>
                            <th class="px-3 py-2.5 text-right text-[11px] font-bold text-slate-500 uppercase">ขนาด</th>
                            <th class="px-3 py-2.5 text-right text-[11px] font-bold text-slate-500 uppercase">จัดการ</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100 bg-white">${rows}</tbody>
                </table>
            </div>
        `;

        listEl.querySelectorAll('.db-backup-download-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const fname = btn.dataset.filename;
                if (fname) {
                    downloadAuthenticatedCsv(`/api/admin/backups/download/${encodeURIComponent(fname)}`, fname);
                }
            });
        });
    } catch (err) {
        listEl.innerHTML = `<p class="text-xs text-rose-500 text-center py-4">โหลดรายการสำรองข้อมูลไม่สำเร็จ: ${escapeBackupHtml(err.message)}</p>`;
    }
}

async function handleRunDatabaseBackup() {
    const btn = document.getElementById('run-db-backup-btn');
    if (!btn || btn.dataset.isProcessing === 'true') return;
    btn.dataset.isProcessing = 'true';
    btn.disabled = true;
    const orig = btn.innerHTML;
    btn.innerHTML = '⏳ กำลังสำรองข้อมูล...';
    try {
        const res = await apiCall('/api/admin/backups/run', 'POST');
        const info = res.backup || {};
        showNotification(`สำรองข้อมูลสำเร็จ (${info.collectionCount || 0} ตาราง, ${info.totalDocuments || 0} รายการ)`, 'success');
        await loadDatabaseBackups();
    } catch (err) {
        showNotification(err.message || 'สำรองฐานข้อมูลไม่สำเร็จ', 'error');
    } finally {
        btn.innerHTML = orig;
        btn.disabled = false;
        btn.dataset.isProcessing = 'false';
    }
}
document.addEventListener('DOMContentLoaded', bindStockReportAndSettingsButtons);
