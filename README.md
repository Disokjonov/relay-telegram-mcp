# Relay · Telegram read-only MCP

Relay AI agentga Telegram’dagi o‘zingiz ruxsat bergan chatlarni o‘qish imkonini beradi. Har bir foydalanuvchi o‘z ChatGPT akkauntida alohida **private Site** yaratadi. GitHub havolasini ulashish orqali boshqa odamga sizning Telegram sessiyangiz yoki chatlaringizga kirish huquqi berilmaydi.

## AI agentga yuboring

Repo havolasi bilan shu topshiriqni yuboring:

> Shu repodagi AGENTS.md bo‘yicha mening ChatGPT Sites akkauntimda Relay’ni faqat men kira oladigan qilib o‘rnat. Avval mock testlarni o‘tkaz va yangi Site ichidan Telegram WSS ulanishini tekshir. Tayyor bo‘lganda private panelni ochib ber. Telegram ma’lumotlarimni faqat o‘sha panelga o‘zim kiritaman. Chat tanlashni menga qoldir.

Agentga GitHub kodini o‘qish, Node.js 24 bilan test ishlatish va sizning nomingizdan private ChatGPT Site yaratish imkoniyati kerak. Tayyor integratsiya Sites yaratgan shaxsiy plugin orqali ChatGPT yoki Codex bilan ishlaydi. Boshqa MCP mijozlari uchun alohida autentifikatsiya integratsiyasi kerak.

## Siz bajaradigan qism

1. Agent bergan private panelni o‘z ChatGPT akkauntingiz bilan oching. **Test transport** tugmasini bosing. **verified** Telegram sinov so‘roviga shu Site orqali javob berganini bildiradi. Tekshiruv muvaffaqiyatsiz bo‘lsa, Telegram ma’lumotlarini kiritishdan oldin to‘xtang.
2. **Telegram’ni ulash** tugmasini bosing. Shaxsiy Telegram ilovangizning **App api_id** va **App api_hash** qiymatlarini panelga kiriting. Ular Telegram’ning **API development tools** sahifasida beriladi. [Telegram ilova sozlamalari](https://my.telegram.org/apps)
3. Telefonda Telegram → **Settings → Devices → Link Desktop Device** orqali QR-kodni skanerlang. Panelda **Telegram’da tasdiqladim** tugmasini bosing. Ikki bosqichli parol so‘ralsa, o‘sha private panelda kiriting.
4. **Chatlarni tanlash** bo‘limida kerakli chatlarni belgilang va saqlang. Boshlang‘ich ruxsat ro‘yxati bo‘sh. **Barcha chatlar** shu sessiya o‘qiy oladigan joriy va keyinchalik qo‘shiladigan bulut chatlarini ham qamrab oladi. Tanlangan chatlar rejimiga istalgan payt qaytasiz.
5. ChatGPT’da **Plugins → Personal → Created by you** ichidan o‘z Site’ingiz nomini topib ulang. Agentga «Relay holatini tekshir, keyin ruxsat berilgan chatlarni ko‘rsat» deb yozing. Ulaganingizdan keyin vositalar ko‘rinmasa, yangi suhbatda tekshiring.

## Agent nimalarni o‘qiydi?

| MCP vositasi | Vazifasi |
| --- | --- |
| telegram_status | Ulanish, transport va chat ruxsatlari holati |
| telegram_list_dialogs | Ruxsatli chatlarni sahifalab olish |
| telegram_get_chat_info | Bitta ruxsatli chat haqida ma’lumot |
| telegram_get_history | Bitta ruxsatli chatdagi so‘nggi xabarlar |
| telegram_search_messages | Bitta ruxsatli chat ichida matn qidirish |

Relay orqali xabar yuborish, tahrirlash va o‘chirish vositalari mavjud emas. Telegram sessiyasining o‘zi akkauntga kirish kaliti hisoblanadi. Relay o‘qish chegarasini serverda qo‘llaydi. AI’ga qaytarilgan xabar matni o‘sha AI suhbati kontekstiga kiradi. Chat nomlari va xabarlar ishonchsiz tashqi ma’lumot sifatida belgilangan.

## Saqlash va uzish

Private Sites runtime’da vault kaliti saqlanadi. QR usulida Telegram ilova ma’lumotlari va sessiya yangi Site’ning D1 bazasida AES-GCM bilan shifrlanadi. Chat ruxsatlari, Telegram peer identifikatorlari va sahifalash uchun kerakli havolalar ham shu bazada saqlanadi. Audit yozuvi faqat vaqt, amal va natijadan iborat. Production build dastur konsoliga yozishni olib tashlaydi. Hosting platformasining o‘z log siyosati alohida.

**Revoke session** Relay’da o‘qishni bloklaydi va Telegram’dan chiqishga urinadi. Masofadan chiqish tasdiqlanmasa, Telegram → **Settings → Devices** orqali o‘sha sessiyani tugating. Vault kalitini almashtirishdan avval sessiyani uzing. Kalit yo‘qolgan bo‘lsa, Telegram’dan sessiyani tugating va yangi private instansiyada qayta ulang.

Texnik sozlamalar, cheklovlar va tekshiruvlar [AGENTS.md](AGENTS.md) faylida.
