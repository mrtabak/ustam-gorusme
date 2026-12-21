// USTAM görüntülü görüşme (WebRTC). Usta her zaman teklif eden taraftır; böylece iki taraf aynı anda teklif üretmez.
// İletiler Supabase Realtime'da tahmin edilemez adlı bir kanaldan geçer; ses ve görüntü oradan GEÇMEZ.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const oturum = crypto.randomUUID();
  let bilgi, kanal, akis, pc = null, karsi = null, bekleyenAdaylar = [], yon = "environment";
  let bitti = false, selamZamani, kopmaZamani, uyariZamani, yenidenDeneme = 0;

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
    $("aciklama").textContent = "Katılınca tarayıcı kamera ve mikrofon izni isteyecek. Görüşme kaydedilmez.";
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

  const yolla = (tur, veri = {}) => kanal?.send({ type: "broadcast", event: "ileti", payload: { tur, rol: bilgi.rol, ad: bilgi.ad, oturum, ...veri } });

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

  function baglanamadi() {
    if (!bitti && pc?.connectionState !== "connected") durum("Bağlanamadı. İki taraf da Wi-Fi'ye geçip sayfayı yenilesin.");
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
    yolla("sdp", { icin: karsi, sdp: { type: p.localDescription.type, sdp: p.localDescription.sdp } });
  }

  async function ileti(m) {
    if (bitti || !m || m.oturum === oturum) return;
    if (m.rol === bilgi.rol) {
      if (m.tur === "selam" && m.ilk) bitir("Görüşme başka bir sekmede açıldı", "Bu sekmeyi kapatabilirsin.", false);
      return;
    }
    if (m.tur === "selam") {
      if (m.ad) $("karsiAd").textContent = String(m.ad).slice(0, 60);
      if (m.oturum === karsi) return;
      karsi = m.oturum; // yeni gelen ya da sayfasını yenileyen karşı taraf
      durum("Bağlanıyor…");
      baglantiKur();
      yolla("selam");
      if (bilgi.rol === "usta") await teklifEt();
      return;
    }
    if (m.oturum !== karsi) return;
    if (m.tur === "bitti") return bitir("Görüşme bitti", "Karşı taraf görüşmeden ayrıldı. USTAM'a dönebilirsin.", false);
    if (m.icin !== oturum || !pc) return;
    if (m.tur === "yenile" && bilgi.rol === "usta") return teklifEt(true);
    const p = pc;
    if (m.tur === "sdp") {
      await p.setRemoteDescription(m.sdp);
      for (const a of bekleyenAdaylar.splice(0)) await p.addIceCandidate(a).catch(() => {});
      if (m.sdp.type === "offer") {
        await p.setLocalDescription(await p.createAnswer());
        yolla("sdp", { icin: karsi, sdp: { type: p.localDescription.type, sdp: p.localDescription.sdp } });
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
    navigator.wakeLock?.request("screen").catch(() => {});
    const sb = window.supabase.createClient(bilgi.supabaseUrl, bilgi.anahtar, { auth: { persistSession: false, autoRefreshToken: false } });
    let sira = Promise.resolve(); // iletiler geliş sırasıyla işlenir
    kanal = sb.channel(bilgi.oda, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "ileti" }, ({ payload }) => { sira = sira.then(() => ileti(payload)).catch((e) => console.error("ileti", e)); });
    let ilk = true;
    kanal.subscribe((s) => {
      if (bitti) return;
      if (s === "SUBSCRIBED") {
        if (!karsi) durum("Karşı taraf bekleniyor…");
        yolla("selam", { ilk }); ilk = false;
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
    clearInterval(selamZamani); clearTimeout(kopmaZamani); clearTimeout(uyariZamani);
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
