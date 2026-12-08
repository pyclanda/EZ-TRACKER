'use strict';

/* =========================================================
   Трекер похудения — мини-приложение Telegram
   Данные хранятся в облаке Telegram (CloudStorage).
   Вне Telegram (для проверки в браузере) — в localStorage.
   ========================================================= */

/* ---------- Telegram ---------- */
const tg = window.Telegram ? window.Telegram.WebApp : null;
const inTelegram = !!(tg && tg.initData);
const cloudOk = !!(inTelegram && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9') && tg.CloudStorage);

if (tg) {
  tg.ready();
  tg.expand();
  if (inTelegram && tg.isVersionAtLeast('6.1')) {
    try { tg.setHeaderColor('secondary_bg_color'); tg.setBackgroundColor('secondary_bg_color'); } catch (e) { /* старый клиент */ }
  }
}

function haptic(type) {
  try {
    if (!inTelegram || !tg.HapticFeedback) return;
    if (type === 'success' || type === 'error' || type === 'warning') tg.HapticFeedback.notificationOccurred(type);
    else tg.HapticFeedback.impactOccurred(type || 'light');
  } catch (e) { /* нет вибрации */ }
}

function confirmBox(msg) {
  return new Promise((resolve) => {
    if (inTelegram && tg.isVersionAtLeast('6.2')) tg.showConfirm(msg, (ok) => resolve(!!ok));
    else resolve(window.confirm(msg));
  });
}

/* ---------- Хранилище ---------- */
const LS = 'wt_';

const Store = {
  async loadAll() {
    const local = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LS)) local[k.slice(LS.length)] = localStorage.getItem(k);
    }
    if (!cloudOk) return local;
    try {
      const keys = await new Promise((res, rej) => tg.CloudStorage.getKeys((e, k) => (e ? rej(e) : res(k || []))));
      const out = {};
      for (let i = 0; i < keys.length; i += 50) {
        const chunk = keys.slice(i, i + 50);
        const vals = await new Promise((res, rej) => tg.CloudStorage.getItems(chunk, (e, v) => (e ? rej(e) : res(v || {}))));
        Object.assign(out, vals);
      }
      // то, что записалось локально, но не долетело до облака, — досылаем
      for (const k in local) {
        if (!(k in out)) { out[k] = local[k]; this.set(k, local[k]); }
      }
      return out;
    } catch (e) {
      console.warn('CloudStorage недоступно, работаю локально', e);
      this.loadFailed = true;
      return local;
    }
  },
  set(k, v) {
    try { localStorage.setItem(LS + k, v); } catch (e) { /* переполнено */ }
    if (cloudOk) tg.CloudStorage.setItem(k, v, (e) => { if (e) console.warn('cloud set', k, e); });
  },
  remove(k) {
    localStorage.removeItem(LS + k);
    if (cloudOk) tg.CloudStorage.removeItem(k, () => {});
  },
};

/* ---------- Даты ---------- */
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayKey = () => keyOf(new Date());
const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const daysBetween = (a, b) => Math.round((parseKey(b) - parseKey(a)) / 86400000);
const weekStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const shortDate = (k) => { const d = parseKey(k); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}`; };
const humanDate = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;

/* ---------- Форматирование ---------- */
const fmt1 = (n) => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');
const fmtInt = (n) => Math.round(n).toLocaleString('ru-RU');
const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + fmt1(Math.abs(n));
const parseNum = (s) => parseFloat(String(s).replace(',', '.').replace(/\s/g, ''));

/* ---------- План ---------- */
const EXERCISES = [
  { name: 'Приседания', reps: '12–15 раз', hint: 'Можно садиться на стул и вставать. Колени смотрят туда же, куда носки.' },
  { name: 'Отжимания', reps: 'сколько сможешь', hint: 'Тяжело с пола — отжимайся от стола или с колен. Это не читерство.' },
  { name: 'Ягодичный мост', reps: '15 раз', hint: 'Лёжа на спине, ноги согнуты. Поднимай таз и сжимай ягодицы наверху.' },
  { name: 'Тяга рюкзака', reps: '12 раз', hint: 'Рюкзак с книгами. Наклон вперёд, спина прямая, тяни к поясу.' },
  { name: 'Планка', reps: '20–40 секунд', hint: 'Тело ровное, живот напряжён. Тяжело — стой на коленях.' },
];
const ROUNDS = 3;
const TOTAL_SETS = EXERCISES.length * ROUNDS;
const WORKOUT_DAYS = [1, 3, 5]; // пн, ср, пт (getDay)
const REST_SECONDS = 60;

const TIPS = [
  'Сок разбавляй водой пополам, а лучше замени на воду с лимоном. Литр сока — это около 450 ккал.',
  'Еда готова — сначала разложи свою порцию, остальное сразу убери в контейнер на завтра.',
  'Масло отмеряй ложкой: одна столовая ложка — около 120 ккал.',
  'Половину тарелки — овощами, четверть — белок, четверть — гарнир.',
  'Ешь медленно, 15–20 минут. Сытость приходит с опозданием.',
  'Белок в каждый приём пищи: мясо, яйца, творог, рыба. С ним меньше хочется жрать.',
  'Вес скачет на ±1 кг из-за воды и соли. Смотри на среднее за неделю, а не на один день.',
  'Захотелось перекусить — сначала выпей стакан воды и подожди 10 минут.',
  'Недосып усиливает голод. Сон — тоже часть похудения.',
  'Запекай, туши, готовь на гриле — вкусно и без лишнего масла.',
  'Соусы на йогурте вместо майонеза — вкус есть, калорий в разы меньше.',
  'Прогулка после ужина — лёгкие 2–3 тысячи шагов.',
  'Не обязательно идеально. Один срыв ничего не ломает — просто продолжай со следующего приёма пищи.',

  // напитки
  'Газировка без сахара или вода с лаймом и мятой — почти та же радость, что от сока, но без 100 г сахара на литр.',
  'Кофе с сиропом и сливками может весить как обед. Пей чёрный или с молоком без сахара.',
  'Алкоголь — это калории плюс аппетит. Бокал пива ≈ 200 ккал, а после него тянет на чипсы.',
  'Держи бутылку воды на столе, на виду. Что видишь — то и пьёшь.',
  'Холодный несладкий чай с лимоном — отличная замена соку из пакета летом и зимой.',
  'Стакан воды перед каждым приёмом пищи — простой способ съесть чуть меньше.',

  // готовка — ты в этом силён
  'Пробуешь блюдо, пока готовишь? Эти «пробы» могут тянуть на целый перекус. Пробуй чайной ложкой.',
  'Специи, чеснок, лимон, зелень — вкус без калорий. Чем вкуснее приправишь, тем меньше нужно масла и сыра.',
  'Купи кухонные весы. Неделю повзвешивай порции — и потом будешь видеть калории на глаз.',
  'Масло из бутылки-распылителя: один пшик вместо полуложки, а сковорода всё равно смазана.',
  'Антипригарная сковорода позволяет жарить почти без масла.',
  'Курица, индейка, рыба, яйца, творог, фасоль — твоя база белка. Из них можно сделать сотню вкусных блюд.',
  'Сыр — вкусный, но калорийный: 100 г ≈ 350 ккал. Натри немного сверху вместо толстых кусков.',
  'Готовь на 2–3 дня вперёд и раскладывай по контейнерам. Еда под рукой = меньше соблазна заказать доставку.',
  'Сметану и майонез в соусах можно заменить греческим йогуртом — вкус почти тот же.',
  'Делай супы: тарелка овощного супа сытная и лёгкая, а тебе как повару есть где разгуляться.',
  'Запечённые овощи с травами и каплей масла — отличный гарнир вместо макарон через день.',
  'Котлеты можно запекать в духовке, а не жарить — минус лишнее масло, вкус остаётся.',
  'Готовишь пасту или рис — отмеряй сухой продукт: порция ≈ 70–80 г сухого.',
  'Своя шаурма или бургер дома в разы легче фастфуда: нежирное мясо, много овощей, соус на йогурте.',
  'Попробуй готовить «на двоих» и сразу отдавать вторую порцию в холодильник на завтра.',

  // еда и сытость
  'Овощи и белок насыщают лучше, чем хлеб и сладкое при той же калорийности.',
  'Завтрак с белком — яйца, творог, омлет — помогает дольше не хотеть есть.',
  'Не ходи в магазин голодным: в корзину сами прыгают чипсы и печенье.',
  'Перекус, если нужен: яблоко, творог, кефир, огурец, горсть ягод — а не булка.',
  'Орехи полезны, но калорийны: горсть ≈ 200 ккал. Отсыпай, а не ешь из пакета.',
  'Ешь за столом, а не у компа или телефона. Отвлечёшься — съешь больше и не заметишь.',
  'Маленькая тарелка — визуально полная порция. Мозг ведётся.',
  'Чувствуешь сытость — остановись, даже если на тарелке осталось. Доешь завтра.',
  'Хочется сладкого после еды? Подожди 15 минут — желание часто проходит само.',
  'Сладкое не запрещено. Просто сделай его маленьким и запланированным, а не «вся пачка вечером».',
  'Хлеб не враг. Враг — пять кусков к каждому блюду.',
  'Фрукты лучше сока: в них клетчатка, они насыщают, а пьётся сок незаметно.',
  'Поздний ужин сам по себе не толстит — толстят лишние калории. Но вечером проще переесть, так что держи порцию.',
  'Квашеная капуста, огурцы, помидоры — почти ноль калорий и хрустят. Хороший объём к любому блюду.',
  'Запивай еду водой, а не сладким — и не пей калории.',
  'Заказываешь доставку — выбирай боул, поке, гриль с овощами, а не пиццу и роллы в темпуре.',

  // живот и мифы
  'Пресс не сжигает жир на животе. Живот уходит вместе с общим весом — дефицит калорий и время.',
  'Нет «жиросжигающих» продуктов. Ни имбирь, ни грейпфрут, ни зелёный чай не сделают работу за дефицит.',
  'Детокс-чаи и «таблетки для похудения» — трата денег. Вес на них уходит водой и возвращается.',
  'Живот обычно уходит последним. Не расстраивайся, если сначала худеет лицо — значит, процесс идёт.',
  'Замерь талию сантиметром на уровне пупка раз в неделю. Иногда вес стоит, а талия уходит.',
  'Голодовки и 1000 ккал в день ведут к срыву и потере мышц. Медленно — значит надолго.',

  // движение
  'Лестница вместо лифта — бесплатный тренажёр.',
  'Говоришь по телефону — ходи. Пять звонков = тысяча шагов.',
  'Выйди на одну остановку раньше и пройди пешком.',
  'Не хочется тренироваться — пообещай себе только 5 минут. Обычно потом доделываешь всю тренировку.',
  'Включи плейлист на 20 минут и делай тренировку, пока он играет.',
  'Мышцы болят на следующий день после тренировки — это нормально. Сустав болит — повод остановиться.',
  'Чем больше мышц, тем больше калорий ты тратишь даже в покое. Силовые — не только для красоты.',
  'Шаги — самый недооценённый способ худеть: 10 000 шагов — это примерно 300–500 ккал, в зависимости от веса.',

  // сон и голова
  'Спать 7–8 часов — реально часть плана. Недосып повышает голод и тягу к сладкому.',
  'Телефон за час до сна — меньше ночных перекусов и лучше сон.',
  'Ешь от скуки? Найди замену: прогулка, душ, игра, позвонить другу.',
  'Стресс заедается легко. Заметить это — уже половина победы.',
  'Записывай вес даже в «плохие» дни. Пропуски — способ спрятаться от реальности.',
  'Сравнивай себя с собой месяц назад, а не с моделями в интернете.',
  'Сделай фото в полный рост сейчас. Через пару месяцев сравнишь — весы не покажут того, что покажет фото.',
  'Каждый отказ от сока или добавки — маленькая победа. Из них и складывается результат.',
  'Похудение — это не диета на месяц, а новые привычки. Меняй по одной, а не всё сразу.',
  'Минус 0,5 кг в неделю — это минус 13 кг за полгода. Медленно, но очень заметно.',
  'Праздник или гости — не повод срываться на неделю. Один вечер, и снова в режим.',
];

// Значения по умолчанию нужны только для старых профилей без какого-то поля.
// Новый человек заполняет свои данные на экране первого запуска.
const DEFAULT_PROFILE = {
  sex: 'm',
  age: 19,
  height: 179,
  startWeight: 98,
  goalWeight: 85,
  waterGoal: 2500,
  stepsGoal: 10000,
  startDate: todayKey(),
};

/* ---------- Состояние ---------- */
let profile = { ...DEFAULT_PROFILE };
let days = {}; // 'YYYY-MM-DD' -> { w, water, steps, wo: ['0-1', ...] }
let currentTab = 'today';
let chartRange = 30;
let restLeft = 0;
let restTimer = null;
let needsSetup = false; // новый человек — показываем экран первого запуска
let setupSex = null;
let myFoods = []; // свои продукты: { n, k, p } на 100 г
let foodMode = 'list'; // 'list' — из базы, 'manual' — своё блюдо
let foodSel = null; // выбранный продукт
let foodSugg = []; // текущие подсказки поиска

function day(k) {
  if (!days[k]) days[k] = { w: null, water: 0, steps: null, wo: [] };
  const d = days[k];
  if (!Array.isArray(d.wo)) d.wo = [];
  return d;
}
function saveDay(k) { Store.set('d_' + k, JSON.stringify(days[k])); }
function saveProfile() { Store.set('profile', JSON.stringify(profile)); }

/* ---------- Расчёты ---------- */
function weightEntries() {
  return Object.keys(days)
    .filter((k) => typeof days[k].w === 'number')
    .sort()
    .map((k) => ({ k, w: days[k].w }));
}

function avgAround(k, entries) {
  const end = parseKey(k);
  const start = addDays(end, -6);
  const xs = entries.filter((e) => { const d = parseKey(e.k); return d >= start && d <= end; });
  return xs.length ? xs.reduce((s, e) => s + e.w, 0) / xs.length : null;
}

function currentAvg() {
  const e = weightEntries();
  if (!e.length) return null;
  return avgAround(e[e.length - 1].k, e);
}

function lastWeight() {
  const e = weightEntries();
  return e.length ? e[e.length - 1].w : profile.startWeight;
}

function calcStreak() {
  let d = new Date();
  if (typeof day(keyOf(d)).w !== 'number') d = addDays(d, -1);
  let n = 0;
  while (days[keyOf(d)] && typeof days[keyOf(d)].w === 'number') { n++; d = addDays(d, -1); }
  return n;
}

const workoutDone = (k) => !!days[k] && Array.isArray(days[k].wo) && days[k].wo.length >= TOTAL_SETS;

function weekWorkouts() {
  const ws = weekStart(new Date());
  let n = 0;
  for (let i = 0; i < 7; i++) if (workoutDone(keyOf(addDays(ws, i)))) n++;
  return n;
}

function nutrition() {
  const w = currentAvg() || lastWeight();
  const male = profile.sex !== 'f';
  // формула Миффлина — Сан Жеора, малоподвижный образ жизни
  const bmr = 10 * w + 6.25 * profile.height - 5 * profile.age + (male ? 5 : -161);
  const tdee = bmr * 1.2;
  const floor = male ? 1500 : 1200; // ниже — уже вредно
  return {
    tdee: Math.round(tdee / 50) * 50,
    target: Math.max(floor, Math.round((tdee - 450) / 50) * 50),
    floor,
    protein: Math.round((profile.goalWeight * (male ? 1.7 : 1.5)) / 5) * 5,
  };
}

function healthyRange(heightCm) {
  const m = heightCm / 100;
  return { lo: Math.round(18.5 * m * m), hi: Math.round(24.9 * m * m) };
}

function suggestGoal(weight, heightCm) {
  const { hi } = healthyRange(heightCm);
  if (weight <= hi) return Math.round(weight * 10) / 10; // уже в норме — держать вес
  return Math.round(Math.max(hi, weight * 0.9)); // первая цель: −10% или верх нормы
}

const escapeHTML = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function forecast() {
  const all = weightEntries();
  const from = keyOf(addDays(new Date(), -27));
  const xs = all.filter((e) => e.k >= from);
  if (xs.length < 6 || daysBetween(xs[0].k, xs[xs.length - 1].k) < 10) return null;
  const n = xs.length;
  const X = xs.map((e) => daysBetween(xs[0].k, e.k));
  const Y = xs.map((e) => e.w);
  const mx = X.reduce((a, b) => a + b, 0) / n;
  const my = Y.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (X[i] - mx) * (Y[i] - my); den += (X[i] - mx) ** 2; }
  const slope = den ? num / den : 0; // кг в день
  const perWeek = slope * 7;
  const now = currentAvg();
  if (slope >= -0.005 || now == null) return { perWeek, date: null };
  const left = (now - profile.goalWeight) / -slope;
  if (left <= 0) return { perWeek, date: null, reached: true };
  if (left > 1000) return { perWeek, date: null };
  return { perWeek, date: addDays(new Date(), Math.round(left)) };
}

/* ---------- UI helpers ---------- */
const $ = (s) => document.querySelector(s);
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
const pct = (v, goal) => Math.max(0, Math.min(100, goal ? (v / goal) * 100 : 0));

function weekDotsHTML() {
  const ws = weekStart(new Date());
  const tk = todayKey();
  const cells = WD.map((name, i) => {
    const k = keyOf(addDays(ws, i));
    const plan = WORKOUT_DAYS.includes((i + 1) % 7);
    let state, icon, title;
    if (workoutDone(k)) { state = 'done'; icon = '✓'; title = 'тренировка сделана'; }
    else if (k < profile.startDate) { state = 'rest'; icon = '·'; title = 'до старта'; }
    else if (plan && k < tk) { state = 'missed'; icon = '✕'; title = 'тренировка пропущена'; }
    else if (plan) { state = 'plan'; icon = '💪'; title = 'день тренировки'; }
    else { state = 'rest'; icon = '—'; title = 'отдых'; }
    const isToday = k === tk;
    return `<div title="${name}: ${title}"><div class="wd ${isToday ? 'today' : ''}">${isToday ? 'сег.' : name}</div><div class="dot ${state}">${icon}</div></div>`;
  }).join('');
  return `<div class="week">${cells}</div>
    <div class="week-legend"><span><b class="lg done">✓</b>сделано</span><span><b class="lg plan">💪</b>по плану</span><span><b class="lg missed">✕</b>пропуск</span><span><b class="lg rest">—</b>отдых</span></div>`;
}

function kcalCardHTML() {
  const n = nutrition();
  const t = foodTotals(todayKey());
  const left = n.target - t.k;
  const st = kcalState(t.k, n.target);
  return `
    <div class="card">
      <div class="card-h"><span>🍽 Калории</span><span class="hint">${fmtInt(t.k)} / ${fmtInt(n.target)} ккал</span></div>
      <div class="bar"><i class="${st}" style="width:${pct(t.k, n.target)}%"></i></div>
      <div class="hint small" style="margin-top:6px">${t.k === 0 ? 'Пока ничего не записано.' : left >= 0 ? `Осталось ${fmtInt(left)} ккал · белок ${fmtInt(t.p)} из ~${n.protein} г` : `Перебор ${fmtInt(-left)} ккал. Не страшно — завтра ровнее.`}</div>
      <button class="btn" data-goto="food">Записать еду</button>
    </div>`;
}

function kcalBars() {
  const target = nutrition().target;
  const ws = [];
  for (let i = 6; i >= 0; i--) ws.push(addDays(new Date(), -i));
  const vals = ws.map((d) => foodTotals(keyOf(d)).k);
  const filled = vals.filter((v) => v > 0);
  const avg = filled.length ? filled.reduce((a, b) => a + b, 0) / filled.length : 0;
  const max = Math.max(target * 1.3, ...vals);
  return `<div class="bars kcal-bars">
      <div class="target-line" style="bottom:${(target / max) * 64 + 18}px"></div>
      ${ws.map((d, i) => {
        const v = vals[i];
        return `<div class="b" title="${fmtInt(v)} ккал"><div class="col"><i class="${kcalState(v, target)}" style="height:${Math.min(100, (v / max) * 100)}%"></i></div><div class="d">${WD[(d.getDay() + 6) % 7]}</div></div>`;
      }).join('')}
    </div>
    <div class="hint small" style="margin-top:8px">${filled.length ? `В среднем ${fmtInt(avg)} ккал в день (по дням с записями). Линия — твоя норма.` : 'Записывай еду во вкладке «Еда», и здесь появится картина за неделю.'}</div>`;
}

/* ---------- Вкладка «Сегодня» ---------- */
function renderToday() {
  const k = todayKey();
  const d = day(k);
  const entries = weightEntries();
  const prev = entries.filter((e) => e.k < k).pop();
  const wVal = typeof d.w === 'number' ? d.w : prev ? prev.w : profile.startWeight;
  const diff = typeof d.w === 'number' && prev ? d.w - prev.w : null;
  const dayN = Math.max(1, daysBetween(profile.startDate, k) + 1);
  const streak = calcStreak();
  const title = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

  const water = d.water || 0;
  const wg = profile.waterGoal;
  const glassesN = Math.max(1, Math.ceil(wg / 250));
  const filled = Math.floor(water / 250);
  let glasses = '';
  for (let i = 0; i < Math.max(glassesN, filled); i++) glasses += `<div class="glass ${i < filled ? 'full' : ''}"></div>`;

  const steps = d.steps || 0;
  const sg = profile.stepsGoal;

  const todayIsPlan = WORKOUT_DAYS.includes(new Date().getDay());
  let workoutBody;
  if (workoutDone(k)) workoutBody = `<div class="big-done">✅ Тренировка сделана</div>`;
  else if (d.wo.length) workoutBody = `<div class="muted small">Сделано подходов: ${d.wo.length} из ${TOTAL_SETS}</div><button class="btn" data-goto="workout">Продолжить</button>`;
  else if (todayIsPlan) workoutBody = `<div class="muted small">Сегодня по плану тренировка, около 20 минут.</div><button class="btn" data-goto="workout">Начать тренировку</button>`;
  else workoutBody = `<div class="muted small">Сегодня по плану отдых. Шаги никто не отменял 🙂</div>`;

  const tip = TIPS[(daysBetween('2026-01-01', k) % TIPS.length + TIPS.length) % TIPS.length];

  $('#tab-today').innerHTML = `
    <div class="head">
      <h1>${title}</h1>
      <div class="badges">
        <span class="badge">День <b>${dayN}</b></span>
        <span class="badge">🔥 Серия взвешиваний <b>${streak}</b></span>
        <span class="badge">💪 Неделя <b>${weekWorkouts()}/${WORKOUT_DAYS.length}</b></span>
      </div>
    </div>

    <div class="card">
      <div class="card-h"><span>⚖️ Вес</span><span class="hint">${typeof d.w === 'number' ? 'записан ✓' : 'утром, натощак'}</span></div>
      <div class="weight-row">
        <button class="round" data-action="w-step" data-v="-0.1">−</button>
        <div>
          <input id="w-input" class="big-input" inputmode="decimal" autocomplete="off" value="${fmt1(wVal)}">
          <div class="unit">кг</div>
        </div>
        <button class="round" data-action="w-step" data-v="0.1">+</button>
      </div>
      ${diff !== null ? `<div class="delta ${diff <= 0 ? 'good' : 'bad'}">${signed(diff)} кг с прошлого взвешивания</div>` : ''}
      <button class="btn" data-action="w-save">${typeof d.w === 'number' ? 'Обновить вес' : 'Записать вес'}</button>
    </div>

    ${kcalCardHTML()}

    <div class="card">
      <div class="card-h"><span>💧 Вода</span><span class="hint">${fmtInt(water)} / ${fmtInt(wg)} мл</span></div>
      <div class="glasses">${glasses}</div>
      <div class="bar"><i class="water" style="width:${pct(water, wg)}%"></i></div>
      <div class="row3">
        <button class="chip" data-action="water" data-v="-250">−250</button>
        <button class="chip primary" data-action="water" data-v="250">+ стакан</button>
        <button class="chip primary" data-action="water" data-v="500">+ 0,5 л</button>
      </div>
    </div>

    <div class="card">
      <div class="card-h"><span>👟 Шаги</span><span class="hint">цель ${fmtInt(sg)}</span></div>
      <div class="steps-row">
        <input id="steps-input" class="mid-input" inputmode="numeric" autocomplete="off" placeholder="0" value="${d.steps ? d.steps : ''}">
        <button class="btn small" data-action="steps-save">Сохранить</button>
      </div>
      <div class="bar"><i class="steps" style="width:${pct(steps, sg)}%"></i></div>
      <div class="hint small" style="margin-top:6px">${steps >= sg ? 'Цель на сегодня выполнена 🎉' : `Осталось ${fmtInt(sg - steps)}. Шаги смотри в «Здоровье» или в фитнес-приложении на телефоне.`}</div>
    </div>

    <div class="card">
      <div class="card-h"><span>💪 Тренировка</span><span class="hint">пн · ср · пт</span></div>
      ${weekDotsHTML()}
      <div style="margin-top:12px">${workoutBody}</div>
    </div>

    <div class="card">
      <div class="card-h"><span>💡 Совет дня</span></div>
      <div>${tip}</div>
    </div>
  `;
}

/* ---------- Вкладка «Прогресс» ---------- */
function chartSVG(range) {
  const all = weightEntries();
  if (all.length < 2) return `<div class="empty">Запиши вес хотя бы 2 дня, и здесь появится график</div>`;
  const endK = todayKey();
  let startK = range === 'all' ? all[0].k : keyOf(addDays(parseKey(endK), -(range - 1)));
  if (startK < all[0].k) startK = all[0].k;
  const pts = all.filter((e) => e.k >= startK && e.k <= endK);
  if (!pts.length) return `<div class="empty">За этот период записей нет</div>`;
  const avgs = pts.map((p) => avgAround(p.k, all));

  const W = 340, H = 200, L = 34, R = 10, T = 12, B = 24;
  const span = Math.max(1, daysBetween(startK, endK));
  let lo = Math.min(...pts.map((p) => p.w), ...avgs);
  let hi = Math.max(...pts.map((p) => p.w), ...avgs);
  const g = profile.goalWeight;
  const showGoal = g >= lo - 2 && g <= hi + 2;
  if (showGoal) { lo = Math.min(lo, g); hi = Math.max(hi, g); }
  lo -= 0.3; hi += 0.3;
  const rawSpan = hi - lo;
  const step = rawSpan <= 4 ? 1 : rawSpan <= 8 ? 2 : rawSpan <= 20 ? 5 : 10;
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  if (hi - lo < 2 * step) hi += step;
  const ticks = Math.round((hi - lo) / step);

  const x = (k) => L + ((W - L - R) * daysBetween(startK, k)) / span;
  const y = (v) => T + ((H - T - B) * (hi - v)) / (hi - lo);

  let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="График веса">`;
  for (let i = 0; i <= ticks; i++) {
    const v = lo + step * i;
    const yy = y(v).toFixed(1);
    svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/>`;
    svg += `<text class="lbl" x="${L - 5}" y="${(+yy + 3).toFixed(1)}" text-anchor="end">${v}</text>`;
  }
  if (showGoal) {
    svg += `<line class="goal" x1="${L}" x2="${W - R}" y1="${y(g).toFixed(1)}" y2="${y(g).toFixed(1)}"/>`;
    svg += `<text class="goal-lbl" x="${W - R}" y="${(y(g) - 4).toFixed(1)}" text-anchor="end">цель ${fmt1(g)}</text>`;
  }
  svg += pts.map((p) => `<circle class="pt" cx="${x(p.k).toFixed(1)}" cy="${y(p.w).toFixed(1)}" r="2.6"/>`).join('');
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.k).toFixed(1)},${y(avgs[i]).toFixed(1)}`).join(' ');
  svg += `<path class="avg" d="${path}"/>`;
  if (pts.length === 1) svg += `<circle cx="${x(pts[0].k).toFixed(1)}" cy="${y(avgs[0]).toFixed(1)}" r="3.5" fill="var(--accent)"/>`;

  svg += `<text class="lbl" x="${L}" y="${H - 6}">${shortDate(startK)}</text>`;
  if (span >= 6) {
    const midK = keyOf(addDays(parseKey(startK), Math.round(span / 2)));
    svg += `<text class="lbl" x="${x(midK).toFixed(1)}" y="${H - 6}" text-anchor="middle">${shortDate(midK)}</text>`;
  }
  svg += `<text class="lbl" x="${W - R}" y="${H - 6}" text-anchor="end">${shortDate(endK)}</text>`;
  svg += `</svg>`;
  return svg + `<div class="legend"><span><i class="pt"></i>вес за день</span><span><i></i>среднее за 7 дней</span></div>`;
}

function weeksListHTML() {
  const all = weightEntries();
  if (!all.length) return `<div class="empty">Пока нет записей</div>`;
  const groups = {};
  for (const e of all) {
    const wk = keyOf(weekStart(parseKey(e.k)));
    (groups[wk] = groups[wk] || []).push(e.w);
  }
  const keys = Object.keys(groups).sort();
  const rows = keys.map((wk, i) => {
    const avg = groups[wk].reduce((a, b) => a + b, 0) / groups[wk].length;
    const prevAvg = i ? groups[keys[i - 1]].reduce((a, b) => a + b, 0) / groups[keys[i - 1]].length : null;
    return { wk, avg, diff: prevAvg === null ? null : avg - prevAvg, n: groups[wk].length };
  }).reverse().slice(0, 8);
  return `<div class="list">${rows.map((r) => {
    const s = parseKey(r.wk), e = addDays(s, 6);
    return `<div class="li"><span>${humanDate(s)} – ${humanDate(e)} <span class="hint">· ${r.n} зам.</span></span>
      <span><b>${fmt1(r.avg)}</b>${r.diff === null ? '' : ` <span class="small ${r.diff <= 0 ? 'good' : 'bad'}">${signed(r.diff)}</span>`}</span></div>`;
  }).join('')}</div>`;
}

function miniBars(field, goal, cls, unitFmt) {
  const ws = [];
  for (let i = 6; i >= 0; i--) ws.push(addDays(new Date(), -i));
  return `<div class="bars">${ws.map((d) => {
    const k = keyOf(d);
    const v = (days[k] && days[k][field]) || 0;
    const p = pct(v, goal);
    return `<div class="b" title="${unitFmt(v)}"><div class="col"><i class="${cls} ${v >= goal ? 'hit' : ''}" style="height:${p}%"></i></div><div class="d">${WD[(d.getDay() + 6) % 7]}</div></div>`;
  }).join('')}</div>`;
}

function renderProgress() {
  const start = profile.startWeight;
  const now = currentAvg();
  const lost = now === null ? 0 : start - now;
  const toGoal = now === null ? start - profile.goalWeight : now - profile.goalWeight;
  const totalNeed = start - profile.goalWeight;
  const progress = totalNeed > 0 ? pct(lost, totalNeed) : 0;
  const fc = forecast();

  let fcText = 'Прогноз появится, когда наберётся хотя бы 6 взвешиваний за 10+ дней.';
  if (fc) {
    if (fc.reached) fcText = 'Цель достигнута! 🎉 Можно поставить новую во вкладке «Ещё».';
    else if (fc.date) fcText = `Темп: <b>${signed(fc.perWeek)} кг/нед</b>. Если так пойдёт, цель — примерно <b>${humanDate(fc.date)} ${fc.date.getFullYear()}</b>.`;
    else fcText = `Темп: <b>${signed(fc.perWeek)} кг/нед</b>. Вес пока стоит — это бывает. Проверь соки, масло и порции.`;
  }

  const ranges = [[14, '2 нед'], [30, 'Месяц'], [90, '3 мес'], ['all', 'Всё']];

  $('#tab-progress').innerHTML = `
    <div class="head"><h1>Прогресс</h1></div>

    <div class="card">
      <div class="stats">
        <div class="stat"><div class="v">${fmt1(start)}</div><div class="l">старт, кг</div></div>
        <div class="stat"><div class="v">${now === null ? '—' : fmt1(now)}</div><div class="l">сейчас (среднее за 7 дней)</div></div>
        <div class="stat"><div class="v ${lost > 0 ? 'good' : ''}">${lost > 0.05 ? '−' + fmt1(lost) : lost < -0.05 ? '+' + fmt1(-lost) : '0,0'}</div><div class="l">сброшено, кг</div></div>
        <div class="stat"><div class="v">${fmt1(Math.max(0, toGoal))}</div><div class="l">до цели ${fmt1(profile.goalWeight)} кг</div></div>
      </div>
      <div class="bar"><i class="good" style="width:${progress}%"></i></div>
      <div class="hint small" style="margin-top:6px">Пройдено ${Math.round(progress)}% пути до цели</div>
    </div>

    <div class="card">
      <div class="card-h"><span>📉 Вес</span></div>
      <div class="chips">${ranges.map(([v, l]) => `<button class="chip ${chartRange === v ? 'on' : ''}" data-action="range" data-v="${v}">${l}</button>`).join('')}</div>
      ${chartSVG(chartRange)}
      <div class="small" style="margin-top:10px">${fcText}</div>
    </div>

    <div class="card">
      <div class="card-h"><span>📅 По неделям</span><span class="hint">среднее</span></div>
      ${weeksListHTML()}
    </div>

    <div class="card">
      <div class="card-h"><span>🍽 Калории за 7 дней</span><span class="hint">норма ${fmtInt(nutrition().target)}</span></div>
      ${kcalBars()}
    </div>

    <div class="card">
      <div class="card-h"><span>💧 Вода за 7 дней</span><span class="hint">цель ${fmtInt(profile.waterGoal)} мл</span></div>
      ${miniBars('water', profile.waterGoal, 'water', (v) => fmtInt(v) + ' мл')}
    </div>

    <div class="card">
      <div class="card-h"><span>👟 Шаги за 7 дней</span><span class="hint">цель ${fmtInt(profile.stepsGoal)}</span></div>
      ${miniBars('steps', profile.stepsGoal, 'steps', (v) => fmtInt(v) + ' шагов')}
    </div>
  `;
}

/* ---------- Вкладка «Тренировка» ---------- */
function renderWorkout() {
  const k = todayKey();
  const d = day(k);
  const done = d.wo.length;
  const isPlan = WORKOUT_DAYS.includes(new Date().getDay());

  $('#tab-workout').innerHTML = `
    <div class="head">
      <h1>Тренировка дома</h1>
      <div class="badges">
        <span class="badge">3 круга · ~20 минут</span>
        <span class="badge">На этой неделе <b>${weekWorkouts()}/${WORKOUT_DAYS.length}</b></span>
      </div>
    </div>

    <div class="card">${weekDotsHTML()}
      <div class="hint small" style="margin-top:10px">${isPlan ? 'Сегодня день тренировки по плану.' : 'Сегодня по плану отдых, но если хочется — можно потренироваться и отметить.'}</div>
    </div>

    <div class="card">
      <div class="card-h"><span>Упражнения</span><span class="hint">${done}/${TOTAL_SETS} подходов</span></div>
      <div class="hint small">Делай по кругу: все 5 упражнений подряд, потом отдых 1–2 минуты, и снова круг. Нажимай на кружок после каждого подхода.</div>
      ${EXERCISES.map((ex, i) => `
        <div class="ex">
          <div class="ex-top">
            <div><div class="ex-name">${ex.name}</div><div class="ex-reps">${ex.reps}</div></div>
            <div class="rounds">${Array.from({ length: ROUNDS }, (_, r) => {
              const id = `${i}-${r}`;
              return `<button class="rnd ${d.wo.includes(id) ? 'done' : ''}" data-action="set" data-v="${id}">${d.wo.includes(id) ? '✓' : r + 1}</button>`;
            }).join('')}</div>
          </div>
          <div class="ex-hint">${ex.hint}</div>
        </div>`).join('')}
      <div class="bar"><i class="good" style="width:${pct(done, TOTAL_SETS)}%"></i></div>
      ${done >= TOTAL_SETS ? '<div class="big-done" style="margin-top:10px">✅ Тренировка засчитана. Отлично!</div>' : ''}
    </div>

    <div class="card">
      <div class="card-h"><span>⏱ Отдых</span></div>
      <div class="timer">
        <button id="rest-btn" class="btn" data-action="rest">${restLeft > 0 ? `Отдых: ${restLeft} с · стоп` : `Таймер отдыха ${REST_SECONDS} с`}</button>
      </div>
    </div>

    <div class="card">
      <div class="card-h"><span>🦵 Чтобы не убить колени</span></div>
      <ul class="tips">
        <li>Пока лишнего веса много — без прыжков. Шаги и приседания на стул — твои лучшие друзья.</li>
        <li>Болит сустав (не мышца) — останавливайся. Мышцы на следующий день болеть могут, это нормально.</li>
        <li>Стало легко — добавь 4-й круг или по 2–3 повтора.</li>
      </ul>
      ${done > 0 ? '<button class="btn ghost" data-action="wo-reset">Сбросить отметки за сегодня</button>' : ''}
    </div>
  `;
}

function updateRestButton() {
  const b = $('#rest-btn');
  if (b) b.textContent = restLeft > 0 ? `Отдых: ${restLeft} с · стоп` : `Таймер отдыха ${REST_SECONDS} с`;
}

/* ---------- Вкладка «Ещё» ---------- */
function renderMore() {
  const n = nutrition();
  const field = (key, label, step) => `
    <div class="field"><label for="f-${key}">${label}</label>
      <input id="f-${key}" data-field="${key}" inputmode="${step ? 'decimal' : 'numeric'}" value="${String(profile[key]).replace('.', ',')}"></div>`;

  $('#tab-more').innerHTML = `
    <div class="head"><h1>Ещё</h1></div>

    <div class="card">
      <div class="card-h"><span>🍽 Твоя норма</span><span class="hint">по текущему весу</span></div>
      <div class="kcal">${fmtInt(n.target)} ккал</div>
      <div class="hint small">в день, чтобы худеть примерно на 0,5–0,8 кг в неделю. Без похудения ты тратишь около ${fmtInt(n.tdee)} ккал.</div>
      <div style="margin-top:10px">Белок: <b>~${n.protein} г</b> в день</div>
      <div class="hint small" style="margin-top:6px">Ниже ${fmtInt(n.floor)} ккал опускаться не надо: будет срыв и уйдут мышцы.</div>
    </div>

    <div class="card">
      <div class="card-h"><span>👤 Профиль и цели</span></div>
      <div class="field"><label for="f-sex">Пол</label>
        <select id="f-sex" data-field="sex">
          <option value="m" ${profile.sex !== 'f' ? 'selected' : ''}>Мужской</option>
          <option value="f" ${profile.sex === 'f' ? 'selected' : ''}>Женский</option>
        </select></div>
      ${field('age', 'Возраст')}
      ${field('height', 'Рост, см')}
      ${field('startWeight', 'Стартовый вес, кг', true)}
      ${field('goalWeight', 'Цель, кг', true)}
      ${field('waterGoal', 'Вода в день, мл')}
      ${field('stepsGoal', 'Шагов в день')}
      <div class="field"><label for="f-startDate">Дата старта</label><input id="f-startDate" data-field="startDate" type="date" value="${profile.startDate}" style="width:160px"></div>
      <button class="btn" data-action="profile-save">Сохранить</button>
    </div>

    <div class="card">
      <div class="card-h"><span>📌 Памятка</span></div>
      <ul class="tips">
        <li>Соки → вода с лимоном, газированная вода, несладкий чай.</li>
        <li>Сначала порция на тарелку, остальное — в контейнер.</li>
        <li>Масло — ложкой, а не на глаз.</li>
        <li>Половина тарелки — овощи.</li>
        <li>Белок в каждый приём пищи.</li>
        <li>Взвешивайся каждое утро, смотри на среднее за неделю.</li>
        <li>8–10 тысяч шагов, тренировка 3 раза в неделю.</li>
      </ul>
    </div>

    <div class="card">
      <div class="card-h"><span>💾 Данные</span></div>
      <div class="hint small">${cloudOk ? 'Данные хранятся в облаке Telegram и доступны с любого твоего устройства.' : 'Сейчас приложение открыто не в Telegram — данные хранятся только в этом браузере.'}</div>
      <button class="btn ghost" data-action="export">Скопировать резервную копию</button>
      <details style="margin-top:12px">
        <summary>Восстановить из копии</summary>
        <textarea id="import-box" placeholder="Вставь сюда резервную копию"></textarea>
        <button class="btn ghost" data-action="import">Восстановить</button>
      </details>
      <button class="btn danger" data-action="reset" style="margin-top:16px">Стереть все данные</button>
    </div>
  `;
}

/* ---------- Еда и калории ---------- */
const normalize = (s) => String(s).toLowerCase().replace(/ё/g, 'е').trim();

function foodTotals(k) {
  const list = (days[k] && Array.isArray(days[k].food)) ? days[k].food : [];
  return list.reduce((s, f) => ({ k: s.k + (f.k || 0), p: s.p + (f.p || 0) }), { k: 0, p: 0 });
}

function kcalState(eaten, target) {
  if (eaten <= target) return 'good';
  if (eaten <= target * 1.1) return 'steps'; // чуть больше — оранжевый
  return 'bad';
}

function allProducts() {
  const mine = myFoods.map((f) => ({ n: f.n, k: f.k, p: f.p, u: null, mine: true }));
  const base = FOODS.map(([n, k, p, un, ug]) => ({ n, k, p, u: un ? [un, ug] : null }));
  return [...mine, ...base];
}

function searchProducts(q) {
  const nq = normalize(q);
  if (!nq) return [];
  const words = nq.split(/\s+/);
  const hits = allProducts().filter((f) => { const n = normalize(f.n); return words.every((w) => n.includes(w)); });
  hits.sort((a, b) => (normalize(b.n).startsWith(nq) - normalize(a.n).startsWith(nq)) || (b.mine ? 1 : 0) - (a.mine ? 1 : 0));
  return hits.slice(0, 8);
}

function recentEntries() {
  const out = [];
  const seen = new Set();
  for (let i = 0; i < 14 && out.length < 8; i++) {
    const d = days[keyOf(addDays(new Date(), -i))];
    if (!d || !Array.isArray(d.food)) continue;
    for (let j = d.food.length - 1; j >= 0 && out.length < 8; j--) {
      const f = d.food[j];
      const key = normalize(f.n) + '|' + (f.g || '') + '|' + f.k;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(f);
    }
  }
  return out;
}

const entryLine = (f) => {
  const parts = [];
  if (f.g) parts.push(`${fmtInt(f.g)} г`);
  if (typeof f.p === 'number' && f.p > 0) parts.push(`белок ${fmtInt(f.p)} г`);
  return parts.join(' · ');
};

function suggHTML() {
  const q = ($('#food-q') || {}).value || '';
  foodSugg = searchProducts(q);
  if (!q.trim()) return '';
  if (!foodSugg.length) {
    return `<div class="hint small" style="padding:8px 2px">Не нашёл «${escapeHTML(q)}». Добавь как своё блюдо — вкладка «Своё» выше.</div>`;
  }
  return foodSugg.map((f, i) => `
    <button class="sugg" data-action="food-pick" data-v="${i}">
      <span>${f.mine ? '⭐ ' : ''}${escapeHTML(f.n)}</span><span class="hint">${fmtInt(f.k)} ккал</span>
    </button>`).join('');
}

function foodPreviewText() {
  if (foodMode === 'list' && foodSel) {
    const g = parseNum(($('#food-g') || {}).value);
    if (!(g > 0)) return 'Введи граммы';
    return `= ${fmtInt((foodSel.k * g) / 100)} ккал · белок ${fmtInt((foodSel.p * g) / 100)} г`;
  }
  if (foodMode === 'manual') {
    const k = parseNum(($('#m-k') || {}).value);
    const p = parseNum(($('#m-p') || {}).value);
    const g = parseNum(($('#m-g') || {}).value);
    if (!(k >= 0) || !(g > 0)) return 'Заполни калории и граммы';
    return `= ${fmtInt((k * g) / 100)} ккал${p > 0 ? ` · белок ${fmtInt((p * g) / 100)} г` : ''}`;
  }
  return '';
}

function renderFood() {
  const k = todayKey();
  const d = day(k);
  if (!Array.isArray(d.food)) d.food = [];
  const n = nutrition();
  const t = foodTotals(k);
  const left = n.target - t.k;
  const st = kcalState(t.k, n.target);
  const recent = recentEntries();

  let addBody;
  if (foodMode === 'list') {
    if (foodSel) {
      const u = foodSel.u;
      addBody = `
        <div class="sel">
          <div class="card-h" style="margin-bottom:6px"><span>${foodSel.mine ? '⭐ ' : ''}${escapeHTML(foodSel.n)}</span><span class="hint">${fmtInt(foodSel.k)} ккал / 100 г</span></div>
          <div class="steps-row">
            <input id="food-g" class="mid-input" inputmode="decimal" autocomplete="off" value="${u ? u[1] : 100}">
            <span class="unit-l">г</span>
          </div>
          ${u ? `<div class="chips" style="margin-top:8px">${[1, 2, 3].map((c) => `<button class="chip" data-action="food-unit" data-v="${c}">${c} ${u[0]}</button>`).join('')}</div>` : ''}
          <div id="food-preview" class="preview">${''}</div>
          <div class="row2">
            <button class="btn ghost" data-action="food-cancel">Назад</button>
            <button class="btn" data-action="food-add">Добавить</button>
          </div>
        </div>`;
    } else {
      addBody = `
        <input id="food-q" class="search" type="search" autocomplete="off" placeholder="🔍 Поиск: гречка, яйцо, банан…">
        <div id="food-sugg"></div>
        ${recent.length ? `<div class="hint small" style="margin:12px 0 6px">Недавние — нажми, чтобы добавить ещё раз:</div>
          <div class="recent">${recent.map((f, i) => `<button class="chip" data-action="food-repeat" data-v="${i}">${escapeHTML(f.n)}${f.g ? ` ${fmtInt(f.g)} г` : ''} · ${fmtInt(f.k)}</button>`).join('')}</div>` : ''}
        <div class="quick">
          <input id="q-k" class="mid-input" inputmode="numeric" autocomplete="off" placeholder="или просто ккал">
          <button class="btn small" data-action="food-quick">+ ккал</button>
        </div>`;
    }
  } else {
    addBody = `
      <div class="field"><label for="m-name">Название</label><input id="m-name" autocomplete="off" placeholder="Мой плов" style="width:170px;text-align:left"></div>
      <div class="field"><label for="m-k">Ккал на 100 г</label><input id="m-k" inputmode="decimal" autocomplete="off"></div>
      <div class="field"><label for="m-p">Белок на 100 г <span class="hint">(если знаешь)</span></label><input id="m-p" inputmode="decimal" autocomplete="off"></div>
      <div class="field"><label for="m-g">Сколько съел(а), г</label><input id="m-g" inputmode="decimal" autocomplete="off"></div>
      <label class="check"><input id="m-save" type="checkbox" checked> Запомнить в «Мои продукты»</label>
      <div id="food-preview" class="preview"></div>
      <button class="btn" data-action="food-add-manual">Добавить</button>
      ${myFoods.length ? `<div class="hint small" style="margin:14px 0 4px">Мои продукты (ищутся в поиске со ⭐):</div>
        <div class="list">${myFoods.map((f, i) => `<div class="li"><span>⭐ ${escapeHTML(f.n)} <span class="hint">· ${fmtInt(f.k)} ккал/100 г</span></span><button class="x" data-action="food-mine-del" data-v="${i}" aria-label="Удалить">✕</button></div>`).join('')}</div>` : ''}
      <div class="hint small" style="margin-top:10px">Калории своего блюда: сложи калории всех продуктов, раздели на вес готового блюда и умножь на 100.</div>`;
  }

  $('#tab-food').innerHTML = `
    <div class="head"><h1>Еда</h1></div>

    <div class="card">
      <div class="kcal-row">
        <div><div class="kcal">${fmtInt(t.k)}</div><div class="hint small">из ${fmtInt(n.target)} ккал</div></div>
        <div class="right"><div class="kcal-left ${st}">${left >= 0 ? fmtInt(left) : '+' + fmtInt(-left)}</div><div class="hint small">${left >= 0 ? 'осталось' : 'перебор'}</div></div>
      </div>
      <div class="bar"><i class="${st}" style="width:${pct(t.k, n.target)}%"></i></div>
      <div class="hint small" style="margin-top:8px">Белок: <b>${fmtInt(t.p)}</b> из ~${n.protein} г</div>
    </div>

    <div class="card">
      <div class="seg" style="margin-bottom:12px">
        <button class="chip ${foodMode === 'list' ? 'on' : ''}" data-action="food-mode" data-v="list">Из списка</button>
        <button class="chip ${foodMode === 'manual' ? 'on' : ''}" data-action="food-mode" data-v="manual">Своё блюдо</button>
      </div>
      ${addBody}
    </div>

    <div class="card">
      <div class="card-h"><span>Сегодня съедено</span><span class="hint">${d.food.length ? fmtInt(t.k) + ' ккал' : ''}</span></div>
      ${d.food.length ? `<div class="list">${d.food.map((f, i) => `
        <div class="li">
          <span>${escapeHTML(f.n)}${entryLine(f) ? `<br><span class="hint small">${entryLine(f)}</span>` : ''}</span>
          <span class="li-r"><b>${fmtInt(f.k)}</b><button class="x" data-action="food-del" data-v="${i}" aria-label="Удалить">✕</button></span>
        </div>`).join('')}</div>` : '<div class="empty" style="padding:12px">Пока пусто. Добавь первый приём пищи выше 👆</div>'}
      <div class="hint small" style="margin-top:8px">Калории в базе примерные. Главное — записывать всё, включая масло, соусы и напитки.</div>
    </div>
  `;
  const prev = $('#food-preview');
  if (prev) prev.textContent = foodPreviewText();
}

function addFoodEntry(entry) {
  const k = todayKey();
  const d = day(k);
  if (!Array.isArray(d.food)) d.food = [];
  entry.n = String(entry.n || 'Еда').slice(0, 40);
  // в облаке Telegram одна запись — максимум 4096 символов
  if (JSON.stringify({ ...d, food: [...d.food, entry] }).length > 4000) {
    haptic('error'); toast('За день слишком много записей — объедини несколько в одну'); return false;
  }
  d.food.push(entry);
  saveDay(k);
  haptic('success');
  const n = nutrition();
  const t = foodTotals(k);
  toast(t.k > n.target ? `+${fmtInt(entry.k)} ккал. Норма на сегодня уже набрана` : `+${fmtInt(entry.k)} ккал · осталось ${fmtInt(n.target - t.k)}`);
  return true;
}

function addFromList() {
  const g = parseNum($('#food-g').value);
  if (!(g > 0 && g <= 5000)) { haptic('error'); toast('Введи граммы'); return; }
  const ok = addFoodEntry({ n: foodSel.n, g: Math.round(g), k: Math.round((foodSel.k * g) / 100), p: Math.round((foodSel.p * g) / 10) / 10 });
  if (ok) { foodSel = null; render(); }
}

function addManual() {
  const name = $('#m-name').value.trim();
  const k = parseNum($('#m-k').value);
  const p = parseNum($('#m-p').value);
  const g = parseNum($('#m-g').value);
  if (!name) { haptic('error'); toast('Напиши название'); return; }
  if (!(k >= 0 && k <= 950)) { haptic('error'); toast('Калории на 100 г — число от 0 до 950'); return; }
  if (!(g > 0 && g <= 5000)) { haptic('error'); toast('Сколько грамм съедено?'); return; }
  const pp = p > 0 && p <= 100 ? p : null;
  if ($('#m-save').checked) {
    const idx = myFoods.findIndex((f) => normalize(f.n) === normalize(name));
    const item = { n: name.slice(0, 40), k: Math.round(k), p: pp === null ? 0 : Math.round(pp * 10) / 10 };
    if (idx >= 0) myFoods[idx] = item; else myFoods.unshift(item);
    if (JSON.stringify(myFoods).length > 4000) { myFoods.pop(); toast('Список «Мои продукты» переполнен — удали что-нибудь'); }
    Store.set('myfoods', JSON.stringify(myFoods));
  }
  const ok = addFoodEntry({ n: name, g: Math.round(g), k: Math.round((k * g) / 100), p: pp === null ? null : Math.round((pp * g) / 10) / 10 });
  if (ok) { foodMode = 'list'; render(); }
}

function addQuick() {
  const k = parseNum($('#q-k').value);
  if (!(k > 0 && k <= 5000)) { haptic('error'); toast('Введи калории числом'); return; }
  if (addFoodEntry({ n: 'Быстрая запись', g: null, k: Math.round(k), p: null })) render();
}

/* ---------- Экран первого запуска ---------- */
function renderSetup() {
  const user = inTelegram && tg.initDataUnsafe && tg.initDataUnsafe.user;
  const name = user && user.first_name ? ', ' + escapeHTML(user.first_name) : '';
  const num = (id, label, mode, placeholder) => `
    <div class="field"><label for="${id}">${label}</label>
      <input id="${id}" inputmode="${mode}" autocomplete="off" placeholder="${placeholder}"></div>`;

  $('#tab-today').innerHTML = `
    <div class="head">
      <h1>Привет${name}! 👋</h1>
      <div class="muted">Давай настроим трекер под тебя — это полминуты. Всё можно поменять потом во вкладке «Ещё».</div>
    </div>

    <div class="card">
      <div class="card-h"><span>Пол</span><span class="hint">для расчёта калорий</span></div>
      <div class="seg">
        <button class="chip ${setupSex === 'm' ? 'on' : ''}" data-action="setup-sex" data-v="m">Мужской</button>
        <button class="chip ${setupSex === 'f' ? 'on' : ''}" data-action="setup-sex" data-v="f">Женский</button>
      </div>
    </div>

    <div class="card">
      <div class="card-h"><span>О тебе</span></div>
      ${num('s-age', 'Возраст', 'numeric', 'лет')}
      ${num('s-height', 'Рост, см', 'numeric', 'см')}
      ${num('s-weight', 'Вес сейчас, кг', 'decimal', 'кг')}
      ${num('s-goal', 'Цель, кг', 'decimal', 'кг')}
      <div id="goal-hint" class="hint small" style="margin-top:6px">Взвесься утром натощак — так точнее всего.</div>
    </div>

    <button class="btn" data-action="setup-save">Готово, поехали 🚀</button>
  `;
}

function updateGoalHint() {
  const h = parseNum(($('#s-height') || {}).value);
  const w = parseNum(($('#s-weight') || {}).value);
  const hint = $('#goal-hint');
  const goal = $('#s-goal');
  if (!hint || !(h >= 120 && h <= 230)) return;
  const r = healthyRange(h);
  let text = `Здоровый вес при росте ${Math.round(h)} см: ${r.lo}–${r.hi} кг.`;
  if (w >= 30 && w <= 300) {
    const s = suggestGoal(w, h);
    text += w > r.hi ? ` Для начала хорошая цель — ${fmt1(s).replace(',0', '')} кг.` : ' Ты в норме — можно просто держать вес.';
    if (goal && !goal.dataset.touched) goal.value = fmt1(s).replace(',0', '');
  }
  hint.textContent = text;
}

function saveSetup() {
  const age = parseNum($('#s-age').value);
  const height = parseNum($('#s-height').value);
  const weight = parseNum($('#s-weight').value);
  const goal = parseNum($('#s-goal').value);
  const fail = (msg) => { haptic('error'); toast(msg); };
  if (!setupSex) return fail('Выбери пол — он нужен для расчёта калорий');
  if (!(age >= 12 && age <= 100)) return fail('Проверь возраст');
  if (!(height >= 120 && height <= 230)) return fail('Проверь рост, в сантиметрах');
  if (!(weight >= 30 && weight <= 300)) return fail('Проверь вес, например 64,5');
  if (!(goal >= 30 && goal <= 300)) return fail('Проверь цель');

  const water = Math.min(3000, Math.max(1500, Math.round((weight * 30) / 250) * 250));
  profile = {
    ...DEFAULT_PROFILE,
    sex: setupSex,
    age: Math.round(age),
    height: Math.round(height),
    startWeight: Math.round(weight * 10) / 10,
    goalWeight: Math.round(goal * 10) / 10,
    waterGoal: water,
    stepsGoal: 10000,
    startDate: todayKey(),
  };
  saveProfile();
  const k = todayKey();
  day(k).w = profile.startWeight;
  saveDay(k);

  needsSetup = false;
  document.body.classList.remove('setup');
  haptic('success');
  toast('Готово! Первое взвешивание уже записано ✓');
  switchTab('today');
}

function renderLoadError() {
  document.body.classList.add('setup');
  $('#tab-today').innerHTML = `
    <div class="card center" style="margin-top:30vh">
      <div style="font-size:40px">😕</div>
      <div style="margin:8px 0 4px;font-weight:600">Не получилось загрузить данные</div>
      <div class="hint small">Проверь интернет и попробуй ещё раз.</div>
      <button class="btn" onclick="location.reload()">Попробовать снова</button>
    </div>`;
}

/* ---------- Рендер ---------- */
function render() {
  if (needsSetup) { renderSetup(); return; }
  if (currentTab === 'today') renderToday();
  else if (currentTab === 'food') renderFood();
  else if (currentTab === 'progress') renderProgress();
  else if (currentTab === 'workout') renderWorkout();
  else renderMore();
}

function switchTab(name) {
  currentTab = name;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  render();
  window.scrollTo(0, 0);
}

/* ---------- Действия ---------- */
function saveWeight() {
  const v = parseNum($('#w-input').value);
  if (!(v >= 30 && v <= 300)) { haptic('error'); toast('Введи вес числом, например 97,4'); return; }
  const k = todayKey();
  day(k).w = Math.round(v * 10) / 10;
  saveDay(k);
  haptic('success');
  const prev = weightEntries().filter((e) => e.k < k).pop();
  if (prev && v < prev.w) toast(`Записано. Минус ${fmt1(prev.w - v)} кг 🔥`);
  else toast('Вес записан ✓');
  render();
}

function saveSteps() {
  const raw = $('#steps-input').value.trim();
  const v = raw === '' ? null : Math.round(parseNum(raw));
  if (v !== null && !(v >= 0 && v <= 100000)) { haptic('error'); toast('Введи число шагов'); return; }
  const k = todayKey();
  day(k).steps = v;
  saveDay(k);
  haptic('success');
  toast(v !== null && v >= profile.stepsGoal ? 'Цель по шагам выполнена 🎉' : 'Шаги сохранены ✓');
  render();
}

function addWater(ml) {
  const k = todayKey();
  const d = day(k);
  const before = d.water || 0;
  d.water = Math.max(0, before + ml);
  saveDay(k);
  haptic(ml > 0 ? 'light' : 'soft');
  if (before < profile.waterGoal && d.water >= profile.waterGoal) { haptic('success'); toast('Норма воды на сегодня выполнена 💧'); }
  render();
}

function toggleSet(id) {
  const k = todayKey();
  const d = day(k);
  const i = d.wo.indexOf(id);
  if (i >= 0) d.wo.splice(i, 1); else d.wo.push(id);
  saveDay(k);
  if (d.wo.length === TOTAL_SETS && i < 0) { haptic('success'); toast('Тренировка засчитана 💪'); }
  else haptic('light');
  render();
}

function toggleRest() {
  if (restTimer) { clearInterval(restTimer); restTimer = null; restLeft = 0; updateRestButton(); return; }
  restLeft = REST_SECONDS;
  haptic('light');
  updateRestButton();
  restTimer = setInterval(() => {
    restLeft--;
    if (restLeft <= 0) {
      clearInterval(restTimer); restTimer = null; restLeft = 0;
      haptic('success'); toast('Отдых закончился — погнали дальше!');
    }
    updateRestButton();
  }, 1000);
}

function saveProfileForm() {
  const next = { ...profile };
  for (const inp of document.querySelectorAll('[data-field]')) {
    const key = inp.dataset.field;
    if (key === 'startDate') { if (/^\d{4}-\d{2}-\d{2}$/.test(inp.value)) next.startDate = inp.value; continue; }
    if (key === 'sex') { next.sex = inp.value === 'f' ? 'f' : 'm'; continue; }
    const v = parseNum(inp.value);
    if (!isFinite(v) || v <= 0) { haptic('error'); toast('Проверь поле: ' + inp.closest('.field').querySelector('label').textContent); return; }
    next[key] = ['startWeight', 'goalWeight'].includes(key) ? Math.round(v * 10) / 10 : Math.round(v);
  }
  profile = next;
  saveProfile();
  haptic('success');
  toast('Сохранено ✓');
  render();
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* нет доступа */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch (e) { return false; }
}

async function exportData() {
  const text = JSON.stringify({ app: 'weight-tracker', v: 2, profile, days, myFoods });
  if (await copyText(text)) { haptic('success'); toast('Копия в буфере обмена. Сохрани её в «Избранное» в Telegram'); }
  else {
    const box = $('#import-box');
    box.closest('details').open = true;
    box.value = text; box.select();
    toast('Скопируй текст из поля вручную');
  }
}

async function importData() {
  let data;
  try { data = JSON.parse($('#import-box').value); } catch (e) { haptic('error'); toast('Это не похоже на резервную копию'); return; }
  if (!data || typeof data.days !== 'object' || typeof data.profile !== 'object') { haptic('error'); toast('В копии нет данных'); return; }
  if (!(await confirmBox('Восстановить данные из копии? Записи за те же дни заменятся.'))) return;
  profile = { ...DEFAULT_PROFILE, ...data.profile };
  saveProfile();
  if (Array.isArray(data.myFoods)) { myFoods = data.myFoods; Store.set('myfoods', JSON.stringify(myFoods)); }
  for (const k of Object.keys(data.days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
    days[k] = data.days[k];
    saveDay(k);
  }
  haptic('success'); toast('Данные восстановлены ✓');
  render();
}

async function resetAll() {
  if (!(await confirmBox('Стереть все записи и настройки? Это нельзя отменить.'))) return;
  for (const k of Object.keys(days)) Store.remove('d_' + k);
  days = {};
  Store.remove('profile');
  Store.remove('myfoods');
  myFoods = [];
  profile = { ...DEFAULT_PROFILE, startDate: todayKey() };
  needsSetup = true;
  setupSex = null;
  document.body.classList.add('setup');
  toast('Всё стёрто — давай настроим заново');
  switchTab('today');
}

/* ---------- События ---------- */
document.addEventListener('click', (e) => {
  const tabBtn = e.target.closest('.tabbar button');
  if (tabBtn) { haptic('light'); switchTab(tabBtn.dataset.tab); return; }
  const go = e.target.closest('[data-goto]');
  if (go) { haptic('light'); switchTab(go.dataset.goto); return; }

  const a = e.target.closest('[data-action]');
  if (!a) return;
  const v = a.dataset.v;
  switch (a.dataset.action) {
    case 'w-step': {
      const inp = $('#w-input');
      const cur = parseNum(inp.value);
      inp.value = fmt1((isFinite(cur) ? cur : lastWeight()) + parseFloat(v));
      haptic('light');
      break;
    }
    case 'w-save': saveWeight(); break;
    case 'water': addWater(parseInt(v, 10)); break;
    case 'steps-save': saveSteps(); break;
    case 'set': toggleSet(v); break;
    case 'rest': toggleRest(); break;
    case 'wo-reset': {
      confirmBox('Сбросить отметки подходов за сегодня?').then((ok) => {
        if (!ok) return;
        day(todayKey()).wo = []; saveDay(todayKey()); render();
      });
      break;
    }
    case 'range': chartRange = v === 'all' ? 'all' : parseInt(v, 10); haptic('light'); render(); break;
    case 'profile-save': saveProfileForm(); break;
    case 'export': exportData(); break;
    case 'import': importData(); break;
    case 'reset': resetAll(); break;
    case 'setup-sex': setupSex = v; haptic('light'); document.querySelectorAll('[data-action="setup-sex"]').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); break;
    case 'setup-save': saveSetup(); break;
    case 'food-mode': foodMode = v; foodSel = null; haptic('light'); render(); break;
    case 'food-pick': {
      foodSel = foodSugg[parseInt(v, 10)] || null;
      haptic('light'); render();
      const g = $('#food-g'); if (g) { g.focus(); g.select(); }
      break;
    }
    case 'food-unit': {
      const g = $('#food-g');
      if (g && foodSel && foodSel.u) { g.value = foodSel.u[1] * parseInt(v, 10); $('#food-preview').textContent = foodPreviewText(); haptic('light'); }
      break;
    }
    case 'food-cancel': foodSel = null; render(); break;
    case 'food-add': addFromList(); break;
    case 'food-add-manual': addManual(); break;
    case 'food-quick': addQuick(); break;
    case 'food-repeat': {
      const f = recentEntries()[parseInt(v, 10)];
      if (f && addFoodEntry({ n: f.n, g: f.g || null, k: f.k, p: typeof f.p === 'number' ? f.p : null })) render();
      break;
    }
    case 'food-del': {
      const d = day(todayKey());
      const i = parseInt(v, 10);
      if (Array.isArray(d.food) && d.food[i]) { d.food.splice(i, 1); saveDay(todayKey()); haptic('light'); render(); }
      break;
    }
    case 'food-mine-del': {
      const i = parseInt(v, 10);
      if (myFoods[i]) {
        confirmBox(`Удалить «${myFoods[i].n}» из своих продуктов?`).then((ok) => {
          if (!ok) return;
          myFoods.splice(i, 1); Store.set('myfoods', JSON.stringify(myFoods)); render();
        });
      }
      break;
    }
  }
});

document.addEventListener('input', (e) => {
  const id = e.target.id;
  if (id === 'food-q') { const box = $('#food-sugg'); if (box) box.innerHTML = suggHTML(); return; }
  if (['food-g', 'm-k', 'm-p', 'm-g'].includes(id)) { const p = $('#food-preview'); if (p) p.textContent = foodPreviewText(); return; }
  if (!needsSetup) return;
  if (e.target.id === 's-goal') e.target.dataset.touched = '1';
  if (e.target.id === 's-height' || e.target.id === 's-weight') updateGoalHint();
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'w-input') { e.target.blur(); saveWeight(); }
  if (e.target.id === 'steps-input') { e.target.blur(); saveSteps(); }
  if (e.target.id === 'food-g') { e.target.blur(); addFromList(); }
  if (e.target.id === 'q-k') { e.target.blur(); addQuick(); }
  if (e.target.id === 'food-q' && foodSugg.length === 1) { e.target.blur(); foodSel = foodSugg[0]; render(); }
});

// если приложение висело открытым и наступил новый день — перерисовать
let lastDay = todayKey();
setInterval(() => { if (todayKey() !== lastDay) { lastDay = todayKey(); render(); } }, 60000);

/* ---------- Старт ---------- */
(async function init() {
  const all = await Store.loadAll();
  const hasDays = Object.keys(all).some((k) => k.startsWith('d_'));
  if (all.profile) {
    try { profile = { ...DEFAULT_PROFILE, ...JSON.parse(all.profile) }; } catch (e) { /* битый профиль */ }
  } else if (Store.loadFailed && !hasDays) {
    // облако не ответило — не показываем экран настройки, чтобы случайно не затереть профиль
    renderLoadError();
    return;
  } else if (!hasDays) {
    needsSetup = true; // новый человек
    document.body.classList.add('setup');
  } else {
    saveProfile(); // старые записи без профиля
  }
  if (all.myfoods) {
    try { const mf = JSON.parse(all.myfoods); if (Array.isArray(mf)) myFoods = mf; } catch (e) { /* битый список */ }
  }
  for (const key of Object.keys(all)) {
    if (!key.startsWith('d_')) continue;
    try { days[key.slice(2)] = JSON.parse(all[key]); } catch (e) { /* пропускаем битую запись */ }
  }
  render();
})();
