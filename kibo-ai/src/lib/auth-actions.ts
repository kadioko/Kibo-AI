"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

function authErrorMessage(error: { message: string; status?: number }) {
  if (!error.status || error.status >= 500) {
    return "The sign-in service is unavailable. Please try again later.";
  }
  return error.message;
}

export async function signIn(formData: FormData) {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const supabase = await createClient({ timeoutMs: 8000 });
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) redirect(`/login?error=${encodeURIComponent(authErrorMessage(error))}`);
  redirect("/dashboard");
}

export async function signUp(formData: FormData) {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const supabase = await createClient({ timeoutMs: 8000 });
  const { error } = await supabase.auth.signUp({ email, password });
  if (error) redirect(`/login?mode=signup&error=${encodeURIComponent(authErrorMessage(error))}`);
  redirect("/dashboard");
}

export async function resetPassword(formData: FormData) {
  const email = String(formData.get("email") ?? "");
  const supabase = await createClient({ timeoutMs: 8000 });
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    // Recovery links land here to exchange the code, then continue to
    // Settings where the new password is set.
    redirectTo: `${appUrl}/auth/confirm?next=/settings`,
  });
  if (error) redirect(`/login?mode=reset&error=${encodeURIComponent(authErrorMessage(error))}`);
  redirect("/login?mode=login&notice=Check%20your%20email%20for%20a%20reset%20link.");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
