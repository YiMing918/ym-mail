// 验证码提取：本系统的核心卖点，策略是「关键词锚定优先，无锚定时宁缺毋滥」。
// 误报（把年份、金额、日期当验证码）比漏报更烦人，所以无关键词时只认
// 独立出现的 6 位数字（最常见的验证码长度），且要排除金额/日期等场景。

const KEYWORD_RE =
  /(验证码|校验码|动态密码|动态码|安全码|确认码|驗證碼|一次性密码|一次性口令|verification\s*code|security\s*code|pass\s?code|one[-\s]?time|otp|pin\s*code|code)/gi;

// 在一段文本里找所有「独立成串」的 4-8 位纯数字（不属于更长数字串的一部分，
// 因此 11 位手机号、18 位身份证号、订单长号天然被排除）
function digitRuns(text) {
  const runs = [];
  const re = /(?<!\d)(\d{4,8})(?!\d)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    runs.push({ token: m[1], start: m.index, end: m.index + m[1].length });
  }
  return runs;
}

// 在一段文本里找字母+数字混合的 4-8 位令牌（如 A1B2C3），必须同时含字母和数字，
// 且不能是邮箱地址、URL、文件名的一部分
function alnumRuns(text) {
  const runs = [];
  const re = /(?<![A-Za-z0-9@._/-])(?=[A-Za-z0-9]{4,8}\b)(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{4,8}(?![A-Za-z0-9])/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    runs.push({ token: m[0], start: m.index, end: m.index + m[0].length });
  }
  return runs;
}

// 判断某个纯数字候选是否其实是年份/金额/日期的一部分
function looksLikeNoise(text, { token, start, end }, { anchored = false } = {}) {
  const before = text.slice(Math.max(0, start - 3), start);
  const after = text.slice(end, end + 3);
  // 后缀判断先去掉空白：「654321 元」这种数字与单位之间带空格的写法，
  // 不去空白会让 ^ 元 / ^ 年 的锚定全部落空、金额被当成验证码误报
  //（2026-11-23 全量审计复现：「退款 654321 元到账通知」误提 654321）。
  const afterT = after.trimStart();
  // 金额：前面带货币符号，或后面跟「元/块」
  if (/[¥￥$€£]$/.test(before.trimEnd()) || /^(元|块|圆)/.test(afterT)) return true;
  if (/(金额|总计|合计|支付|price|amount|total)[:：]?\s*$/i.test(before)) return true;
  // 日期：后面跟 年/月/日，或前面是 年/月
  if (/^[年月日]/.test(afterT) || /[年月]$/.test(before.trimEnd())) return true;
  // 4 位年份后面跟 - 或 / 是日期（2026-12-12），哪怕紧跟验证码关键词也不认
  if (token.length === 4 && Number(token) >= 1900 && Number(token) <= 2099 && /^[-/]/.test(afterT)) return true;
  // 单号类：紧跟在「…号」「订单」后面的串是单号/编号/尾号，不是验证码
  //（「订单 A1B2C3」「订单号 20261126」都会被锚定/兜底误捞）。看前 6 字。
  const before6 = text.slice(Math.max(0, start - 6), start).trimEnd();
  if (/(号|订单)$/.test(before6)) return true;
  // 4 位数字落在 1900-2099 多半是年份；有关键词锚定时放行（如 4 位 PIN 紧跟「验证码」）
  if (!anchored && token.length === 4) {
    const n = Number(token);
    if (n >= 1900 && n <= 2099) return true;
  }
  return false;
}

/**
 * 从一段文本中提取验证码，提取不到返回 null。
 */
export function extractOtp(text) {
  if (!text) return null;
  const src = String(text);

  // 第一步：关键词锚定。在每个关键词后面 32 个字符的窗口里找候选，
  // 数字优先，其次字母数字混合令牌。
  // 注意：不能先把窗口切成子串再找——切口是人为的，digitRuns 的边界
  // 断言 (?!\d) 会在切口处误判「数字到此结束」，验证码正好跨过窗口
  // 边界时就会返回截断的半个码。改成在全文里找候选、只按候选的绝对
  // 起点是否落在窗口内来过滤，候选本体始终完整。
  KEYWORD_RE.lastIndex = 0;
  let km;
  while ((km = KEYWORD_RE.exec(src)) !== null) {
    const winStart = km.index + km[0].length;
    const winEnd = winStart + 32;
    // 分隔写法（v1.0.22）：「验证码 1 2 3 4 5 6」「验证码 123-456」只在关键词锚定下认，
    // 无锚定不认，免得把日期 2026-12-12、电话分段误提。
    const win = src.slice(winStart, winEnd + 16);
    const spaced = win.match(/(?<![\d-])(\d(?: \d){3,7}|\d{2,4}(?:-\d{2,4}){1,2})(?![\d-])/);
    if (spaced) {
      const digits = spaced[1].replace(/[ -]/g, '');
      const cand = { token: digits, start: winStart + spaced.index, end: winStart + spaced.index + spaced[1].length };
      // 横线分组首段是年份（2026-12-12 这类日期）不认
      const firstGroup = spaced[1].split('-')[0];
      const yearLike = firstGroup.length === 4 && Number(firstGroup) >= 1900 && Number(firstGroup) <= 2099;
      if (!yearLike && digits.length >= 4 && digits.length <= 8 && !looksLikeNoise(src, cand, { anchored: true })) return digits;
    }
    for (const cand of digitRuns(src)) {
      if (cand.start < winStart || cand.start >= winEnd) continue;
      if (!looksLikeNoise(src, cand, { anchored: true })) return cand.token;
    }
    for (const cand of alnumRuns(src)) {
      if (cand.start < winStart || cand.start >= winEnd) continue;
      if (!looksLikeNoise(src, cand, { anchored: true })) return cand.token;
    }
  }

  // 第二步：无锚定兜底。只认独立出现的 6 位数字；
  // 短文本（<120 字，像专门发码的短信式邮件）时放宽到 4-8 位。
  const runs = digitRuns(src).filter((c) => !looksLikeNoise(src, c));
  const six = runs.find((c) => c.token.length === 6);
  if (six) return six.token;
  if (src.trim().length < 120 && runs.length > 0) return runs[0].token;
  return null;
}

/**
 * 从邮件的主题+正文中提取（主题里出现验证码的优先级最高）。
 */
export function extractOtpFromMail(subject, text) {
  return extractOtp(subject) || extractOtp(text);
}

// ---------- 认证链接提取（v1.0.22，借 cloudflare_temp_email 的思路自研，未抄代码） ----------
// 只做本地正则：不送 AI、不外发。宁缺毋滥：链接本身或紧邻文字带验证/确认/激活/
// 重置/登录等关键词才认；退订/隐私/条款/追踪像素一律排除。最多 3 条，去重保序。
const LINK_GOOD_RE =
  /(verif|confirm|activat|reset|password|passwd|login|sign[-_]?in|magic|auth|token|验证|驗證|确认|確認|激活|啟用|启用|重置|找回|登录|登入|绑定|綁定)/i;
const LINK_BAD_RE =
  /(unsubscribe|opt[-_]?out|privacy|terms|policy|退订|退訂|隐私|隱私|条款|條款|\.(png|jpe?g|gif|svg|webp|css|js)(\?|#|$))/i;

export function extractAuthLinks(subject, text, html) {
  const out = [];
  const seen = new Set();
  const push = (raw, context) => {
    if (out.length >= 3 || !raw) return;
    // 去掉文本里粘连的尾随标点/括号（中文句号等）
    let url = String(raw).replace(/&amp;/g, '&').replace(/[)\]}>」』】，。；：、.!?;:'"]+$/u, '');
    if (!/^https?:\/\//i.test(url) || url.length > 2000) return;
    if (LINK_BAD_RE.test(url)) return;
    // 链接本体带关键词，或紧邻上下文（前后 60 字）带关键词，才算认证链接
    if (!LINK_GOOD_RE.test(url) && !LINK_GOOD_RE.test(context || '')) return;
    let host = '';
    try { host = new URL(url).hostname; } catch { return; }
    if (!host || !host.includes('.')) return;
    if (seen.has(url)) return;
    seen.add(url);
    out.push(url);
  };
  const scanText = (src) => {
    if (!src) return;
    const s = String(src);
    const re = /https?:\/\/[^\s<>"'，。；：、【】「」『』]+/gi;
    let m;
    while ((m = re.exec(s)) !== null) {
      push(m[0], s.slice(Math.max(0, m.index - 60), m.index) + ' ' + s.slice(m.index + m[0].length, m.index + m[0].length + 60));
    }
  };
  scanText(subject);
  scanText(text);
  if (html) {
    const s = String(html);
    const re = /href\s*=\s*["'](https?:\/\/[^"']+)["']/gi;
    let m;
    while ((m = re.exec(s)) !== null) {
      // 锚文本在 href 之后紧跟，取后 120 字作上下文（如 >验证邮箱</a>）
      push(m[1], s.slice(m.index, m.index + m[0].length + 120).replace(/<[^>]+>/g, ' '));
    }
    scanText(s.replace(/<[^>]+>/g, ' '));
  }
  return out;
}
