export type LineWebhookPayload = {
  events?: LineEvent[];
};

export type LineEvent = {
  type?: string;
  replyToken?: string;
  timestamp?: number;
  source?: {
    type?: "user" | "group" | "room";
    userId?: string;
    groupId?: string;
    roomId?: string;
  };
  message?: {
    type?: string;
    id?: string;
    text?: string;
  };
};

export type LineUser = {
  userId: string;
  sourceType: "user" | "group" | "room";
};
