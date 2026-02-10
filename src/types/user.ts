export type User = {
  id: string;
  name?: string;
  role?: "admin" | "user";
  tenantId: string | null;
  lineId: string;
  currentProjectId: string | null;
  mode: string | null;
}
