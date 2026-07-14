// アプリのアカウント状態。人物プロフィールは Context Layer の Person が担う
export type User = {
  id: string;
  role?: "admin" | "user";
  tenantId: string | null;
  lineId: string;
  currentProjectId: string | null;
  mode: string | null;
}
