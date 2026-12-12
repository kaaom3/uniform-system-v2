const mongoose = require('mongoose');

const systemSettingsSchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true, default: 'global' },
    // 1. การจัดการเมนู
    uniformMenuEnabled: { type: Boolean, default: false },
    wpBookingEnabled: { type: Boolean, default: true },
    wpRelativesEnabled: { type: Boolean, default: true },
    wpHistoryEnabled: { type: Boolean, default: true },
    // 2. กำหนดเวลาเปิด-ปิดการใช้งานจองสิทธิ์ (ค่าเริ่มต้น 08:00 - 17:00 น.)
    bookingHoursEnabled: { type: Boolean, default: true },
    bookingOpenTime: { type: String, default: '08:00' },
    bookingCloseTime: { type: String, default: '17:00' },
    updatedBy: { type: String, default: 'System' }
}, { timestamps: true });

module.exports = mongoose.model('SystemSettings', systemSettingsSchema);
