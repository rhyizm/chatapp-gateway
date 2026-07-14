// Outlook 本文クリーニング (issues/04 §7.2)。すべて best effort であり、原本は raw layer に残る。

/** HTML からテキストを抽出する。 */
export function stripHtml(html: string): string {
  let text = html;
  text = text.replace(/<(style|script|head)[^>]*>[\s\S]*?<\/\1>/gi, "");
  text = text.replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/(p|div|tr|li|h[1-6]|blockquote)>/gi, "\n");
  text = text.replace(/<[^>]+>/g, "");
  text = text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'");
  // 3 行以上の連続改行を 2 行へ、行末空白を除去
  text = text
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
  return text.trim();
}

const QUOTE_MARKERS: RegExp[] = [
  /^-{3,}\s*Original Message\s*-{3,}/im,
  /^_{10,}\s*$/m, // Outlook の区切り線
  /^On .{0,200} wrote:\s*$/m,
  /^From:\s.+$\n(?:^(?:Sent|To|Cc|Subject|Date):\s.+$\n?)+/m,
  /^差出人:\s.+$/m,
  /^送信日時:\s.+$/m,
  /^\d{4}年\d{1,2}月\d{1,2}日.{0,100}(?:のメッセージ|wrote):\s*$/m,
];

/** 引用返信ブロックを best effort で除去する。 */
export function removeQuotedReply(text: string): string {
  let cutAt = -1;
  for (const marker of QUOTE_MARKERS) {
    const match = marker.exec(text);
    if (match && match.index > 0 && (cutAt === -1 || match.index < cutAt)) {
      cutAt = match.index;
    }
  }
  if (cutAt === -1) return text.trim();
  return text.slice(0, cutAt).trim();
}

/** AI が読む本文を生成する。 */
export function cleanOutlookBody(bodyContent: string, bodyContentType: string): string {
  const text = /html/i.test(bodyContentType) ? stripHtml(bodyContent) : bodyContent;
  return removeQuotedReply(text);
}

/** 件名の Re: / Fwd: 等を除去して conversation title 用に正規化する (issues/04 §6.1)。 */
export function normalizeSubject(subject: string): string {
  let result = subject.trim();
  const prefix = /^(re|fwd?|fw|返信|転送|回覆)\s*[:：]\s*/i;
  while (prefix.test(result)) {
    result = result.replace(prefix, "");
  }
  return result.trim();
}
