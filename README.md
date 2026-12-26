# USTAM görüntülü görüşme sayfası

Randevunun müşterisi ile ustasını tarayıcıda buluşturan küçük WebRTC sayfası. Tek başına açılmaz; USTAM uygulamasının
verdiği kişiye özel, süreli bağlantı gerekir. Görüntü cihazlar arasında doğrudan ve şifreli gider;
video ve ses kaydedilmez. İki taraf da onay verdiyse 5 saniyede bir karşı tarafın görüntüsünden küçük bir güvenlik karesi
`gorusme-hazirla` fonksiyonuna yollanır (7 gün saklanır).

`supabase.js`: [supabase-js](https://github.com/supabase/supabase-js) (MIT), yalnızca bağlantı kurma mesajları için.
