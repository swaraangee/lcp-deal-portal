import { prisma } from "@/lib/db";
import { VpImporter } from "./VpImporter";

export const dynamic = "force-dynamic";

export default async function VpImportPage() {
  const [deals, brokers] = await Promise.all([prisma.vpDeal.count(), prisma.vpBroker.count()]);
  return <VpImporter current={{ deals, brokers }} />;
}
