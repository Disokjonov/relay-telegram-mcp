# Relay · Telegram MCP va shaxsiy yordamchi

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
| telegram_inbox_tick | Botdagi savol va tasdiqlarni olish yoki yangi xabarlarning navbatdagi qismini tekshirish |

Agentga istalgan manzilga matn jo‘natadigan MCP vositasi berilmaydi. Yordamchi faqat botda tasdiqlangan matnni asl xabarga javob sifatida yuboradi. Kanal rejimi alohida sozlanganda, bot siz tasdiqlagan postni bitta belgilangan kanalga joylay oladi. Telegram sessiyasining o‘zi akkauntga kirish kaliti hisoblanadi. Relay o‘qish chegarasini serverda qo‘llaydi. AI’ga qaytarilgan xabar matni o‘sha AI suhbati kontekstiga kiradi. Chat nomlari va xabarlar ishonchsiz tashqi ma’lumot sifatida belgilangan.

## Shaxsiy yordamchi

1. Alohida Telegram botini yarating, unga shaxsiy chatda **/start** yuboring. Texnik sozlamalar [AGENTS.md](AGENTS.md) ichida. Bot tokenini hech kimga yubormang.
2. **Barcha chatlar** ruxsatini tanlang. Panelda **Telegram yordamchisi** bo‘limini ochib alohida yoqing. Chat ruxsatlari o‘zgarsa yordamchi to‘xtaydi. Uni qayta yoqish eski qoralamalarni bekor qiladi.
3. Yordamchi yoqilgandan keyin kelgan matn va izohlarni ko‘radi. Ism, foydalanuvchi nomi, ishga oid iboralar, savollar, o‘zgarishlar va yaqinda yozgan javoblaringizni hisobga oladi. Arxiv va yangi chatlar ham tekshiriladi. Maxfiy chatlar, Saved Messages, yordamchi botning o‘zi, Telegram xizmat kodi chati, himoyalangan yoki vaqtinchalik xabarlar hamda ovozli xabar mazmuni kirmaydi.
4. Mahalliy qoidalar ayrim xabarlarni o‘tkazib yuborishi yoki ortiqcha ogohlantirishi mumkin. AI alohida ruxsatli chatlarda tegsiz so‘rovlarni ham tahlil qiladi. Javob uchun faqat o‘sha chatga kiritilgan faktlar va shu suhbatdagi oldingi javoblaringizdan foydalanadi. Ma’lumot yetmasa **Javob yozish** tugmasi chiqadi. AI xato qilishi mumkin. Matn va manzilni tekshiring.
5. Botdan kelgan xabarda **Tasdiqlab yuborish**, **Tahrirlash** yoki **O‘tkazib yuborish**ni tanlang. Tahrirlashda bot savoliga reply qilib yangi matnni yozing. Yangi qoralamani yana tasdiqlash kerak. Tasdiq 24 soat amal qiladi. O‘tkazib yuborsangiz o‘zingiz javob berishingiz mumkin.

### Botga chat haqida savol berish

Yordamchi yoqilgach, botning shaxsiy chatiga yangi matnli xabar yozing. Guruhga hech narsa yuborilmaydi. Masalan, «Marketing guruhida kecha reklama bo‘yicha nimaga kelishdik?» deb so‘rang. Bot chatni topadi, suhbat tarixi va qidiruv natijalarini tekshiradi. Manbalarda mahalliy vaqt, mavjud bo‘lsa muallif va asl matndan parcha ko‘rsatiladi. Superguruh yoki kanal uchun xabar havolasi, boshqa chatlar uchun xabar raqami beriladi.

- Bir safar bitta chatni ko‘rsating. Nomlar bir xil bo‘lsa, bot bergan ID bilan qayta so‘rang. Masalan, `/ask group:123 | Kecha kim javob berdi?`
- Chat nomini ajratib yozish uchun `/ask Marketing | Oxirgi 7 kun ichida narx o‘zgardimi?` shaklidan foydalaning. Oddiy xabarda ham so‘rash mumkin. `/help` qisqa yo‘riqnomani ko‘rsatadi.
- «Bugun», «kecha», «oxirgi 7 kun» yoki bitta `YYYY-MM-DD` sanasi Toshkent vaqti bo‘yicha talqin qilinadi. So‘rovda sana bo‘lmasa so‘nggi xabarlar va mavzu bo‘yicha qidiruv ishlatiladi. Qidiruv cheklangan. Topilmagan javob suhbatda umuman yo‘q degani emas.
- AI ruxsati bor chatda savol va ruxsatli davrdagi matnlar tahlil qilinadi. Manba raqami va iqtibos asl xabarga mos kelmasa yoki AI mavjud bo‘lmasa, bot topilgan matn parchalarini ko‘rsatadi. Muhim qarorni asl yozishma bilan solishtiring.
- Tahrirlash so‘roviga reply qilib yozilgan matn qoralama hisoblanadi. Mustaqil savolni yangi xabar sifatida yuboring. Savol yoki unga berilgan javob hech qachon qoralamani tasdiqlamaydi.

**Ishlash vaqti.** Tekshiruv va tugma bosish natijasi navbatdagi `telegram_inbox_tick` chaqiruvida ishlanadi. Avtomatik ishlashi uchun alohida davriy ish kerak. Ishga tushirish yoki GitHub’ga kod joylash jadvalni yaratmaydi. Xabar ko‘p bo‘lsa kechikish mumkin. Avvalgi xabarga keyin kiritilgan tahrir alohida yangi voqea sifatida kuzatilmaydi.

**Maxfiylik.** Botga yuborilgan nusxalar shaxsiy bot chatida qoladi. Ruxsatli AI tahlili yoqilsa, belgilangan vaqt oralig‘idagi suhbat matnlari va shu chat uchun faktlar OpenAI API’ga yuboriladi. AI ruxsati bo‘lmagan chatga yordamchining mahalliy qoidalari qo‘llanadi. Bu tanlov MCP orqali o‘zingiz alohida so‘ragan o‘qishlarga taalluqli emas.

## Kanal muharriri

Shaxsiy botdagi kanal rejimi uchun avval kanal va tahririyat brifini [AGENTS.md](AGENTS.md) bo‘yicha sozlang. Botga kanalga post joylash huquqini bering. Brifda auditoriya, til, ohang, asosiy mavzular, tekshirilgan faktlar va ishlatilmasligi kerak bo‘lgan iboralarni yozing. Shaxsiy yozishmalar avtomatik ravishda postga aylantirilmaydi.

| Shaxsiy botga yozing | Natija |
| --- | --- |
| `/channel` | Tanlangan kanal va yordam |
| `/ideas` | Uchta g‘oya. Har birini alohida ochish mumkin |
| `/ideas mijoz savollari` | Berilgan mavzuda uchta taklif |
| `/post Yangi mijozlar uchun qo‘llanma` | Bitta tayyor qoralama |

Bot keyingi takliflar uchun oxirgi 21 ta g‘oyaning sarlavhasini eslab qoladi. Jadval sozlansa, belgilangan kunlari Toshkent vaqti bilan tanlangan soatdan keyin uchta taklif keladi. Jadval kanalga avtomatik nashr qilmaydi.

1. G‘oyani tanlang. **Manba topish** orqali internetdagi materiallar asosida havolali versiya so‘rang. Muhim faktlar va havolalarni tekshiring.
2. **Rasm izlash** yoki **Video izlash** bilan Pexels’dan material tanlang. Muallif va havola alohida keladi. Media bo‘yicha foydalanish shartlarini tekshiring. **AI rasm yaratish** yangi muqova tayyorlaydi. Qidiruv va generatsiya keyingi tekshiruvlarda yakunlanishi mumkin.
3. **Tahrirlash / fayl qo‘shish** orqali matnni almashtiring yoki o‘z rasmingiz, video yoki hujjatingizni reply qilib yuboring. Bitta postga bitta fayl va 1 024 belgigacha matn qo‘shiladi. Fayl izohsiz bo‘lsa mavjud matn saqlanadi.
4. Yakuniy matn, media va kanal nomini tekshiring. Faqat **Tasdiqlab joylash** tugmasi postni chiqaradi. Tahrirdan keyin avvalgi tugmalar ishlamaydi. **Bekor qilish** joriy qoralamani yopadi. Tasdiqlash muddati 24 soat.

**Xarajat va maxfiylik.** Post tayyorlash uchun OpenAI API ishlatiladi. Izlash va rasm generatsiyasi qo‘shimcha xarajat keltirishi mumkin. Web qidiruv uchun qoralama va mavzu, rasm generatsiyasi uchun vizual tavsif, Pexels uchun qidiruv iborasi uzatiladi. Brifga yoki postga maxfiy ma’lumot kiritmang.

## Saqlash va uzish

Private Sites runtime’da vault kaliti saqlanadi. QR usulida Telegram ilova ma’lumotlari va sessiya yangi Site’ning D1 bazasida AES-GCM bilan shifrlanadi. Chat ruxsatlari, Telegram peer identifikatorlari va sahifalash uchun kerakli havolalar ham shu bazada saqlanadi. Audit yozuvi faqat vaqt, amal va natijadan iborat. Production build dastur konsoliga yozishni olib tashlaydi. Hosting platformasining o‘z log siyosati alohida.

**Revoke session** Relay’da o‘qishni bloklaydi va Telegram’dan chiqishga urinadi. Masofadan chiqish tasdiqlanmasa, Telegram → **Settings → Devices** orqali o‘sha sessiyani tugating. Vault kalitini almashtirishdan avval sessiyani uzing. Kalit yo‘qolgan bo‘lsa, Telegram’dan sessiyani tugating va yangi private instansiyada qayta ulang.

Texnik sozlamalar, cheklovlar va tekshiruvlar [AGENTS.md](AGENTS.md) faylida.
