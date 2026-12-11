import { createAdminClient } from "@/lib/supabase/admin";

export type ActiveAccountManager = {
  id: string;
  user_id: string;
  name: string;
  email: string;
  status: string;
};

/**
 * Resolve the active account_managers row for a signed-in user.
 * Returns null when the user is not an active Account Manager.
 */
export async function resolveActiveAccountManager(
  userId: string,
): Promise<ActiveAccountManager | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data, error } = await admin
    .from("account_managers")
    .select("id, user_id, name, email, status")
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();

  if (error || !data) return null;
  return data as ActiveAccountManager;
}
