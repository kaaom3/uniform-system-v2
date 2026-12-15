const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    name: { type: String, required: true },
    department: { type: String },
    
    // 💡 เพิ่มฟิลด์สำหรับเก็บ Email
    email: { type: String, default: '' },
    
    // 💡 สำหรับผูกบัญชี LINE (LIFF / Messaging API)
    lineUserId: { type: String, default: '' },
    
    
    // ระดับสิทธิ์สวนน้ำ (T1=Staff/Sup, T2=Asst, T3=Manager, T4=Director, T5=ระดับพิเศษ)
    positionLevel: { 
        type: String, 
        enum: ['Tier1_Staff', 'Tier2_Asst', 'Tier2_Manager', 'Tier3_Director', 'Tier5_VIP'], 
        default: 'Tier1_Staff' 
    },
    // สิทธิ์การเป็นหัวหน้าผู้อนุมัติประจำแผนก (สวนน้ำ)
    isHeadApprover: { type: Boolean, default: false },
    // แผนกเพิ่มเติมที่หัวหน้าดูแลและมีสิทธิ์อนุมัติ (นอกจากแผนกหลักของตนเอง)
    headDepartments: { type: [String], default: [] },
    // สิทธิ์ผู้อนุมัติฝ่ายบุคคล (HR) สำหรับขั้น Pending_HR (แยกออกจาก Admin ทั่วไป)
    isHrApprover: { type: Boolean, default: false },
    // สิทธิ์ผู้อนุมัติระดับผู้บริหาร (Director อนุมัติ Manager ประจำแผนกขั้นที่ 1 ก่อนส่ง HR)
    isExecutiveApprover: { type: Boolean, default: false },
    // แผนกเพิ่มเติมที่ Director ดูแลและอนุมัติ Manager ได้ (นอกจากแผนกหลักของตนเอง)
    execDepartments: { type: [String], default: [] },
    // สิทธิ์ผู้อนุมัติระดับ T5 (พิเศษ - อนุมัติสมบูรณ์ทันที)
    isT5Approver: { type: Boolean, default: false },
    // ให้ Manager (T3) บางคนส่งคำขอไปให้ผู้อนุมัติระดับ T5 (พิเศษ) อนุมัติแทน (ยังคงโควต้า Manager 5 สิทธิ์/เดือน)
    useT5Approval: { type: Boolean, default: false },
    // สถานะปลดล็อคการลงทะเบียนญาติ (สำหรับให้แอดมินเปิดให้ลงใหม่)
    waterparkRegUnlocked: { type: Boolean, default: false },
    
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    mustChangePassword: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);