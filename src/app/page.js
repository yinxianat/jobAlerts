import { redirect } from "next/navigation";

/** "/" goes to the Skill Mall (owner decision 2026-12-16); the session gate there sends signed-out visitors to /login. */
export default function Home() {
  redirect("/mall");
}
