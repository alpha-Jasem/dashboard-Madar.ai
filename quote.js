/* مولّد عروض الأسعار — الأسعار بالريال
   المصادر: nabrah.ai/en/pricing و أسعار ميتا للسعودية من 1 أكتوبر 2026 (راجعها دوريًا) */
(function (root) {
  const PLANS = [
    { key: 'starter', name: 'الأساسية', cost: 100, credits: 140000 },
    { key: 'growth',  name: 'النمو',    cost: 350, credits: 550000 },
    { key: 'scale',   name: 'التوسع',   cost: 850, credits: 1550000 },
  ];
  const CREDITS = { minute: 1000, chat: 600 };
  const META = { service: 0.0401, utility: 0.0401, marketing: 0.2159, freeService: 1000 };
  const VAT = 0.15;
  const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const num = v => Math.max(0, Number(v) || 0);

  function compute(i) {
    const mult = 1 + num(i.markup) / 100;
    const minutes = num(i.minutes), chats = num(i.chats);
    const credits = minutes * CREDITS.minute + chats * CREDITS.chat;
    const plan = PLANS.find(p => p.credits >= credits) || null;
    if (!plan) return { plan: null, credits };
    const numbers = Math.max(1, Math.round(num(i.numbers)));
    const lines = [{
      label: 'اشتراك وكيل مدار (صوتي وواتساب) — باقة ' + plan.name,
      detail: 'يغطي ' + minutes.toLocaleString('en') + ' دقيقة مكالمات و' + chats.toLocaleString('en') + ' محادثة شهريًا',
      qty: 1, unit: r2(plan.cost * mult), cost: plan.cost,
    }];
    const msg = (label, detail, qty, meta) => {
      if (i.metaByClient || qty <= 0) return;
      lines.push({ label, detail, qty, unit: r2(meta * mult), cost: r2(qty * meta) });
    };
    msg('رسائل خدمة العملاء على واتساب', 'بعد أول ' + (META.freeService * numbers).toLocaleString('en') + ' رد مجاني شهريًا',
        Math.max(0, num(i.service) - META.freeService * numbers), META.service);
    msg('رسائل خدمية (تأكيد وتذكير)', 'قوالب Utility', num(i.utility), META.utility);
    msg('رسائل الحملات الإعلانية', 'قوالب Marketing', num(i.marketing), META.marketing);
    lines.forEach(l => { l.total = r2(l.qty * l.unit); });

    const months = Math.max(1, Math.round(num(i.months)));
    const vatRate = i.vat ? VAT : 0;
    const monthly = r2(lines.reduce((s, l) => s + l.total, 0));
    const cost = r2(lines.reduce((s, l) => s + l.cost, 0));
    const setup = r2(num(i.setup));
    const contract = r2(monthly * months + setup);
    return {
      plan, credits, lines, months, setup, monthly, cost, profit: r2(monthly - cost),
      monthlyVat: r2(monthly * vatRate), monthlyTotal: r2(monthly * (1 + vatRate)),
      contract, contractVat: r2(contract * vatRate), contractTotal: r2(contract * (1 + vatRate)),
      spare: plan.credits - credits,
    };
  }

  if (typeof module !== 'undefined') { module.exports = { compute, PLANS }; return; }

  const $ = id => document.getElementById(id);
  const money = n => n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const FIELDS = ['client', 'contact', 'minutes', 'chats', 'service', 'utility', 'marketing', 'numbers', 'months', 'setup', 'markup', 'vat', 'metaByClient'];
  const KEY = 'madar_crm_quote_draft';
  let number = '';

  const read = () => Object.fromEntries(FIELDS.map(f => {
    const el = $('q-' + f); return [f, el.type === 'checkbox' ? el.checked : el.value];
  }));

  function render() {
    const i = read();
    localStorage.setItem(KEY, JSON.stringify(i));
    const q = compute(i);
    $('q-print').disabled = !q.plan || !i.client.trim();
    if (!q.plan) {
      $('q-internal').innerHTML = '<b>الاستهلاك أكبر من باقة التوسع</b> (' + q.credits.toLocaleString('en') + ' نقطة). اطلب من نبرة سعر Enterprise.';
      $('q-doc').innerHTML = '';
      return;
    }
    $('q-internal').innerHTML =
      '<div class="page-title" style="font-size:.85rem">داخلي — لا يظهر للعميل</div>' +
      '<div>باقة نبرة: <b>' + q.plan.key + '</b> — ' + money(q.plan.cost) + ' ر.س، المتبقي ' + q.spare.toLocaleString('en') + ' نقطة</div>' +
      '<div>التكلفة الشهرية: <b>' + money(q.cost) + '</b> · البيع: <b>' + money(q.monthly) + '</b> · الربح: <b>' + money(q.profit) + '</b> ر.س (قبل الضريبة)</div>';

    const today = new Date(), until = new Date(today.getTime() + 14 * 864e5);
    const day = d => d.toLocaleDateString('en-GB');
    const row = (a, b, strong) => '<tr' + (strong ? ' class="q-strong"' : '') + '><td colspan="3">' + a + '</td><td>' + b + '</td></tr>';
    $('q-doc').innerHTML =
      '<div class="q-head"><div><div class="q-brand">Madar Software</div><div>مؤسسة جاسم حسن زيد الطبيشي للتجارة</div><div dir="ltr">0546666005</div></div>' +
      '<div><h2>عرض سعر</h2><div dir="ltr">' + number + '</div><div>التاريخ: ' + day(today) + '</div><div>صالح حتى: ' + day(until) + '</div></div></div>' +
      '<p class="q-to">السادة / <b>' + esc(i.client || '—') + '</b>' + (i.contact ? ' — ' + esc(i.contact) : '') + '</p>' +
      '<table><thead><tr><th>البند (شهريًا)</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي (ر.س)</th></tr></thead><tbody>' +
      q.lines.map(l => '<tr><td><b>' + l.label + '</b><small>' + l.detail + '</small></td><td>' + l.qty.toLocaleString('en') + '</td><td>' + money(l.unit) + '</td><td>' + money(l.total) + '</td></tr>').join('') +
      row('المجموع الشهري', money(q.monthly)) +
      (i.vat ? row('ضريبة القيمة المضافة 15%', money(q.monthlyVat)) : '') +
      row('الإجمالي الشهري', money(q.monthlyTotal), true) +
      (q.setup ? row('رسوم التأسيس (مرة واحدة، قبل الضريبة)', money(q.setup)) : '') +
      row('قيمة العقد لمدة ' + q.months + ' شهر' + (i.vat ? ' شاملة الضريبة' : ''), money(q.contractTotal), true) +
      '</tbody></table>' +
      '<ul><li>كميات المكالمات والمحادثات والرسائل تقديرية، ويحاسب الزائد حسب الاستهلاك الفعلي أو بالترقية للباقة الأعلى.</li>' +
      (i.metaByClient ? '<li>رسوم رسائل واتساب تدفع من العميل إلى شركة Meta مباشرة ولا تدخل في هذا العرض.</li>'
                      : '<li>أسعار رسائل واتساب مبنية على تسعيرة Meta الحالية، وتتغير إذا غيرتها Meta.</li>') +
      '<li>لا يشمل العرض رقم الهاتف ورسوم الاتصال من مزود الاتصالات.</li></ul>';
  }

  root.initQuote = function () {
    if (!number) {
      number = 'MQ-' + new Date().toISOString().slice(0, 16).replace(/\D/g, '');
      let saved = {};
      try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
      FIELDS.forEach(f => {
        const el = $('q-' + f);
        if (f in saved) el[el.type === 'checkbox' ? 'checked' : 'value'] = saved[f];
        el.addEventListener('input', render);
      });
      $('q-print').addEventListener('click', () => window.print());
    }
    $('q-leads').innerHTML = leads.map(l => '<option value="' + esc(l.company_name) + '">').join('');
    render();
  };
})(typeof window !== 'undefined' ? window : globalThis);
