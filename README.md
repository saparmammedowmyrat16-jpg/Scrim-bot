# FR Discord Bot

Discord.js v14 bot. Komutlar yalnızca Administrator yetkili kullanıcılar tarafından kullanılabilir ve toplu işlemler butonla ayrıca onaylanır.

## Kurulum
1. Node.js 18.17 veya üzeri kurulu bir ortamda bu klasörü aç.
2. `npm install` çalıştır.
3. `.env.example` dosyasını `.env` olarak kopyala.
4. `.env` içindeki `DISCORD_TOKEN` değerine bot tokenini gir. Tokeni kimseyle paylaşma ve GitHub'a yükleme.
5. Discord Developer Portal > Bot bölümünde **Message Content Intent** ve **Server Members Intent** seçeneklerini aç.
6. Botu sunucuya şu izinlerle davet et: View Channels, Read Message History, Send Messages, Embed Links, Manage Messages, Manage Roles.
7. Botun en yüksek rolünü, yöneteceği rollerin üstüne taşı.
8. `npm start` ile çalıştır.

Hosting kullanıyorsan tokeni `.env` dosyasına yazmak yerine hosting panelindeki **Secrets / Environment Variables** alanına `DISCORD_TOKEN` adıyla ekle.

## Komutlar

- `fr!takimsil` — Komutun yazıldığı kanalın tüm mesaj geçmişini tarar. Hiç emoji tepkisi olmayan, sabitlenmemiş ve bot tarafından yazılmamış mesajları bulur. Yönetici onaylarsa siler. Tepki bırakılmış mesajlar korunur.
- `fr!otopass @Rol` — Komutun yazıldığı kanalda en az bir mesaj yazmış mevcut insan üyeleri bulur. Seçilen role zaten sahip olanları atlar. Yönetici onaylarsa diğerlerine rol verir.
- `fr!confirm` — Bot önce süreyi dakika olarak sorar (1–10080), ardından rolü etiketlemeni ister. Komut başlatıldığında seçilen role sahip üyeler onay butonuna basar. Süre dolunca onay vermeyenler listelenir; rol kaldırmak için ayrıca yönetici onayı gerekir.

## Önemli
- `fr!takimsil` ve `fr!otopass` kanalın mesaj geçmişinin tamamını tarar; kanal çok büyükse işlem uzun sürebilir.
- Discord'un mesaj geçmişi erişimi ve Server Members Intent gereklidir.
- Bot, rol hiyerarşisi nedeniyle kendi en yüksek rolüne eşit veya üstteki rolleri yönetemez.
- Bu proje Discord üzerinde canlı sunucuda test edilmiş değildir; ilk olarak deneme kanalında kontrol et.
- Bot tokenini asla sohbete, ekran görüntüsüne veya herkese açık koda gönderme. Token açığa çıktıysa Developer Portal'dan yenile.
