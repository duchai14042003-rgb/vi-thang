// Lấy giá vàng, ghi ra:
//   gold.json          giá hiện tại (đồng / chỉ) của Bảo Tín Minh Châu và PNJ
//   gold-history.json  mỗi ngày giữ mức giá cuối cùng, tối đa 400 ngày
// Chạy bởi GitHub Actions (.github/workflows/gold.yml): node scripts/fetch-gold.mjs
//
// Bảo Tín Minh Châu: btmc.vn chặn máy chủ ở nước ngoài, nên đọc bảng giá BTMC
// được giavang.org đăng lại (đơn vị x1000đ/lượng). Cách đọc bảng tham khảo
// dự án mã nguồn mở LetSeeGold (giấy phép Apache-2.0).
// PNJ: bảng giá công khai, đơn vị nghìn đồng / chỉ.
import fs from 'node:fs';

const BTMC_URL = 'https://giavang.org/trong-nuoc/bao-tin-minh-chau/';
const PNJ_URL = 'https://edge-api.pnj.io/ecom-frontend/v1/get-gold-price?zone=00';
const UA = 'Mozilla/5.0 (vi-thang gold bot; ca nhan, phi thuong mai)';
const todayVN = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

const slug = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const clean = s => String(s).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/\s+/g, ' ').trim();
// "131.000" hoặc "131,000" -> 131000 ; "-" -> null
const num = s => { s = String(s).replace(/[^\d.,]/g, ''); if (!s) return null;
  s = s.replace(/[.,](?=\d{3}(?!\d))/g, ''); const n = parseFloat(s.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null; };

async function get(url, type) {
  const r = await fetch(url, { headers: { 'user-agent': UA, accept: type === 'json' ? 'application/json' : 'text/html' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return type === 'json' ? r.json() : r.text();
}

export function parseBtmc(html) {
  const unit = /Đơn vị:\s*x?\s*([\d.,]+)\s*đ\s*\/\s*(lượng|chỉ)/i.exec(html);
  const mult = unit ? num(unit[1]) : 1000;
  const perChi = unit && /chỉ/i.test(unit[2]) ? 1 : 1 / 10; // 1 lượng = 10 chỉ
  const start = Math.max(0, html.indexOf('table-bordered'));
  const end = html.indexOf('</table>', start);
  const table = html.slice(start, end < 0 ? undefined : end);
  const updated = (/Cập nhật lúc\s*([\d:]+\s+\d{1,2}\/\d{1,2}\/\d{4})/i.exec(html) || [])[1] || '';
  const items = []; let group = '';
  for (const tr of table.match(/<tr\b[\s\S]*?<\/tr>/gi) || []) {
    const th = /<th\b[^>]*>([\s\S]*?)<\/th>/i.exec(tr);
    let tds = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(c => clean(c[1]));
    if (th && tds.length) group = clean(th[1]);
    if (tds.length >= 4) { group = tds[0] || group; tds = tds.slice(1); }
    if (tds.length < 3) continue;
    const [name, b, s] = tds;
    if (/bạc/i.test(name) && !/vàng/i.test(name)) continue;          // bạc
    if (/\bxu\b|đồng xu/i.test(name) && /0[.,]\d/.test(name)) continue; // xu lẻ tính theo cái
    const buy = num(b), sell = num(s);
    if (!buy || !sell) continue;                                    // bỏ dòng không bán ra
    const label = group && !name.toLowerCase().includes(group.toLowerCase()) ? `${group} – ${name}` : name;
    items.push({ code: 'BTMC:' + slug(label), shop: 'Bảo Tín Minh Châu', name: label,
      buy: Math.round(buy * mult * perChi), sell: Math.round(sell * mult * perChi), updated });
  }
  if (!items.length) throw new Error('Không đọc được dòng giá BTMC nào');
  return items;
}

export function parsePnj(j) {
  const norm = v => { v = +v || 0; if (v && v < 1e6) v *= 1000; if (v > 5e7) v /= 10; return Math.round(v); };
  const items = (j.data || []).filter(x => x && x.masp && +x.giamua > 0 && +x.giaban > 0)
    .map(x => ({ code: 'PNJ:' + x.masp, shop: 'PNJ', name: String(x.tensp || x.masp), buy: norm(x.giamua), sell: norm(x.giaban), updated: String(j.updateDate || '') }));
  if (!items.length) throw new Error('Không đọc được dòng giá PNJ nào');
  return items;
}

async function main() {
  let prev = { items: [] };
  try { prev = JSON.parse(fs.readFileSync('gold.json', 'utf8')); } catch {}
  const keepOld = shop => (prev.items || []).filter(x => x.shop === shop);

  const parts = await Promise.allSettled([
    get(BTMC_URL, 'text').then(parseBtmc),
    get(PNJ_URL, 'json').then(parsePnj),
  ]);
  const shops = ['Bảo Tín Minh Châu', 'PNJ'];
  let items = [], okCount = 0;
  parts.forEach((p, i) => {
    if (p.status === 'fulfilled') { items.push(...p.value); okCount++; console.log(`${shops[i]}: ${p.value.length} dòng`); }
    else { items.push(...keepOld(shops[i])); console.log(`${shops[i]}: LỖI ${p.reason?.message} – giữ giá cũ`); }
  });
  if (!okCount) { console.error('Không lấy được nguồn nào, giữ nguyên tệp cũ.'); process.exit(1); }

  fs.writeFileSync('gold.json', JSON.stringify({ updated: new Date().toISOString(), date: todayVN, items }, null, 1));

  let hist = {};
  try { hist = JSON.parse(fs.readFileSync('gold-history.json', 'utf8')); } catch {}
  for (const it of items) {
    const arr = (hist[it.code] || []).filter(x => x.date !== todayVN);
    arr.push({ date: todayVN, buy: it.buy, sell: it.sell });
    arr.sort((a, b) => (a.date < b.date ? -1 : 1));
    hist[it.code] = arr.slice(-400);
  }
  fs.writeFileSync('gold-history.json', JSON.stringify(hist));
  console.log('Đã ghi gold.json và gold-history.json ngày', todayVN);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) await main();
