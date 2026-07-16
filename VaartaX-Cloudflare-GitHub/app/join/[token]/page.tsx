import { getVaartaXUser } from "@/app/auth";
import MeetingRoom from "@/app/meeting-room";

export const dynamic = "force-dynamic";

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const user = await getVaartaXUser();
  return <MeetingRoom token={token} signedInViewer={user ? { displayName: user.displayName, email: user.email } : null} />;
}
