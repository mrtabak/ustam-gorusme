// USTAM görüntülü görüşme (WebRTC). Usta her zaman teklif eden taraftır; böylece iki taraf aynı anda teklif üretmez.
// İletiler Supabase Realtime'da tahmin edilemez adlı bir kanaldan geçer; ses ve görüntü oradan GEÇMEZ.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const oturum = crypto.randomUUID(), acilis = Date.now();
  let bilgi, kanal, akis, pc = null, karsi = null, karsiAcilis = 0, bekleyenAdaylar = [], yon = "environment";
  let bitti = false, sonTeklif = 0, selamZamani, kopmaZamani, uyariZamani, yenidenDeneme = 0;

  const ekran = (baslik, aciklama = "") => {
    $("gorusme").hidden = true; $("giris").hidden = false; $("katil").hidden = true;
    $("baslik").textContent = baslik; $("aciklama").textContent = aciklama;
  };
  const durum = (m) => { $("durum").textContent = m; };

  function girisAl() {
    // Giriş adres çubuğunda kalmasın; sayfa yenilenirse aynı sekmede yeniden kullanılabilsin.
    const g = location.hash.slice(1);
    if (g) { sessionStorage.setItem("giris", g); history.replaceState(null, "", location.pathname); }
    return g || sessionStorage.getItem("giris");
  }

  async function hazirla() {
    const giris = girisAl();
    if (!giris) return ekran("Bağlantı eksik", "Görüşmeyi USTAM'dan “Görüşmeyi başlat” ile aç.");
    let r;
    try {
      r = await fetch(window.GORUSME.FONKSIYON, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ giris }) });
    } catch { return ekran("Bağlantı kurulamadı", "İnternetini kontrol edip sayfayı yenile."); }
    const v = await r.json().catch(() => ({}));
    if (!r.ok) return ekran("Görüşme açılamadı", `${v.error || "Beklenmeyen bir hata oldu"}. USTAM'a dönüp yeniden “Görüşmeyi başlat”a bas.`);
    bilgi = v;
    $("karsiAd").textContent = bilgi.rol === "usta" ? "Müşteri" : "Usta";
    $("baslik").textContent = bilgi.ad ? `Merhaba ${bilgi.ad}` : "Görüşme hazır";
    $("aciklama").textContent = "Katılınca tarayıcı kamera ve mikrofon izni isteyecek.";
    $("katil").hidden = false;
  }

  const video = (y) => ({ facingMode: { ideal: y }, width: { ideal: 1280 }, height: { ideal: 720 } });

  async function medyaAc() {
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia) throw new Error("Bu tarayıcı görüntülü görüşmeyi desteklemiyor. Bağlantıyı Chrome ya da Safari'de aç.");
    yon = bilgi.rol === "usta" ? "user" : "environment"; // müşteri arızayı gösterir: arka kamera
    try { return await md.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video(yon) }); } catch (e) {
      if (e.name === "NotAllowedError") throw new Error("Kamera ve mikrofon izni verilmedi. Tarayıcı ayarlarından izin verip yeniden dene.");
    }
    // Kamera yoksa ya da meşgulse yalnızca sesle devam et.
    try { return await md.getUserMedia({ audio: true }); } catch { throw new Error("Mikrofona ulaşılamadı. Başka bir uygulama kullanıyor olabilir."); }
  }

  const yolla = (tur, veri = {}) => kanal?.send({ type: "broadcast", event: "ileti", payload: { tur, rol: bilgi.rol, ad: bilgi.ad, oturum, acilis, ...veri } });

  function baglantiKur() {
    pc?.close();
    const p = pc = new RTCPeerConnection({ iceServers: bilgi.ice });
    bekleyenAdaylar = [];
    const v = akis.getVideoTracks()[0], a = akis.getAudioTracks()[0];
    if (bilgi.rol === "usta") {
      p.addTransceiver(a ?? "audio", { direction: "sendrecv", streams: [akis] });
      p.addTransceiver(v ?? "video", { direction: "sendrecv", streams: [akis] });
    } else for (const t of akis.getTracks()) p.addTrack(t, akis);
    const gelen = new MediaStream();
    $("karsi").srcObject = gelen;
    p.ontrack = (e) => { gelen.addTrack(e.track); $("karsi").play().catch(() => {}); };
    p.onicecandidate = (e) => { if (e.candidate) yolla("aday", { icin: karsi, aday: e.candidate.toJSON() }); };
    p.onconnectionstatechange = () => {
      if (p !== pc || bitti) return;
      clearTimeout(kopmaZamani);
      if (p.connectionState === "connected") { clearTimeout(uyariZamani); yenidenDeneme = 0; durum("Bağlandı"); }
      else if (p.connectionState === "connecting") durum("Bağlanıyor…");
      else if (p.connectionState === "disconnected") { durum("Bağlantı zayıf, bekleniyor…"); kopmaZamani = setTimeout(yenidenBaglan, 4000); }
      else if (p.connectionState === "failed") yenidenBaglan();
    };
    clearTimeout(uyariZamani);
    uyariZamani = setTimeout(baglanamadi, 25000);
  }

  // Hangi yolların denendiğini kısaca özetler (IP adresi içermez): yerel = aynı ağ, stun = internet, turn = aktarma.
  async function taniAl(p) {
    const say = { "local-candidate": {}, "remote-candidate": {} }; let cift = 0, giden = 0, gelen = 0;
    (await p.getStats()).forEach((r) => {
      if (say[r.type]) { const t = `${{ host: "yerel", srflx: "stun", prflx: "stun", relay: "turn" }[r.candidateType]}-${r.protocol}`; say[r.type][t] = (say[r.type][t] || 0) + 1; }
      if (r.type === "candidate-pair") { cift++; giden += r.requestsSent || 0; gelen += (r.responsesReceived || 0) + (r.requestsReceived || 0); }
    });
    const yaz = (o) => Object.entries(o).map(([k, n]) => `${k}:${n}`).join(" ") || "yok";
    return `ben ${yaz(say["local-candidate"])} | karşı ${yaz(say["remote-candidate"])} | deneme ${cift}, giden ${giden}, gelen ${gelen} | ${p.iceConnectionState}/${p.signalingState}`;
  }

  async function baglanamadi() {
    const p = pc;
    if (bitti || !p || p.connectionState === "connected") return;
    const tani = await taniAl(p).catch(() => "alınamadı");
    if (bitti || p !== pc || p.connectionState === "connected") return;
    durum(`İki cihaz arasında bağlantı kurulamadı. İkinizde de VPN'i kapatıp sayfayı yenileyin. Tanı: ${tani}`);
    yolla("tani", { tani });
  }

  function yenidenBaglan() {
    if (bitti || !karsi) return;
    if (++yenidenDeneme > 4) return baglanamadi();
    durum("Yeniden bağlanılıyor…");
    if (bilgi.rol === "usta") teklifEt(true).catch(console.error); else yolla("yenile", { icin: karsi });
  }

  async function teklifEt(buzYenile = false) {
    const p = pc;
    if (!p || (p.signalingState !== "stable" && !buzYenile)) return;
    if (p.signalingState === "have-local-offer") await p.setLocalDescription({ type: "rollback" });
    await p.setLocalDescription(await p.createOffer({ iceRestart: buzYenile }));
    await sdpYolla(p);
  }

  // Adaylar tek tek de gider; ama o iletiler kaybolursa diye kısa süre toplanmaları beklenip teklifin/yanıtın içine de konur.
  const adaylariBekle = (p) => p.iceGatheringState === "complete" ? null : new Promise((tamam) => {
    const bak = () => { if (p.iceGatheringState === "complete") son(); };
    const son = () => { clearTimeout(z); p.removeEventListener("icegatheringstatechange", bak); tamam(); };
    const z = setTimeout(son, 1000);
    p.addEventListener("icegatheringstatechange", bak);
  });

  async function sdpYolla(p) {
    const kime = karsi;
    await adaylariBekle(p);
    if (bitti || p !== pc || kime !== karsi || !p.localDescription) return;
    if (p.localDescription.type === "offer") sonTeklif = Date.now();
    yolla("sdp", { icin: karsi, sdp: { type: p.localDescription.type, sdp: p.localDescription.sdp } });
  }

  // İletiler kaybolabilir. Bağlanana kadar iki taraf da 3 sn'de bir "selam" yollar; usta, karşılık gelmediyse aynı teklifi
  // (o ana dek bulunan adaylarla) yineler, yanıt gelip de bağlantı kurulmadıysa yolu baştan aratır.
  async function gerekirseYinele() {
    const p = pc;
    if (bilgi.rol !== "usta" || !p || p.connectionState === "connected") return;
    const gecen = Date.now() - sonTeklif;
    if (p.signalingState === "have-local-offer" && gecen > 2500) await sdpYolla(p);
    else if (p.signalingState === "stable" && gecen > 10000) await teklifEt(true);
  }

  // Güvenlik karesi: karşı tarafın görüntüsünden küçük bir JPEG (Kullanım Koşulları'nda anlatılır, kayıtta onaylanır).
  // Kare yollanamazsa görüşme etkilenmez.
  const tuval = document.createElement("canvas");
  let kareZamani, kareSuruyor = false;
  function kareAl() {
    const v = $("karsi");
    if (kareSuruyor || pc?.connectionState !== "connected" || !v.videoWidth || v.readyState < 2) return;
    const oran = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
    tuval.width = Math.round(v.videoWidth * oran); tuval.height = Math.round(v.videoHeight * oran);
    const c = tuval.getContext("2d", { willReadFrequently: true });
    c.drawImage(v, 0, 0, tuval.width, tuval.height);
    // Kamerası kapalıysa kare simsiyahtır; yollama.
    const p = c.getImageData(0, 0, tuval.width, tuval.height).data;
    let parlak = false;
    for (let i = 0; i < p.length && !parlak; i += 404) parlak = p[i] + p[i + 1] + p[i + 2] > 60;
    if (!parlak) return;
    const kare = tuval.toDataURL("image/jpeg", 0.6).split(",")[1];
    kareSuruyor = true;
    fetch(window.GORUSME.FONKSIYON, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ giris: sessionStorage.getItem("giris"), gorusme: bilgi.gorusme, kare }), signal: AbortSignal.timeout?.(15000) })
      .catch(() => {}).finally(() => { kareSuruyor = false; });
  }

  function karsiyiAl(m) {
    if (m.ad) $("karsiAd").textContent = String(m.ad).slice(0, 60);
    karsi = m.oturum; karsiAcilis = m.acilis || 0; // yeni gelen ya da sayfasını yenileyen karşı taraf
    durum("Bağlanıyor…");
    baglantiKur();
  }

  async function ileti(m) {
    if (bitti || !m || m.oturum === oturum) return;
    if (m.rol === bilgi.rol) {
      // Aynı kişinin birden çok sekmesi açıksa yalnızca en yenisi kalır (arka planda uyuyan eski sekme dahil).
      if (m.acilis > acilis) bitir("Görüşme başka bir sekmede açıldı", "Bu sekmeyi kapatabilirsin.", false);
      return;
    }
    if (m.tur === "selam") {
      if (m.oturum === karsi) return gerekirseYinele();
      if ((m.acilis || 0) < karsiAcilis) return; // karşı tarafın unutulmuş eski sekmesi
      karsiyiAl(m);
      yolla("selam");
      if (bilgi.rol === "usta") await teklifEt();
      return;
    }
    // Teklif selamdan önce ulaştıysa onu da selam say.
    if (m.oturum !== karsi && m.tur === "sdp" && m.sdp?.type === "offer" && m.icin === oturum && (m.acilis || 0) >= karsiAcilis) karsiyiAl(m);
    if (m.oturum !== karsi) return;
    if (m.tur === "bitti") return bitir("Görüşme bitti", "Karşı taraf görüşmeden ayrıldı. USTAM'a dönebilirsin.", false);
    if (m.icin !== oturum || !pc) return;
    if (m.tur === "yenile" && bilgi.rol === "usta") return teklifEt(true);
    const p = pc;
    if (m.tur === "sdp") {
      if (m.sdp.type === "answer" && p.signalingState !== "have-local-offer") return; // yinelenen yanıt
      await p.setRemoteDescription(m.sdp);
      for (const a of bekleyenAdaylar.splice(0)) await p.addIceCandidate(a).catch(() => {});
      if (m.sdp.type === "offer") {
        await p.setLocalDescription(await p.createAnswer());
        await sdpYolla(p);
      }
    } else if (m.tur === "aday") {
      if (p.remoteDescription) await p.addIceCandidate(m.aday).catch(() => {}); else bekleyenAdaylar.push(m.aday);
    }
  }

  async function katil() {
    $("katil").disabled = true;
    try { akis = await medyaAc(); } catch (e) { $("aciklama").textContent = e.message; $("katil").disabled = false; return; }
    $("ben").srcObject = akis; aynaAyarla();
    $("kamera").hidden = $("cevir").hidden = $("ben").hidden = !akis.getVideoTracks().length;
    $("giris").hidden = true; $("gorusme").hidden = false;
    if (bilgi.gorusme) kareZamani = setInterval(() => { try { kareAl(); } catch (e) { console.error("kare", e); } }, Math.max(4, bilgi.kareSn || 5) * 1000);
    navigator.wakeLock?.request("screen").catch(() => {});
    const sb = window.supabase.createClient(bilgi.supabaseUrl, bilgi.anahtar, { auth: { persistSession: false, autoRefreshToken: false } });
    let sira = Promise.resolve(); // iletiler geliş sırasıyla işlenir
    kanal = sb.channel(bilgi.oda, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "ileti" }, ({ payload }) => { sira = sira.then(() => ileti(payload)).catch((e) => console.error("ileti", e)); });
    kanal.subscribe((s) => {
      if (bitti) return;
      if (s === "SUBSCRIBED") {
        if (!karsi) durum("Karşı taraf bekleniyor…");
        yolla("selam");
        clearInterval(selamZamani);
        selamZamani = setInterval(() => { if (pc?.connectionState !== "connected") yolla("selam"); }, 3000);
      } else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT") { if (pc?.connectionState !== "connected") durum("Sunucuya bağlanılamadı, yeniden deneniyor…"); }
    });
  }

  const aynaAyarla = () => $("ben").classList.toggle("ayna", akis.getVideoTracks()[0]?.getSettings().facingMode !== "environment");

  function ackapa(dugme, izler, acik, kapali) {
    const yeni = dugme.getAttribute("aria-pressed") !== "true";
    izler.forEach((t) => { t.enabled = yeni; });
    dugme.setAttribute("aria-pressed", String(yeni));
    dugme.querySelector("small").textContent = yeni ? acik : kapali;
  }

  async function kamerayiCevir() {
    const eski = akis.getVideoTracks()[0]; if (!eski) return;
    const d = $("cevir"); d.disabled = true;
    const hedef = yon === "user" ? "environment" : "user";
    const ac = async (y) => (await navigator.mediaDevices.getUserMedia({ video: video(y) })).getVideoTracks()[0];
    eski.stop(); // çoğu telefon iki kamerayı aynı anda açamaz
    try {
      let yeni;
      try { yeni = await ac(hedef); yon = hedef; } catch { yeni = await ac(yon); }
      yeni.enabled = $("kamera").getAttribute("aria-pressed") === "true";
      akis.removeTrack(eski); akis.addTrack(yeni);
      await pc?.getSenders().find((s) => s.track === eski || s.track?.kind === "video")?.replaceTrack(yeni);
      $("ben").srcObject = akis; aynaAyarla();
    } catch { durum("Kamera açılamadı"); } finally { d.disabled = false; }
  }

  function bitir(baslik, aciklama, haberVer = true) {
    if (bitti) return;
    bitti = true;
    clearInterval(selamZamani); clearInterval(kareZamani); clearTimeout(kopmaZamani); clearTimeout(uyariZamani);
    const k = kanal;
    if (haberVer) Promise.resolve(yolla("bitti")).finally(() => k?.unsubscribe()); else k?.unsubscribe();
    pc?.close(); akis?.getTracks().forEach((t) => t.stop());
    ekran(baslik, aciklama);
  }

  $("katil").onclick = katil;
  $("mikrofon").onclick = (e) => ackapa(e.currentTarget, akis.getAudioTracks(), "Mikrofon açık", "Mikrofon kapalı");
  $("kamera").onclick = (e) => ackapa(e.currentTarget, akis.getVideoTracks(), "Kamera açık", "Kamera kapalı");
  $("cevir").onclick = kamerayiCevir;
  $("kapat").onclick = () => bitir("Görüşme bitti", "USTAM'a dönüp “Görüşme bitti”ye basabilirsin. Yeniden katılmak için sayfayı yenile.");
  hazirla();
})();
