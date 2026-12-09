import { prisma } from "@/lib/db";
import { ContactsTable } from "./ContactsTable";
import type { ContactDTO } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function ContactsPage() {
  const contacts = await prisma.brokerContact.findMany({ include: { deals: { where: { movedToCimTracker: false }, select: { id: true } } }, orderBy: [{ existingRelationship: "desc" }, { name: "asc" }] });
  const dto: ContactDTO[] = contacts.map((c) => ({
    id: c.id, name: c.name, firm: c.firm, title: c.title, workPhone: c.workPhone, directPhone: c.directPhone, email: c.email, notes: c.notes,
    existingRelationship: c.existingRelationship, dealCount: c.deals.length, activeDeals: c.deals.length,
  }));
  return <ContactsTable initial={dto} />;
}
