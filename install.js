// หน้าเปิดแอปจากลิงก์/QR: Android → Chrome · iOS → Safari แล้วติดตั้งลงหน้าจอ
(() => {
  const $ = id => document.getElementById(id);
  const ua = navigator.userAgent, q = new URLSearchParams(location.search);
  const android = /Android/i.test(ua);
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);   // iPad แจ้งตัวเป็น Mac
  const inApp = /FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|TikTok|musical_ly|BytedanceWebview|Twitter|GSA\//i.test(ua);
  const chrome = android && /Chrome\//.test(ua) && !inApp && !/; wv\)|Version\/|SamsungBrowser|EdgA|OPR\/|Firefox|HuaweiBrowser|MiuiBrowser|VivoBrowser|HeyTapBrowser|DuckDuckGo|YaBrowser|UCBrowser/i.test(ua);
  const safari = ios && /Version\/[\d.]+.*Safari\//.test(ua) && !inApp && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|YaBrowser|Brave/i.test(ua);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const right = chrome || safari, name = android ? 'Chrome' : 'Safari';
  const page = location.origin + '/install';

  const V = window.NFC_VERSION; if (V) $('ver').textContent = 'NFC v' + V.version;
  const say = t => { $('msg').textContent = t; };
  const steps = list => { $('steps').innerHTML = list.map(s => `<li>${s}</li>`).join(''); $('steps').hidden = false; $('steps').scrollIntoView({ block: 'nearest' }); };

  /* ---------- เปิดด้วยเบราว์เซอร์หลักของ OS ---------- */
  const browserUrl = () => android
    ? `intent://${location.host}/install#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(page + '?stay=1')};end`
    : 'x-safari-' + page;
  const stuck = () => {
    if (document.hidden) return;
    say(`ถ้า ${name} ยังไม่เปิด ให้เปิดเองตามนี้`);
    steps(['แตะเมนู <b>⋯</b> หรือ <b>⋮</b> ที่มุมจอ', `เลือก <b>เปิดในเบราว์เซอร์</b> (Open in browser)`, `ถ้าไม่มี ให้คัดลอกลิงก์ไปวางใน ${name}`]);
  };
  const openBrowser = () => { location.href = browserUrl(); setTimeout(stuck, 2500); };

  /* ---------- ติดตั้งลงหน้าจอ ---------- */
  let prompt = null, installed = false, waiting = false;
  // ติดตั้งเสร็จแล้ว → ปุ่มเปิดแอปแทนปุ่มติดตั้ง (intent แบบไม่ระบุแอป ให้ Android เลือกแอป NFC ที่ติดตั้งไว้)
  const showOpen = () => {
    if (installed) return; installed = true;
    say('ติดตั้งแล้ว ✅ เปิดจากไอคอน NFC บนหน้าจอหลักได้เลย');
    $('go-install').hidden = $('steps').hidden = $('go-web').hidden = true;
    $('go-app').href = `intent://${location.host}/#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=${encodeURIComponent(location.origin + '/')};end`;
    $('go-app').hidden = false;
  };
  // ถาม Chrome ว่าแอปอยู่ในเครื่องแล้วหรือยัง (อาศัย related_applications ใน manifest.json)
  const check = async () => { try { if ((await navigator.getInstalledRelatedApps?.())?.length) showOpen(); } catch {} return installed; };
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; });
  // appinstalled มาตอนกดยอมรับ แอปจริงเสร็จช้ากว่าหลายวินาที จึงรอจนตรวจเจอก่อนขึ้นปุ่มเปิด
  addEventListener('appinstalled', async () => {
    if (waiting || installed) return; waiting = true;
    say('กำลังติดตั้ง… รอสักครู่'); $('go-install').hidden = $('steps').hidden = true;
    for (let i = 0; i < 20 && !(await check()); i++) await new Promise(r => setTimeout(r, 1500));
    waiting = false;
    if (!installed) { say('ถ้าเห็นไอคอน NFC บนหน้าจอหลักแล้ว แตะเพื่อเปิดแอปได้เลย'); $('go-install').hidden = false; }
  });
  $('go-install').onclick = async () => {
    if (prompt) { const p = prompt; prompt = null; p.prompt(); await p.userChoice; return; }
    if (ios) return steps(['แตะปุ่ม <b>แชร์</b> <span class="ios-share" aria-hidden="true"></span> ของ Safari<br><small>ถ้าไม่เห็น ให้แตะ <b>⋯</b> ข้างช่องที่อยู่เว็บก่อน</small>',
      'เลื่อนลง แตะ <b>เพิ่มไปยังหน้าจอโฮม</b><br><small>Add to Home Screen</small>', 'แตะ <b>เพิ่ม</b> (Add) มุมขวาบน',
      'กลับหน้าจอโฮม แตะไอคอน <b>NFC</b> เพื่อเปิดแอป<br><small>ครั้งแรกต้องเข้าสู่ระบบอีกครั้ง</small>']);
    steps(['แตะเมนู <b>⋮</b> ของเบราว์เซอร์', 'แตะ <b>ติดตั้งแอป</b> หรือ <b>เพิ่มลงในหน้าจอหลัก</b>', 'กลับหน้าจอหลัก แตะไอคอน <b>NFC</b> เพื่อเปิดแอป']);
  };

  $('go-browser').onclick = openBrowser;
  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(page); $('copy').textContent = 'คัดลอกแล้ว ✅'; }
    catch { window.getSelection().removeAllRanges(); $('copy').textContent = page; }   // คัดลอกเองไม่ได้ → แสดงลิงก์ให้กดค้าง
  };

  if (!android && !ios) { say('สแกนด้วยมือถือเพื่อเปิดหรือติดตั้งแอป'); $('qr').hidden = false; $('go-web').textContent = 'ใช้ในเบราว์เซอร์นี้'; return; }
  if (standalone) { say('ติดตั้งแอปบนเครื่องนี้แล้ว ✅'); $('go-browser').textContent = `เปิดใน ${name}`; $('go-browser').hidden = false; $('go-app').textContent = 'กลับเข้าแอป'; $('go-app').hidden = false; $('go-web').hidden = true; return; }
  if (right || q.has('stay')) { $('go-install').hidden = false; if (!right) say(`เปิด ${name} ไม่ได้ ใช้เบราว์เซอร์นี้แทนได้`);
    if (android) { check(); document.addEventListener('visibilitychange', () => { if (!document.hidden && !waiting) check(); }); }
    return; }

  $('go-browser').textContent = `เปิดด้วย ${name}`; $('go-browser').hidden = false; $('copy').hidden = false;
  say(`กำลังเปิดด้วย ${name}…`);
  let tried = false; try { tried = !!sessionStorage.getItem('nfc_open'); sessionStorage.setItem('nfc_open', '1'); } catch {}
  if (tried) say(`แตะปุ่มเพื่อเปิดด้วย ${name}`); else openBrowser();   // เปิดเองครั้งเดียว กันวนซ้ำ
})();
