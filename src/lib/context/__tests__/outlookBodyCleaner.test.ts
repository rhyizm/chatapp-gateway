import { describe, expect, it } from "vitest";
import { cleanOutlookBody, normalizeSubject, removeQuotedReply, stripHtml } from "../normalizers/outlookBodyCleaner";

describe("stripHtml", () => {
  it("タグを除去しテキストを残す", () => {
    expect(stripHtml("<div><p>こんにちは</p><p>世界</p></div>")).toBe("こんにちは\n世界");
  });

  it("style / script ブロックを除去する", () => {
    expect(stripHtml("<style>p{color:red}</style><p>本文</p><script>alert(1)</script>")).toBe("本文");
  });

  it("エンティティをデコードする", () => {
    expect(stripHtml("A&nbsp;&amp;&nbsp;B &lt;tag&gt;")).toBe("A & B <tag>");
  });
});

describe("removeQuotedReply", () => {
  it("From:/Sent: ブロック以降を除去する", () => {
    const text = "了解しました。\n\nFrom: Tanaka Taro\nSent: Monday\nTo: Sato\nSubject: Re: test\n\n以前の本文";
    expect(removeQuotedReply(text)).toBe("了解しました。");
  });

  it("Original Message 区切り以降を除去する", () => {
    const text = "返信本文\n-----Original Message-----\n古い本文";
    expect(removeQuotedReply(text)).toBe("返信本文");
  });

  it("差出人: 以降を除去する（日本語 Outlook）", () => {
    const text = "承知しました。\n\n差出人: 田中太郎\n送信日時: 2026年7月1日\n\n元のメール";
    expect(removeQuotedReply(text)).toBe("承知しました。");
  });

  it("引用が本文先頭にある場合は除去しない", () => {
    const text = "From: 田中\nSent: Monday\n本文のみ";
    expect(removeQuotedReply(text)).toBe(text);
  });
});

describe("cleanOutlookBody", () => {
  it("HTML メールをテキスト化して引用除去する", () => {
    const html = "<div>ありがとうございます。</div><div><br></div><div>From: Tanaka<br>Sent: Mon<br>To: x<br>Subject: y</div><div>old</div>";
    expect(cleanOutlookBody(html, "html")).toBe("ありがとうございます。");
  });

  it("plain text はタグ除去しない", () => {
    expect(cleanOutlookBody("1 < 2 の場合", "text")).toBe("1 < 2 の場合");
  });
});

describe("normalizeSubject", () => {
  it("Re: / Fwd: を繰り返し除去する", () => {
    expect(normalizeSubject("Re: RE: Fwd: 見積書の件")).toBe("見積書の件");
  });

  it("日本語プレフィックスも除去する", () => {
    expect(normalizeSubject("返信: 転送: 会議日程")).toBe("会議日程");
  });

  it("プレフィックスが無ければそのまま", () => {
    expect(normalizeSubject("見積書の件")).toBe("見積書の件");
  });
});
