// ==========================================
// A. كود خادم الويب لـ Render (لإبقاء البوت يعمل 24/7)
// ==========================================
const express = require('express');
const app = express();
// Render يزودنا بالـ PORT تلقائياً في متغير البيئة الخاص به
const port = process.env.PORT || 3000;

app.get('/', (req, res) => {
  res.send('✅ Bot is alive and running!');
});

app.listen(port, () => {
  console.log(`[Render] Web server is listening on port ${port}`);
});

// ==========================================
// B. كود البوت يبدأ من هنا
// ==========================================


require('dotenv').config();
const { Client, GatewayIntentBits } = require('discord.js');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildModeration
    ]
});

// ==========================================
// 1. الإعدادات وجلب البيانات من .env
// ==========================================
const AI_MODEL_NAME = process.env.AI_MODEL_NAME || "gemini-2.0-flash-lite";
const SYSTEM_PROMPT = process.env.AI_SYSTEM_PROMPT;

// تحويل النصوص المفصولة بفاصلة إلى مصفوفات (Arrays)
const apiKeys = process.env.GEMINI_API_KEYS ? process.env.GEMINI_API_KEYS.split(',').map(k => k.trim()) : [];
const adminRoles = process.env.ADMIN_ROLE_IDS ? process.env.ADMIN_ROLE_IDS.split(',').map(id => id.trim()) : [];
const exemptRoles = process.env.EXEMPT_ROLE_IDS ? process.env.EXEMPT_ROLE_IDS.split(',').map(id => id.trim()) : [];

const settings = {
    deleteMessage: process.env.PUNISHMENT_DELETE_MESSAGE === 'true',
    muteMember: process.env.PUNISHMENT_MUTE_MEMBER === 'true',
    muteDuration: parseInt(process.env.MUTE_DURATION_MINUTES) || 5,
    kickMember: process.env.PUNISHMENT_KICK_MEMBER === 'true',
    banMember: process.env.PUNISHMENT_BAN_MEMBER === 'true',
    logChannelId: process.env.LOG_CHANNEL_ID
};

// متغيرات للتحكم في مفاتيح الـ API
let currentKeyIndex = 0;
let model;

// دالة لتجهيز/تحديث الذكاء الاصطناعي بناءً على المفتاح الحالي
function initAI() {
    if (apiKeys.length === 0) {
        console.error("❌ لم يتم العثور على مفاتيح API في ملف .env!");
        return;
    }
    const genAI = new GoogleGenerativeAI(apiKeys[currentKeyIndex]);
    model = genAI.getGenerativeModel({
        model: AI_MODEL_NAME,
        systemInstruction: SYSTEM_PROMPT
    });
    console.log(`🔄 [نظام الذكاء الاصطناعي] يعمل الآن باستخدام مفتاح الـ API رقم: ${currentKeyIndex + 1}`);
}

// ==========================================
// 2. أحداث البوت
// ==========================================
client.once('ready', () => {
    console.log(`✅ تم تشغيل البوت بنجاح! مسجل باسم: ${client.user.tag}`);
    initAI(); // تشغيل الذكاء الاصطناعي عند البداية
});

client.on('messageCreate', async (message) => {
    if (message.author.bot || !message.guild) return;
    
    // فلاتر الرسائل لتوفير الاستهلاك
    if (message.content.includes('http') || message.content.trim() === '') return;
  //  if (message.content.split(' ').length < 3) return;

    // --- (الطلب الرابع): التحقق من الرتب المستثناة ---
    // إذا كان العضو يمتلك أي رتبة من الرتب المستثناة، سيتجاهل البوت رسالته
    if (exemptRoles.length > 0 && message.member.roles.cache.some(role => exemptRoles.includes(role.id))) {
        return; 
    }

    // --- (الطلب الثاني): دالة تحليل الرسالة مع نظام التبديل عند الفشل ---
    async function analyzeMessage(text, retryCount = 0) {
        try {
            const result = await model.generateContent(text);
            return result.response.text().trim().toUpperCase();
        } catch (error) {
            console.error(`❌ [خطأ] فشل الاتصال باستخدام المفتاح رقم ${currentKeyIndex + 1}:`, error.message);
            
            // إذا فشل الاتصال، وكان لدينا مفاتيح أخرى لم نجربها بعد في هذه المحاولة
            if (retryCount < apiKeys.length - 1) {
                // الانتقال للمفتاح التالي
                currentKeyIndex = (currentKeyIndex + 1) % apiKeys.length;
                console.log(`⚠️ يتم الآن التبديل إلى المفتاح رقم ${currentKeyIndex + 1} والمحاولة مرة أخرى...`);
                initAI(); // تحديث النموذج بالمفتاح الجديد
                return await analyzeMessage(text, retryCount + 1); // إعادة المحاولة
            } else {
                console.error(`🚨 [فشل تام] جميع مفاتيح الـ API لا تعمل حالياً.`);
                return null;
            }
        }
    }

    // استدعاء دالة التحليل
    const aiResponse = await analyzeMessage(message.content);
    if (!aiResponse) return; // إذا كانت النتيجة فارغة (بسبب فشل كل المفاتيح مثلاً) نتوقف

    // إذا تم رصد مخالفة
    if (aiResponse.includes('VIOLATION')) {
        console.log(`[تنبيه] تم رصد مخالفة من ${message.author.username}`);
        
        // العقوبات (الحذف، الميوت، الطرد، الحظر) - بقيت كما هي
        if (settings.deleteMessage) await message.delete().catch(() => {});
        if (settings.muteMember) await message.member.timeout(settings.muteDuration * 60 * 1000, 'مخالفة سياسية').catch(() => {});
        if (settings.kickMember) await message.member.kick('مخالفة سياسية').catch(() => {});
        if (settings.banMember) await message.member.ban({ reason: 'مخالفة سياسية' }).catch(() => {});

        // --- (الطلبان الأول والثالث): إرسال البلاغ لغرفة محددة مع منشن لعدة رتب ---
        
        // 1. تحويل آيديات الرتب الإدارية إلى صيغة المنشن
        const mentions = adminRoles.map(id => `<@&${id}>`).join(' ');
        
        // 2. تجهيز رسالة البلاغ
        const warningMessage = `🚨 **تنبيه أمني!**\n${mentions}\nالعضو <@${message.author.id}> قام بإرسال رسالة مخالفة في غرفة <#${message.channel.id}>.\n**محتوى الرسالة:** "${message.content}"`;

        // 3. البحث عن غرفة السجلات (اللوق) وإرسال الرسالة إليها
        if (settings.logChannelId) {
            const logChannel = message.guild.channels.cache.get(settings.logChannelId);
            if (logChannel) {
                logChannel.send(warningMessage).catch(console.error);
            } else {
                console.error('❌ لم أتمكن من العثور على غرفة البلاغات. تأكد من صحة LOG_CHANNEL_ID.');
            }
        }
    }
});

client.login(process.env.DISCORD_TOKEN);