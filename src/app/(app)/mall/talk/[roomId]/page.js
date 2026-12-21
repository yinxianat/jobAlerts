import TalkRoomPage from "@/components/mall/TalkRoomPage.js";

export const metadata = { title: "Daily talk · Skill Mall" };

/** /mall/talk/[roomId]: one room's daily group chat; the user can ask and comment (2026-12-21). */
export default async function Page({ params }) {
  const { roomId } = await params;
  return <TalkRoomPage roomId={roomId} />;
}
