const path = require('path');
const fs = require('fs');
const readline = require('readline');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const mongoose = require('mongoose');
const User = require('./models/User');
const Stock = require('./models/Stock');
const PasswordReset = require('./models/PasswordReset');
const WaterparkBooking = require('./models/WaterparkBooking');
const WaterparkRelative = require('./models/WaterparkRelative');
const { hashPassword } = require('./utils/auth');

const DEFAULT_PASSWORD = '000000';

function sanitizeUri(uri) {
    return String(uri || '').replace(/\/\/([^:]+):([^@]+)@/, '//***:***@');
}

function askConfirmation(question) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((resolve) => {
        rl.question(question, (answer) => {
            rl.close();
            resolve(answer.trim());
        });
    });
}

async function main() {
    const autoYes = process.argv.includes('--yes');
    const mongoUri = process.env.MONGO_URI;
    if (!mongoUri) {
        console.error('❌ ไม่พบ MONGO_URI ในไฟล์ backend/.env');
        process.exit(1);
    }

    const localUploadDir = process.env.LOCAL_UPLOAD_DIR
        ? path.resolve(process.env.LOCAL_UPLOAD_DIR)
        : path.join(__dirname, 'uploads', 'images');

    console.log('===========================================================');
    console.log(' 🧹 เคลียร์ข้อมูลทดสอบสวนน้ำ + รีเซ็ตรหัสพนักงานเป็น 000000');
    console.log('===========================================================');
    console.log(`Target DB : ${sanitizeUri(mongoUri)}`);
    console.log(`Upload Dir: ${localUploadDir}`);
    console.log('');

    await mongoose.connect(mongoUri, { useNewUrlParser: true, useUnifiedTopology: true });

    try {
        const [bookingCount, relativeCount, nonAdminUsers, adminUsers, bookings, relatives, stocks] = await Promise.all([
            WaterparkBooking.countDocuments(),
            WaterparkRelative.countDocuments(),
            User.find({ role: { $ne: 'admin' } }).select('_id username name role').lean(),
            User.find({ role: 'admin' }).select('username name').lean(),
            WaterparkBooking.find({}).select('guests.idCardImageUrl affiliateIdCardImageUrl').lean(),
            WaterparkRelative.find({}).select('idCardImageUrl').lean(),
            Stock.find({}).select('imageUrl').lean()
        ]);

        // เก็บเฉพาะไฟล์รูปในเครื่อง Local ที่ผูกกับรายการจอง/ญาติ และไม่ซ้ำกับรูปสต๊อกยูนิฟอร์ม
        const protectedStockFiles = new Set();
        stocks.forEach(s => {
            if (s.imageUrl && s.imageUrl.startsWith('/uploads/images/')) {
                protectedStockFiles.add(path.basename(s.imageUrl));
            }
        });

        const wpLocalFiles = new Set();
        const collectLocalImg = (url) => {
            if (url && typeof url === 'string' && url.startsWith('/uploads/images/')) {
                const fname = path.basename(url);
                if (!protectedStockFiles.has(fname)) {
                    wpLocalFiles.add(fname);
                }
            }
        };
        bookings.forEach(b => {
            collectLocalImg(b.affiliateIdCardImageUrl);
            if (Array.isArray(b.guests)) {
                b.guests.forEach(g => collectLocalImg(g.idCardImageUrl));
            }
        });
        relatives.forEach(r => collectLocalImg(r.idCardImageUrl));

        console.log('รายการที่จะดำเนินการ:');
        console.log(`  1. ลบประวัติการจองสวนน้ำทั้งหมด (WaterparkBooking) : ${bookingCount} รายการ`);
        console.log(`  2. ลบรายชื่อญาติทั้งหมด (WaterparkRelative)        : ${relativeCount} รายการ`);
        console.log(`  3. ลบไฟล์รูปบัตรสวนน้ำบนดิสก์ (ไม่แตะรูปยูนิฟอร์ม)  : ${wpLocalFiles.size} ไฟล์`);
        console.log(`  4. รีเซ็ตรหัสผ่านเป็น "${DEFAULT_PASSWORD}" + บังคับเปลี่ยนครั้งแรก: ${nonAdminUsers.length} บัญชี (เฉพาะ role != admin)`);
        console.log('');
        console.log(`🛡️ บัญชี Admin ที่จะไม่ถูกรีเซ็ตรหัส (${adminUsers.length} บัญชี): ${adminUsers.map(a => a.username).join(', ') || '-'}`);
        console.log('🛡️ ข้อมูลชุดยูนิฟอร์ม (Stock, Request, Log, StockTransaction) จะไม่ถูกลบ');
        console.log('');

        if (!autoYes) {
            const ans = await askConfirmation('ยืนยันดำเนินการทั้งหมดข้างต้นหรือไม่? พิมพ์ YES แล้วกด Enter: ');
            if (ans !== 'YES') {
                console.log('\n⚠️ ยกเลิกการทำงาน (ไม่มีข้อมูลใดถูกเปลี่ยนแปลง)');
                return;
            }
        }

        // 1 & 2. ลบ WaterparkBooking และ WaterparkRelative
        const [delBookings, delRelatives] = await Promise.all([
            WaterparkBooking.deleteMany({}),
            WaterparkRelative.deleteMany({})
        ]);

        // 3. ลบไฟล์รูปบัตรสวนน้ำบนดิสก์ Local
        let deletedFiles = 0;
        for (const fname of wpLocalFiles) {
            const fullPath = path.join(localUploadDir, fname);
            if (fs.existsSync(fullPath)) {
                try {
                    fs.unlinkSync(fullPath);
                    deletedFiles++;
                } catch (e) {
                    console.warn(`⚠️ ลบไฟล์ไม่สำเร็จ (${fname}): ${e.message}`);
                }
            }
        }

        // 4. รีเซ็ตรหัสผ่านพนักงานทั่วไป (ยกเว้น admin) เป็น 000000 + mustChangePassword = true
        let updatedUsers = 0;
        if (nonAdminUsers.length > 0) {
            const bulkOps = nonAdminUsers.map(u => ({
                updateOne: {
                    filter: { _id: u._id },
                    update: {
                        $set: {
                            password: hashPassword(DEFAULT_PASSWORD),
                            mustChangePassword: true
                        }
                    }
                }
            }));
            const bulkRes = await User.bulkWrite(bulkOps);
            updatedUsers = bulkRes.modifiedCount ?? nonAdminUsers.length;

            // เคลียร์คำขอลืมรหัสที่ค้างอยู่ของพนักงานกลุ่มนี้
            const nonAdminUsernames = nonAdminUsers.map(u => u.username);
            await PasswordReset.deleteMany({ username: { $in: nonAdminUsernames }, status: 'Pending' });
        }

        console.log('\n===========================================================');
        console.log(' ✅ ดำเนินการเสร็จสมบูรณ์!');
        console.log('===========================================================');
        console.log(`  - ลบรายการจองสวนน้ำออกแล้ว  : ${delBookings.deletedCount} รายการ`);
        console.log(`  - ลบรายชื่อญาติออกแล้ว       : ${delRelatives.deletedCount} รายการ`);
        console.log(`  - ลบไฟล์รูปบัตรบนดิสก์แล้ว    : ${deletedFiles} ไฟล์`);
        console.log(`  - รีเซ็ตรหัสพนักงานเป็น 000000 : ${updatedUsers} บัญชี (บังคับเปลี่ยนรหัสเมื่อล็อกอินครั้งแรก)`);
        console.log(`  - บัญชี Admin ที่คงรหัสเดิมไว้  : ${adminUsers.length} บัญชี`);
        console.log('');
    } finally {
        await mongoose.disconnect();
    }
}

main().catch(err => {
    console.error('❌ เกิดข้อผิดพลาด:', err);
    process.exit(1);
});
