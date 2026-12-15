const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { verifyPassword, hashPassword, isLegacyPlaintextPassword, signSessionToken } = require('../utils/auth');

// POST /api/liff/login
// เข้าสู่ระบบด้วย LINE User ID
router.post('/login', async (req, res) => {
    try {
        const { lineUserId } = req.body;
        if (!lineUserId) return res.status(400).json({ error: 'Missing lineUserId' });

        const user = await User.findOne({ lineUserId });
        if (!user) {
            return res.status(404).json({ error: 'ไม่พบบัญชีที่ผูกกับ LINE นี้' });
        }

        if (user.status !== 'active') return res.status(403).json({ error: 'บัญชีนี้ถูกระงับการใช้งาน' });

        res.json({ 
            username: user.username, 
            name: user.name, 
            department: user.department, 
            role: user.role, 
            isHeadApprover: user.isHeadApprover, 
            headDepartments: Array.isArray(user.headDepartments) ? user.headDepartments : [],
            isHrApprover: user.isHrApprover === true,
            isExecutiveApprover: user.isExecutiveApprover === true,
            execDepartments: Array.isArray(user.execDepartments) ? user.execDepartments : [],
            isT5Approver: user.isT5Approver === true,
            mustChangePassword: user.mustChangePassword,
            token: signSessionToken(user)
        });
    } catch (err) {
        console.error('LIFF Login Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/liff/bind
// ผูกบัญชี LINE กับบัญชีผู้ใช้งานเดิม
router.post('/bind', async (req, res) => {
    try {
        const { lineUserId, username, password } = req.body;
        if (!lineUserId || !username || !password) {
            return res.status(400).json({ error: 'กรุณากรอกข้อมูลให้ครบถ้วน' });
        }

        const user = await User.findOne({ username });
        if (!user || !verifyPassword(password, user.password)) {
            return res.status(401).json({ error: 'รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง' });
        }

        if (user.status !== 'active') return res.status(403).json({ error: 'บัญชีนี้ถูกระงับการใช้งาน' });

        // ป้องกันการผูก LINE ซ้ำกับบัญชีพนักงานอื่น หรือรหัสพนักงานที่มีบัญชี LINE อื่นผูกอยู่แล้ว
        const existingOwner = await User.findOne({ lineUserId, username: { $ne: user.username } }).select('username').lean();
        if (existingOwner) {
            return res.status(409).json({ error: 'บัญชี LINE นี้ถูกผูกไว้กับรหัสพนักงานอื่นแล้ว กรุณาติดต่อ Admin เพื่อปลดการผูก LINE เดิมก่อน' });
        }
        if (user.lineUserId && user.lineUserId !== lineUserId) {
            return res.status(409).json({ error: 'รหัสพนักงานนี้ถูกผูกไว้กับบัญชี LINE อื่นแล้ว กรุณาติดต่อ Admin เพื่อปลดการผูก LINE เดิมก่อน' });
        }

        // ผูกบัญชี LINE และอัปเกรดรหัสผ่านเป็น Hash หากยังเป็นแบบเดิม
        user.lineUserId = lineUserId;
        if (isLegacyPlaintextPassword(user.password)) {
            user.password = hashPassword(password);
        }
        if (String(password) === '000000' && user.role !== 'admin') {
            user.mustChangePassword = true;
        }
        await user.save();

        res.json({ 
            username: user.username, 
            name: user.name, 
            department: user.department, 
            role: user.role, 
            isHeadApprover: user.isHeadApprover, 
            headDepartments: Array.isArray(user.headDepartments) ? user.headDepartments : [],
            isHrApprover: user.isHrApprover === true,
            isExecutiveApprover: user.isExecutiveApprover === true,
            execDepartments: Array.isArray(user.execDepartments) ? user.execDepartments : [],
            isT5Approver: user.isT5Approver === true,
            mustChangePassword: user.mustChangePassword,
            token: signSessionToken(user)
        });
    } catch (err) {
        console.error('LIFF Bind Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
