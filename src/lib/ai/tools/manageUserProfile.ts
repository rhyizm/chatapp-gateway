import { getUserById, setUserProfile } from "../../db/users";

export const manageUserProfileSchema = {
  type: "function",
  name: "manageUserProfile",
  description:
    "ユーザープロフィールの取得・更新。action=getは他フィールドにnullを渡す。action=setは判明しているフィールドだけ値を入れ、未取得はnullにする。",
  strict: true,
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["get", "set"],
        description: "get: 取得 / set: 更新",
      },
      name: {
        anyOf: [{ type: "string" }, { type: "null" }],
        description: "ユーザー名。action=setでは判明していれば指定し、未取得ならnull。getはnull。",
      },
      birthYear: {
        anyOf: [{ type: "integer" }, { type: "null" }],
        description: "生年（例: 1990）。action=setでは判明していれば指定し、未取得ならnull。getはnull。",
      },
      sex: {
        anyOf: [
          { type: "string", enum: ["male", "female", "other"] },
          { type: "null" },
        ],
        description: "性別。action=setでは判明していれば指定し、未取得ならnull。getはnull。",
      },
      family: {
        anyOf: [
          { type: "string" },
          { type: "null" },
        ],
        description: "家族構成。自由記述。action=setでは判明していれば指定し、未取得ならnull。getはnull。",
      },
      assets: {
        anyOf: [
          { type: "string" },
          { type: "null" },
        ],
        description: "おおよその資産状況。自由記述。action=setでは判明していれば指定し、未取得ならnull。getはnull。",
      },
    },
    required: ["action", "name", "birthYear", "sex", "family", "assets"],
    additionalProperties: false,
  },
} as const;

export async function manageUserProfile(params: {
  userId: string;
  action: "get" | "set";
  name: string | null;
  birthYear: number | null;
  sex: "male" | "female" | "other" | null;
  family: string | null;
  assets: string | null;
}): Promise<string> {
  if (typeof params.userId !== "string" || params.userId.trim() === "") {
    return "Failed to manage user profile: userId must be a non-empty string.";
  }
  if (params.action !== "get" && params.action !== "set") {
    return "Failed to manage user profile: action must be one of get/set.";
  }

  try {
    const user = await getUserById(params.userId);
    if (!user) {
      return `Failed to manage user profile: user ${params.userId} not found.`;
    }

    if (params.action === "get") {
      if (
        params.name !== null ||
        params.birthYear !== null ||
        params.sex !== null ||
        params.family !== null ||
        params.assets !== null
      ) {
        return "Failed to get user profile: name/birthYear/sex/family/assets must be null when action is get.";
      }
      return JSON.stringify({
        success: true,
        action: "get",
        userId: params.userId,
        profile: {
          name: user.name ?? null,
          birthYear: user.birthYear ?? null,
          sex: user.sex ?? null,
          family: user.family ?? null,
          assets: user.assets ?? null,
        },
      });
    }

    if (
      params.name === null &&
      params.birthYear === null &&
      params.sex === null &&
      params.family === null &&
      params.assets === null
    ) {
      return "Failed to set user profile: at least one of name/birthYear/sex/family/assets must be provided.";
    }
    if (typeof params.name === "string" && params.name.trim() === "") {
      return "Failed to set user profile: name must not be empty when provided.";
    }
    if (params.birthYear !== null && !Number.isInteger(params.birthYear)) {
      return "Failed to set user profile: birthYear must be an integer when provided.";
    }
    if (typeof params.family === "string" && params.family.trim() === "") {
      return "Failed to set user profile: family must not be empty when provided.";
    }
    if (typeof params.assets === "string" && params.assets.trim() === "") {
      return "Failed to set user profile: assets must not be empty when provided.";
    }

    const updated = await setUserProfile(params.userId, {
      name: params.name,
      birthYear: params.birthYear,
      sex: params.sex,
      family: params.family,
      assets: params.assets,
    });
    return JSON.stringify({
      success: updated,
      action: "set",
      userId: params.userId,
      profile: {
        name: params.name ?? user.name ?? null,
        birthYear: params.birthYear ?? user.birthYear ?? null,
        sex: params.sex ?? user.sex ?? null,
        family: params.family ?? user.family ?? null,
        assets: params.assets ?? user.assets ?? null,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error while managing user profile.";
    return `Failed to manage user profile for user ${params.userId}: ${message}`;
  }
}
