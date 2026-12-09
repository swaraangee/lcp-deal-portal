import { loadEmailDealflow } from "@/lib/email-deals";
import { emailGate } from "@/lib/email-access-server";
import { EmailDealflow } from "./EmailDealflow";
import { EmailLock } from "./EmailLock";

export const dynamic = "force-dynamic";

export default async function EmailPage() {
  // Checked before anything is read: a locked visitor gets the lock screen and no email data at all.
  const gate = await emailGate();
  if (gate !== "unlocked") return <EmailLock configured={gate === "locked"} />;
  const data = await loadEmailDealflow();
  return <EmailDealflow initial={data} />;
}
