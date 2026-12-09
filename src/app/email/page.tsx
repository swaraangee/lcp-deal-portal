import { loadEmailDealflow } from "@/lib/email-deals";
import { EmailDealflow } from "./EmailDealflow";

export const dynamic = "force-dynamic";

export default async function EmailPage() {
  const data = await loadEmailDealflow();
  return <EmailDealflow initial={data} />;
}
