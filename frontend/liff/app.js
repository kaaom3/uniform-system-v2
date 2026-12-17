// รหัส LIFF ID ของคุณ (ต้องนำมาเปลี่ยนเมื่อพร้อมใช้งานจริง)
const LIFF_ID = "2010473003-HlDsHwtH"; 

const isFileProtocol = window.location.protocol === 'file:';
const isVercelFrontend = window.location.hostname.endsWith('.vercel.app');
const API_BASE_URL = isFileProtocol
    ? 'http://localhost:4050'
    : isVercelFrontend
        ? 'https://vana-vir-app04.tail0f9b11.ts.net'
        : window.location.origin;
window.API_BASE_URL = API_BASE_URL;

document.addEventListener("DOMContentLoaded", () => {
    initializeLiff();
});

async function initializeLiff() {
    try {
        await liff.init({ liffId: LIFF_ID });

        if (!liff.isLoggedIn()) {
            liff.login();
            return;
        }

        const accessToken = liff.getAccessToken();
        if (!accessToken) {
            liff.login();
            return;
        }
        let lineUserId = '';
        try { lineUserId = (await liff.getProfile())?.userId || ''; } catch (_) {}

        // ตรวจสอบว่าเคยผูกบัญชีหรือยัง (ส่ง LIFF Access Token ให้ Backend ยืนยันตัวตนกับ LINE จริง)
        const response = await fetch(`${API_BASE_URL}/api/liff/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accessToken, lineUserId })
        });

        const data = await response.json();

        if (response.ok) {
            if (data.mustChangePassword) {
                sessionStorage.setItem('tempUser', JSON.stringify(data));
                alert('กรุณาตั้งรหัสผ่านใหม่ก่อนเข้าใช้งานระบบ');
                window.location.replace('../index.html');
                return;
            }
            // ผูกบัญชีแล้ว บันทึกข้อมูลลง sessionStorage แล้วพาไปหน้าจอง
            sessionStorage.setItem('currentUser', JSON.stringify(data));
            window.location.replace('waterpark.html');
        } else if (response.status === 404) {
            // ยังไม่เคยผูกบัญชี ให้แสดงฟอร์ม
            document.getElementById('liff-loading').classList.add('hidden');
            document.getElementById('bind-form-container').classList.remove('hidden');
            
            // ตั้งค่า Event Listener สำหรับฟอร์ม
            setupBindForm(accessToken, lineUserId);
        } else {
            showError(data.error || 'เกิดข้อผิดพลาดในการตรวจสอบบัญชี');
        }
    } catch (err) {
        console.error('LIFF Init Error:', err);
        // Fallback for testing on desktop browser without valid LIFF ID
        if (err.message.includes('LIFF_ID')) {
            showError('ยังไม่ได้ตั้งค่า LIFF ID');
        } else {
            showError('ไม่สามารถเริ่มต้นระบบ LINE ได้');
        }
    }
}

function setupBindForm(initialAccessToken, lineUserId = '') {
    const bindForm = document.getElementById('bind-form');
    const bindBtn = document.getElementById('bind-btn');

    bindForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        document.getElementById('error-message')?.classList.add('hidden');
        
        const username = document.getElementById('bind-username').value.trim();
        const password = document.getElementById('bind-password').value.trim();

        if (!username || !password) return;

        // เปลี่ยนปุ่มเป็นสถานะโหลด
        const originalText = bindBtn.innerHTML;
        bindBtn.innerHTML = '<div class="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>';
        bindBtn.disabled = true;

        try {
            const accessToken = (typeof liff !== 'undefined' && liff.getAccessToken()) || initialAccessToken;
            const response = await fetch(`${API_BASE_URL}/api/liff/bind`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accessToken, lineUserId, username, password })
            });

            const data = await response.json();

            if (response.ok) {
                if (data.mustChangePassword) {
                    sessionStorage.setItem('tempUser', JSON.stringify(data));
                    alert('ผูกบัญชีสำเร็จ กรุณาตั้งรหัสผ่านใหม่ก่อนเข้าใช้งานระบบ');
                    window.location.replace('../index.html');
                    return;
                }
                // ผูกบัญชีสำเร็จ
                sessionStorage.setItem('currentUser', JSON.stringify(data));
                window.location.replace('waterpark.html');
            } else {
                showError(data.error || 'รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง');
                bindBtn.innerHTML = originalText;
                bindBtn.disabled = false;
            }
        } catch (err) {
            console.error('Bind Error:', err);
            showError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้');
            bindBtn.innerHTML = originalText;
            bindBtn.disabled = false;
        }
    });
}

function showError(msg) {
    const errorContainer = document.getElementById('error-message');
    const errorText = document.getElementById('error-text');
    
    document.getElementById('liff-loading').classList.add('hidden');
    errorText.textContent = msg;
    errorContainer.classList.remove('hidden');
}
