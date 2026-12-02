import LoginClient from "@/components/auth/LoginClient.js";

export const metadata = { title: "Sign in" };

const one = (v) => (Array.isArray(v) ? v[0] : v) || "";

export default async function LoginPage({ searchParams }) {
  const sp = await searchParams;
  return <LoginClient next={one(sp?.next)} reason={one(sp?.reason)} />;
}
