export type User = {
  id: string;
  name?: string;
  family: string | null;
  assets: string | null;
  birthYear: number | null;
  sex: "male" | "female" | "other" | null;
  role?: "admin" | "user";
  tenantId: string | null;
  lineId: string;
  currentProjectId: string | null;
  mode: string | null;
}
