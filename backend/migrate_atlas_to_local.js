/**
 * สคริปต์ย้ายฐานข้อมูลทั้งหมดจาก MongoDB Atlas -> MongoDB ในเครื่อง Windows Server
 *
 * วิธีใช้งานบน Windows Server:
 *   1. ตรวจสอบว่า MongoDB Service บน Windows Server ทำงานอยู่ (mongodb://127.0.0.1:27017)
 *   2. ตั้งค่า SOURCE_MONGO_URI (หรือปล่อยให้ดึงจาก .env เดิม) และ TARGET_MONGO_URI
 *   3. รันคำสั่ง:
 *      node migrate_atlas_to_local.js
 */
require('dotenv').config();
const mongoose = require('mongoose');

const SOURCE_URI = process.env.SOURCE_MONGO_URI || process.env.MONGO_URI;
const TARGET_URI = process.env.TARGET_MONGO_URI || 'mongodb://127.0.0.1:27017/uniform_db';

async function migrate() {
    if (!SOURCE_URI) {
        console.error('❌ ไม่พบ SOURCE_MONGO_URI หรือ MONGO_URI ในไฟล์ .env');
        process.exit(1);
    }
    if (SOURCE_URI === TARGET_URI) {
        console.error('❌ SOURCE_URI และ TARGET_URI เป็นฐานข้อมูลเดียวกัน ยกเลิกการย้าย');
        process.exit(1);
    }

    console.log('🔗 กำลังเชื่อมต่อต้นทาง (MongoDB Atlas)...');
    const sourceConn = await mongoose.createConnection(SOURCE_URI).asPromise();
    console.log('✅ เชื่อมต่อต้นทางสำเร็จ:', sourceConn.name);

    console.log('🔗 กำลังเชื่อมต่อปลายทาง (Local MongoDB)...');
    const targetConn = await mongoose.createConnection(TARGET_URI).asPromise();
    console.log('✅ เชื่อมต่อปลายทางสำเร็จ:', targetConn.name);

    const collections = await sourceConn.db.listCollections().toArray();
    console.log(`\n📦 พบทั้งหมด ${collections.length} Collections:\n`);

    for (const colInfo of collections) {
        const name = colInfo.name;
        if (name.startsWith('system.')) continue;

        const srcCol = sourceConn.db.collection(name);
        const dstCol = targetConn.db.collection(name);

        const docs = await srcCol.find({}).toArray();
        await dstCol.deleteMany({});
        if (docs.length > 0) {
            await dstCol.insertMany(docs, { ordered: false });
        }
        console.log(`  ✅ ${name}: ย้ายสำเร็จ ${docs.length} รายการ`);
    }

    await sourceConn.close();
    await targetConn.close();
    console.log('\n🎉 ย้ายฐานข้อมูลทั้งหมดมาที่ Local MongoDB สำเร็จ 100%!');
    console.log('👉 ขั้นตอนถัดไป: แก้ไข MONGO_URI ในไฟล์ .env เป็น:', TARGET_URI);
}

migrate().catch((err) => {
    console.error('❌ เกิดข้อผิดพลาดระหว่างย้ายข้อมูล:', err);
    process.exit(1);
});
