import { redirect } from "next/navigation";

/** "/" goes to Today; the session gate there sends signed-out visitors to /login. */
export default function Home() {
  redirect("/today");
}
