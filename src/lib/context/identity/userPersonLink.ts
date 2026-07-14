import { getUserById } from "../../db/users";
import { findIdentityByStableKey, buildIdentityStableKey } from "../../db/identities";
import { getPersonById, type PersonRecord } from "../../db/persons";

/**
 * users（アプリのアカウント）と persons（Context Layer の人物）の対応を解決する。
 *
 * users.lineId と identities(channelType=line).externalUserId は同じ LINE userId なので、
 * 対応テーブルなしで identities 経由で解決できる。
 */
export async function getPersonForLineUser(lineUserId: string): Promise<PersonRecord | null> {
  const identity = await findIdentityByStableKey(
    buildIdentityStableKey({ channelType: "line", externalUserId: lineUserId }),
  );
  if (!identity?.personId) return null;
  return (await getPersonById(identity.personId)) ?? null;
}

/** users.id から Person を解決する。未解決（Identity 未作成 / 未マージ）なら null。 */
export async function getPersonForUser(userId: string): Promise<PersonRecord | null> {
  const user = await getUserById(userId);
  if (!user?.lineId) return null;
  return getPersonForLineUser(user.lineId);
}
